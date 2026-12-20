import { Inject, Injectable, Optional } from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  BusinessRuleException,
  ForbiddenDomainException,
  ResourceConflictException,
  ResourceNotFoundException,
  ValidationDomainException,
} from '../common/errors/domain.exception';
import { ErrorCode } from '../common/errors/error-codes.enum';
import { CapstoneGuardianConsentAuditService } from './capstone-guardian-consent-audit.service';
import { CapstoneGuardianConsentRepository } from './capstone-guardian-consent.repository';
import {
  ALLOWED_CONSENT_TRANSITIONS,
  CapstoneConsentScope,
  CapstoneGuardianConsentRecord,
  CapstoneGuardianConsentStatus,
  CapstoneGuardianConsentView,
  GUARDIAN_CONSENT_ADMIN_ROLES,
  GUARDIAN_CONSENT_NOTIFIER,
  GuardianConsentActor,
  GuardianConsentRequirementRecord,
  GuardianConsentRequirementView,
  GuardianConsentStanding,
  GuardianConsentStandingView,
  GuardianConsentBasis,
  GuardianRelationshipKind,
  ConsentRevocationReason,
  GuardianRelationshipRecord,
  GuardianRelationshipView,
  RelationshipVerificationStatus,
} from './capstone-guardian-consent.types';
import type { GuardianConsentNotifier } from './capstone-guardian-consent.types';
import {
  GrantConsentDto,
  GuardianMutationDto,
  MaterialChangeDto,
  RecordRelationshipDto,
  RecordRequirementDto,
  RevokeConsentDto,
} from './dto/capstone-guardian-consent.dto';

const MAX_CONSENT_TTL_MS = 366 * 24 * 60 * 60 * 1000;
const HASH_PATTERN = /^[a-f0-9]{64}$/;
const REF_PATTERN = /^[A-Za-z0-9._:-]{4,128}$/;

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Guardian consent for capstone participants (CAPSTONE-051).
 *
 * Lifecycle: requirement recorded → verified relationship reference →
 * scoped grant → expiry / revocation / supersession. A material change to
 * the terms bumps the requirement version, so earlier grants stop being
 * compliant (`reconsent_required`) until the guardian re-consents.
 * Authorization is deny-by-default and tenant-scoped; a participant can
 * never act as their own guardian.
 */
@Injectable()
export class CapstoneGuardianConsentService {
  private readonly idempotency = new Map<
    string,
    { fingerprint: string; response: unknown }
  >();
  /** Serialises mutations per tenant so check-then-write is atomic. */
  private readonly tenantLocks = new Map<string, Promise<void>>();

  constructor(
    private readonly repository: CapstoneGuardianConsentRepository,
    private readonly audit: CapstoneGuardianConsentAuditService,
    @Optional()
    @Inject(GUARDIAN_CONSENT_NOTIFIER)
    private readonly notifier?: GuardianConsentNotifier,
  ) {}

  // ── Requirements ──────────────────────────────────────────────────────────

  async recordRequirement(
    actorInput: GuardianConsentActor | undefined,
    tenantId: string,
    dto: RecordRequirementDto,
  ): Promise<GuardianConsentRequirementView> {
    return this.runIdempotent(
      actorInput,
      tenantId,
      'guardian-consent.requirement.record',
      dto,
      (actor) => {
        this.assertAdmin(actor);
        const projectId = this.requireId(dto.projectId, 'projectId');
        const participantId = this.requireId(
          dto.participantId,
          'participantId',
        );
        const requiredScopes = this.requireScopes(dto.requiredScopes);
        if (!Object.values(GuardianConsentBasis).includes(dto.basis)) {
          throw new ValidationDomainException(
            'basis is not a known consent basis',
          );
        }
        this.requireMaterial(dto.materialVersion, dto.materialHash);
        if (
          this.repository.findRequirement(tenantId, projectId, participantId)
        ) {
          throw new ResourceConflictException(
            'A guardian consent requirement already exists for this participant and project; record a material change instead',
            ErrorCode.RES_ALREADY_EXISTS,
          );
        }
        const now = new Date().toISOString();
        const record: GuardianConsentRequirementRecord = {
          id: this.repository.newId(),
          tenantId,
          projectId,
          participantId,
          basis: dto.basis,
          requiredScopes,
          materialVersion: dto.materialVersion,
          materialHash: dto.materialHash,
          version: 1,
          createdBy: actor.actorId,
          createdAt: now,
          updatedAt: now,
        };
        this.repository.putRequirement(record);
        return this.requirementView(record);
      },
    );
  }

