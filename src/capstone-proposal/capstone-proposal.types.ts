/**
 * Capstone proposal domain types and DTOs.
 *
 * Covers:
 *  - CAPSTONE-038: atomic proposal submission (frozen form/call versions, replay-safe intent)
 *  - CAPSTONE-039: proposal withdrawal and linked resubmission
 *  - CAPSTONE-040: proposal history and status timeline
 *  - CAPSTONE-046: participant workload limits (concurrent projects, weekly hours,
 *    academic period, team size, supervision capacity)
 *
 * Privacy note: nothing in this module may carry private proposal, research,
 * identity, safety, or financial payloads onto public ledgers or logs. Audit
 * and timeline records reference identifiers only.
 */

/* -------------------------------------------------------------------------- */
/* Identifiers                                                                */
/* -------------------------------------------------------------------------- */

/** Opaque, tenant-scoped identifier. */
export type ProposalId = string;
/** Opaque identifier for a single immutable submission snapshot. */
export type SubmissionSnapshotId = string;
/** Opaque identifier for a revision of the proposal body. */
export type RevisionId = string;
/** Opaque identifier of the accepted form definition version. */
export type FormVersion = string;
/** Opaque identifier of the accepted call (funding/round) version. */
export type CallVersion = string;
/** Opaque reference to a consent record (never the consent payload itself). */
export type ConsentRef = string;
/** Opaque reference to a decision record (never the decision rationale). */
export type DecisionRef = string;
/** Opaque reference to an assignment (reviewer, supervisor, team). */
export type AssignmentRef = string;
/** Opaque reference to a request (clarification, change, information). */
export type RequestRef = string;
/** Opaque reference to a deadline definition. */
export type DeadlineRef = string;
/** Opaque identifier of the acting principal (user/service). */
export type ActorId = string;
/** Opaque identifier of the tenant/organization boundary. */
export type TenantId = string;
/** Opaque identifier of a participant (student, supervisor, reviewer). */
export type ParticipantId = string;
/** Opaque identifier of a team. */
export type TeamId = string;
/** Opaque identifier of an academic period (term/semester). */
export type AcademicPeriodId = string;
/** Client-supplied idempotency key for replay-safe intent. */
export type IdempotencyKey = string;

/** ISO-8601 UTC timestamp, e.g. `2026-11-18T12:00:00.000Z`. */
export type IsoTimestamp = string;

/* -------------------------------------------------------------------------- */
/* Status                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Proposal lifecycle status.
 *
 * Allowed transitions (see domain rules):
 *   draft        -> submitted | withdrawn
 *   submitted    -> under_review | withdrawn | rejected | accepted
 *   under_review -> withdrawn | rejected | accepted
 *   withdrawn    -> superseded (via linked resubmission) | (terminal)
 *   accepted     -> superseded (via linked resubmission) | (terminal)
 *   rejected     -> superseded (via linked resubmission) | (terminal)
 *   superseded   -> (terminal)
 */
export const PROPOSAL_STATUSES = [
  'draft',
  'submitted',
  'under_review',
  'withdrawn',
  'accepted',
  'rejected',
  'superseded',
] as const;

export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

/** Statuses that count as an "active" submission for duplicate prevention. */
export const ACTIVE_SUBMISSION_STATUSES: readonly ProposalStatus[] = [
  'submitted',
  'under_review',
  'accepted',
];

/** Statuses from which a proposal may be withdrawn by its owner. */
export const WITHDRAWABLE_STATUSES: readonly ProposalStatus[] = [
  'draft',
  'submitted',
  'under_review',
];

/** Statuses from which a linked resubmission may be created. */
export const RESUBMITTABLE_STATUSES: readonly ProposalStatus[] = [
  'withdrawn',
  'rejected',
  'accepted',
];

/** Terminal statuses: no further transitions are permitted. */
export const TERMINAL_STATUSES: readonly ProposalStatus[] = ['superseded'];

