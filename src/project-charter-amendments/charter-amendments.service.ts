import { HttpStatus, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  BusinessRuleException,
  DomainException,
  ForbiddenDomainException,
  ResourceConflictException,
  ResourceNotFoundException,
  ValidationDomainException,
} from '../common/errors/domain.exception';
import { ErrorCode } from '../common/errors/error-codes.enum';
import { CharterAmendmentsAuditService } from './charter-amendments-audit.service';
import { CharterAmendmentsRepository } from './charter-amendments.repository';
import {
  ActiveCharterHead,
  ALLOWED_AMENDMENT_TRANSITIONS,
  AMENDMENT_APPROVE_ROLES,
  AMENDMENT_PROPOSE_ROLES,
  AmendmentImpactPreview,
  AmendmentStatus,
  CharterAmendmentRecord,
  CharterAmendmentView,
  CharterAmendmentsActor,
  CharterProjectRole,
  CharterSection,
  CharterVersionSnapshot,
  PLATFORM_ADMIN_ROLES,
  REACCEPTANCE_SECTIONS,
  SENSITIVE_CHARTER_SECTIONS,
} from './charter-amendments.types';
import {
  DecideCharterAmendmentDto,
  ProposeCharterAmendmentDto,
  RegisterActiveCharterDto,
} from './dto/charter-amendments.dto';

const OPEN_STATUSES: readonly AmendmentStatus[] = [
  AmendmentStatus.PROPOSED,
  AmendmentStatus.APPROVED,
];

@Injectable()
export class CharterAmendmentsService {
  private readonly idempotency = new Map<
    string,
    { fingerprint: string; response: unknown }
  >();
  /** Serialises mutations per tenant so check-then-write sequences are atomic. */
  private readonly tenantLocks = new Map<string, Promise<void>>();

  constructor(
    private readonly repository: CharterAmendmentsRepository,
    private readonly audit: CharterAmendmentsAuditService,
  ) {}

  // ── Active charter head ───────────────────────────────────────────────────

  async registerActiveCharter(
    actorInput: CharterAmendmentsActor | undefined,
    tenantId: string,
    charterId: string,
    dto: RegisterActiveCharterDto,
  ): Promise<ActiveCharterHead> {
    const actor = this.assertActor(actorInput, tenantId);
    return this.withTenantLock(tenantId, () => {
      const existing = this.repository.getHead(tenantId, charterId);
      // One generic denial either way: registration must not reveal
      // whether the charter already exists.
      const mayRegister =
        this.isPlatformAdmin(actor) ||
        (existing !== undefined &&
          this.memberRole(existing, actor.actorId) ===
            CharterProjectRole.OWNER);
      if (!mayRegister) {
        throw this.forbidden(
          'Only platform admins or the charter owner may register an active charter',
        );
      }
      if (
        !dto.projectId?.trim() ||
        !Number.isInteger(dto.currentVersion) ||
        dto.currentVersion < 1
      ) {
        throw new ValidationDomainException(
          'projectId and a positive integer currentVersion are required',
        );
      }
      this.assertValidMembers(dto.members);
      if (existing) {
        // The version in force only moves when an amendment takes effect;
        // re-registration may refresh membership, never rewrite history.
        if (existing.projectId !== dto.projectId) {
          throw new ValidationDomainException(
            'projectId does not match the registered charter',
          );
        }
        if (existing.currentVersion !== dto.currentVersion) {
          throw new ResourceConflictException(
            'currentVersion does not match the version in force',
            ErrorCode.BIZ_CHARTER_AMENDMENT_STALE_BASE,
            { currentVersion: existing.currentVersion },
          );
        }
      }
      const head: ActiveCharterHead = {
        tenantId,
        charterId,
        projectId: dto.projectId,
        currentVersion: existing?.currentVersion ?? dto.currentVersion,
        members: { ...(dto.members ?? existing?.members ?? {}) },
      };
      this.repository.putHead(head);
      this.recordAudit(
        actor,
        'charter_amendment.charter_registered',
        charterId,
        dto,
      );
      return { ...head, members: { ...head.members } };
    });
  }

  // ── Proposal ──────────────────────────────────────────────────────────────

