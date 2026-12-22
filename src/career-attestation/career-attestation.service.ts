import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectModel } from '@nestjs/mongoose';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Model, Types } from 'mongoose';
import {
  EmployerProfile,
  EmployerProfileStatus,
  type EmployerProfileDocument,
} from '../career-employer/schemas/employer-profile.schema';
import {
  authorizeCareerAction,
  mapPlatformRoleToCareerRole,
  type CareerPermission,
} from '../career/access/career-access';
import {
  ProfessionalReference,
  ProfessionalReferencePurposeType,
  ProfessionalReferenceStatus,
  type ProfessionalReferenceDocument,
} from '../career/schemas/professional-reference.schema';
import { CareerReferenceCryptoService } from '../career/services/career-reference-crypto.service';
import { AuditAction } from '../common/audit/audit-action.enum';
import {
  systemAuditContext,
  type AuditContext,
} from '../common/audit/audit-context';
import { AuditService } from '../common/audit/audit.service';
import { OrganizationRole } from '../common/enums/organization-role.enum';
import {
  BusinessRuleException,
  ForbiddenDomainException,
  ResourceConflictException,
  ResourceNotFoundException,
  ValidationDomainException,
} from '../common/errors/domain.exception';
import { ErrorCode } from '../common/errors/error-codes.enum';
import {
  OrganizationMember,
  type OrganizationMemberDocument,
} from '../organization-member/schemas/organization-member.schema';
import { CareerAttestationCryptoService } from './career-attestation-crypto.service';
import {
  ATTESTATION_CONSENT_VERSION,
  attestationSourcesOf,
  AttestationActorType,
  AttestationReasonCode,
  AttestationReuse,
  AttestationStatus,
  DAY_MS,
  SIGNING_TTL_MS,
  STATEMENT_RETENTION_DAYS,
} from './career-attestation.domain';
import type {
  AttestationStatusDto,
  AttestationVerificationDto,
  AttestationViewDto,
  ModerateAttestationDto,
  PrepareAttestationDto,
  PreparedAttestationDto,
  RevokeByRefereeDto,
  SignAttestationDto,
  SignedAttestationDto,
  VerifyAttestationDto,
} from './career-attestation.dto';
import {
  CareerAttestation,
  type CareerAttestationDocument,
} from './career-attestation.schema';

export const ATTESTATION_STATUS_EVENT = 'career.attestation.status_changed';
const TARGET = 'career_reference_attestation';
const MAX_CAS_ATTEMPTS = 5;
const JOB_BATCH = 100;
const CANCELLED_SWEEP_MS = 7 * DAY_MS;
const PRIVATE_FIELDS =
  '+encryptedStatements +contentFingerprint +refereeFingerprint';
const S = AttestationStatus;
const R = AttestationReasonCode;

interface TransitionInput {
  to: AttestationStatus;
  from?: AttestationStatus[];
  actorType: AttestationActorType;
  reasonCode: AttestationReasonCode | null;
  context: AuditContext;
  set?: Record<string, unknown>;
}

@Injectable()
export class CareerAttestationService {
  private readonly logger = new Logger(CareerAttestationService.name);

  constructor(
    @InjectModel(CareerAttestation.name)
    private readonly attestations: Model<CareerAttestationDocument>,
    @InjectModel(ProfessionalReference.name)
    private readonly references: Model<ProfessionalReferenceDocument>,
    @InjectModel(EmployerProfile.name)
    private readonly employers: Model<EmployerProfileDocument>,
    @InjectModel(OrganizationMember.name)
    private readonly members: Model<OrganizationMemberDocument>,
    private readonly referenceCrypto: CareerReferenceCryptoService,
    private readonly crypto: CareerAttestationCryptoService,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
  ) {}

  // ── Referee (signed intents, no account needed) ───────────────────────────

