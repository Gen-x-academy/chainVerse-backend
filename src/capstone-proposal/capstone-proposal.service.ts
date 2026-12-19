import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash } from 'crypto';

/**
 * Capstone proposal domain service.
 *
 * Implements the backend side of the shared capstone work items:
 *  - CAPSTONE-038: atomic proposal submission (frozen form/call versions,
 *    requirement validation, duplicate-active prevention, replay-safe intent).
 *  - CAPSTONE-039: withdrawal before configured cutoffs and linked resubmission
 *    that never copies stale consent or decisions.
 *  - CAPSTONE-040: permission-filtered proposal history / status timeline.
 *  - CAPSTONE-046: participant workload limits (concurrent projects, weekly
 *    time, academic period, team size, supervision capacity) including pending
 *    reservations.
 *
 * Privacy: audit records and metrics emitted here contain identifiers only.
 * Proposal, research, identity, safety and financial payloads are never logged
 * and never written to public ledgers.
 */

export type ProposalState =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'UNDER_REVIEW'
  | 'ACCEPTED'
  | 'REJECTED'
  | 'WITHDRAWN'
  | 'RESUBMITTED';

export type ActorRole =
  | 'STUDENT'
  | 'TEAM_MEMBER'
  | 'SUPERVISOR'
  | 'REVIEWER'
  | 'COORDINATOR'
  | 'ADMIN';

export interface ActorContext {
  actorId: string;
  tenantId: string;
  roles: ActorRole[];
  /** Optional explicit permissions granted to the actor. */
  permissions?: string[];
}

export interface ProposalFormVersion {
  formVersionId: string;
  version: string;
  schemaHash: string;
  requiredFields: string[];
  /** Fields that must never be copied across resubmission (consent, decisions). */
  nonCopyableFields?: string[];
}

export interface CallVersion {
  callId: string;
  callVersionId: string;
  version: string;
  /** ISO timestamp after which withdrawal is no longer permitted. */
  withdrawalCutoffAt?: string;
  /** ISO timestamp after which resubmission is no longer permitted. */
  resubmissionCutoffAt?: string;
  /** Whether resubmission is permitted at all for this call. */
  allowResubmission?: boolean;
  /** Maximum team size permitted by the call. */
  maxTeamSize?: number;
  /** Maximum concurrent projects permitted per participant. */
  maxConcurrentProjects?: number;
  /** Maximum weekly time (hours) permitted per participant. */
  maxWeeklyHours?: number;
  /** Maximum supervision capacity per supervisor. */
  maxSupervisionCapacity?: number;
  /** Academic period identifier. */
  academicPeriodId?: string;
  /** Maximum projects per academic period. */
  maxProjectsPerAcademicPeriod?: number;
}

export interface ProposalSnapshot {
  formVersionId: string;
  formVersion: string;
  formSchemaHash: string;
  callId: string;
  callVersionId: string;
  callVersion: string;
  frozenAt: string;
  /** Sanitized, immutable copy of the accepted form payload. */
  payload: Record<string, unknown>;
  payloadHash: string;
}

