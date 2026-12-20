/**
 * Domain types for capstone code-of-conduct enforcement (CAPSTONE-055).
 *
 *  - *Record = stored, full fidelity
 *  - *View   = returned to callers, minimised
 *  - Breach references are restricted: only opaque case ids are stored — never
 *    narrative text, evidence, or reporter identity.
 */

/** Platform roles allowed to administer policies and breach references. */
export const CONDUCT_ADMIN_ROLES = ['admin', 'moderator'] as const;

/** Capstone tracks a conduct policy may apply to. */
export enum ConductTrack {
  CAPSTONE = 'capstone',
  RESEARCH = 'research',
}

/** Lifecycle of a published policy version. */
export enum ConductPolicyStatus {
  /** The only version users must acknowledge for the tracks it covers. */
  CURRENT = 'current',
  /** Replaced by a later version; acknowledgements of it no longer satisfy enforcement if re-acknowledgement was required. */
  SUPERSEDED = 'superseded',
}

/** Acknowledgement standing of a user for one track. */
export enum ConductStanding {
  NOT_ACKNOWLEDGED = 'not_acknowledged',
  CURRENT = 'current',
  REACKNOWLEDGEMENT_REQUIRED = 'reacknowledgement_required',
}

export enum BreachSeverity {
  MINOR = 'minor',
  MAJOR = 'major',
  CRITICAL = 'critical',
}

export enum BreachStatus {
  RECORDED = 'recorded',
  UNDER_REVIEW = 'under_review',
  UPHELD = 'upheld',
  DISMISSED = 'dismissed',
}

export const ALLOWED_BREACH_TRANSITIONS: Record<
  BreachStatus,
  readonly BreachStatus[]
> = {
  [BreachStatus.RECORDED]: [BreachStatus.UNDER_REVIEW, BreachStatus.DISMISSED],
  [BreachStatus.UNDER_REVIEW]: [BreachStatus.UPHELD, BreachStatus.DISMISSED],
  [BreachStatus.UPHELD]: [],
  [BreachStatus.DISMISSED]: [],
};

export interface ConductPolicyRecord {
  id: string;
  tenantId: string;
  /** Monotonic per tenant; first published version is 1. */
  version: number;
  title: string;
  /** SHA-256 of the policy text held by the content system. The text is never stored here. */
  contentDigest: string;
  tracks: ConductTrack[];
  /** When true, acknowledgements of earlier versions stop satisfying enforcement. */
  requiresReacknowledgement: boolean;
  status: ConductPolicyStatus;
  publishedBy: string;
  publishedAt: string;
  supersededAt: string | null;
}

export interface ConductAcknowledgementRecord {
  /** Deterministic: `${userId}:${track}:${policyVersion}` — makes duplicates structurally impossible. */
  id: string;
  tenantId: string;
  userId: string;
  track: ConductTrack;
  policyId: string;
  policyVersion: number;
  acknowledgedAt: string;
}

export interface BreachReferenceRecord {
  id: string;
  tenantId: string;
  /** Opaque id of the case in the restricted trust-and-safety system. */
  caseReference: string;
  subjectUserId: string;
  track: ConductTrack;
  policyVersion: number;
  severity: BreachSeverity;
  status: BreachStatus;
  recordedBy: string;
  recordedAt: string;
  updatedAt: string;
  resolvedBy: string | null;
}

// ── Views ────────────────────────────────────────────────────────────────────

export interface ConductPolicyView {
  id: string;
  version: number;
  title: string;
  contentDigest: string;
  tracks: ConductTrack[];
  requiresReacknowledgement: boolean;
  status: ConductPolicyStatus;
  publishedAt: string;
}

export interface ConductAcknowledgementView {
  id: string;
  userId: string;
  track: ConductTrack;
  policyVersion: number;
  acknowledgedAt: string;
  /** True when this request created the acknowledgement; false when it already existed. */
  created: boolean;
}

export interface ConductStatusView {
  userId: string;
  track: ConductTrack;
  standing: ConductStanding;
  currentPolicyVersion: number | null;
  acknowledgedVersion: number | null;
  /** Whether the user may proceed with capstone activity on this track. */
  compliant: boolean;
}

export interface BreachReferenceView {
  id: string;
  caseReference: string;
  subjectUserId: string;
  track: ConductTrack;
  policyVersion: number;
  severity: BreachSeverity;
  status: BreachStatus;
  recordedAt: string;
  updatedAt: string;
}

// ── Actor / audit / ports ────────────────────────────────────────────────────

export interface ConductActor {
  actorId: string;
  tenantId: string;
  roles: string[];
}

export interface ConductAuditEntry {
  id: string;
  action: string;
  tenantId: string;
  actorId: string;
  actorRoles: readonly string[];
  resourceType: string;
  resourceId: string;
  outcome: 'success' | 'denied' | 'failed';
  fingerprint: string;
  requestHash: string;
  timestamp: string;
}

/** Outbound notification port. Failures must never roll back a conduct decision. */
export interface ConductNotifier {
  reacknowledgementRequired(input: {
    tenantId: string;
    policyVersion: number;
    tracks: ConductTrack[];
  }): Promise<void>;
}

export const CONDUCT_NOTIFIER = Symbol('CONDUCT_NOTIFIER');

// ── Charter acceptance (CAPSTONE-050) ────────────────────────────────────────

/** Platform roles allowed to publish, supersede, and expire charter versions. */
export const CHARTER_ADMIN_ROLES = ['admin', 'moderator'] as const;