export function isProposalStatus(value: unknown): value is ProposalStatus {
  return (
    typeof value === 'string' &&
    (PROPOSAL_STATUSES as readonly string[]).includes(value)
  );
}

export function isActiveSubmissionStatus(status: ProposalStatus): boolean {
  return ACTIVE_SUBMISSION_STATUSES.includes(status);
}

export function isWithdrawableStatus(status: ProposalStatus): boolean {
  return WITHDRAWABLE_STATUSES.includes(status);
}

export function isResubmittableStatus(status: ProposalStatus): boolean {
  return RESUBMITTABLE_STATUSES.includes(status);
}

export function isTerminalStatus(status: ProposalStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

/* -------------------------------------------------------------------------- */
/* Stable error codes                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Stable, actionable error codes for proposal and workload operations.
 * These values are part of the public API contract and must not be renamed.
 */
export const PROPOSAL_ERROR_CODES = {
  /** Request body failed schema/domain validation. */
  INVALID_INPUT: 'PROPOSAL_INVALID_INPUT',
  /** Caller is not permitted to perform the operation (deny-by-default). */
  FORBIDDEN: 'PROPOSAL_FORBIDDEN',
  /** Resource does not exist or is outside the caller's tenant boundary. */
  NOT_FOUND: 'PROPOSAL_NOT_FOUND',
  /** Requested transition is not allowed from the current status. */
  INVALID_TRANSITION: 'PROPOSAL_INVALID_TRANSITION',
  /** Proposal state changed since the caller read it (optimistic concurrency). */
  STALE_TRANSITION: 'PROPOSAL_STALE_TRANSITION',
  /** An active submission already exists for this call/team/participant. */
  DUPLICATE_ACTIVE_SUBMISSION: 'PROPOSAL_DUPLICATE_ACTIVE_SUBMISSION',
  /** The submission cutoff for the call has passed. */
  CUTOFF_PASSED: 'PROPOSAL_CUTOFF_PASSED',
  /** The withdrawal cutoff for the call has passed. */
  WITHDRAWAL_CUTOFF_PASSED: 'PROPOSAL_WITHDRAWAL_CUTOFF_PASSED',
  /** Resubmission is not permitted by policy for this proposal/call. */
  RESUBMISSION_NOT_PERMITTED: 'PROPOSAL_RESUBMISSION_NOT_PERMITTED',
  /** A resubmission must reference a resubmittable predecessor. */
  RESUBMISSION_PREDECESSOR_INVALID: 'PROPOSAL_RESUBMISSION_PREDECESSOR_INVALID',
  /** A workload limit would be exceeded by this operation. */
  WORKLOAD_LIMIT_EXCEEDED: 'PROPOSAL_WORKLOAD_LIMIT_EXCEEDED',
  /** The referenced form or call version is no longer accepted. */
  VERSION_NOT_ACCEPTED: 'PROPOSAL_VERSION_NOT_ACCEPTED',
  /** Required consent is missing or stale for the accepted form version. */
  CONSENT_REQUIRED: 'PROPOSAL_CONSENT_REQUIRED',
  /** Idempotency key was reused with a different request payload. */
  IDEMPOTENCY_CONFLICT: 'PROPOSAL_IDEMPOTENCY_CONFLICT',
  /** A concurrent operation is in progress for the same resource. */
  CONCURRENT_MODIFICATION: 'PROPOSAL_CONCURRENT_MODIFICATION',
  /** A required downstream dependency failed. */
  DEPENDENCY_UNAVAILABLE: 'PROPOSAL_DEPENDENCY_UNAVAILABLE',
} as const;

export type ProposalErrorCode =
  (typeof PROPOSAL_ERROR_CODES)[keyof typeof PROPOSAL_ERROR_CODES];

/** Structured, log-safe error detail returned to callers. */
export interface ProposalErrorDetail {
  code: ProposalErrorCode;
  /** Human-readable, actionable message. Must not contain private payloads. */
  message: string;
  /** Optional field-level validation issues (field path + reason). */
  fields?: ReadonlyArray<{ path: string; reason: string }>;
  /** Optional identifiers useful for support without exposing content. */
  context?: Readonly<Record<string, string | number | boolean | null>>;
  /** Whether the caller may retry the same request safely. */
  retryable?: boolean;
}

/* -------------------------------------------------------------------------- */
/* Submission snapshot (immutable)                                            */
/* -------------------------------------------------------------------------- */

/**
 * Immutable record of what was accepted at submission time.
 *
 * Freezes the accepted form and call versions, the consent references that
 * were valid at submission, and the decision references known at that point.
 * Never stores consent or decision payloads.
 */
export interface SubmissionSnapshot {
  readonly id: SubmissionSnapshotId;
  readonly proposalId: ProposalId;
  readonly revisionId: RevisionId;
  /** Accepted form definition version at submission time. */
  readonly formVersion: FormVersion;
  /** Accepted call version at submission time. */
  readonly callVersion: CallVersion;
  /** Consent record references valid at submission time (ids only). */
  readonly consentRefs: readonly ConsentRef[];
  /** Decision references known at submission time (ids only). */
  readonly decisionRefs: readonly DecisionRef[];
  /** Server-assigned submission timestamp (UTC). */
  readonly submittedAt: IsoTimestamp;
  /** Actor that performed the submission. */
  readonly submittedBy: ActorId;
  /** Idempotency key that produced this snapshot, for replay safety. */
  readonly idempotencyKey: IdempotencyKey;
  /** Monotonic sequence within the proposal, for deterministic ordering. */
  readonly sequence: number;
}

/** Input used to build a submission snapshot; the server fills server fields. */
export interface SubmissionSnapshotInput {
  readonly revisionId: RevisionId;
  readonly formVersion: FormVersion;
  readonly callVersion: CallVersion;
  readonly consentRefs: readonly ConsentRef[];
  readonly decisionRefs?: readonly DecisionRef[];
}

/* -------------------------------------------------------------------------- */
/* Proposal record                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Persisted proposal aggregate.
 *
 * `previousProposalId` links a resubmission to the proposal it supersedes.
 * `version` supports optimistic concurrency for atomic transitions.
 */
export interface ProposalRecord {
  readonly id: ProposalId;
  readonly tenantId: TenantId;
  readonly callId: string;
  readonly callVersion: CallVersion;
  readonly formVersion: FormVersion;
  readonly teamId: TeamId;
  readonly ownerId: ParticipantId;
  readonly title: string;
  readonly status: ProposalStatus;
  /** Optimistic concurrency token; incremented on every mutation. */
  readonly version: number;
  /** Link to the proposal this one supersedes (resubmission chain). */
  readonly previousProposalId: ProposalId | null;
  /** Root proposal id of the resubmission chain (self for originals). */
  readonly rootProposalId: ProposalId;
  /** Current revision id of the proposal body. */
  readonly currentRevisionId: RevisionId;
  /** Latest immutable submission snapshot, if the proposal was submitted. */
  readonly latestSubmission: SubmissionSnapshot | null;
  /** All immutable submission snapshots, oldest first. */
  readonly submissions: readonly SubmissionSnapshot[];
  /** Academic period the proposal is counted against for workload limits. */
  readonly academicPeriodId: AcademicPeriodId;
  /** Declared weekly effort in hours (used for workload limits). */
  readonly weeklyHours: number;
  /** Participant ids that count toward team-size and workload limits. */
  readonly participantIds: readonly ParticipantId[];
  /** Supervisor participant id, if assigned. */
  readonly supervisorId: ParticipantId | null;
  readonly createdAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
  readonly submittedAt: IsoTimestamp | null;
  readonly withdrawnAt: IsoTimestamp | null;
  readonly decidedAt: IsoTimestamp | null;
}

/* -------------------------------------------------------------------------- */
/* Workload limits (CAPSTONE-046)                                             */
/* -------------------------------------------------------------------------- */

/** Maximum number of concurrent active projects per participant. */
export interface ConcurrentProjectLimit {
  readonly maxConcurrentProjects: number;
  /** Statuses that count as concurrent/active. */
  readonly countedStatuses: readonly ProposalStatus[];
}

/** Maximum declared weekly hours per participant. */
export interface WeeklyTimeLimit {
  readonly maxWeeklyHours: number;
  /** Minimum allowed declared weekly hours (inclusive). */
  readonly minWeeklyHours: number;
}

/** Maximum number of active projects per participant within an academic period. */
export interface AcademicPeriodLimit {
  readonly academicPeriodId: AcademicPeriodId;
  readonly maxProjectsPerPeriod: number;
}

/** Team size bounds for a proposal. */
export interface TeamSizeLimit {
  readonly minTeamSize: number;
  readonly maxTeamSize: number;
}

/** Supervision capacity for a supervisor participant. */
export interface SupervisionCapacityLimit {
  readonly supervisorId: ParticipantId;
  readonly maxSupervisedProjects: number;
  /** Pending reservations that count against capacity. */
  readonly pendingReservationsCounted: boolean;
}

/** Aggregate workload policy applied to a proposal operation. */
export interface WorkloadLimits {
  readonly concurrentProjects: ConcurrentProjectLimit;
  readonly weeklyTime: WeeklyTimeLimit;
  readonly academicPeriod: AcademicPeriodLimit;
  readonly teamSize: TeamSizeLimit;
  readonly supervisionCapacity: SupervisionCapacityLimit;
}

/** A pending reservation that consumes capacity before a decision is made. */
export interface WorkloadReservation {
  readonly id: string;
  readonly proposalId: ProposalId;
  readonly participantId: ParticipantId;
  readonly kind: 'membership' | 'supervision';
  readonly academicPeriodId: AcademicPeriodId;
  readonly weeklyHours: number;
  readonly createdAt: IsoTimestamp;
  readonly expiresAt: IsoTimestamp | null;
}

/** Result of evaluating workload limits for a candidate operation. */
export interface WorkloadCheckResult {
  readonly allowed: boolean;
  readonly violations: readonly WorkloadLimitViolation[];
  /** Snapshot of the usage that was evaluated, for observability. */
  readonly usage: WorkloadUsage;
}

export interface WorkloadUsage {
  readonly concurrentProjects: number;
  readonly weeklyHours: number;
  readonly projectsInAcademicPeriod: number;
  readonly teamSize: number;
  readonly supervisedProjects: number;
  readonly pendingReservations: number;
}

export interface WorkloadLimitViolation {
  readonly code: ProposalErrorCode;
  readonly limit:
    | 'concurrent_projects'
    | 'weekly_hours'
    | 'academic_period'
    | 'team_size'
    | 'supervision_capacity';
  readonly limitValue: number;
  readonly actualValue: number;
  readonly participantId?: ParticipantId;
  readonly message: string;
}

/* -------------------------------------------------------------------------- */
/* Timeline (CAPSTONE-040)                                                    */
/* -------------------------------------------------------------------------- */

/** Discriminator for timeline event kinds. */
export const TIMELINE_EVENT_KINDS = [
  'revision',
  'submission',
  'assignment',
  'decision',
  'request',
  'deadline',
] as const;

export type TimelineEventKind = (typeof TIMELINE_EVENT_KINDS)[number];

/**
 * Common fields for every timeline event.
 *
 * `sequence` is a monotonically increasing integer per proposal and is the
 * primary sort key; `occurredAt` is the secondary key. This guarantees a
 * stable chronological order even when timestamps collide.
 */
export interface TimelineEventBase {
  readonly id: string;
  readonly proposalId: ProposalId;
  readonly kind: TimelineEventKind;
  /** Monotonic per-proposal sequence; primary ordering key. */
  readonly sequence: number;
  /** When the event occurred (UTC); secondary ordering key. */
  readonly occurredAt: IsoTimestamp;
  /** Actor responsible for the event, when applicable. */
  readonly actorId: ActorId | null;
  /** Whether the caller is permitted to see this event. */
  readonly visibility: TimelineVisibility;
}

export type TimelineVisibility = 'public' | 'participant' | 'reviewer' | 'owner';

export interface RevisionTimelineEvent extends TimelineEventBase {
  readonly kind: 'revision';
  readonly revisionId: RevisionId;
  readonly revisionNumber: number;
  readonly summary: string;
}

export interface SubmissionTimelineEvent extends TimelineEventBase {
  readonly kind: 'submission';
  readonly snapshotId: SubmissionSnapshotId;
  readonly formVersion: FormVersion;
  readonly callVersion: CallVersion;
  readonly resubmission: boolean;
  readonly previousProposalId: ProposalId | null;
}

export interface AssignmentTimelineEvent extends TimelineEventBase {
  readonly kind: 'assignment';
  readonly assignmentRef: AssignmentRef;
  readonly assigneeId: ParticipantId;
  readonly role: 'supervisor' | 'reviewer' | 'team_member';
}

export interface DecisionTimelineEvent extends TimelineEventBase {
  readonly kind: 'decision';
  readonly decisionRef: DecisionRef;
  readonly outcome: 'accepted' | 'rejected' | 'changes_requested';
}

export interface RequestTimelineEvent extends TimelineEventBase {
  readonly kind: 'request';
  readonly requestRef: RequestRef;
  readonly requestType: 'clarification' | 'information' | 'change';
  readonly status: 'open' | 'answered' | 'closed';
}

export interface DeadlineTimelineEvent extends TimelineEventBase {
  readonly kind: 'deadline';
  readonly deadlineRef: DeadlineRef;
  readonly deadlineType: 'submission' | 'withdrawal' | 'review' | 'decision';
  readonly dueAt: IsoTimestamp;
  readonly passed: boolean;
}

export type TimelineEvent =
  | RevisionTimelineEvent
  | SubmissionTimelineEvent
  | AssignmentTimelineEvent
  | DecisionTimelineEvent
  | RequestTimelineEvent
  | DeadlineTimelineEvent;

/* -------------------------------------------------------------------------- */
/* Request DTOs                                                               */
/* -------------------------------------------------------------------------- */

/** POST /proposals/:id/submit — CAPSTONE-038 */
export interface SubmitProposalRequest {
  /** Idempotency key for replay-safe intent. Required. */
  readonly idempotencyKey: IdempotencyKey;
  /** Revision being submitted; must match the proposal's current revision. */
  readonly revisionId: RevisionId;
  /** Accepted form version the client validated against. */
  readonly formVersion: FormVersion;
  /** Accepted call version the client validated against. */
  readonly callVersion: CallVersion;
  /** Consent references the client collected for this form version. */
  readonly consentRefs: readonly ConsentRef[];
  /** Optimistic concurrency token observed by the client. */
  readonly expectedVersion: number;
}

/** POST /proposals/:id/withdraw — CAPSTONE-039 */
export interface WithdrawProposalRequest {
  readonly idempotencyKey: IdempotencyKey;
  /** Optimistic concurrency token observed by the client. */
  readonly expectedVersion: number;
  /** Optional, non-sensitive reason code for audit. */
  readonly reasonCode?: string;
}

/** POST /proposals/:id/resubmit — CAPSTONE-039 */
export interface ResubmitProposalRequest {
  readonly idempotencyKey: IdempotencyKey;
  /** Predecessor proposal being superseded. Must be resubmittable. */
  readonly previousProposalId: ProposalId;
  /** New revision id for the resubmitted body. */
  readonly revisionId: RevisionId;
  /** Accepted form version for the new submission. */
  readonly formVersion: FormVersion;
  /** Accepted call version for the new submission. */
  readonly callVersion: CallVersion;
  /**
   * Consent references freshly collected for the new submission.
   * Stale consent from the predecessor is never copied.
   */
  readonly consentRefs: readonly ConsentRef[];
  /** Optimistic concurrency token of the predecessor. */
  readonly expectedPreviousVersion: number;
}

/** GET /proposals/:id/history — CAPSTONE-040 */
export interface ProposalHistoryQuery {
  /** Include timeline events in the response. Defaults to true. */
  readonly includeTimeline?: boolean;
  /** Include submission snapshots in the response. Defaults to true. */
  readonly includeSubmissions?: boolean;
  /** Maximum number of timeline events to return. */
  readonly limit?: number;
  /** Opaque cursor for pagination (sequence-based). */
  readonly cursor?: string;
}

/** POST /proposals/workload/check — CAPSTONE-046 */
export interface WorkloadCheckRequest {
  readonly callId: string;
  readonly academicPeriodId: AcademicPeriodId;
  readonly participantIds: readonly ParticipantId[];
  readonly supervisorId?: ParticipantId | null;
  readonly weeklyHours: number;
  /** Optional proposal id when re-checking an existing proposal. */
  readonly proposalId?: ProposalId;
}

/* -------------------------------------------------------------------------- */
/* Response DTOs                                                              */
/* -------------------------------------------------------------------------- */

/** Response for submit, withdraw, and resubmit operations. */
export interface ProposalMutationResponse {
  readonly proposal: ProposalRecord;
  /** True when the response was replayed from a prior idempotent request. */
  readonly replayed: boolean;
  /** Timeline event produced by this mutation, if any. */
  readonly event: TimelineEvent | null;
}

/** Response for GET /proposals/:id/history. */
export interface ProposalHistoryResponse {
  readonly proposalId: ProposalId;
  readonly status: ProposalStatus;
  readonly previousProposalId: ProposalId | null;
  readonly rootProposalId: ProposalId;
  readonly submissions: readonly SubmissionSnapshot[];
  readonly timeline: readonly TimelineEvent[];
  /** Opaque cursor for the next page, or null when exhausted. */
  readonly nextCursor: string | null;
}

/** Response for POST /proposals/workload/check. */
export interface WorkloadCheckResponse {
  readonly allowed: boolean;
  readonly violations: readonly WorkloadLimitViolation[];
  readonly usage: WorkloadUsage;
}

/* -------------------------------------------------------------------------- */
/* Internal command / context types                                           */
/* -------------------------------------------------------------------------- */

/** Authenticated caller context; tenant boundary is enforced from here. */
export interface ProposalActorContext {
  readonly actorId: ActorId;
  readonly tenantId: TenantId;
  readonly participantId: ParticipantId | null;
  readonly roles: readonly string[];
  readonly permissions: readonly string[];
}

/** Policy configuration resolved for a call at submission time. */
export interface CallPolicy {
  readonly callId: string;
  readonly callVersion: CallVersion;
  readonly acceptedFormVersions: readonly FormVersion[];
  readonly submissionCutoffAt: IsoTimestamp;
  readonly withdrawalCutoffAt: IsoTimestamp;
  readonly resubmissionPermitted: boolean;
  readonly requiredConsentRefs: readonly string[];
  readonly workloadLimits: WorkloadLimits;
}

/** Result of a domain transition attempt. */
export type TransitionResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: ProposalErrorDetail };

export function transitionError(
  code: ProposalErrorCode,
  message: string,
  extra?: Omit<ProposalErrorDetail, 'code' | 'message'>,
): TransitionResult<never> {
  return { ok: false, error: { code, message, ...extra } };
}

export function transitionOk<T>(value: T): TransitionResult<T> {
  return { ok: true, value };
}