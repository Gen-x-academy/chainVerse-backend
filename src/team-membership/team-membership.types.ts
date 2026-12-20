/**
 * Team membership domain types for CAPSTONE-047 (#1557).
 *
 * This module models team membership lifecycle changes (join, leave, removal,
 * role change, substitution) with effective dating, optimistic concurrency,
 * idempotency, and auditability. All records are tenant-scoped.
 */

/** Roles a team member may hold within a team. */
export enum TeamMembershipRole {
  OWNER = 'OWNER',
  MANAGER = 'MANAGER',
  REVIEWER = 'REVIEWER',
  CONTRIBUTOR = 'CONTRIBUTOR',
  OBSERVER = 'OBSERVER',
}

/** Lifecycle status of a membership record. */
export enum TeamMembershipStatus {
  INVITED = 'INVITED',
  PENDING = 'PENDING',
  ACTIVE = 'ACTIVE',
  SUSPENDED = 'SUSPENDED',
  LEFT = 'LEFT',
  REMOVED = 'REMOVED',
  EXPIRED = 'EXPIRED',
}

/** Kinds of membership transitions supported by the domain. */
export enum TeamMembershipTransitionType {
  JOIN = 'JOIN',
  LEAVE = 'LEAVE',
  REMOVAL = 'REMOVAL',
  ROLE_CHANGE = 'ROLE_CHANGE',
  SUBSTITUTION = 'SUBSTITUTION',
  EFFECTIVE_DATE_CHANGE = 'EFFECTIVE_DATE_CHANGE',
}

/** Stable, actionable domain error codes for membership operations. */
export enum TeamMembershipErrorCode {
  // Input / validation
  INVALID_INPUT = 'TEAM_MEMBERSHIP_INVALID_INPUT',
  INVALID_EFFECTIVE_RANGE = 'TEAM_MEMBERSHIP_INVALID_EFFECTIVE_RANGE',
  INVALID_ROLE = 'TEAM_MEMBERSHIP_INVALID_ROLE',
  INVALID_TRANSITION = 'TEAM_MEMBERSHIP_INVALID_TRANSITION',

  // Tenant / authorization boundaries
  TENANT_BOUNDARY_VIOLATION = 'TEAM_MEMBERSHIP_TENANT_BOUNDARY_VIOLATION',
  FORBIDDEN = 'TEAM_MEMBERSHIP_FORBIDDEN',
  ACTOR_NOT_AUTHORIZED = 'TEAM_MEMBERSHIP_ACTOR_NOT_AUTHORIZED',

  // Concurrency / idempotency
  VERSION_CONFLICT = 'TEAM_MEMBERSHIP_VERSION_CONFLICT',
  STALE_TRANSITION = 'TEAM_MEMBERSHIP_STALE_TRANSITION',
  IDEMPOTENCY_CONFLICT = 'TEAM_MEMBERSHIP_IDEMPOTENCY_CONFLICT',
  DUPLICATE_MEMBERSHIP = 'TEAM_MEMBERSHIP_DUPLICATE',

  // Not found
  MEMBERSHIP_NOT_FOUND = 'TEAM_MEMBERSHIP_NOT_FOUND',
  TEAM_NOT_FOUND = 'TEAM_MEMBERSHIP_TEAM_NOT_FOUND',
  USER_NOT_FOUND = 'TEAM_MEMBERSHIP_USER_NOT_FOUND',

  // Ownership invariants
  OWNERSHIP_LAST_OWNER = 'TEAM_MEMBERSHIP_OWNERSHIP_LAST_OWNER',
  OWNERSHIP_TRANSFER_REQUIRED = 'TEAM_MEMBERSHIP_OWNERSHIP_TRANSFER_REQUIRED',
  OWNERSHIP_PROTECTED = 'TEAM_MEMBERSHIP_OWNERSHIP_PROTECTED',

  // Funding invariants
  FUNDING_ACTIVE_GRANT = 'TEAM_MEMBERSHIP_FUNDING_ACTIVE_GRANT',
  FUNDING_OWNER_REQUIRED = 'TEAM_MEMBERSHIP_FUNDING_OWNER_REQUIRED',
  FUNDING_SETTLEMENT_PENDING = 'TEAM_MEMBERSHIP_FUNDING_SETTLEMENT_PENDING',

  // Review history invariants
  REVIEW_HISTORY_PROTECTED = 'TEAM_MEMBERSHIP_REVIEW_HISTORY_PROTECTED',
  REVIEW_ASSIGNMENT_ACTIVE = 'TEAM_MEMBERSHIP_REVIEW_ASSIGNMENT_ACTIVE',
  REVIEW_CONFLICT_OF_INTEREST = 'TEAM_MEMBERSHIP_REVIEW_CONFLICT_OF_INTEREST',

  // Dependency failures
  DEPENDENCY_UNAVAILABLE = 'TEAM_MEMBERSHIP_DEPENDENCY_UNAVAILABLE',
  INTERNAL_ERROR = 'TEAM_MEMBERSHIP_INTERNAL_ERROR',
}