/** Roles that may accept a published charter for themselves. */
export const CHARTER_PARTICIPANT_ROLES = [
  'student',
  'participant',
  'mentor',
  'researcher',
] as const;

/** Lifecycle of a charter version. */
export enum CharterStatus {
  DRAFT = 'draft',
  PUBLISHED = 'published',
  SUPERSEDED = 'superseded',
  EXPIRED = 'expired',
}

export const ALLOWED_CHARTER_TRANSITIONS: Record<
  CharterStatus,
  readonly CharterStatus[]
> = {
  [CharterStatus.DRAFT]: [CharterStatus.PUBLISHED],
  [CharterStatus.PUBLISHED]: [CharterStatus.SUPERSEDED, CharterStatus.EXPIRED],
  [CharterStatus.SUPERSEDED]: [],
  [CharterStatus.EXPIRED]: [],
};

/** Lifecycle of a single participant's acceptance of a charter version. */
export enum CharterAcceptanceStatus {
  ACCEPTED = 'accepted',
  EXPIRED = 'expired',
  REVOKED = 'revoked',
}

export const ALLOWED_CHARTER_ACCEPTANCE_TRANSITIONS: Record<
  CharterAcceptanceStatus,
  readonly CharterAcceptanceStatus[]
> = {
  [CharterAcceptanceStatus.ACCEPTED]: [
    CharterAcceptanceStatus.EXPIRED,
    CharterAcceptanceStatus.REVOKED,
  ],
  [CharterAcceptanceStatus.EXPIRED]: [],
  [CharterAcceptanceStatus.REVOKED]: [],
};

/** Stable, actionable error codes for charter acceptance. */
export const CHARTER_ERROR_CODES = {
  INVALID_INPUT: 'CHARTER_INVALID_INPUT',
  INVALID_HASH: 'CHARTER_INVALID_HASH',
  INVALID_NONCE: 'CHARTER_INVALID_NONCE',
  NOT_FOUND: 'CHARTER_NOT_FOUND',
  NOT_PUBLISHED: 'CHARTER_NOT_PUBLISHED',
  STALE_VERSION: 'CHARTER_STALE_VERSION',
  HASH_MISMATCH: 'CHARTER_HASH_MISMATCH',
  EXPIRED: 'CHARTER_EXPIRED',
  UNAUTHORIZED: 'CHARTER_UNAUTHORIZED',
  TENANT_MISMATCH: 'CHARTER_TENANT_MISMATCH',
  CONFLICTING_TRANSITION: 'CHARTER_CONFLICTING_TRANSITION',
  DUPLICATE_INTENT: 'CHARTER_DUPLICATE_INTENT',
  IDEMPOTENCY_CONFLICT: 'CHARTER_IDEMPOTENCY_CONFLICT',
} as const;

export type CharterErrorCode =
  (typeof CHARTER_ERROR_CODES)[keyof typeof CHARTER_ERROR_CODES];

export interface CharterVersionRecord {
  id: string;
  tenantId: string;
  /** Monotonic per tenant; first published version is 1. */
  version: number;
  /** SHA-256 of the charter text held by the content system. The text is never stored here. */
  charterHash: string;
  status: CharterStatus;
  publishedBy: string | null;
  publishedAt: string | null;
  /** ISO timestamp after which acceptance is no longer possible; null means no expiry. */
  expiresAt: string | null;
  supersededAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CharterAcceptanceRecord {
  /** Deterministic: `${tenantId}:${charterId}:${actorId}:${intentNonce}` — makes replays structurally impossible. */
  id: string;
  tenantId: string;
  charterId: string;
  charterVersion: number;
  charterHash: string;
  actorId: string;
  acceptedAt: string;
  /** Acceptance expiry, derived from the charter version expiry at acceptance time. */
  expiresAt: string | null;
  /** Caller-supplied replay-resistant intent nonce, unique per actor and charter. */
  intentNonce: string;
  idempotencyKey: string;
  status: CharterAcceptanceStatus;
}

// ── Charter acceptance views ─────────────────────────────────────────────────

/** Minimised acceptance view: no nonce, idempotency key, or raw hash payloads beyond the digest. */
export interface CharterAcceptanceView {
  id: string;
  charterId: string;
  charterVersion: number;
  charterHash: string;
  actorId: string;
  acceptedAt: string;
  expiresAt: string | null;
  status: CharterAcceptanceStatus;
  /** True when this request created the acceptance; false when it already existed. */
  created: boolean;
}

export interface CharterVersionView {
  id: string;
  version: number;
  charterHash: string;
  status: CharterStatus;
  publishedAt: string | null;
  expiresAt: string | null;
}

// ── Charter acceptance actor / audit / ports ─────────────────────────────────

export interface CharterAcceptanceActor {
  actorId: string;
  tenantId: string;
  roles: string[];
}

export interface CharterAcceptanceAuditEntry {
  id: string;
  action: string;
  tenantId: string;
  actorId: string;
  actorRoles: readonly string[];
  resourceType: string;
  resourceId: string;
  outcome: 'success' | 'denied' | 'failed';
  fingerprint: string;
  requestHash: string;
  timestamp: string;
}

/** Outbound notification port. Failures must never roll back a recorded acceptance. */
export interface CharterAcceptanceNotifier {
  charterAccepted(input: {
    tenantId: string;
    charterId: string;
    charterVersion: number;
    actorId: string;
  }): Promise<void>;
}

export const CHARTER_ACCEPTANCE_NOTIFIER = Symbol('CHARTER_ACCEPTANCE_NOTIFIER');