  /**
   * Material change: new terms version/hash (and optionally scopes).
   * Existing grants immediately stop being compliant; guardians must
   * re-consent against the new material version.
   */
  async recordMaterialChange(
    actorInput: GuardianConsentActor | undefined,
    tenantId: string,
    requirementId: string,
    dto: MaterialChangeDto,
  ): Promise<GuardianConsentRequirementView> {
    return this.runIdempotent(
      actorInput,
      tenantId,
      `guardian-consent.requirement.material-change:${requirementId}`,
      dto,
      async (actor) => {
        this.assertAdmin(actor);
        const current = this.requireRequirement(tenantId, requirementId);
        if (dto.expectedVersion !== current.version) {
          throw new BusinessRuleException(
            'The requirement has changed since it was read; reload and retry',
            ErrorCode.BIZ_GUARDIAN_CONSENT_STALE,
            { currentVersion: current.version },
          );
        }
        this.requireMaterial(dto.materialVersion, dto.materialHash);
        if (dto.materialVersion <= current.materialVersion) {
          throw new ValidationDomainException(
            'materialVersion must increase on a material change',
          );
        }
        const next: GuardianConsentRequirementRecord = {
          ...current,
          requiredScopes: dto.requiredScopes
            ? this.requireScopes(dto.requiredScopes)
            : current.requiredScopes,
          materialVersion: dto.materialVersion,
          materialHash: dto.materialHash,
          version: current.version + 1,
          updatedAt: new Date().toISOString(),
        };
        this.repository.putRequirement(next);
        await this.notifyReconsent(actor, next);
        return this.requirementView(next);
      },
    );
  }

  // ── Relationships ─────────────────────────────────────────────────────────

  async recordRelationship(
    actorInput: GuardianConsentActor | undefined,
    tenantId: string,
    dto: RecordRelationshipDto,
  ): Promise<GuardianRelationshipView> {
    return this.runIdempotent(
      actorInput,
      tenantId,
      'guardian-consent.relationship.record',
      dto,
      (actor) => {
        this.assertAdmin(actor);
        const participantId = this.requireId(
          dto.participantId,
          'participantId',
        );
        const guardianId = this.requireId(dto.guardianId, 'guardianId');
        if (guardianId === participantId) {
          throw new BusinessRuleException(
            'A participant cannot be their own guardian',
            ErrorCode.BIZ_GUARDIAN_SELF_CONSENT_DENIED,
          );
        }
        if (!REF_PATTERN.test(dto.verifiedRelationshipRef ?? '')) {
          throw new ValidationDomainException(
            'verifiedRelationshipRef must be an opaque provider reference',
          );
        }
        if (
          this.repository.findRelationshipByRef(
            tenantId,
            dto.verifiedRelationshipRef,
          )
        ) {
          throw new ResourceConflictException(
            'This verified relationship reference is already recorded',
            ErrorCode.RES_ALREADY_EXISTS,
          );
        }
        if (
          !Object.values(GuardianRelationshipKind).includes(dto.relationship) ||
          !Object.values(RelationshipVerificationStatus).includes(
            dto.verificationStatus,
          )
        ) {
          throw new ValidationDomainException(
            'relationship and verificationStatus must be known values',
          );
        }
        let verificationExpiresAt: string | null = null;
        if (dto.verificationExpiresAt) {
          const parsed = Date.parse(dto.verificationExpiresAt);
          if (Number.isNaN(parsed)) {
            throw new ValidationDomainException(
              'verificationExpiresAt must be a valid date',
            );
          }
          verificationExpiresAt = new Date(parsed).toISOString();
        }
        const now = new Date().toISOString();
        const record: GuardianRelationshipRecord = {
          id: this.repository.newId(),
          tenantId,
          participantId,
          guardianId,
          relationship: dto.relationship,
          verifiedRelationshipRef: dto.verifiedRelationshipRef,
          verificationStatus: dto.verificationStatus,
          verifiedAt:
            dto.verificationStatus === RelationshipVerificationStatus.VERIFIED
              ? now
              : null,
          verificationExpiresAt,
          recordedBy: actor.actorId,
          createdAt: now,
          updatedAt: now,
        };
        this.repository.putRelationship(record);
        return this.relationshipView(record, true);
      },
    );
  }