  async proposeAmendment(
    actorInput: CharterAmendmentsActor | undefined,
    tenantId: string,
    charterId: string,
    dto: ProposeCharterAmendmentDto,
  ): Promise<CharterAmendmentView> {
    const actor = this.assertActor(actorInput, tenantId);
    return this.mutate(actor, tenantId, `propose:${charterId}`, dto, () => {
      const head = this.requireHead(tenantId, charterId);
      this.assertMemberOrAdmin(actor, head);
      this.assertCanPropose(actor, head);
      this.validateProposal(actor, head, dto);

      const now = new Date().toISOString();
      const record: CharterAmendmentRecord = {
        id: this.repository.newId(),
        tenantId,
        charterId,
        projectId: head.projectId,
        title: dto.title.trim(),
        rationale: dto.rationale,
        rationaleHash: this.hash(dto.rationale),
        baseVersion: dto.baseVersion,
        proposedVersion: dto.baseVersion + 1,
        revision: 1,
        status: AmendmentStatus.PROPOSED,
        changes: dto.changes.map((change) => ({
          section: change.section,
          summary: change.summary.trim(),
          content: change.content,
          contentHash: this.hash(change.content),
        })),
        impact: this.buildImpact(dto),
        requiredApprovers: [...dto.requiredApprovers],
        approvals: [],
        effectiveDate: dto.effectiveDate,
        proposedBy: actor.actorId,
        createdAt: now,
        updatedAt: now,
      };
      this.repository.putAmendment(record);
      this.recordAudit(actor, 'charter_amendment.proposed', record.id, dto);
      return this.view(actor, head, record);
    });
  }

  // ── Decisions ─────────────────────────────────────────────────────────────

  async approveAmendment(
    actorInput: CharterAmendmentsActor | undefined,
    tenantId: string,
    amendmentId: string,
    dto: DecideCharterAmendmentDto,
  ): Promise<CharterAmendmentView> {
    return this.decide(actorInput, tenantId, amendmentId, dto, 'approved');
  }

  async rejectAmendment(
    actorInput: CharterAmendmentsActor | undefined,
    tenantId: string,
    amendmentId: string,
    dto: DecideCharterAmendmentDto,
  ): Promise<CharterAmendmentView> {
    return this.decide(actorInput, tenantId, amendmentId, dto, 'rejected');
  }

  async withdrawAmendment(
    actorInput: CharterAmendmentsActor | undefined,
    tenantId: string,
    amendmentId: string,
    dto: DecideCharterAmendmentDto,
  ): Promise<CharterAmendmentView> {
    const actor = this.assertActor(actorInput, tenantId);
    return this.mutate(actor, tenantId, `withdraw:${amendmentId}`, dto, () => {
      const { head, record: stored } = this.requireAmendment(
        tenantId,
        amendmentId,
      );
      if (stored.proposedBy !== actor.actorId) {
        this.assertMemberOrAdmin(actor, head);
      }
      const record = structuredClone(stored);
      if (
        record.proposedBy !== actor.actorId &&
        !this.isPlatformAdmin(actor) &&
        this.memberRole(head, actor.actorId) !== CharterProjectRole.OWNER
      ) {
        throw this.forbidden('Only the proposer or charter owner may withdraw');
      }
      this.assertRevision(record, dto.expectedRevision);
      this.transition(record, AmendmentStatus.WITHDRAWN);
      this.repository.putAmendment(record);
      this.recordAudit(actor, 'charter_amendment.withdrawn', record.id, dto);
      return this.view(actor, head, record);
    });
  }

