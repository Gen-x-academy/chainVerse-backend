export enum ReviewMode {
  BLINDED = 'blinded',
  OPEN = 'open',
}

export enum ReviewRole {
  APPLICANT = 'applicant',
  REVIEWER = 'reviewer',
  SENIOR_REVIEWER = 'senior-reviewer',
  REVIEW_COORDINATOR = 'review-coordinator',
  REVIEW_ADMIN = 'review-admin',
  AUDITOR = 'auditor',
}

export const REVIEWER_ROLES: readonly string[] = [
  ReviewRole.REVIEWER,
  ReviewRole.SENIOR_REVIEWER,
];

export const ADMIN_ROLES: readonly string[] = [
  ReviewRole.REVIEW_ADMIN,
  ReviewRole.REVIEW_COORDINATOR,
];

export const ALL_ROLES: readonly string[] = [
  ...REVIEWER_ROLES,
  ...ADMIN_ROLES,
  ReviewRole.APPLICANT,
  ReviewRole.AUDITOR,
];

export interface ReviewActor {
  tenantId: string;
  actorId: string;
  roles: readonly string[];
}

/**
 * Lifecycle status of a capstone proposal draft (CAPSTONE-033).
 *
 * DRAFT -> SUBMITTED -> UNDER_REVIEW -> (APPROVED | REJECTED)
 * DRAFT -> WITHDRAWN
 * SUBMITTED -> WITHDRAWN
 */
export enum ProposalDraftStatus {
  DRAFT = 'draft',
  SUBMITTED = 'submitted',
  UNDER_REVIEW = 'under-review',
  APPROVED = 'approved',
  REJECTED = 'rejected',
  WITHDRAWN = 'withdrawn',
}

export const PROPOSAL_DRAFT_STATUSES: readonly string[] = [
  ProposalDraftStatus.DRAFT,
  ProposalDraftStatus.SUBMITTED,
  ProposalDraftStatus.UNDER_REVIEW,
  ProposalDraftStatus.APPROVED,
  ProposalDraftStatus.REJECTED,
  ProposalDraftStatus.WITHDRAWN,
];

/** Statuses in which a draft may still be edited/autosaved. */
export const EDITABLE_PROPOSAL_DRAFT_STATUSES: readonly string[] = [
  ProposalDraftStatus.DRAFT,
];

/** Statuses from which a draft may be submitted for review. */
export const SUBMITTABLE_PROPOSAL_DRAFT_STATUSES: readonly string[] = [
  ProposalDraftStatus.DRAFT,
];

/** Statuses from which a draft may be withdrawn. */
export const WITHDRAWABLE_PROPOSAL_DRAFT_STATUSES: readonly string[] = [
  ProposalDraftStatus.DRAFT,
  ProposalDraftStatus.SUBMITTED,
];

/** Statuses that are terminal and cannot transition further. */
export const TERMINAL_PROPOSAL_DRAFT_STATUSES: readonly string[] = [
  ProposalDraftStatus.APPROVED,
  ProposalDraftStatus.REJECTED,
  ProposalDraftStatus.WITHDRAWN,
];

/**
 * Stable, actionable error codes for proposal draft and revision operations
 * (CAPSTONE-033 / CAPSTONE-034). These codes are part of the public API
 * contract and must not be renamed without a versioned migration.
 */