  getRelationship(
    actorInput: GuardianConsentActor | undefined,
    tenantId: string,
    relationshipId: string,
  ): GuardianRelationshipView {
    const actor = this.assertActor(actorInput, tenantId);
    const record = this.requireRelationship(tenantId, relationshipId);
    const privileged =
      this.isAdmin(actor) || actor.actorId === record.guardianId;
    if (!privileged && actor.actorId !== record.participantId) {
      throw new ForbiddenDomainException(
        'Guardian consent access denied',
        ErrorCode.AUTH_INSUFFICIENT_PERMISSIONS,
      );
    }
    return this.relationshipView(record, privileged);
  }

  // ── Consent decisions ─────────────────────────────────────────────────────

  async grantConsent(
    actorInput: GuardianConsentActor | undefined,
    tenantId: string,
    dto: GrantConsentDto,
  ): Promise<CapstoneGuardianConsentView> {
    return this.runIdempotent(
      actorInput,
      tenantId,
      'guardian-consent.grant',
      dto,
      (actor) => {
        const projectId = this.requireId(dto.projectId, 'projectId');
        const participantId = this.requireId(
          dto.participantId,
          'participantId',
        );
        const scopes = this.requireScopes(dto.scopes);
        const requirement = this.repository.findRequirement(
          tenantId,
          projectId,
          participantId,
        );
        if (!requirement) {
          throw new ResourceNotFoundException(
            'No guardian consent requirement for this participant and project',
            ErrorCode.RES_GUARDIAN_CONSENT_REQUIREMENT_NOT_FOUND,
          );
        }
        const relationship = this.requireRelationship(
          tenantId,
          dto.relationshipId,
        );
        if (relationship.participantId !== participantId) {
          throw new ForbiddenDomainException(
            'Guardian consent access denied',
            ErrorCode.AUTH_INSUFFICIENT_PERMISSIONS,
          );
        }
        this.assertGuardianActor(actor, relationship, participantId);
        this.assertRelationshipVerified(relationship);
        if (
          dto.materialVersion !== requirement.materialVersion ||
          dto.materialHash !== requirement.materialHash
        ) {
          throw new BusinessRuleException(
            'Consent must target the current material terms; re-consent is required',
            ErrorCode.BIZ_GUARDIAN_CONSENT_STALE,
            { currentMaterialVersion: requirement.materialVersion },
          );
        }
        const unrequired = scopes.filter(
          (s) => !requirement.requiredScopes.includes(s),
        );
        if (unrequired.length > 0) {
          throw new ValidationDomainException(
            'scopes must be a subset of the required scopes',
          );
        }
        const expiresAt = this.requireFutureDate(dto.expiresAt, 'expiresAt');
        if (Date.parse(expiresAt) - Date.now() > MAX_CONSENT_TTL_MS) {
          throw new ValidationDomainException(
            'expiresAt must be at most 366 days ahead',
          );
        }

        const existing = this.repository
          .listConsents(tenantId, projectId, participantId)
          .filter(
            (c) =>
              this.effectiveStatus(c) === CapstoneGuardianConsentStatus.GRANTED,
          );
        const identical = existing.find(
          (c) =>
            c.guardianId === relationship.guardianId &&
            c.materialVersion === dto.materialVersion &&
            c.expiresAt === expiresAt &&
            c.scopes.length === scopes.length &&
            scopes.every((s) => c.scopes.includes(s)),
        );
        if (identical) {
          return this.consentView(identical, false);
        }

        const record: CapstoneGuardianConsentRecord = {
          id: this.repository.newId(),
          tenantId,
          projectId,
          participantId,
          guardianId: relationship.guardianId,
          relationshipId: relationship.id,
          scopes,
          materialVersion: dto.materialVersion,
          materialHash: dto.materialHash,
          status: CapstoneGuardianConsentStatus.GRANTED,
          grantedAt: new Date().toISOString(),
          expiresAt,
          revokedAt: null,
          revocationReason: null,
          supersededBy: null,
          recordedBy: actor.actorId,
          version: 1,
        };
        this.repository.putConsent(record);
        // Supersede only prior grants this decision fully covers, so
        // partial grants from the same guardian accumulate scope by scope
        // instead of silently dropping earlier scopes.
        for (const prior of existing.filter(
          (c) =>
            c.guardianId === relationship.guardianId &&
            c.scopes.every((scope) => scopes.includes(scope)),
        )) {
          this.repository.putConsent({
            ...prior,
            status: CapstoneGuardianConsentStatus.SUPERSEDED,
            supersededBy: record.id,
            version: prior.version + 1,
          });
        }
        return this.consentView(record, true);
      },
    );
  }