export interface ProposalRecord {
  id: string;
  tenantId: string;
  callId: string;
  callVersionId: string;
  formVersionId: string;
  ownerId: string;
  teamId?: string;
  title: string;
  state: ProposalState;
  previousProposalId?: string;
  snapshot: ProposalSnapshot;
  /** Consent references are always reset on resubmission. */
  consentReferences: string[];
  /** Decision references are always reset on resubmission. */
  decisionReferences: string[];
  submittedAt?: string;
  withdrawnAt?: string;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface IdempotencyRecord {
  key: string;
  tenantId: string;
  actorId: string;
  operation: string;
  payloadHash: string;
  status: 'IN_PROGRESS' | 'COMPLETED';
  result?: unknown;
  createdAt: string;
  completedAt?: string;
}

export interface AuditRecord {
  tenantId: string;
  actorId: string;
  action: string;
  entityType: string;
  entityId: string;
  /** Identifiers only — never private payloads. */
  metadata: Record<string, string | number | boolean | null>;
  occurredAt: string;
}

export interface MetricEvent {
  name: string;
  tenantId: string;
  tags: Record<string, string>;
  value: number;
  occurredAt: string;
}

export interface HistoryEvent {
  id: string;
  type:
    | 'REVISION'
    | 'SUBMISSION'
    | 'ASSIGNMENT'
    | 'DECISION'
    | 'REQUEST'
    | 'DEADLINE'
    | 'WITHDRAWAL'
    | 'RESUBMISSION';
  proposalId: string;
  occurredAt: string;
  /** Monotonic tiebreaker for stable ordering. */
  sequence: number;
  actorId?: string;
  summary: string;
  /** Minimized, permission-filtered detail. */
  detail: Record<string, string | number | boolean | null>;
}

export interface HistoryPage {
  items: HistoryEvent[];
  nextCursor?: string;
  total: number;
}

export interface WorkloadLimits {
  maxConcurrentProjects: number;
  maxWeeklyHours: number;
  maxProjectsPerAcademicPeriod: number;
  maxTeamSize: number;
  maxSupervisionCapacity: number;
}

export interface WorkloadUsage {
  concurrentProjects: number;
  weeklyHours: number;
  projectsInAcademicPeriod: number;
  teamSize: number;
  supervisionLoad: number;
}

export interface WorkloadReservation {
  id: string;
  tenantId: string;
  participantId: string;
  proposalId?: string;
  status: 'ACTIVE' | 'PENDING' | 'RELEASED';
  weeklyHours: number;
  academicPeriodId?: string;
  teamSize?: number;
  supervisionSlots?: number;
  createdAt: string;
}

export interface SubmitProposalInput {
  callId: string;
  formVersionId: string;
  title: string;
  payload: Record<string, unknown>;
  teamId?: string;
  teamMemberIds?: string[];
  weeklyHours?: number;
  academicPeriodId?: string;
  consentReferences?: string[];
  idempotencyKey: string;
}

export interface WithdrawProposalInput {
  proposalId: string;
  reasonCode: string;
  idempotencyKey: string;
}

export interface ResubmitProposalInput {
  previousProposalId: string;
  callId: string;
  formVersionId: string;
  title: string;
  payload: Record<string, unknown>;
  teamId?: string;
  teamMemberIds?: string[];
  weeklyHours?: number;
  academicPeriodId?: string;
  idempotencyKey: string;
}

export interface HistoryQuery {
  proposalId: string;
  cursor?: string;
  limit?: number;
}

/**
 * Persistence port. Concrete adapters (Prisma/TypeORM/etc.) implement this.
 * All mutating operations are expected to run inside a tenant-scoped lock
 * acquired via `withTenantLock`.
 */
export interface CapstoneProposalRepository {
  withTenantLock<T>(
    tenantId: string,
    lockKey: string,
    fn: () => Promise<T>,
  ): Promise<T>;

  findFormVersion(
    tenantId: string,
    formVersionId: string,
  ): Promise<ProposalFormVersion | null>;

  findCallVersion(
    tenantId: string,
    callId: string,
    formVersionId: string,
  ): Promise<CallVersion | null>;

  findActiveProposalByOwnerAndCall(
    tenantId: string,
    ownerId: string,
    callId: string,
  ): Promise<ProposalRecord | null>;

  findProposalById(
    tenantId: string,
    proposalId: string,
  ): Promise<ProposalRecord | null>;

  createProposal(record: ProposalRecord): Promise<ProposalRecord>;

  updateProposal(
    tenantId: string,
    proposalId: string,
    patch: Partial<ProposalRecord>,
    expectedVersion: number,
  ): Promise<ProposalRecord>;

  findIdempotencyRecord(
    tenantId: string,
    key: string,
    actorId: string,
    operation: string,
  ): Promise<IdempotencyRecord | null>;

  saveIdempotencyRecord(record: IdempotencyRecord): Promise<IdempotencyRecord>;

  appendAuditRecord(record: AuditRecord): Promise<void>;

  listHistoryEvents(
    tenantId: string,
    proposalId: string,
  ): Promise<HistoryEvent[]>;

  listReservations(
    tenantId: string,
    participantIds: string[],
  ): Promise<WorkloadReservation[]>;

  createReservation(reservation: WorkloadReservation): Promise<WorkloadReservation>;

  releaseReservationsForProposal(
    tenantId: string,
    proposalId: string,
  ): Promise<void>;