export enum ProposalDraftErrorCode {
  /** Draft does not exist or is not visible to the caller's tenant. */
  NOT_FOUND = 'PROPOSAL_DRAFT_NOT_FOUND',
  /** Caller is not permitted to perform the requested operation. */
  FORBIDDEN = 'PROPOSAL_DRAFT_FORBIDDEN',
  /** Request payload failed validation. */
  VALIDATION_FAILED = 'PROPOSAL_DRAFT_VALIDATION_FAILED',
  /** Requested lifecycle transition is not allowed from the current status. */
  INVALID_TRANSITION = 'PROPOSAL_DRAFT_INVALID_TRANSITION',
  /** Draft is not editable in its current status. */
  NOT_EDITABLE = 'PROPOSAL_DRAFT_NOT_EDITABLE',
  /** Draft is already in a terminal status. */
  TERMINAL_STATE = 'PROPOSAL_DRAFT_TERMINAL_STATE',
  /** Draft is missing required fields for submission. */
  INCOMPLETE = 'PROPOSAL_DRAFT_INCOMPLETE',
  /** Referenced call does not exist or is closed. */
  CALL_UNAVAILABLE = 'PROPOSAL_DRAFT_CALL_UNAVAILABLE',
  /** Optimistic concurrency conflict on the draft revision token. */
  REVISION_CONFLICT = 'PROPOSAL_DRAFT_REVISION_CONFLICT',
  /** Revision token is stale relative to the persisted draft. */
  STALE_REVISION = 'PROPOSAL_DRAFT_STALE_REVISION',
  /** Revision token is malformed or missing. */
  INVALID_REVISION_TOKEN = 'PROPOSAL_DRAFT_INVALID_REVISION_TOKEN',
  /** Autosave payload is older than the persisted field timestamp. */
  STALE_FIELD_TIMESTAMP = 'PROPOSAL_DRAFT_STALE_FIELD_TIMESTAMP',
  /** Idempotency key was reused with a different request payload. */
  IDEMPOTENCY_KEY_REUSED = 'PROPOSAL_DRAFT_IDEMPOTENCY_KEY_REUSED',
  /** A concurrent request already created the same resource. */
  DUPLICATE = 'PROPOSAL_DRAFT_DUPLICATE',
  /** A required downstream dependency failed. */
  DEPENDENCY_FAILURE = 'PROPOSAL_DRAFT_DEPENDENCY_FAILURE',
  /** Request rate limit exceeded. */
  RATE_LIMITED = 'PROPOSAL_DRAFT_RATE_LIMITED',
}

/**
 * Per-field last-modified timestamps used for offline recovery and
 * field-level conflict detection during autosave (CAPSTONE-034).
 *
 * Keys are canonical field names (e.g. `title`, `abstract`, `timeline`);
 * values are ISO-8601 UTC timestamps.
 */
export type ProposalFieldTimestamps = Record<string, string>;

/**
 * Canonical proposal draft field names. Used to validate autosave payloads
 * and to keep field timestamps bounded to known fields.
 */
export const PROPOSAL_DRAFT_FIELDS: readonly string[] = [
  'title',
  'abstract',
  'problem',
  'objectives',
  'methods',
  'expectedOutputs',
  'timeline',
  'risks',
  'resources',
  'preferredRoles',
  'callId',
];

/** Preferred role entry captured on a proposal draft. */
export interface ProposalPreferredRole {
  role: string;
  headcount?: number;
  notes?: string;
}

/** Timeline milestone entry captured on a proposal draft. */
export interface ProposalTimelineEntry {
  label: string;
  startDate?: string;
  endDate?: string;
  description?: string;
}

/** Risk entry captured on a proposal draft. */
export interface ProposalRiskEntry {
  description: string;
  likelihood?: 'low' | 'medium' | 'high';
  impact?: 'low' | 'medium' | 'high';
  mitigation?: string;
}

/** Resource entry captured on a proposal draft. */
export interface ProposalResourceEntry {
  name: string;
  type?: string;
  quantity?: number;
  notes?: string;
}

/**
 * Full editable content of a capstone proposal draft (CAPSTONE-033).
 * Sensitive content in these fields must never be written to logs or
 * public ledgers.
 */
export interface ProposalDraftContent {
  title: string;
  abstract: string;
  problem: string;
  objectives: string;
  methods: string;
  expectedOutputs: string;
  timeline: ProposalTimelineEntry[];
  risks: ProposalRiskEntry[];
  resources: ProposalResourceEntry[];
  preferredRoles: ProposalPreferredRole[];
  callId?: string | null;
}

/** Partial patch applied by an autosave request (CAPSTONE-034). */
export type ProposalDraftPatch = Partial<ProposalDraftContent>;

/** Result of an autosave operation, surfaced to the client for last-saved feedback. */
export interface ProposalAutosaveResult {
  draftId: string;
  revisionToken: string;
  revision: number;
  savedAt: string;
  fieldTimestamps: ProposalFieldTimestamps;
  status: ProposalDraftStatus;
}

/** Conflict detail returned when an autosave or save detects a revision conflict. */
export interface ProposalRevisionConflict {
  code: ProposalDraftErrorCode.REVISION_CONFLICT | ProposalDraftErrorCode.STALE_REVISION;
  expectedRevisionToken: string;
  currentRevisionToken: string;
  currentRevision: number;
  conflictingFields: string[];
  serverFieldTimestamps: ProposalFieldTimestamps;
  serverUpdatedAt: string;
}