  async activateAmendment(
    actorInput: CharterAmendmentsActor | undefined,
    tenantId: string,
    amendmentId: string,
    dto: DecideCharterAmendmentDto,
  ): Promise<CharterAmendmentView> {
    const actor = this.assertActor(actorInput, tenantId);
    return this.mutate(actor, tenantId, `activate:${amendmentId}`, dto, () => {
      const { head, record: stored } = this.requireAmendment(
        tenantId,
        amendmentId,
      );
      this.assertMemberOrAdmin(actor, head);
      const record = structuredClone(stored);
      if (
        !this.isPlatformAdmin(actor) &&
        !this.hasMemberRole(head, actor.actorId, AMENDMENT_APPROVE_ROLES)
      ) {
        throw this.forbidden(
          'Only charter owners/approvers may activate an amendment',
        );
      }
      this.assertRevision(record, dto.expectedRevision);
      if (record.status !== AmendmentStatus.APPROVED) {
        throw this.invalidTransition(record, AmendmentStatus.EFFECTIVE);
      }
      if (head.currentVersion !== record.baseVersion) {
        this.transition(record, AmendmentStatus.SUPERSEDED);
        this.repository.putAmendment(record);
        throw new ResourceConflictException(
          'The charter has moved to a newer version since this amendment was proposed',
          ErrorCode.BIZ_CHARTER_AMENDMENT_STALE_BASE,
          {
            baseVersion: record.baseVersion,
            currentVersion: head.currentVersion,
          },
        );
      }
      if (record.effectiveDate > this.today()) {
        throw new BusinessRuleException(
          'The amendment cannot take effect before its effective date',
          ErrorCode.BIZ_CHARTER_AMENDMENT_NOT_YET_EFFECTIVE,
          { effectiveDate: record.effectiveDate },
        );
      }

      const now = new Date().toISOString();
      const snapshot: CharterVersionSnapshot = {
        tenantId,
        charterId: record.charterId,
        projectId: record.projectId,
        version: record.proposedVersion,
        previousVersion: record.baseVersion,
        amendmentId: record.id,
        changedSections: record.changes.map((c) => c.section),
        contentHash: this.hash(
          record.changes.map((c) => `${c.section}:${c.contentHash}`).join('|'),
        ),
        effectiveDate: record.effectiveDate,
        effectiveAt: now,
        appliedBy: actor.actorId,
      };
      this.transition(record, AmendmentStatus.EFFECTIVE);
      record.effectiveAt = now;
      // Any other open amendment was based on the now-superseded version.
      const superseded = this.repository
        .amendmentsForCharter(tenantId, record.charterId)
        .filter(
          (other) =>
            other.id !== record.id && OPEN_STATUSES.includes(other.status),
        )
        .map((other) => {
          const clone = structuredClone(other);
          this.transition(clone, AmendmentStatus.SUPERSEDED);
          return clone;
        });
      // One repository commit: snapshot, amendment, head and superseded
      // amendments land together or not at all, so a dependency failure
      // leaves the approved amendment retryable.
      const committed = this.repository.commitActivation(
        snapshot,
        record,
        { ...head, currentVersion: record.proposedVersion },
        superseded,
      );
      if (!committed) {
        throw new ResourceConflictException(
          'This charter version already exists and is immutable',
          ErrorCode.BIZ_CHARTER_AMENDMENT_STALE_BASE,
          { version: record.proposedVersion },
        );
      }
      this.recordAudit(actor, 'charter_amendment.effective', record.id, dto);
      return this.view(
        actor,
        { ...head, currentVersion: record.proposedVersion },
        record,
      );
    });
  }

  // ── Reads ─────────────────────────────────────────────────────────────────

  getAmendment(
    actorInput: CharterAmendmentsActor | undefined,
    tenantId: string,
    amendmentId: string,
  ): CharterAmendmentView {
    const actor = this.assertActor(actorInput, tenantId);
    const { head, record } = this.requireAmendment(tenantId, amendmentId);
    this.assertCanRead(actor, head);
    return this.view(actor, head, record);
  }