  countSupervisionLoad(
    tenantId: string,
    supervisorId: string,
    academicPeriodId?: string,
  ): Promise<number>;
}

export interface MetricsSink {
  emit(event: MetricEvent): void;
}

const DEFAULT_HISTORY_LIMIT = 50;
const MAX_HISTORY_LIMIT = 200;

const ACTIVE_STATES: ProposalState[] = [
  'SUBMITTED',
  'UNDER_REVIEW',
  'ACCEPTED',
  'RESUBMITTED',
];

const RESUBMITTABLE_STATES: ProposalState[] = ['WITHDRAWN', 'REJECTED'];

const NON_COPYABLE_FIELDS = ['consent', 'consentReferences', 'decisions', 'decisionReferences'];

@Injectable()
export class CapstoneProposalService {
  private readonly logger = new Logger(CapstoneProposalService.name);

  constructor(
    private readonly repository: CapstoneProposalRepository,
    private readonly metrics: MetricsSink,
  ) {}

  // ---------------------------------------------------------------------------
  // CAPSTONE-038 — Atomic proposal submission
  // ---------------------------------------------------------------------------

  async submitProposal(
    actor: ActorContext,
    input: SubmitProposalInput,
  ): Promise<ProposalRecord> {
    this.assertAuthenticated(actor);
    this.assertTenant(actor);
    this.assertPermission(actor, 'capstone:proposal:submit');

    if (!input?.idempotencyKey) {
      throw new BadRequestException({
        code: 'CAPSTONE_IDEMPOTENCY_KEY_REQUIRED',
        message: 'An idempotency key is required to submit a proposal.',
      });
    }

    const payloadHash = this.hashPayload({
      callId: input.callId,
      formVersionId: input.formVersionId,
      title: input.title,
      payload: input.payload,
      teamId: input.teamId ?? null,
      teamMemberIds: [...(input.teamMemberIds ?? [])].sort(),
      weeklyHours: input.weeklyHours ?? null,
      academicPeriodId: input.academicPeriodId ?? null,
    });

    return this.repository.withTenantLock(
      actor.tenantId,
      `proposal-submit:${actor.actorId}:${input.callId}`,
      async () => {
        // Replay-safe idempotency check.
        const existingIntent = await this.repository.findIdempotencyRecord(
          actor.tenantId,
          input.idempotencyKey,
          actor.actorId,
          'SUBMIT_PROPOSAL',
        );

        if (existingIntent) {
          if (existingIntent.payloadHash !== payloadHash) {
            throw new ConflictException({
              code: 'CAPSTONE_IDEMPOTENCY_CONFLICT',
              message:
                'This idempotency key was already used with a different payload.',
            });
          }
          if (existingIntent.status === 'COMPLETED' && existingIntent.result) {
            return existingIntent.result as ProposalRecord;
          }
          throw new ConflictException({
            code: 'CAPSTONE_IDEMPOTENCY_IN_PROGRESS',
            message: 'A submission with this idempotency key is in progress.',
          });
        }

        await this.repository.saveIdempotencyRecord({
          key: input.idempotencyKey,
          tenantId: actor.tenantId,
          actorId: actor.actorId,
          operation: 'SUBMIT_PROPOSAL',
          payloadHash,
          status: 'IN_PROGRESS',
          createdAt: new Date().toISOString(),
        });

        try {
          const result = await this.performSubmission(actor, input, payloadHash);

          await this.repository.saveIdempotencyRecord({
            key: input.idempotencyKey,
            tenantId: actor.tenantId,
            actorId: actor.actorId,
            operation: 'SUBMIT_PROPOSAL',
            payloadHash,
            status: 'COMPLETED',
            result,
            createdAt: new Date().toISOString(),
            completedAt: new Date().toISOString(),
          });

          return result;
        } catch (error) {
          // Release the in-progress intent so a corrected retry can proceed.
          await this.repository.saveIdempotencyRecord({
            key: input.idempotencyKey,
            tenantId: actor.tenantId,
            actorId: actor.actorId,
            operation: 'SUBMIT_PROPOSAL',
            payloadHash,
            status: 'IN_PROGRESS',
            createdAt: new Date().toISOString(),
          });
          throw error;
        }
      },
    );
  }