  async revokeConsent(
    actorInput: GuardianConsentActor | undefined,
    tenantId: string,
    consentId: string,
    dto: RevokeConsentDto,
  ): Promise<CapstoneGuardianConsentView> {
    return this.runIdempotent(
      actorInput,
      tenantId,
      `guardian-consent.revoke:${consentId}`,
      dto,
      (actor) => {
        const current = this.requireConsent(tenantId, consentId);
        const relationship = this.requireRelationship(
          tenantId,
          current.relationshipId,
        );
        this.assertGuardianActor(actor, relationship, current.participantId);
        if (
          dto.expectedVersion !== undefined &&
          dto.expectedVersion !== current.version
        ) {
          throw new BusinessRuleException(
            'The consent has changed since it was read; reload and retry',
            ErrorCode.BIZ_GUARDIAN_CONSENT_STALE,
            { currentVersion: current.version },
          );
        }
        if (!Object.values(ConsentRevocationReason).includes(dto.reason)) {
          throw new ValidationDomainException(
            'reason must be a known revocation reason code',
          );
        }
        if (current.status === CapstoneGuardianConsentStatus.REVOKED) {
          return this.consentView(current, false);
        }
        if (
          this.effectiveStatus(current) !==
          CapstoneGuardianConsentStatus.GRANTED
        ) {
          throw new BusinessRuleException(
            `Cannot revoke a consent in state ${this.effectiveStatus(current)}`,
            ErrorCode.BIZ_GUARDIAN_CONSENT_INVALID_TRANSITION,
            { from: this.effectiveStatus(current) },
          );
        }
        if (
          !ALLOWED_CONSENT_TRANSITIONS[current.status].includes(
            CapstoneGuardianConsentStatus.REVOKED,
          )
        ) {
          throw new BusinessRuleException(
            `Cannot revoke a consent in state ${current.status}`,
            ErrorCode.BIZ_GUARDIAN_CONSENT_INVALID_TRANSITION,
            { from: current.status },
          );
        }
        const next: CapstoneGuardianConsentRecord = {
          ...current,
          status: CapstoneGuardianConsentStatus.REVOKED,
          revokedAt: new Date().toISOString(),
          revocationReason: dto.reason,
          version: current.version + 1,
        };
        this.repository.putConsent(next);
        return this.consentView(next, false);
      },
    );
  }