  listAmendments(
    actorInput: CharterAmendmentsActor | undefined,
    tenantId: string,
    charterId: string,
  ): CharterAmendmentView[] {
    const actor = this.assertActor(actorInput, tenantId);
    const head = this.requireHead(tenantId, charterId);
    this.assertCanRead(actor, head);
    return this.repository
      .amendmentsForCharter(tenantId, charterId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((record) => this.view(actor, head, record));
  }

  listVersions(
    actorInput: CharterAmendmentsActor | undefined,
    tenantId: string,
    charterId: string,
  ): CharterVersionSnapshot[] {
    const actor = this.assertActor(actorInput, tenantId);
    const head = this.requireHead(tenantId, charterId);
    this.assertCanRead(actor, head);
    return this.repository.snapshotsForCharter(tenantId, charterId);
  }

  getAudit(actorInput: CharterAmendmentsActor | undefined, tenantId: string) {
    const actor = this.assertActor(actorInput, tenantId);
    if (!this.isPlatformAdmin(actor)) {
      throw this.forbidden(
        'Only platform admins may read the amendment audit log',
      );
    }
    return this.audit.snapshot(tenantId);
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  private async decide(
    actorInput: CharterAmendmentsActor | undefined,
    tenantId: string,
    amendmentId: string,
    dto: DecideCharterAmendmentDto,
    decision: 'approved' | 'rejected',
  ): Promise<CharterAmendmentView> {
    const actor = this.assertActor(actorInput, tenantId);
    return this.mutate(
      actor,
      tenantId,
      `${decision}:${amendmentId}`,
      dto,
      () => {
        const { head, record: stored } = this.requireAmendment(
          tenantId,
          amendmentId,
        );
        this.assertMemberOrAdmin(actor, head);
        const record = structuredClone(stored);
        if (record.proposedBy === actor.actorId) {
          throw new ForbiddenDomainException(
            'The proposer may not decide on their own amendment',
            ErrorCode.BIZ_CHARTER_AMENDMENT_SELF_APPROVAL,
          );
        }
        if (
          !record.requiredApprovers.includes(actor.actorId) ||
          (!this.isPlatformAdmin(actor) &&
            !this.hasMemberRole(head, actor.actorId, AMENDMENT_APPROVE_ROLES))
        ) {
          throw this.forbidden(
            'Actor is not a required approver for this amendment',
          );
        }
        this.assertRevision(record, dto.expectedRevision);
        if (record.status !== AmendmentStatus.PROPOSED) {
          throw this.invalidTransition(
            record,
            decision === 'approved'
              ? AmendmentStatus.APPROVED
              : AmendmentStatus.REJECTED,
          );
        }
        if (head.currentVersion !== record.baseVersion) {
          throw new ResourceConflictException(
            'The charter has moved to a newer version since this amendment was proposed',
            ErrorCode.BIZ_CHARTER_AMENDMENT_STALE_BASE,
            {
              baseVersion: record.baseVersion,
              currentVersion: head.currentVersion,
            },
          );
        }
        if (record.approvals.some((a) => a.approverId === actor.actorId)) {
          throw new ResourceConflictException(
            'This approver has already recorded a decision',
            ErrorCode.BIZ_CHARTER_AMENDMENT_ALREADY_DECIDED,
          );
        }

        record.approvals.push({
          approverId: actor.actorId,
          decision,
          decidedAt: new Date().toISOString(),
          ...(dto.reason ? { reasonHash: this.hash(dto.reason) } : {}),
        });
        if (decision === 'rejected') {
          this.transition(record, AmendmentStatus.REJECTED);
        } else if (
          record.requiredApprovers.every((id) =>
            record.approvals.some(
              (a) => a.approverId === id && a.decision === 'approved',
            ),
          )
        ) {
          this.transition(record, AmendmentStatus.APPROVED);
        } else {
          record.revision += 1;
          record.updatedAt = new Date().toISOString();
        }
        this.repository.putAmendment(record);
        this.recordAudit(
          actor,
          `charter_amendment.${decision}`,
          record.id,
          dto,
        );
        return this.view(actor, head, record);
      },
    );
  }

  private validateProposal(
    actor: CharterAmendmentsActor,
    head: ActiveCharterHead,
    dto: ProposeCharterAmendmentDto,
  ): void {
    if (!dto.title?.trim() || !dto.rationale?.trim()) {
      throw new ValidationDomainException('title and rationale are required');
    }
    if (
      !Number.isInteger(dto.baseVersion) ||
      dto.baseVersion !== head.currentVersion
    ) {
      throw new ResourceConflictException(
        'baseVersion is not the charter version currently in force',
        ErrorCode.BIZ_CHARTER_AMENDMENT_STALE_BASE,
        { baseVersion: dto.baseVersion, currentVersion: head.currentVersion },
      );
    }
    if (
      !this.isValidDate(dto.effectiveDate) ||
      dto.effectiveDate < this.today()
    ) {
      throw new ValidationDomainException(
        'effectiveDate must be a valid date, today or later',
        ErrorCode.VAL_CHARTER_AMENDMENT_EFFECTIVE_DATE,
      );
    }
    const sections = dto.changes?.map((c) => c.section) ?? [];
    if (
      sections.length === 0 ||
      new Set(sections).size !== sections.length ||
      sections.some((s) => !Object.values(CharterSection).includes(s)) ||
      dto.changes.some((c) => !c.summary?.trim() || !c.content?.trim())
    ) {
      throw new ValidationDomainException(
        'changes must list each section once with a summary and content',
      );
    }
    const approvers = dto.requiredApprovers ?? [];
    if (
      approvers.length === 0 ||
      new Set(approvers).size !== approvers.length
    ) {
      throw new ValidationDomainException(
        'requiredApprovers must list each approver once',
      );
    }
    if (approvers.includes(actor.actorId)) {
      throw new ForbiddenDomainException(
        'The proposer may not be a required approver',
        ErrorCode.BIZ_CHARTER_AMENDMENT_SELF_APPROVAL,
      );
    }
    const ineligible = approvers.filter(
      (id) => !this.hasMemberRole(head, id, AMENDMENT_APPROVE_ROLES),
    );
    if (ineligible.length > 0) {
      throw new ValidationDomainException(
        'Every required approver must be a charter owner or approver',
        ErrorCode.VAL_INVALID_INPUT,
        { ineligibleApprovers: ineligible },
      );
    }
    const conflicting = this.repository
      .amendmentsForCharter(head.tenantId, head.charterId)
      .filter((a) => OPEN_STATUSES.includes(a.status))
      .flatMap((a) => a.changes.map((c) => c.section))
      .filter((section) => sections.includes(section));
    if (conflicting.length > 0) {
      throw new ResourceConflictException(
        'An open amendment already covers one of these sections',
        ErrorCode.BIZ_CHARTER_AMENDMENT_SECTION_CONFLICT,
        { sections: [...new Set(conflicting)] },
      );
    }
  }

  private buildImpact(dto: ProposeCharterAmendmentDto): AmendmentImpactPreview {
    const changedSections = dto.changes.map((c) => c.section);
    const sensitiveSections = changedSections.filter((s) =>
      SENSITIVE_CHARTER_SECTIONS.has(s),
    );
    const requiresTermsReacceptance = changedSections.some((s) =>
      REACCEPTANCE_SECTIONS.has(s),
    );
    const flags = changedSections.map((s) => `${s}_change`);
    if (sensitiveSections.length > 0) flags.push('sensitive_change');
    if (requiresTermsReacceptance) flags.push('terms_reacceptance_required');
    return {
      changedSections,
      sensitiveSections,
      requiresTermsReacceptance,
      requiredApprovals: dto.requiredApprovers.length,
      flags,
    };
  }

  private transition(
    record: CharterAmendmentRecord,
    to: AmendmentStatus,
  ): void {
    if (!ALLOWED_AMENDMENT_TRANSITIONS[record.status].includes(to)) {
      throw this.invalidTransition(record, to);
    }
    record.status = to;
    record.revision += 1;
    record.updatedAt = new Date().toISOString();
  }

  private invalidTransition(
    record: CharterAmendmentRecord,
    to: AmendmentStatus,
  ): ResourceConflictException {
    return new ResourceConflictException(
      `Cannot transition amendment from ${record.status} to ${to}`,
      ErrorCode.BIZ_CHARTER_AMENDMENT_INVALID_TRANSITION,
      {
        from: record.status,
        to,
        allowed: [...ALLOWED_AMENDMENT_TRANSITIONS[record.status]],
      },
    );
  }

  private assertRevision(
    record: CharterAmendmentRecord,
    expectedRevision?: number,
  ): void {
    if (
      expectedRevision !== undefined &&
      expectedRevision !== record.revision
    ) {
      throw new ResourceConflictException(
        'The amendment changed since it was read; refresh and retry',
        ErrorCode.BIZ_CHARTER_AMENDMENT_STALE_REVISION,
        { expectedRevision, currentRevision: record.revision },
      );
    }
  }

  private view(
    actor: CharterAmendmentsActor,
    head: ActiveCharterHead,
    record: CharterAmendmentRecord,
  ): CharterAmendmentView {
    const role = this.memberRole(head, actor.actorId);
    const privileged =
      this.isPlatformAdmin(actor) ||
      record.proposedBy === actor.actorId ||
      role === CharterProjectRole.OWNER ||
      role === CharterProjectRole.APPROVER;
    const reviewer = role === CharterProjectRole.REVIEWER;
    return {
      id: record.id,
      tenantId: record.tenantId,
      charterId: record.charterId,
      projectId: record.projectId,
      title: record.title,
      baseVersion: record.baseVersion,
      proposedVersion: record.proposedVersion,
      revision: record.revision,
      status: record.status,
      changes: record.changes.map((change) => ({
        section: change.section,
        summary: change.summary,
        contentHash: change.contentHash,
        // Field minimisation: viewers see summaries only; reviewers never
        // see sensitive section content.
        ...(privileged ||
        (reviewer && !SENSITIVE_CHARTER_SECTIONS.has(change.section))
          ? { content: change.content }
          : {}),
      })),
      impact: {
        ...record.impact,
        changedSections: [...record.impact.changedSections],
        sensitiveSections: [...record.impact.sensitiveSections],
        flags: [...record.impact.flags],
      },
      requiredApprovers: [...record.requiredApprovers],
      approvals: record.approvals.map((a) => ({ ...a })),
      pendingApprovers: record.requiredApprovers.filter(
        (id) => !record.approvals.some((a) => a.approverId === id),
      ),
      effectiveDate: record.effectiveDate,
      proposedBy: record.proposedBy,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      ...(record.effectiveAt ? { effectiveAt: record.effectiveAt } : {}),
    };
  }

  private requireHead(tenantId: string, charterId: string): ActiveCharterHead {
    const head = this.repository.getHead(tenantId, charterId);
    if (!head) {
      throw new ResourceNotFoundException(
        'Active charter not found',
        ErrorCode.RES_CHARTER_AMENDMENT_NOT_FOUND,
      );
    }
    return head;
  }

  private requireAmendment(tenantId: string, amendmentId: string) {
    const record = this.repository.getAmendment(tenantId, amendmentId);
    if (!record) {
      throw new ResourceNotFoundException(
        'Charter amendment not found',
        ErrorCode.RES_CHARTER_AMENDMENT_NOT_FOUND,
      );
    }
    return { head: this.requireHead(tenantId, record.charterId), record };
  }

  private assertActor(
    actor: CharterAmendmentsActor | undefined,
    tenantId: string,
  ): CharterAmendmentsActor {
    if (!actor?.actorId?.trim() || actor.tenantId !== tenantId) {
      throw this.forbidden('Authenticated tenant actor is required');
    }
    return { ...actor, roles: Array.isArray(actor.roles) ? actor.roles : [] };
  }

  private isPlatformAdmin(actor: CharterAmendmentsActor): boolean {
    return actor.roles.some((role) => PLATFORM_ADMIN_ROLES.includes(role));
  }

  private assertCanRead(
    actor: CharterAmendmentsActor,
    head: ActiveCharterHead,
  ): void {
    this.assertMemberOrAdmin(actor, head);
  }

  private assertCanPropose(
    actor: CharterAmendmentsActor,
    head: ActiveCharterHead,
  ): void {
    if (
      !this.isPlatformAdmin(actor) &&
      !this.hasMemberRole(head, actor.actorId, AMENDMENT_PROPOSE_ROLES)
    ) {
      throw this.forbidden(
        'Only charter owners/approvers may propose amendments',
      );
    }
  }

  /**
   * Membership lookup that ignores inherited Object.prototype keys:
   * an actor id like `toString` or `__proto__` is not a member unless
   * it was explicitly registered as one.
   */
  private memberRole(
    head: ActiveCharterHead,
    actorId: string,
  ): CharterProjectRole | undefined {
    return Object.hasOwn(head.members, actorId)
      ? head.members[actorId]
      : undefined;
  }

  private hasMemberRole(
    head: ActiveCharterHead,
    actorId: string,
    roles: readonly CharterProjectRole[],
  ): boolean {
    const role = this.memberRole(head, actorId);
    return role !== undefined && roles.includes(role);
  }

  /** No existence oracle: non-members cannot distinguish missing from private. */
  private assertMemberOrAdmin(
    actor: CharterAmendmentsActor,
    head: ActiveCharterHead,
  ): void {
    if (
      !this.isPlatformAdmin(actor) &&
      this.memberRole(head, actor.actorId) === undefined
    ) {
      throw new ResourceNotFoundException(
        'Active charter not found',
        ErrorCode.RES_CHARTER_AMENDMENT_NOT_FOUND,
      );
    }
  }

  private assertValidMembers(
    members?: Record<string, CharterProjectRole>,
  ): void {
    for (const [userId, role] of Object.entries(members ?? {})) {
      if (
        !userId.trim() ||
        userId !== userId.trim() ||
        !Object.values(CharterProjectRole).includes(role)
      ) {
        throw new ValidationDomainException(
          'members must map user ids to owner, approver, reviewer or viewer',
        );
      }
    }
  }

  private forbidden(message: string): ForbiddenDomainException {
    return new ForbiddenDomainException(
      message,
      ErrorCode.AUTH_INSUFFICIENT_PERMISSIONS,
    );
  }

  private isValidDate(value: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? '')) return false;
    const date = new Date(`${value}T00:00:00.000Z`);
    return (
      !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
    );
  }