/** Actor context for a membership change request. */
export interface TeamMembershipActorContext {
  /** Authenticated user performing the change. */
  actorUserId: string;
  /** Tenant the actor belongs to; must match the target membership tenant. */
  tenantId: string;
  /** Roles held by the actor (used for deny-by-default authorization). */
  roles: string[];
  /** Optional correlation id for tracing/audit. */
  correlationId?: string;
  /** Optional request id for tracing/audit. */
  requestId?: string;
  /** Whether the actor is a platform/service actor (still tenant-scoped). */
  isServiceActor?: boolean;
}

/** Core persisted membership record. */
export interface TeamMembershipRecord {
  id: string;
  tenantId: string;
  projectId: string;
  teamId: string;
  userId: string;
  role: TeamMembershipRole;
  status: TeamMembershipStatus;
  /** ISO-8601 timestamp from which the membership is effective. */
  effectiveFrom: string;
  /** ISO-8601 timestamp until which the membership is effective, if bounded. */
  effectiveTo: string | null;
  /** Optimistic concurrency version; incremented on every mutation. */
  version: number;
  createdAt: string;
  updatedAt: string;
  /** User id that created the record. */
  createdBy: string;
  /** User id that last updated the record. */
  updatedBy: string;
  /** Optional substitution linkage: the member this record substitutes for. */
  substitutesUserId?: string | null;
  /** Optional substitution linkage: the member substituted by this record. */
  substitutedByUserId?: string | null;
  /** Optional reason/note for the change (non-sensitive). */
  reason?: string | null;
}

/** Idempotency receipt persisted for a membership mutation. */
export interface TeamMembershipIdempotencyReceipt {
  id: string;
  tenantId: string;
  /** Caller-supplied idempotency key, unique per tenant + operation scope. */
  idempotencyKey: string;
  /** Operation/transition type the key applies to. */
  transitionType: TeamMembershipTransitionType;
  /** Hash of the normalized request payload to detect key reuse with different input. */
  requestHash: string;
  /** Resulting membership id, if the operation created or targeted one. */
  membershipId: string | null;
  /** Resulting membership version, if applicable. */
  membershipVersion: number | null;
  /** HTTP-like status code or domain outcome code of the stored result. */
  outcomeCode: string;
  /** Serialized response view (no private payloads) for replay. */
  responseSnapshot: Record<string, unknown> | null;
  createdAt: string;
  expiresAt: string;
}

/** Audit entry for a membership change. Contains no private payloads. */
export interface TeamMembershipAuditEntry {
  id: string;
  tenantId: string;
  projectId: string;
  teamId: string;
  membershipId: string;
  transitionType: TeamMembershipTransitionType;
  actorUserId: string;
  /** Target user affected by the transition. */
  targetUserId: string;
  /** Previous role/status snapshot (non-sensitive). */
  previousRole: TeamMembershipRole | null;
  previousStatus: TeamMembershipStatus | null;
  /** New role/status snapshot (non-sensitive). */
  newRole: TeamMembershipRole | null;
  newStatus: TeamMembershipStatus | null;
  previousEffectiveFrom: string | null;
  previousEffectiveTo: string | null;
  newEffectiveFrom: string | null;
  newEffectiveTo: string | null;
  /** Membership version after the transition. */
  membershipVersion: number;
  /** Idempotency key used, if any. */
  idempotencyKey: string | null;
  correlationId: string | null;
  requestId: string | null;
  /** Non-sensitive reason/note. */
  reason: string | null;
  createdAt: string;
}

/** Result of a successful membership mutation. */
export interface TeamMembershipMutationResult {
  membership: TeamMembershipRecord;
  auditEntry: TeamMembershipAuditEntry;
  /** True when the result was replayed from an idempotency receipt. */
  replayed: boolean;
}

/** Response view for a membership record (sensitive fields minimized). */
export interface TeamMembershipView {
  id: string;
  tenantId: string;
  projectId: string;
  teamId: string;
  userId: string;
  role: TeamMembershipRole;
  status: TeamMembershipStatus;
  effectiveFrom: string;
  effectiveTo: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  substitutesUserId: string | null;
  substitutedByUserId: string | null;
}

/** Response view for a membership mutation. */
export interface TeamMembershipMutationView {
  membership: TeamMembershipView;
  replayed: boolean;
}

/** Paginated list response view for memberships. */
export interface TeamMembershipListView {
  items: TeamMembershipView[];
  total: number;
  page: number;
  pageSize: number;
}

/** Structured domain error payload. */
export interface TeamMembershipErrorPayload {
  code: TeamMembershipErrorCode;
  message: string;
  /** Optional non-sensitive details for actionable errors. */
  details?: Record<string, unknown>;
  /** Optional current version for conflict errors. */
  currentVersion?: number;
  /** Optional expected version for conflict errors. */
  expectedVersion?: number;
}