  private async performSubmission(
    actor: ActorContext,
    input: SubmitProposalInput,
    payloadHash: string,
  ): Promise<ProposalRecord> {
    this.validateSubmissionInput(input);

    const formVersion = await this.repository.findFormVersion(
      actor.tenantId,
      input.formVersionId,
    );
    if (!formVersion) {
      throw new NotFoundException({
        code: 'CAPSTONE_FORM_VERSION_NOT_FOUND',
        message: 'The requested proposal form version does not exist.',
      });
    }

    const callVersion = await this.repository.findCallVersion(
      actor.tenantId,
      input.callId,
      input.formVersionId,
    );
    if (!callVersion) {
      throw new NotFoundException({
        code: 'CAPSTONE_CALL_VERSION_NOT_FOUND',
        message: 'The requested call version does not exist for this form.',
      });
    }

    this.validateRequiredFields(formVersion, input.payload);

    // Duplicate active submission prevention.
    const active = await this.repository.findActiveProposalByOwnerAndCall(
      actor.tenantId,
      actor.actorId,
      input.callId,
    );
    if (active && ACTIVE_STATES.includes(active.state)) {
      throw new ConflictException({
        code: 'CAPSTONE_DUPLICATE_ACTIVE_SUBMISSION',
        message:
          'An active proposal already exists for this call. Withdraw it before submitting a new one.',
        proposalId: active.id,
      });
    }

    // CAPSTONE-046 workload enforcement inside the same tenant lock.
    await this.enforceWorkloadLimits(actor, {
      callVersion,
      teamMemberIds: input.teamMemberIds ?? [],
      weeklyHours: input.weeklyHours ?? 0,
      academicPeriodId: input.academicPeriodId ?? callVersion.academicPeriodId,
      proposalId: undefined,
    });

    const now = new Date().toISOString();
    const snapshot: ProposalSnapshot = {
      formVersionId: formVersion.formVersionId,
      formVersion: formVersion.version,
      formSchemaHash: formVersion.schemaHash,
      callId: callVersion.callId,
      callVersionId: callVersion.callVersionId,
      callVersion: callVersion.version,
      frozenAt: now,
      payload: this.sanitizePayload(input.payload, formVersion),
      payloadHash,
    };

    const record: ProposalRecord = {
      id: this.generateId('prop'),
      tenantId: actor.tenantId,
      callId: callVersion.callId,
      callVersionId: callVersion.callVersionId,
      formVersionId: formVersion.formVersionId,
      ownerId: actor.actorId,
      teamId: input.teamId,
      title: input.title.trim(),
      state: 'SUBMITTED',
      snapshot,
      consentReferences: input.consentReferences ?? [],
      decisionReferences: [],
      submittedAt: now,
      createdAt: now,
      updatedAt: now,
      version: 1,
    };

    const created = await this.repository.createProposal(record);

    await this.repository.createReservation({
      id: this.generateId('res'),
      tenantId: actor.tenantId,
      participantId: actor.actorId,
      proposalId: created.id,
      status: 'PENDING',
      weeklyHours: input.weeklyHours ?? 0,
      academicPeriodId: input.academicPeriodId ?? callVersion.academicPeriodId,
      teamSize: input.teamMemberIds?.length ?? 1,
      createdAt: now,
    });

    await this.recordAudit(actor, 'CAPSTONE_PROPOSAL_SUBMITTED', 'Proposal', created.id, {
      callId: created.callId,
      callVersionId: created.callVersionId,
      formVersionId: created.formVersionId,
      state: created.state,
    });

    this.emitMetric('capstone.proposal.submitted', actor.tenantId, {
      callId: created.callId,
    });

    return created;
  }

  // ---------------------------------------------------------------------------
  // CAPSTONE-039 — Withdrawal and resubmission
  // ---------------------------------------------------------------------------