  getConsent(
    actorInput: GuardianConsentActor | undefined,
    tenantId: string,
    consentId: string,
  ): CapstoneGuardianConsentView {
    const actor = this.assertActor(actorInput, tenantId);
    const record = this.requireConsent(tenantId, consentId);
    if (
      !this.isAdmin(actor) &&
      actor.actorId !== record.guardianId &&
      actor.actorId !== record.participantId
    ) {
      throw new ForbiddenDomainException(
        'Guardian consent access denied',
        ErrorCode.AUTH_INSUFFICIENT_PERMISSIONS,
      );
    }
    return this.consentView(record, false);
  }

  // ── Standing / enforcement ────────────────────────────────────────────────

  getStanding(
    actorInput: GuardianConsentActor | undefined,
    tenantId: string,
    projectId: string,
    participantId: string,
  ): GuardianConsentStandingView {
    const actor = this.assertActor(actorInput, tenantId);
    if (actor.actorId !== participantId && !this.isAdmin(actor)) {
      throw new ForbiddenDomainException(
        'Guardian consent access denied',
        ErrorCode.AUTH_INSUFFICIENT_PERMISSIONS,
      );
    }
    return this.computeStanding(tenantId, projectId, participantId);
  }

  /**
   * Enforcement hook for other capstone modules: resolves when no consent
   * is required or a live, current consent covers `scope`; throws a stable
   * BIZ_GUARDIAN_CONSENT_REQUIRED otherwise.
   */
  assertConsent(
    tenantId: string,
    projectId: string,
    participantId: string,
    scope: CapstoneConsentScope,
  ): void {
    const standing = this.computeStanding(tenantId, projectId, participantId);
    if (
      standing.standing === GuardianConsentStanding.NOT_REQUIRED ||
      !standing.requiredScopes.includes(scope) ||
      standing.grantedScopes.includes(scope)
    ) {
      return;
    }
    throw new BusinessRuleException(
      'Guardian consent is required before this participant may proceed',
      ErrorCode.BIZ_GUARDIAN_CONSENT_REQUIRED,
      { standing: standing.standing, missingScopes: standing.missingScopes },
    );
  }