  private today(): string {
    return new Date().toISOString().slice(0, 10);
  }

  private hash(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }

  private fingerprint(value: unknown): string {
    const canonical = (input: unknown): unknown => {
      if (Array.isArray(input)) return input.map(canonical);
      if (input && typeof input === 'object') {
        return Object.fromEntries(
          Object.entries(input as Record<string, unknown>)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([key, entry]) => [key, canonical(entry)]),
        );
      }
      return input;
    };
    return this.hash(JSON.stringify(canonical(value)));
  }

  private recordAudit(
    actor: CharterAmendmentsActor,
    action: string,
    resourceId: string,
    payload: unknown,
  ): void {
    const fingerprint = this.fingerprint(payload);
    this.audit.record({
      action,
      tenantId: actor.tenantId,
      actorId: actor.actorId,
      actorRoles: actor.roles,
      resourceId,
      fingerprint,
      requestHash: fingerprint,
    });
  }

  private async mutate<T>(
    actor: CharterAmendmentsActor,
    tenantId: string,
    action: string,
    dto: { idempotencyKey: string },
    work: () => Promise<T> | T,
  ): Promise<T> {
    if (!/^[A-Za-z0-9._-]{8,128}$/.test(dto.idempotencyKey ?? '')) {
      throw new ValidationDomainException(
        'idempotencyKey must be 8-128 characters of [A-Za-z0-9._-]',
      );
    }
    return this.withTenantLock(tenantId, async () => {
      const key = `${tenantId}:${actor.actorId}:${action}:${dto.idempotencyKey}`;
      const fingerprint = this.fingerprint(dto);
      const existing = this.idempotency.get(key);
      if (existing) {
        if (existing.fingerprint !== fingerprint) {
          throw new ResourceConflictException(
            'Idempotency key was already used with a different payload',
            ErrorCode.BIZ_IDEMPOTENCY_KEY_REUSED,
          );
        }
        return structuredClone(existing.response) as T;
      }
      try {
        const response = await work();
        this.idempotency.set(key, {
          fingerprint,
          response: structuredClone(response),
        });
        return response;
      } catch (error) {
        if (error instanceof DomainException) {
          throw error;
        }
        // Dependency failure: fail closed with a stable code, no side effects
        // are recorded under the idempotency key, so the client may retry.
        throw new DomainException(
          'Charter amendment dependency unavailable; retry later',
          HttpStatus.SERVICE_UNAVAILABLE,
          ErrorCode.SYS_SERVICE_UNAVAILABLE,
        );
      }
    });
  }

  private async withTenantLock<T>(
    tenantId: string,
    work: () => Promise<T> | T,
  ): Promise<T> {
    const previous = this.tenantLocks.get(tenantId) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.tenantLocks.set(
      tenantId,
      previous.then(() => current),
    );
    await previous;
    try {
      return await work();
    } finally {
      release();
    }
  }
}