  /**
   * Capture a draft for an accepted request. Repeating the same content
   * returns the same version; different content creates the next version and
   * thereby invalidates any signing intent for the previous one.
   */
  async prepare(dto: PrepareAttestationDto): Promise<PreparedAttestationDto> {
    const intent = this.referenceCrypto.verifyIntent(dto.intent);
    if (!intent) throw notFound();
    const reference = await this.references
      .findOne({
        _id: intent.referenceId,
        recipientFingerprint: intent.refereeIdentity,
        status: ProfessionalReferenceStatus.ACCEPTED,
        expiresAt: { $gt: new Date() },
      })
      .exec();
    if (!reference) throw notFound();

    const { content, statements } = this.normalize(dto, reference);
    const issuerRef = this.crypto.mac('issuer-ref:v1', intent.refereeIdentity);
    const subjectRef = this.crypto.mac('subject-ref:v1', reference.candidateId);
    const contentFingerprint = this.crypto.mac('content-fingerprint:v1', {
      content,
      statements,
    });

    for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt++) {
      const existing = await this.attestations
        .findOne({ referenceId: reference.id })
        .select(PRIVATE_FIELDS)
        .exec();
      if (existing && existing.status !== S.DRAFT) {
        throw invalidState(existing.status, 'prepared again');
      }
      if (existing?.contentFingerprint === contentFingerprint) {
        return this.prepared(existing, reference.expiresAt);
      }

      const _id = existing?._id ?? new Types.ObjectId();
      const id = _id.toString();
      const version = (existing?.version ?? 0) + 1;
      const claims = content.claims.map((claim) => ({
        ...claim,
        statementDigest: statements[claim.claim]
          ? this.crypto.mac('statement:v1', {
              id,
              version,
              claim: claim.claim,
              statement: statements[claim.claim],
            })
          : null,
      }));
      const purposeDigest = this.crypto.mac('purpose:v1', {
        id,
        purpose: reference.disclosurePurpose,
      });
      const body = {
        ...content,
        claims,
        issuerRef,
        subjectRef,
        purposeType: reference.purposeType,
        purposeDigest,
        employerOrganizationId: reference.employerOrganizationId,
        opportunityId: reference.opportunityId,
        version,
      };
      const values = {
        ...body,
        contentFingerprint,
        digest: this.crypto.digest(this.signedContent({ id, ...body })),
        encryptedStatements: Object.keys(statements).length
          ? this.crypto.encryptStatements(statements, id, version)
          : null,
        draftExpiresAt: reference.expiresAt,
      };

      let saved: CareerAttestationDocument | null;
      if (existing) {
        saved = await this.attestations
          .findOneAndUpdate(
            { _id, status: S.DRAFT, version: existing.version },
            { $set: values },
            { returnDocument: 'after' },
          )
          .exec();
      } else {
        try {
          saved = await this.attestations.create({
            ...values,
            _id,
            referenceId: reference.id,
            candidateId: reference.candidateId,
            refereeFingerprint: intent.refereeIdentity,
            status: S.DRAFT,
            history: [
              {
                revision: 1,
                from: null,
                to: S.DRAFT,
                actorType: 'referee',
                reasonCode: null,
                at: new Date(),
              },
            ],
          });
        } catch (error) {
          if (!isDuplicateKey(error)) throw error;
          saved = null;
        }
      }
      if (!saved) continue; // lost a race: re-read and decide again

      await this.audit.record({
        action: AuditAction.CAREER_ATTESTATION_PREPARED,
        context: refereeContext(),
        target: { type: TARGET, id },
        after: { status: S.DRAFT, version, claimCount: claims.length },
      });
      return this.prepared(saved, reference.expiresAt);
    }
    throw staleVersion();
  }

  /** Sign the exact version the referee reviewed. Safe to retry. */
  async sign(dto: SignAttestationDto): Promise<SignedAttestationDto> {
    const intent = this.crypto.verifyIntent(
      'signing-intent:v1',
      dto.signingIntent,
    );
    if (!intent) throw notFound();
    const doc = await this.attestations.findById(intent.id).exec();
    if (!doc || doc.issuerRef !== intent.iss) throw notFound();
    if (
      intent.ver !== doc.version ||
      intent.digest !== doc.digest ||
      dto.digest !== doc.digest
    ) {
      throw staleVersion();
    }
    if (doc.issuedAt) {
      if (doc.status !== S.ACTIVE) throw invalidState(doc.status, 'signed');
      return this.signed(doc); // retry of a completed signature
    }
    if (!(await this.requestStillAccepted(doc.referenceId))) throw notFound();

    const issuedAt = new Date();
    const expiresAt = new Date(issuedAt.getTime() + doc.validForDays * DAY_MS);
    const updated = await this.transition(doc, {
      to: S.ACTIVE,
      from: [S.DRAFT],
      actorType: 'referee',
      reasonCode: null,
      context: refereeContext(),
      set: {
        issuedAt,
        expiresAt,
        consentVersion: ATTESTATION_CONSENT_VERSION,
        seal: this.seal(doc, issuedAt, expiresAt),
        // The candidate consented to this employer in the original request.
        shares: doc.employerOrganizationId
          ? [
              {
                organizationId: doc.employerOrganizationId,
                sharedAt: issuedAt,
                removedAt: null,
              },
            ]
          : [],
      },
    });
    // The request may have been cancelled while we were signing.
    if (!(await this.requestStillAccepted(doc.referenceId))) {
      await this.transition(updated, {
        to: S.REVOKED,
        actorType: 'system',
        reasonCode: R.REQUEST_CANCELLED,
        context: systemAuditContext(),
      });
      throw notFound();
    }
    return this.signed(updated);
  }

  async revokeByReferee(
    dto: RevokeByRefereeDto,
  ): Promise<AttestationStatusDto> {
    const intent = this.crypto.verifyIntent(
      'management-intent:v1',
      dto.managementIntent,
    );
    if (!intent) throw notFound();
    const doc = await this.attestations.findById(intent.id).exec();
    if (!doc || doc.issuerRef !== intent.iss || doc.version !== intent.ver) {
      throw notFound();
    }
    const updated = await this.transition(doc, {
      to: S.REVOKED,
      actorType: 'referee',
      reasonCode: dto.reasonCode,
      context: refereeContext(),
    });
    return toStatus(updated);
  }

  /** Validity only: no claims, parties, purpose, or reasons. */
  async verify(dto: VerifyAttestationDto): Promise<AttestationVerificationDto> {
    const doc = await this.attestations
      .findOne({ _id: dto.attestationId, digest: dto.digest })
      .exec();
    if (!doc?.issuedAt || !doc.expiresAt) throw notFound();
    return {
      valid: await this.isUsable(doc),
      status: effectiveStatus(doc),
      version: doc.version,
      issuedAt: doc.issuedAt,
      expiresAt: doc.expiresAt,
      revokedAt: doc.revokedAt,
    };
  }

  // ── Candidate ─────────────────────────────────────────────────────────────

  async listMine(actor: AuditContext): Promise<AttestationViewDto[]> {
    this.authorize(actor, 'reference:request', actor.actorId);
    const docs = await this.attestations
      .find({ candidateId: actor.actorId, issuedAt: { $ne: null } })
      .sort({ issuedAt: -1 })
      .limit(200)
      .exec();
    return docs.map((doc) => this.candidateView(doc));
  }

  async getMine(id: string, actor: AuditContext): Promise<AttestationViewDto> {
    const doc = await this.findMine(id, actor, PRIVATE_FIELDS);
    return this.candidateView(
      doc,
      doc.candidateMayReadStatements ? this.statements(doc) : undefined,
    );
  }

  async withdraw(
    id: string,
    actor: AuditContext,
  ): Promise<AttestationStatusDto> {
    const doc = await this.findMine(id, actor);
    const updated = await this.transition(doc, {
      to: S.REVOKED,
      actorType: 'candidate',
      reasonCode: R.CANDIDATE_WITHDREW,
      context: actor,
    });
    return toStatus(updated);
  }

  async share(
    id: string,
    organizationId: string,
    actor: AuditContext,
  ): Promise<AttestationViewDto> {
    const doc = await this.findMine(id, actor);
    if (!(await this.isUsable(doc))) {
      throw invalidState(effectiveStatus(doc), 'shared');
    }
    if (isSharedWith(doc, organizationId)) return this.candidateView(doc);
    if (
      doc.reuse === AttestationReuse.SINGLE_OPPORTUNITY &&
      organizationId !== doc.employerOrganizationId
    ) {
      throw reuseDenied('The referee limited this attestation to one employer');
    }
    if (!(await this.isActiveEmployer(organizationId))) {
      throw new ResourceNotFoundException('Employer not found');
    }

    const now = new Date();
    const updated =
      // Re-sharing with an employer already counted does not use a new slot.
      (await this.attestations
        .findOneAndUpdate(
          {
            _id: id,
            status: S.ACTIVE,
            shares: { $elemMatch: { organizationId } },
          },
          { $set: { 'shares.$.removedAt': null, 'shares.$.sharedAt': now } },
          { returnDocument: 'after' },
        )
        .exec()) ??
      (await this.attestations
        .findOneAndUpdate(
          {
            _id: id,
            status: S.ACTIVE,
            'shares.organizationId': { $ne: organizationId },
            [`shares.${doc.maxEmployers - 1}`]: { $exists: false },
          },
          { $push: { shares: { organizationId, sharedAt: now } } },
          { returnDocument: 'after' },
        )
        .exec());
    if (!updated) {
      const current = await this.findMine(id, actor);
      if (isSharedWith(current, organizationId)) {
        return this.candidateView(current);
      }
      throw reuseDenied('The referee-defined employer limit has been reached');
    }
    await this.audit.record({
      action: AuditAction.CAREER_ATTESTATION_SHARED,
      context: actor,
      target: { type: TARGET, id },
      after: { organizationId },
    });
    return this.candidateView(updated);
  }

  async unshare(
    id: string,
    organizationId: string,
    actor: AuditContext,
  ): Promise<AttestationViewDto> {
    await this.findMine(id, actor);
    const updated = await this.attestations
      .findOneAndUpdate(
        {
          _id: id,
          shares: { $elemMatch: { organizationId, removedAt: null } },
        },
        { $set: { 'shares.$.removedAt': new Date() } },
        { returnDocument: 'after' },
      )
      .exec();
    if (!updated) return this.candidateView(await this.findMine(id, actor));
    await this.audit.record({
      action: AuditAction.CAREER_ATTESTATION_UNSHARED,
      context: actor,
      target: { type: TARGET, id },
      after: { organizationId },
    });
    return this.candidateView(updated);
  }

  // ── Employer ──────────────────────────────────────────────────────────────

  /** Every denial looks the same, so ids cannot be probed across tenants. */
  async readForEmployer(
    organizationId: string,
    id: string,
    actor: AuditContext,
  ): Promise<AttestationViewDto> {
    const member = await this.members
      .exists({
        organizationId,
        userId: actor.actorId,
        deletedAt: null,
        role: { $in: [OrganizationRole.OWNER, OrganizationRole.ADMIN] },
      })
      .exec();
    if (!member) throw denied();
    const doc = await this.attestations
      .findById(id)
      .select(PRIVATE_FIELDS)
      .exec();
    if (
      !doc ||
      !isSharedWith(doc, organizationId) ||
      !(await this.isUsable(doc)) ||
      !(await this.isActiveEmployer(organizationId))
    ) {
      throw notFound();
    }
    await this.audit.record({
      action: AuditAction.CAREER_ATTESTATION_READ,
      context: actor,
      target: { type: TARGET, id },
      after: { organizationId, version: doc.version },
    });
    return {
      ...this.view(doc, this.statements(doc)),
      candidateId: doc.candidateId,
    };
  }

  // ── Moderation ────────────────────────────────────────────────────────────

  async readForModeration(
    id: string,
    actor: AuditContext,
  ): Promise<AttestationViewDto> {
    this.authorize(actor, 'moderation:act');
    const doc = await this.findIssued(id, PRIVATE_FIELDS);
    this.assertNotParty(doc, actor);
    await this.audit.record({
      action: AuditAction.CAREER_ATTESTATION_READ,
      context: actor,
      target: { type: TARGET, id },
      after: { version: doc.version, purpose: 'moderation' },
    });
    return {
      ...this.view(doc, this.statements(doc)),
      candidateId: doc.candidateId,
      history: toHistory(doc),
    };
  }

  async moderate(
    id: string,
    dto: ModerateAttestationDto,
    actor: AuditContext,
  ): Promise<AttestationStatusDto> {
    this.authorize(actor, 'moderation:act');
    const rule = {
      suspend: { to: S.SUSPENDED, reasons: [R.MODERATION_REVIEW] },
      restore: { to: S.ACTIVE, reasons: [R.MODERATION_CLEARED] },
      revoke: {
        to: S.REVOKED,
        reasons: [R.POLICY_VIOLATION, R.FRAUD_CONFIRMED],
      },
    }[dto.action];
    if (!rule.reasons.includes(dto.reasonCode)) {
      throw invalid(`reasonCode is not valid for ${dto.action}`);
    }
    const doc = await this.findIssued(id);
    this.assertNotParty(doc, actor);
    if (rule.to === S.ACTIVE && effectiveStatus(doc) === S.EXPIRED) {
      throw invalidState(S.EXPIRED, 'restored');
    }
    const updated = await this.transition(doc, {
      to: rule.to,
      ...(rule.to === S.ACTIVE ? { from: [S.SUSPENDED] } : {}),
      actorType: 'moderator',
      reasonCode: dto.reasonCode,
      context: actor,
    });
    return toStatus(updated);
  }

  // ── Jobs ──────────────────────────────────────────────────────────────────

  /** Every step is a compare-and-set, so replicas may run this concurrently. */
  @Cron(CronExpression.EVERY_10_MINUTES, {
    name: 'career-attestation-lifecycle',
  })
  async runLifecycleJobs(now = new Date()): Promise<{
    expired: number;
    abandoned: number;
    revoked: number;
    purged: number;
    published: number;
  }> {
    const expired = await this.sweep(
      { status: { $in: [S.ACTIVE, S.SUSPENDED] }, expiresAt: { $lte: now } },
      S.EXPIRED,
      null,
    );
    const abandoned = await this.sweep(
      { status: S.DRAFT, draftExpiresAt: { $lte: now } },
      S.ABANDONED,
      null,
    );
    const cancelled = await this.references
      .find({
        status: ProfessionalReferenceStatus.CANCELLED,
        updatedAt: { $gte: new Date(now.getTime() - CANCELLED_SWEEP_MS) },
      })
      .distinct('_id')
      .exec();
    const cancelledIds = cancelled.map(String);
    const revoked =
      (await this.sweep(
        {
          status: { $in: [S.ACTIVE, S.SUSPENDED] },
          referenceId: { $in: cancelledIds },
        },
        S.REVOKED,
        R.REQUEST_CANCELLED,
      )) +
      (await this.sweep(
        { status: S.DRAFT, referenceId: { $in: cancelledIds } },
        S.ABANDONED,
        R.REQUEST_CANCELLED,
      ));
    const purge = await this.attestations
      .updateMany(
        { purgeStatementsAt: { $lte: now } },
        { $set: { encryptedStatements: null, purgeStatementsAt: null } },
      )
      .exec();

    // Recover events lost to a crash or a failing listener.
    const pending = await this.attestations
      .find({ $expr: { $lt: ['$publishedRevision', '$revision'] } })
      .limit(JOB_BATCH)
      .exec();
    let published = 0;
    for (const doc of pending) if (await this.publish(doc)) published++;
    return {
      expired,
      abandoned,
      revoked,
      purged: purge.modifiedCount,
      published,
    };
  }

  private async sweep(
    filter: Record<string, unknown>,
    to: AttestationStatus,
    reasonCode: AttestationReasonCode | null,
  ): Promise<number> {
    const due = await this.attestations.find(filter).limit(JOB_BATCH).exec();
    let count = 0;
    for (const doc of due) {
      try {
        await this.transition(doc, {
          to,
          actorType: 'system',
          reasonCode,
          context: systemAuditContext(),
        });
        count++;
      } catch (error) {
        const code =
          error instanceof BusinessRuleException
            ? 'STATE_CHANGED'
            : 'SWEEP_FAILED';
        this.logger.warn(`Attestation sweep skipped id=${doc.id} code=${code}`);
      }
    }
    return count;
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  /**
   * The only way status changes. Already being in the target state is a
   * successful no-op, which is what makes retries safe.
   */
  private async transition(
    initial: CareerAttestationDocument,
    input: TransitionInput,
  ): Promise<CareerAttestationDocument> {
    const from = input.from ?? attestationSourcesOf(input.to);
    let doc: CareerAttestationDocument | null = initial;
    for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS && doc; attempt++) {
      if (doc.status === input.to) return doc;
      if (!from.includes(doc.status)) {
        throw invalidState(doc.status, `moved to ${input.to}`);
      }
      const now = new Date();
      const updated = await this.attestations
        .findOneAndUpdate(
          {
            _id: doc._id,
            status: doc.status,
            revision: doc.revision,
            version: initial.version,
          },
          {
            $set: {
              ...input.set,
              status: input.to,
              ...(input.to === S.REVOKED ? { revokedAt: now } : {}),
              ...(input.to === S.REVOKED || input.to === S.EXPIRED
                ? {
                    purgeStatementsAt: new Date(
                      now.getTime() + STATEMENT_RETENTION_DAYS * DAY_MS,
                    ),
                  }
                : {}),
              ...(input.to === S.ABANDONED
                ? { encryptedStatements: null }
                : {}),
            },
            $inc: { revision: 1 },
            $push: {
              history: {
                revision: doc.revision + 1,
                from: doc.status,
                to: input.to,
                actorType: input.actorType,
                reasonCode: input.reasonCode,
                at: now,
              },
            },
          },
          { returnDocument: 'after' },
        )
        .exec();
      if (updated) {
        await this.audit.record({
          action: AuditAction.CAREER_ATTESTATION_STATUS_CHANGED,
          context: input.context,
          target: { type: TARGET, id: updated.id },
          before: { status: doc.status },
          after: {
            status: updated.status,
            version: updated.version,
            revision: updated.revision,
          },
          reason: input.reasonCode,
        });
        await this.publish(updated);
        return updated;
      }
      doc = await this.attestations.findById(initial._id).exec();
      if (doc && doc.version !== initial.version) throw staleVersion();
    }
    throw staleVersion();
  }

  /**
   * Claims the revision before emitting so concurrent workers cannot both
   * publish it; a listener failure releases the claim for the job to retry.
   */
  private async publish(doc: CareerAttestationDocument): Promise<boolean> {
    const claim = await this.attestations
      .updateOne(
        { _id: doc._id, publishedRevision: { $lt: doc.revision } },
        { $set: { publishedRevision: doc.revision } },
      )
      .exec();
    if (claim.modifiedCount !== 1) return false;
    try {
      this.events.emit(ATTESTATION_STATUS_EVENT, {
        eventId: `${doc.id}:${doc.revision}`,
        attestationId: doc.id,
        status: doc.status,
        version: doc.version,
        revision: doc.revision,
      });
      return true;
    } catch {
      await this.attestations
        .updateOne(
          { _id: doc._id, publishedRevision: doc.revision },
          { $set: { publishedRevision: doc.revision - 1 } },
        )
        .exec();
      this.logger.warn(
        `Attestation event deferred id=${doc.id} code=PUBLISH_FAILED`,
      );
      return false;
    }
  }

  private normalize(
    dto: PrepareAttestationDto,
    reference: ProfessionalReferenceDocument,
  ) {
    const requested = new Set(reference.requestedClaims);
    const seen = new Set<string>();
    const statements: Record<string, string> = {};
    const claims = dto.claims.map(({ claim, assessment, statement }) => {
      if (!requested.has(claim) || seen.has(claim)) {
        throw invalid(
          'Each claim must be one the candidate requested, used once',
        );
      }
      seen.add(claim);
      const text = statement?.trim();
      if (text) statements[claim] = text;
      return { claim, assessment };
    });
    claims.sort((a, b) => (a.claim < b.claim ? -1 : 1));

    const endYear = dto.relationshipEndYear ?? null;
    const thisYear = new Date().getUTCFullYear();
    if (
      dto.relationshipStartYear > thisYear ||
      (endYear !== null &&
        (endYear < dto.relationshipStartYear || endYear > thisYear))
    ) {
      throw invalid('Relationship years are inconsistent');
    }
    const single = dto.reuse === AttestationReuse.SINGLE_OPPORTUNITY;
    if (
      single &&
      (reference.purposeType !== ProfessionalReferencePurposeType.OPPORTUNITY ||
        (dto.maxEmployers ?? 1) !== 1)
    ) {
      throw invalid(
        'single_opportunity needs an opportunity-specific request and one employer',
      );
    }
    return {
      statements,
      content: {
        relationship: dto.relationship,
        relationshipStartYear: dto.relationshipStartYear,
        relationshipEndYear: endYear,
        claims,
        reuse: dto.reuse,
        maxEmployers: dto.maxEmployers ?? 1,
        validForDays: dto.validForDays,
        candidateMayReadStatements: dto.candidateMayReadStatements ?? false,
      },
    };
  }

  /** Exactly what the referee signs; order-independent via canonical JSON. */
  private signedContent(
    doc: { id: string } & Pick<
      CareerAttestation,
      | 'version'
      | 'issuerRef'
      | 'subjectRef'
      | 'purposeType'
      | 'purposeDigest'
      | 'employerOrganizationId'
      | 'opportunityId'
      | 'relationship'
      | 'relationshipStartYear'
      | 'relationshipEndYear'
      | 'claims'
      | 'reuse'
      | 'maxEmployers'
      | 'validForDays'
      | 'candidateMayReadStatements'
    >,
  ) {
    return {
      domain: 'chainverse:career-attestation:content:v1',
      consentVersion: ATTESTATION_CONSENT_VERSION,
      id: doc.id,
      version: doc.version,
      issuerRef: doc.issuerRef,
      subjectRef: doc.subjectRef,
      purpose: {
        type: doc.purposeType,
        digest: doc.purposeDigest,
        employerOrganizationId: doc.employerOrganizationId,
        opportunityId: doc.opportunityId,
      },
      relationship: {
        type: doc.relationship,
        startYear: doc.relationshipStartYear,
        endYear: doc.relationshipEndYear,
      },
      claims: doc.claims.map((c) => ({
        claim: c.claim,
        assessment: c.assessment,
        statementDigest: c.statementDigest,
      })),
      policy: {
        reuse: doc.reuse,
        maxEmployers: doc.maxEmployers,
        validForDays: doc.validForDays,
        candidateMayReadStatements: doc.candidateMayReadStatements,
      },
    };
  }

  private seal(
    doc: CareerAttestationDocument,
    issuedAt: Date,
    expiresAt: Date,
  ): string {
    return this.crypto.mac('seal:v1', {
      id: doc.id,
      version: doc.version,
      storedDigest: doc.digest,
      digest: this.crypto.digest(
        this.signedContent({
          ...doc.toObject(),
          id: doc.id,
        }),
      ),
      issuedAt,
      expiresAt,
    });
  }

  /** Active, unexpired, untampered, and the request was not cancelled. */
  private async isUsable(doc: CareerAttestationDocument): Promise<boolean> {
    if (
      effectiveStatus(doc) !== S.ACTIVE ||
      !doc.issuedAt ||
      !doc.expiresAt ||
      !doc.seal ||
      !this.crypto.macEquals(
        doc.seal,
        this.seal(doc, doc.issuedAt, doc.expiresAt),
      )
    ) {
      return false;
    }
    return Boolean(
      await this.references
        .exists({
          _id: doc.referenceId,
          status: { $ne: ProfessionalReferenceStatus.CANCELLED },
        })
        .exec(),
    );
  }

  private async requestStillAccepted(referenceId: string): Promise<boolean> {
    return Boolean(
      await this.references
        .exists({
          _id: referenceId,
          status: ProfessionalReferenceStatus.ACCEPTED,
          expiresAt: { $gt: new Date() },
        })
        .exec(),
    );
  }

  private async isActiveEmployer(organizationId: string): Promise<boolean> {
    return Boolean(
      await this.employers
        .exists({ organizationId, status: EmployerProfileStatus.ACTIVE })
        .exec(),
    );
  }

  private async findIssued(
    id: string,
    select = '',
  ): Promise<CareerAttestationDocument> {
    const doc = await this.attestations
      .findOne({ _id: id, issuedAt: { $ne: null } })
      .select(select)
      .exec();
    if (!doc) throw notFound();
    return doc;
  }

  private async findMine(
    id: string,
    actor: AuditContext,
    select = '',
  ): Promise<CareerAttestationDocument> {
    this.authorize(actor, 'reference:request', actor.actorId);
    const doc = await this.findIssued(id, select);
    if (doc.candidateId !== actor.actorId) throw notFound();
    return doc;
  }

  private authorize(
    actor: AuditContext,
    permission: CareerPermission,
    ownerId?: string,
  ): void {
    const decision = authorizeCareerAction({
      role: mapPlatformRoleToCareerRole(actor.actorRole),
      permission,
      actorId: actor.actorId,
      ownerId,
    });
    if (!decision.allowed) throw denied();
  }

  private assertNotParty(
    doc: CareerAttestationDocument,
    actor: AuditContext,
  ): void {
    if (doc.candidateId === actor.actorId) throw denied();
  }

  private statements(doc: CareerAttestationDocument): Record<string, string> {
    return doc.encryptedStatements
      ? this.crypto.decryptStatements(
          doc.encryptedStatements,
          doc.id,
          doc.version,
        )
      : {};
  }

  private prepared(
    doc: CareerAttestationDocument,
    requestExpiresAt: Date,
  ): PreparedAttestationDto {
    const id = doc.id;
    return {
      attestationId: id,
      version: doc.version,
      digest: doc.digest,
      signingIntent: this.crypto.createIntent('signing-intent:v1', {
        id,
        iss: doc.issuerRef,
        ver: doc.version,
        digest: doc.digest,
        exp: Math.min(Date.now() + SIGNING_TTL_MS, requestExpiresAt.getTime()),
      }),
      preview: this.view(doc),
    };
  }

  private signed(doc: CareerAttestationDocument): SignedAttestationDto {
    const id = doc.id;
    const expiresAt = doc.expiresAt as Date;
    return {
      attestationId: id,
      status: doc.status,
      version: doc.version,
      digest: doc.digest,
      issuedAt: doc.issuedAt as Date,
      expiresAt,
      managementIntent: this.crypto.createIntent('management-intent:v1', {
        id,
        iss: doc.issuerRef,
        ver: doc.version,
        digest: doc.digest,
        exp: expiresAt.getTime(),
      }),
    };
  }

  private candidateView(
    doc: CareerAttestationDocument,
    statements?: Record<string, string>,
  ): AttestationViewDto {
    return {
      ...this.view(doc, statements),
      sharedWith: doc.shares
        .filter((share) => !share.removedAt)
        .map((share) => share.organizationId),
      history: toHistory(doc),
    };
  }

  private view(
    doc: CareerAttestationDocument,
    statements: Record<string, string> = {},
  ): AttestationViewDto {
    return {
      id: doc.id,
      referenceId: doc.referenceId,
      status: effectiveStatus(doc),
      version: doc.version,
      digest: doc.digest,
      issuerRef: doc.issuerRef,
      subjectRef: doc.subjectRef,
      purposeType: doc.purposeType,
      opportunityId: doc.opportunityId,
      relationship: doc.relationship,
      relationshipStartYear: doc.relationshipStartYear,
      relationshipEndYear: doc.relationshipEndYear,
      claims: doc.claims.map((c) => ({
        claim: c.claim,
        assessment: c.assessment,
        hasStatement: c.statementDigest !== null,
        ...(statements[c.claim] ? { statement: statements[c.claim] } : {}),
      })),
      reuse: doc.reuse,
      maxEmployers: doc.maxEmployers,
      issuedAt: doc.issuedAt,
      expiresAt: doc.expiresAt,
      revokedAt: doc.revokedAt,
    };
  }
}