  async withdrawProposal(
    actor: ActorContext,
    input: WithdrawProposalInput,
  ): Promise<ProposalRecord> {
    this.assertAuthenticated(actor);
    this.assertTenant(actor);
    this.assertPermission(actor, 'capstone:proposal:withdraw');

    if (!input?.idempotencyKey) {
      throw new BadRequestException({
        code: 'CAPSTONE_IDEMPOTENCY_KEY_REQUIRED',
        message: 'An idempotency key is required to withdraw a proposal.',
      });
    }

    const payloadHash = this.hashPayload({
      proposalId: input.proposalId,
      reasonCode: input.reasonCode,
    });

    return this.repository.withTenantLock(
      actor.tenantId,
      `proposal-withdraw:${input.proposalId}`,
      async () => {
        const existingIntent = await this.repository.findIdempotencyRecord(
          actor.tenantId,
          input.idempotencyKey,
          actor.actorId,
          'WITHDRAW_PROPOSAL',
        );

        if (existingIntent) {
          if (existingIntent.payloadHash !== payloadHash) {
            throw new ConflictException({
              code: 'CAPSTONE_IDEMPOTENCY_CONFLICT',
              message:
                'This idempotency key was already used with a different payload.',
            });
          }
          if (existingIntent.status === 'COMPLETED' && existingIntent.result) {
            return existingIntent.result as ProposalRecord;
          }
          throw new ConflictException({
            code: 'CAPSTONE_IDEMPOTENCY_IN_PROGRESS',
            message: 'A withdrawal with this idempotency key is in progress.',
          });
        }

        await this.repository.saveIdempotencyRecord({
          key: input.idempotencyKey,
          tenantId: actor.tenantId,
          actorId: actor.actorId,
          operation: 'WITHDRAW_PROPOSAL',
          payloadHash,
          status: 'IN_PROGRESS',
          createdAt: new Date().toISOString(),
        });

        const proposal = await this.repository.findProposalById(
          actor.tenantId,
          input.proposalId,
        );
        if (!proposal) {
          throw new NotFoundException({
            code: 'CAPSTONE_PROPOSAL_NOT_FOUND',
            message: 'The proposal could not be found.',
          });
        }

        this.assertOwnershipOrRole(actor, proposal, [
          'COORDINATOR',
          'ADMIN',
        ]);

        if (!ACTIVE_STATES.includes(proposal.state)) {
          throw new ConflictException({
            code: 'CAPSTONE_INVALID_STATE_TRANSITION',
            message: `A proposal in state ${proposal.state} cannot be withdrawn.`,
            currentState: proposal.state,
          });
        }

        const callVersion = await this.repository.findCallVersion(
          actor.tenantId,
          proposal.callId,
          proposal.formVersionId,
        );
        if (!callVersion) {
          throw new NotFoundException({
            code: 'CAPSTONE_CALL_VERSION_NOT_FOUND',
            message: 'The call version for this proposal no longer exists.',
          });
        }

        const now = new Date();
        if (
          callVersion.withdrawalCutoffAt &&
          now.getTime() > new Date(callVersion.withdrawalCutoffAt).getTime()
        ) {
          throw new ConflictException({
            code: 'CAPSTONE_WITHDRAWAL_CUTOFF_PASSED',
            message: 'The withdrawal cutoff for this call has passed.',
            cutoffAt: callVersion.withdrawalCutoffAt,
          });
        }

        const updated = await this.repository.updateProposal(
          actor.tenantId,
          proposal.id,
          {
            state: 'WITHDRAWN',
            withdrawnAt: now.toISOString(),
            updatedAt: now.toISOString(),
          },
          proposal.version,
        );

        await this.repository.releaseReservationsForProposal(
          actor.tenantId,
          proposal.id,
        );

        await this.recordAudit(actor, 'CAPSTONE_PROPOSAL_WITHDRAWN', 'Proposal', proposal.id, {
          callId: proposal.callId,
          reasonCode: input.reasonCode,
          previousState: proposal.state,
          state: updated.state,
        });

        this.emitMetric('capstone.proposal.withdrawn', actor.tenantId, {
          callId: proposal.callId,
        });

        await this.repository.saveIdempotencyRecord({
          key: input.idempotencyKey,
          tenantId: actor.tenantId,
          actorId: actor.actorId,
          operation: 'WITHDRAW_PROPOSAL',
          payloadHash,
          status: 'COMPLETED',
          result: updated,
          createdAt: new Date().toISOString(),
          completedAt: new Date().toISOString(),
        });

        return updated;
      },
    );
  }