  getAudit(actorInput: GuardianConsentActor | undefined, tenantId: string) {
    const actor = this.assertActor(actorInput, tenantId);
    this.assertAdmin(actor);
    return this.audit.snapshot(tenantId);
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  private computeStanding(
    tenantId: string,
    projectId: string,
    participantId: string,
  ): GuardianConsentStandingView {
    // Normalise before lookup: padded identifiers must not miss the
    // requirement record and read as not_required.
    tenantId = this.requireId(tenantId, 'tenantId');
    projectId = this.requireId(projectId, 'projectId');
    participantId = this.requireId(participantId, 'participantId');
    const requirement = this.repository.findRequirement(
      tenantId,
      projectId,
      participantId,
    );
    if (!requirement) {
      return {
        projectId,
        participantId,
        standing: GuardianConsentStanding.NOT_REQUIRED,
        requiredScopes: [],
        grantedScopes: [],
        missingScopes: [],
        materialVersion: null,
        consentId: null,
        expiresAt: null,
        compliant: true,
      };
    }
    const consents = this.repository.listConsents(
      tenantId,
      projectId,
      participantId,
    );
    const live = consents.filter((c) => {
      if (
        this.effectiveStatus(c) !== CapstoneGuardianConsentStatus.GRANTED ||
        c.materialVersion !== requirement.materialVersion ||
        c.materialHash !== requirement.materialHash
      ) {
        return false;
      }
      // A grant stops being compliant once the guardian relationship
      // verification lapses, even if the consent itself has not expired.
      const relationship = this.repository.getRelationship(
        tenantId,
        c.relationshipId,
      );
      return (
        relationship !== undefined && this.isRelationshipVerified(relationship)
      );
    });
    const grantedScopes = [...new Set(live.flatMap((c) => c.scopes))].filter(
      (s) => requirement.requiredScopes.includes(s),
    );
    const missingScopes = requirement.requiredScopes.filter(
      (s) => !grantedScopes.includes(s),
    );
    const latest = consents[consents.length - 1];
    let standing: GuardianConsentStanding;
    if (missingScopes.length === 0) {
      standing = GuardianConsentStanding.CURRENT;
    } else if (grantedScopes.length > 0) {
      standing = GuardianConsentStanding.PARTIAL;
    } else if (!latest) {
      standing = GuardianConsentStanding.MISSING;
    } else if (
      latest.status === CapstoneGuardianConsentStatus.GRANTED &&
      (latest.materialVersion !== requirement.materialVersion ||
        latest.materialHash !== requirement.materialHash) &&
      Date.parse(latest.expiresAt) > Date.now()
    ) {
      standing = GuardianConsentStanding.RECONSENT_REQUIRED;
    } else if (latest.status === CapstoneGuardianConsentStatus.REVOKED) {
      standing = GuardianConsentStanding.REVOKED;
    } else {
      standing = GuardianConsentStanding.EXPIRED;
    }
    const current = live[live.length - 1];
    return {
      projectId,
      participantId,
      standing,
      requiredScopes: [...requirement.requiredScopes],
      grantedScopes,
      missingScopes,
      materialVersion: requirement.materialVersion,
      consentId: current?.id ?? latest?.id ?? null,
      expiresAt: current?.expiresAt ?? latest?.expiresAt ?? null,
      compliant: standing === GuardianConsentStanding.CURRENT,
    };
  }

  /** Granted consents past expiry read as expired without a background job. */
  private effectiveStatus(
    record: CapstoneGuardianConsentRecord,
  ): CapstoneGuardianConsentStatus {
    if (
      record.status === CapstoneGuardianConsentStatus.GRANTED &&
      Date.parse(record.expiresAt) <= Date.now()
    ) {
      return CapstoneGuardianConsentStatus.EXPIRED;
    }
    return record.status;
  }

  private assertGuardianActor(
    actor: GuardianConsentActor,
    relationship: GuardianRelationshipRecord,
    participantId: string,
  ): void {
    if (actor.actorId === participantId) {
      throw new BusinessRuleException(
        'A participant cannot act as their own guardian',
        ErrorCode.BIZ_GUARDIAN_SELF_CONSENT_DENIED,
      );
    }
    if (actor.actorId !== relationship.guardianId && !this.isAdmin(actor)) {
      throw new ForbiddenDomainException(
        'Guardian consent access denied',
        ErrorCode.AUTH_INSUFFICIENT_PERMISSIONS,
      );
    }
  }

  private isRelationshipVerified(
    relationship: GuardianRelationshipRecord,
  ): boolean {
    const expired =
      relationship.verificationExpiresAt !== null &&
      Date.parse(relationship.verificationExpiresAt) <= Date.now();
    return (
      relationship.verificationStatus ===
        RelationshipVerificationStatus.VERIFIED && !expired
    );
  }

  private assertRelationshipVerified(
    relationship: GuardianRelationshipRecord,
  ): void {
    if (!this.isRelationshipVerified(relationship)) {
      throw new BusinessRuleException(
        'The guardian relationship is not verified',
        ErrorCode.BIZ_GUARDIAN_RELATIONSHIP_UNVERIFIED,
        { verificationStatus: relationship.verificationStatus },
      );
    }
  }

  private async notifyReconsent(
    actor: GuardianConsentActor,
    requirement: GuardianConsentRequirementRecord,
  ): Promise<void> {
    if (!this.notifier) return;
    try {
      await this.notifier.reconsentRequired({
        tenantId: requirement.tenantId,
        projectId: requirement.projectId,
        participantId: requirement.participantId,
        materialVersion: requirement.materialVersion,
      });
    } catch {
      // Dependency failure must not undo the material change.
      this.audit.record({
        action: 'guardian-consent.notify',
        tenantId: requirement.tenantId,
        actorId: actor.actorId,
        actorRoles: actor.roles,
        resourceType: 'guardian-consent-requirement',
        resourceId: requirement.id,
        outcome: 'failed',
        fingerprint: '',
        requestHash: '',
      });
    }
  }

  private requireRequirement(
    tenantId: string,
    id: string,
  ): GuardianConsentRequirementRecord {
    const record = this.repository.getRequirement(tenantId, id);
    if (!record) {
      throw new ResourceNotFoundException(
        'Guardian consent requirement not found',
        ErrorCode.RES_GUARDIAN_CONSENT_REQUIREMENT_NOT_FOUND,
      );
    }
    return record;
  }

  private requireRelationship(
    tenantId: string,
    id: string,
  ): GuardianRelationshipRecord {
    const record = this.repository.getRelationship(tenantId, id);
    if (!record) {
      throw new ResourceNotFoundException(
        'Guardian relationship not found',
        ErrorCode.RES_GUARDIAN_RELATIONSHIP_NOT_FOUND,
      );
    }
    return record;
  }

  private requireConsent(
    tenantId: string,
    id: string,
  ): CapstoneGuardianConsentRecord {
    const record = this.repository.getConsent(tenantId, id);
    if (!record) {
      throw new ResourceNotFoundException(
        'Guardian consent not found',
        ErrorCode.RES_GUARDIAN_CONSENT_NOT_FOUND,
      );
    }
    return record;
  }

  private requireId(value: string | undefined, field: string): string {
    const trimmed = value?.trim();
    if (!trimmed || trimmed.length > 128) {
      throw new ValidationDomainException(`${field} is required`);
    }
    return trimmed;
  }

  private requireScopes(
    scopes: CapstoneConsentScope[] | undefined,
  ): CapstoneConsentScope[] {
    const unique = [...new Set(scopes ?? [])];
    const allowed = Object.values(CapstoneConsentScope);
    if (unique.length === 0 || unique.some((s) => !allowed.includes(s))) {
      throw new ValidationDomainException(
        'scopes must be a non-empty list of known consent scopes',
      );
    }
    return unique;
  }

  private requireMaterial(version: number, materialHash: string): void {
    if (!Number.isInteger(version) || version < 1) {
      throw new ValidationDomainException(
        'materialVersion must be a positive integer',
      );
    }
    if (!HASH_PATTERN.test(materialHash ?? '')) {
      throw new ValidationDomainException(
        'materialHash must be a SHA-256 hex digest',
      );
    }
  }

  private requireFutureDate(value: string, field: string): string {
    const parsed = Date.parse(value ?? '');
    if (Number.isNaN(parsed) || parsed <= Date.now()) {
      throw new ValidationDomainException(`${field} must be in the future`);
    }
    return new Date(parsed).toISOString();
  }

  private assertActor(
    actor: GuardianConsentActor | undefined,
    tenantId: string,
  ): GuardianConsentActor {
    if (
      !actor?.actorId?.trim() ||
      !actor.tenantId?.trim() ||
      !actor.roles?.length ||
      !tenantId?.trim() ||
      actor.tenantId !== tenantId
    ) {
      throw new ForbiddenDomainException(
        'Guardian consent access denied',
        ErrorCode.AUTH_INSUFFICIENT_PERMISSIONS,
      );
    }
    return actor;
  }

  private isAdmin(actor: GuardianConsentActor): boolean {
    return actor.roles.some((r) =>
      (GUARDIAN_CONSENT_ADMIN_ROLES as readonly string[]).includes(r),
    );
  }

  private assertAdmin(actor: GuardianConsentActor): void {
    if (!this.isAdmin(actor)) {
      throw new ForbiddenDomainException(
        'Guardian consent access denied',
        ErrorCode.AUTH_INSUFFICIENT_PERMISSIONS,
      );
    }
  }

  /**
   * Idempotent, serialised mutation. Same key + payload replays the stored
   * response; same key + different payload → 409. Mutations in a tenant run
   * one at a time, so concurrent retries cannot duplicate decisions.
   */
  private async runIdempotent<T>(
    actorInput: GuardianConsentActor | undefined,
    tenantId: string,
    operation: string,
    payload: GuardianMutationDto,
    work: (actor: GuardianConsentActor) => T | Promise<T>,
  ): Promise<T> {
    const actor = this.assertActor(actorInput, tenantId);
    if (!payload?.idempotencyKey?.trim()) {
      throw new ValidationDomainException('idempotencyKey is required');
    }
    const requestHash = hash(
      `${tenantId}|${actor.actorId}|${operation}|${payload.idempotencyKey}`,
    );
    const fingerprint = hash(stableStringify(payload));
    const release = await this.acquire(tenantId);
    try {
      const cached = this.idempotency.get(requestHash);
      if (cached) {
        if (cached.fingerprint !== fingerprint) {
          throw new ResourceConflictException(
            'Idempotency key reused with a different payload',
            ErrorCode.BIZ_IDEMPOTENCY_KEY_REUSED,
          );
        }
        return clone(cached.response) as T;
      }
      let response: T;
      try {
        response = await work(actor);
      } catch (error) {
        this.audit.record({
          action: operation,
          tenantId,
          actorId: actor.actorId,
          actorRoles: actor.roles,
          resourceType: 'guardian-consent',
          resourceId: '',
          outcome:
            error instanceof ForbiddenDomainException ? 'denied' : 'failed',
          fingerprint,
          requestHash,
        });
        throw error;
      }
      this.idempotency.set(requestHash, {
        fingerprint,
        response: clone(response),
      });
      this.audit.record({
        action: operation,
        tenantId,
        actorId: actor.actorId,
        actorRoles: actor.roles,
        resourceType: 'guardian-consent',
        resourceId:
          response && typeof response === 'object' && 'id' in response
            ? String((response as { id: unknown }).id)
            : '',
        fingerprint,
        requestHash,
      });
      return response;
    } finally {
      release();
    }
  }

  private async acquire(key: string): Promise<() => void> {
    const previous = this.tenantLocks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => gate);
    this.tenantLocks.set(key, tail);
    await previous;
    return () => {
      release();
      if (this.tenantLocks.get(key) === tail) this.tenantLocks.delete(key);
    };
  }