/** Reports expiry on time even if the job has not swept the row yet. */
function effectiveStatus(doc: CareerAttestationDocument): AttestationStatus {
  return (doc.status === S.ACTIVE || doc.status === S.SUSPENDED) &&
    doc.expiresAt &&
    doc.expiresAt.getTime() <= Date.now()
    ? S.EXPIRED
    : doc.status;
}

function isSharedWith(
  doc: CareerAttestationDocument,
  organizationId: string,
): boolean {
  return doc.shares.some(
    (share) => share.organizationId === organizationId && !share.removedAt,
  );
}

function toStatus(doc: CareerAttestationDocument): AttestationStatusDto {
  return { attestationId: doc.id, status: doc.status };
}

function toHistory(doc: CareerAttestationDocument) {
  return doc.history.map((h) => ({
    revision: h.revision,
    from: h.from,
    to: h.to,
    actorType: h.actorType,
    reasonCode: h.reasonCode,
    at: h.at,
  }));
}

function refereeContext(): AuditContext {
  return systemAuditContext('career-attestation-intent', 'external-referee');
}

function isDuplicateKey(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 11000;
}

function notFound(): ResourceNotFoundException {
  return new ResourceNotFoundException(
    'Attestation is not available',
    ErrorCode.RES_CAREER_ATTESTATION_NOT_FOUND,
  );
}

function denied(): ForbiddenDomainException {
  return new ForbiddenDomainException(
    'Career attestation access denied',
    ErrorCode.AUTH_INSUFFICIENT_PERMISSIONS,
  );
}

function invalid(message: string): ValidationDomainException {
  return new ValidationDomainException(
    message,
    ErrorCode.VAL_CAREER_ATTESTATION_INVALID,
  );
}

function staleVersion(): ResourceConflictException {
  return new ResourceConflictException(
    'The attestation changed; review and sign the latest version',
    ErrorCode.BIZ_CAREER_ATTESTATION_STALE_VERSION,
  );
}

function invalidState(
  status: AttestationStatus,
  action: string,
): BusinessRuleException {
  return new BusinessRuleException(
    `A ${status} attestation cannot be ${action}`,
    ErrorCode.BIZ_CAREER_ATTESTATION_INVALID_STATE,
  );
}

function reuseDenied(message: string): BusinessRuleException {
  return new BusinessRuleException(
    message,
    ErrorCode.BIZ_CAREER_ATTESTATION_REUSE_DENIED,
  );
}