  async resubmitProposal(
    actor: ActorContext,
    input: ResubmitProposalInput,
  ): Promise<ProposalRecord> {
    this.assertAuthenticated(actor);
    this.assertTenant(actor);
    this.assertPermission(actor, 'capstone:proposal:submit');

    if (!input?.idempotencyKey) {
      throw new BadRequestException({
        code: 'CAPSTONE_IDEMPOTENCY_KEY_REQUIRED',
        message: 'An idempotency key is required to resubmit a proposal.',
      });
    }

    const payloadHash = this.hashPayload({
      previousProposalId: input.previousProposalId,
      callId: input.callId,
      formVersionId: input.formVersionId,
      title: input.title,
      payload: input.payload,
      teamId: input.teamId ?? null,
      teamMemberIds: [...(input.teamMemberIds ?? [])].sort(),
      weeklyHours: input.weeklyHours ?? null,
      academicPeriodId: input.academicPeriodId ?? null,
    });

    return this.repository.withTenantLock(
      actor.tenantId,
      `proposal-resubmit:${actor.actorId}:${input.callId}`,
      async () => {
        const existingIntent = await this.repository.findIdempotencyRecord(
          actor.tenantId,
          input.idempotencyKey,
          actor.actorId,
          'RESUBMIT_PROPOSAL',
        );

        if (existingIntent) {
          if (existingIntent.payloadHash !== payloadHash) {
            throw new ConflictException({
              code: 'CAPSTONE_IDEMPOTENCY_CONFLICT',
              message:
                'This idempotency key was already used with a different payload.',
            });
          }
          if (existingIntent.status === 'COMPLETED' && existingIntent.result) {
            return existingIntent.result as ProposalRecord;
          }
          throw new ConflictException({
            code: 'CAPSTONE_IDEMPOTENCY_IN_PROGRESS',
            message: 'A resubmission with this idempotency key is in progress.',
          });
        }

        await this.repository.saveIdempotencyRecord({
          key: input.idempotencyKey,
          tenantId: actor.tenantId,
          actorId: actor.actorId,
          operation: 'RESUBMIT_PROPOSAL',
          payloadHash,
          status: 'IN_PROGRESS',
          createdAt: new Date().toISOString(),
        });

        const previous = await this.repository.findProposalById(
          actor.tenantId,
          input.previousProposalId,
        );
        if (!previous) {
          throw new NotFoundException({
            code: 'CAPSTONE_PROPOSAL_NOT_FOUND',
            message: 'The previous proposal could not be found.',
          });
        }

        this.assertOwnershipOrRole(actor, previous, ['COORDINATOR', 'ADMIN']);

        if (!RESUBMITTABLE_STATES.includes(previous.state)) {
          throw new ConflictException({
            code: 'CAPSTONE_RESUBMISSION_NOT_PERMITTED',
            message: `A proposal in state ${previous.state} cannot be resubmitted.`,
            currentState: previous.state,
          });
        }

        const callVersion = await this.repository.findCallVersion(
          actor.tenantId,
          input.callId,
          input.formVersionId,
        );
        if (!callVersion) {
          throw new NotFoundException({
            code: 'CAPSTONE_CALL_VERSION_NOT_FOUND',
            message: 'The requested call version does not exist for this form.',
          });
        }

        if (callVersion.allowResubmission === false) {
          throw new ConflictException({
            code: 'CAPSTONE_RESUBMISSION_NOT_ALLOWED_BY_POLICY',
            message: 'Resubmission is not permitted for this call.',
          });
        }

        const now = new Date();
        if (
          callVersion.resubmissionCutoffAt &&
          now.getTime() > new Date(callVersion.resubmissionCutoffAt).getTime()
        ) {
          throw new ConflictException({
            code: 'CAPSTONE_RESUBMISSION_WINDOW_CLOSED',
            message: 'The resubmission window for this call has closed.',
            cutoffAt: callVersion.resubmissionCutoffAt,
          });
        }

        const formVersion = await this.repository.findFormVersion(
          actor.tenantId,
          input.formVersionId,
        );
        if (!formVersion) {
          throw new NotFoundException({
            code: 'CAPSTONE_FORM_VERSION_NOT_FOUND',
            message: 'The requested proposal form version does not exist.',
          });
        }

        this.validateRequiredFields(formVersion, input.payload);

        const active = await this.repository.findActiveProposalByOwnerAndCall(
          actor.tenantId,
          actor.actorId,
          input.callId,
        );
        if (active && ACTIVE_STATES.includes(active.state)) {
          throw new ConflictException({
            code: 'CAPSTONE_DUPLICATE_ACTIVE_SUBMISSION',
            message:
              'An active proposal already exists for this call. Withdraw it before resubmitting.',
            proposalId: active.id,
          });
        }

        await this.enforceWorkloadLimits(actor, {
          callVersion,
          teamMemberIds: input.teamMemberIds ?? [],
          weeklyHours: input.weeklyHours ?? 0,
          academicPeriodId: input.academicPeriodId ?? callVersion.academicPeriodId,
          proposalId: undefined,
        });

        const nowIso = now.toISOString();
        const snapshot: ProposalSnapshot = {
          formVersionId: formVersion.formVersionId,
          formVersion: formVersion.version,
          formSchemaHash: formVersion.schemaHash,
          callId: callVersion.callId,
          callVersionId: callVersion.callVersionId,
          callVersion: callVersion.version,
          frozenAt: nowIso,
          payload: this.sanitizePayload(input.payload, formVersion),
          payloadHash,
        };

        // Explicitly reset consent and decision references: stale consent or
        // decisions from the previous proposal are never copied.
        const record: ProposalRecord = {
          id: this.generateId('prop'),
          tenantId: actor.tenantId,
          callId: callVersion.callId,
          callVersionId: callVersion.callVersionId,
          formVersionId: formVersion.formVersionId,
          ownerId: actor.actorId,
          teamId: input.teamId,
          title: input.title.trim(),
          state: 'RESUBMITTED',
          previousProposalId: previous.id,
          snapshot,
          consentReferences: [],
          decisionReferences: [],
          submittedAt: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso,
          version: 1,
        };

        const created = await this.repository.createProposal(record);

        await this.repository.createReservation({
          id: this.generateId('res'),
          tenantId: actor.tenantId,
          participantId: actor.actorId,
          proposalId: created.id,
          status: 'PENDING',
          weeklyHours: input.weeklyHours ?? 0,
          academicPeriodId: input.academicPeriodId ?? callVersion.academicPeriodId,
          teamSize: input.teamMemberIds?.length ?? 1,
          createdAt: nowIso,
        });

        await this.recordAudit(actor, 'CAPSTONE_PROPOSAL_RESUBMITTED', 'Proposal', created.id, {
          callId: created.callId,
          previousProposalId: previous.id,
          state: created.state,
        });

        this.emitMetric('capstone.proposal.resubmitted', actor.tenantId, {
          callId: created.callId,
        });

        await this.repository.saveIdempotencyRecord({
          key: input.idempotencyKey,
          tenantId: actor.tenantId,
          actorId: actor.actorId,
          operation: 'RESUBMIT_PROPOSAL',
          payloadHash,
          status: 'COMPLETED',
          result: created,
          createdAt: new Date().toISOString(),
          completedAt: new Date().toISOString(),
        });

        return created;
      },
    );
  }