  private requirementView(
    r: GuardianConsentRequirementRecord,
  ): GuardianConsentRequirementView {
    return {
      id: r.id,
      projectId: r.projectId,
      participantId: r.participantId,
      basis: r.basis,
      requiredScopes: [...r.requiredScopes],
      materialVersion: r.materialVersion,
      materialHash: r.materialHash,
      version: r.version,
      updatedAt: r.updatedAt,
    };
  }

  private relationshipView(
    r: GuardianRelationshipRecord,
    includeRef: boolean,
  ): GuardianRelationshipView {
    return {
      id: r.id,
      participantId: r.participantId,
      guardianId: r.guardianId,
      relationship: r.relationship,
      verificationStatus: r.verificationStatus,
      verificationExpiresAt: r.verificationExpiresAt,
      ...(includeRef
        ? { verifiedRelationshipRef: r.verifiedRelationshipRef }
        : {}),
    };
  }

  private consentView(
    c: CapstoneGuardianConsentRecord,
    created: boolean,
  ): CapstoneGuardianConsentView {
    return {
      id: c.id,
      projectId: c.projectId,
      participantId: c.participantId,
      guardianId: c.guardianId,
      scopes: [...c.scopes],
      materialVersion: c.materialVersion,
      status: this.effectiveStatus(c),
      grantedAt: c.grantedAt,
      expiresAt: c.expiresAt,
      revokedAt: c.revokedAt,
      revocationReason: c.revocationReason,
      version: c.version,
      created,
    };
  }
}