  // ---------------------------------------------------------------------------
  // CAPSTONE-040 — Proposal history and status timeline
  // ---------------------------------------------------------------------------

  async getProposalHistory(
    actor: ActorContext,
    query: HistoryQuery,
  ): Promise<HistoryPage> {
    this.assertAuthenticated(actor);
    this.assertTenant(actor);
    this.assertPermission(actor, 'capstone:proposal:read');

    const proposal = await this.repository.findProposalById(
      actor.tenantId,
      query.proposalId,
    );
    if (!proposal) {
      throw new NotFoundException({
        code: 'CAPSTONE_PROPOSAL_NOT_FOUND',
        message: 'The proposal could not be found.',
      });
    }

    this.assertOwnershipOrRole(actor, proposal, [
      'SUPERVISOR',
      'REVIEWER',
      'COORDINATOR',
      'ADMIN',
    ]);

    const rawEvents = await this.repository.listHistoryEvents(
      actor.tenantId,
      proposal.id,
    );

    const canSeePrivate = this.hasAnyRole(actor, [
      'COORDINATOR',
      'ADMIN',
      'REVIEWER',
    ]);

    const filtered = rawEvents
      .filter((event) => event.proposalId === proposal.id)
      .filter((event) => this.canViewEvent(actor, event, canSeePrivate))
      .map((event) => this.minimizeEvent(event, canSeePrivate))
      .sort((a, b) => {
        const timeDiff =
          new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime();
        if (timeDiff !== 0) {
          return timeDiff;
        }
        return a.sequence - b.sequence;
      });

    const limit = Math.min(
      Math.max(query.limit ?? DEFAULT_HISTORY_LIMIT, 1),
      MAX_HISTORY_LIMIT,
    );

    let startIndex = 0;
    if (query.cursor) {
      const decoded = this.decodeCursor(query.cursor);
      if (!decoded) {
        throw new BadRequestException({
          code: 'CAPSTONE_INVALID_CURSOR',
          message: 'The provided history cursor is invalid.',
        });
      }
      startIndex = filtered.findIndex(
        (event) =>
          event.occurredAt > decoded.occurredAt ||
          (event.occurredAt === decoded.occurredAt &&
            event.sequence > decoded.sequence),
      );
      if (startIndex === -1) {
        startIndex = filtered.length;
      }
    }

    const pageItems = filtered.slice(startIndex, startIndex + limit);
    const last = pageItems[pageItems.length - 1];
    const hasMore = startIndex + limit < filtered.length;

    return {
      items: pageItems,
      nextCursor:
        hasMore && last
          ? this.encodeCursor({ occurredAt: last.occurredAt, sequence: last.sequence })
          : undefined,
      total: filtered.length,
    };
  }

  private canViewEvent(
    actor: ActorContext,
    event: HistoryEvent,
    canSeePrivate: boolean,
  ): boolean {
    if (event.type === 'DECISION' || event.type === 'ASSIGNMENT') {
      return canSeePrivate || event.actorId === actor.actorId;
    }
    if (event.type === 'REQUEST') {
      return canSeePrivate || event.actorId === actor.actorId;
    }
    return true;
  }

  private minimizeEvent(event: HistoryEvent, canSeePrivate: boolean): HistoryEvent {
    const detail: Record<string, string | number | boolean | null> = {};
    for (const [key, value] of Object.entries(event.detail ?? {})) {
      if (!canSeePrivate && this.isSensitiveKey(key)) {
        continue;
      }
      detail[key] = value;
    }
    return {
      ...event,
      detail,
    };
  }

  private isSensitiveKey(key: string): boolean {
    const lower = key.toLowerCase();
    return (
      lower.includes('email') ||
      lower.includes('phone') ||
      lower.includes('address') ||
      lower.includes('identity') ||
      lower.includes('consent') ||
      lower.includes('decision') ||
      lower.includes('comment') ||
      lower.includes('note')
    );
  }

  private encodeCursor(cursor: { occurredAt: string; sequence: number }): string {
    return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
  }

  private decodeCursor(
    cursor: string,
  ): { occurredAt: string; sequence: number } | null {
    try {
      const parsed = JSON.parse(
        Buffer.from(cursor, 'base64url').toString('utf8'),
      );
      if (
        typeof parsed?.occurredAt === 'string' &&
        typeof parsed?.sequence === 'number'
      ) {
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  }

  // ---------------------------------------------------------------------------
  // CAPSTONE-046 — Participant workload limits
  // ---------------------------------------------------------------------------

  async enforceWorkloadLimits(
    actor: ActorContext,
    context: {
      callVersion: CallVersion;
      teamMemberIds: string[];
      weeklyHours: number;
      academicPeriodId?: string;
      proposalId?: string;
    },
  ): Promise<WorkloadUsage> {
    const participantIds = Array.from(
      new Set([actor.actorId, ...context.teamMemberIds]),
    );

    const reservations = await this.repository.listReservations(
      actor.tenantId,
      participantIds,
    );

    const counted = reservations.filter(
      (r) => r.status === 'ACTIVE' || r.status === 'PENDING',
    );

    const limits: WorkloadLimits = {
      maxConcurrentProjects: context.callVersion.maxConcurrentProjects ?? Infinity,
      maxWeeklyHours: context.callVersion.maxWeeklyHours ?? Infinity,
      maxProjectsPerAcademicPeriod:
        context.callVersion.maxProjectsPerAcademicPeriod ?? Infinity,
      maxTeamSize: context.callVersion.maxTeamSize ?? Infinity,
      maxSupervisionCapacity:
        context.callVersion.maxSupervisionCapacity ?? Infinity,
    };

    const usage: WorkloadUsage = {
      concurrentProjects: counted.length,
      weeklyHours: counted.reduce((sum, r) => sum + (r.weeklyHours ?? 0), 0),
      projectsInAcademicPeriod: counted.filter(
        (r) =>
          !context.academicPeriodId ||
          r.academicPeriodId === context.academicPeriodId,
      ).length,
      teamSize: participantIds.length,
      supervisionLoad: 0,
    };

    if (usage.concurrentProjects + 1 > limits.maxConcurrentProjects) {
      throw new ConflictException({
        code: 'CAPSTONE_WORKLOAD_CONCURRENT_PROJECTS_EXCEEDED',
        message: 'Participant has reached the concurrent project limit.',
        limit: limits.maxConcurrentProjects,
        current: usage.concurrentProjects,
      });
    }

    if