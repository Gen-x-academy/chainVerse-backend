/**
 * Project Charters domain types (CAPSTONE-049).
 *
 * Captures the charter aggregate and all required sections:
 * scope, outcomes, roles, governance, communication, timeline, funding,
 * IP, data, publication, conduct, plus accepted term versions.
 *
 * Sensitive fields are explicitly marked with `@sensitive` so that
 * serializers, audit writers and log redactors can strip them.
 */

/* -------------------------------------------------------------------------- */
/* Lifecycle                                                                  */
/* -------------------------------------------------------------------------- */

export const CHARTER_STATUSES = [
  'draft',
  'in_review',
  'changes_requested',
  'approved',
  'active',
  'superseded',
  'archived',
] as const;

export type CharterStatus = (typeof CHARTER_STATUSES)[number];

/**
 * Allowed lifecycle transitions. Any transition not present here is rejected
 * with `CHARTER_INVALID_TRANSITION`.
 */
export const CHARTER_TRANSITIONS: Readonly<Record<CharterStatus, readonly CharterStatus[]>> = {
  draft: ['in_review', 'archived'],
  in_review: ['approved', 'changes_requested', 'draft', 'archived'],
  changes_requested: ['draft', 'in_review', 'archived'],
  approved: ['active', 'superseded', 'archived'],
  active: ['superseded', 'archived'],
  superseded: ['archived'],
  archived: [],
} as const;

/** Statuses in which the charter content is mutable. */
export const CHARTER_EDITABLE_STATUSES: readonly CharterStatus[] = [
  'draft',
  'changes_requested',
] as const;

/** Statuses that count as "live" for downstream consumers. */
export const CHARTER_LIVE_STATUSES: readonly CharterStatus[] = ['approved', 'active'] as const;

/* -------------------------------------------------------------------------- */
/* Stable error codes                                                         */
/* -------------------------------------------------------------------------- */

export const CHARTER_ERROR_CODES = {
  CHARTER_NOT_FOUND: 'CHARTER_NOT_FOUND',
  CHARTER_ALREADY_EXISTS: 'CHARTER_ALREADY_EXISTS',
  CHARTER_INVALID_TRANSITION: 'CHARTER_INVALID_TRANSITION',
  CHARTER_STALE_VERSION: 'CHARTER_STALE_VERSION',
  CHARTER_NOT_EDITABLE: 'CHARTER_NOT_EDITABLE',
  CHARTER_VALIDATION_FAILED: 'CHARTER_VALIDATION_FAILED',
  CHARTER_SECTION_MISSING: 'CHARTER_SECTION_MISSING',
  CHARTER_TERMS_NOT_ACCEPTED: 'CHARTER_TERMS_NOT_ACCEPTED',
  CHARTER_TERMS_VERSION_UNSUPPORTED: 'CHARTER_TERMS_VERSION_UNSUPPORTED',
  CHARTER_FORBIDDEN: 'CHARTER_FORBIDDEN',
  CHARTER_TENANT_MISMATCH: 'CHARTER_TENANT_MISMATCH',
  CHARTER_CONFLICT: 'CHARTER_CONFLICT',
  CHARTER_DEPENDENCY_UNAVAILABLE: 'CHARTER_DEPENDENCY_UNAVAILABLE',
  CHARTER_IDEMPOTENCY_CONFLICT: 'CHARTER_IDEMPOTENCY_CONFLICT',
} as const;

export type CharterErrorCode = (typeof CHARTER_ERROR_CODES)[keyof typeof CHARTER_ERROR_CODES];

/** Stable, actionable error payload returned by the API layer. */
export interface CharterError {
  code: CharterErrorCode;
  message: string;
  /** Optional machine-readable field path, e.g. `sections.funding.currency`. */
  field?: string;
  /** Optional current state for transition/version conflicts. */
  details?: Record<string, string | number | boolean | null>;
}

/* -------------------------------------------------------------------------- */
/* Accepted term versions                                                     */
/* -------------------------------------------------------------------------- */

/** Canonical identifiers for the term documents a charter must accept. */
export const CHARTER_TERM_KEYS = [
  'code_of_conduct',
  'ip_policy',
  'data_policy',
  'publication_policy',
  'funding_policy',
  'governance_policy',
] as const;

export type CharterTermKey = (typeof CHARTER_TERM_KEYS)[number];

/** A single accepted term document version. */
export interface AcceptedTermVersion {
  key: CharterTermKey;
  /** Semantic version of the accepted document, e.g. `2.1.0`. */
  version: string;
  /** ISO-8601 timestamp of acceptance. */
  acceptedAt: string;
  /** Actor who accepted the terms. */
  acceptedBy: string;
  /** Optional content hash of the accepted document for tamper evidence. */
  documentHash?: string;
}

/* -------------------------------------------------------------------------- */
/* Charter sections                                                           */
/* -------------------------------------------------------------------------- */

export interface CharterScopeSection {
  summary: string;
  inScope: string[];
  outOfScope: string[];
  /** Optional list of linked work item references (e.g. CAPSTONE-049). */
  linkedWorkItems?: string[];
}

export interface CharterOutcomeSection {
  objectives: Array<{
    id: string;
    statement: string;
    /** Optional measurable success metric. */
    metric?: string;
    targetDate?: string;
  }>;
  successCriteria: string[];
}

export interface CharterRoleAssignment {
  /** Role key, e.g. `principal_investigator`, `mentor`, `reviewer`. */
  role: string;
  /** Actor identifier (user id). */
  actorId: string;
  /** Optional display name; treated as non-sensitive directory data. */
  displayName?: string;
  responsibilities?: string[];
  /** Whether this role may approve the charter. */
  canApprove?: boolean;
}

export interface CharterRolesSection {
  assignments: CharterRoleAssignment[];
  /** Actor id of the accountable owner. */
  ownerId: string;
}

export interface CharterGovernanceSection {
  decisionModel: 'consensus' | 'majority' | 'owner_decides' | 'steering_committee';
  approvers: string[];
  reviewCadence?: string;
  escalationPath?: string[];
  conflictOfInterestPolicy?: string;
}

export interface CharterCommunicationSection {
  channels: Array<{
    name: string;
    purpose: string;
    /** Optional URL; must not embed credentials or private tokens. */
    url?: string;
    cadence?: string;
  }>;
  meetingCadence?: string;
  reportingCadence?: string;
  /** @sensitive Contact addresses must be redacted from logs and audit payloads. */
  contactEmails?: string[];
}

export interface CharterTimelineMilestone {
  id: string;
  name: string;
  /** ISO-8601 date (YYYY-MM-DD). */
  dueDate: string;
  ownerId?: string;
  status?: 'planned' | 'in_progress' | 'done' | 'at_risk' | 'cancelled';
}

export interface CharterTimelineSection {
  startDate: string;
  endDate: string;
  milestones: CharterTimelineMilestone[];
}

export interface CharterFundingSection {
  /** Whether the project requires funding. */
  requiresFunding: boolean;
  currency?: string;
  totalBudget?: number;
  fundingSources?: Array<{
    name: string;
    amount?: number;
    /** @sensitive Bank/account references must never be persisted in clear text. */
    accountReference?: string;
  }>;
  /** @sensitive Free-form financial notes may contain private details. */
  notes?: string;
}

export interface CharterIpSection {
  ownership: 'institution' | 'contributors' | 'shared' | 'sponsor' | 'other';
  ownershipDetail?: string;
  license?: string;
  priorArt?: string[];
  /** @sensitive Contract or legal references may contain private identifiers. */
  legalReferences?: string[];
}

export interface CharterDataSection {
  dataTypes: string[];
  /** @sensitive Data sources may name private systems or individuals. */
  sources?: string[];
  retentionPeriod?: string;
  /** @sensitive Storage locations may reveal internal infrastructure. */
  storageLocations?: string[];
  accessControls?: string[];
  personalDataInvolved: boolean;
  ethicsApprovalRequired?: boolean;
  ethicsApprovalReference?: string;
}

export interface CharterPublicationSection {
  intendsToPublish: boolean;
  venues?: string[];
  authorshipPolicy?: string;
  embargoUntil?: string;
  openAccess?: boolean;
  /** @sensitive Pre-publication drafts or private reviewer notes. */
  privateNotes?: string;
}

export interface CharterConductSection {
  codeOfConductAccepted: boolean;
  reportingContact?: string;
  /** @sensitive Incident or accommodation details. */
  accommodations?: string;
  acknowledgement: string;
}

export interface CharterSections {
  scope: CharterScopeSection;
  outcomes: CharterOutcomeSection;
  roles: CharterRolesSection;
  governance: CharterGovernanceSection;
  communication: CharterCommunicationSection;
  timeline: CharterTimelineSection;
  funding: CharterFundingSection;
  ip: CharterIpSection;
  data: CharterDataSection;
  publication: CharterPublicationSection;
  conduct: CharterConductSection;
}

export const REQUIRED_CHARTER_SECTIONS = [
  'scope',
  'outcomes',
  'roles',
  'governance',
  'communication',
  'timeline',
  'funding',
  'ip',
  'data',
  'publication',
  'conduct',
] as const;

export type RequiredCharterSection = (typeof REQUIRED_CHARTER_SECTIONS)[number];

/* -------------------------------------------------------------------------- */
/* Aggregate                                                                  */
/* -------------------------------------------------------------------------- */

export interface ProjectCharter {
  id: string;
  tenantId: string;
  projectId: string;
  /** Human-readable charter title. */
  title: string;
  /** Monotonic version for optimistic concurrency. */
  version: number;
  status: CharterStatus;
  sections: CharterSections;
  acceptedTerms: AcceptedTermVersion[];
  /** Actor who created the charter. */
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
  /** Set when the charter is approved. */
  approvedBy?: string;
  approvedAt?: string;
  /** Set when the charter is superseded by a newer charter. */
  supersededBy?: string;
  /** Optional reason recorded on rejection/archival. */
  statusReason?: string;
}

/* -------------------------------------------------------------------------- */
/* Audit                                                                      */
/* -------------------------------------------------------------------------- */

export const CHARTER_AUDIT_ACTIONS = [
  'charter.created',
  'charter.updated',
  'charter.submitted',
  'charter.approved',
  'charter.changes_requested',
  'charter.activated',
  'charter.superseded',
  'charter.archived',
  'charter.terms_accepted',
] as const;

export type CharterAuditAction = (typeof CHARTER_AUDIT_ACTIONS)[number];

/**
 * Audit entry shape. Must never contain private payloads: only identifiers,
 * action names, status transitions and redacted field paths are recorded.
 */
export interface CharterAuditEntry {
  id: string;
  tenantId: string;
  charterId: string;
  projectId: string;
  action: CharterAuditAction;
  actorId: string;
  /** Status before the action, when applicable. */
  fromStatus?: CharterStatus;
  /** Status after the action, when applicable. */
  toStatus?: CharterStatus;
  /** Charter version after the action. */
  version: number;
  /** Paths of sensitive fields that were redacted, never their values. */
  redactedFields?: string[];
  /** Correlation id for tracing across services. */
  correlationId?: string;
  occurredAt: string;
}

/* -------------------------------------------------------------------------- */
/* Request / response DTOs                                                    */
/* -------------------------------------------------------------------------- */

export interface CreateCharterRequest {
  projectId: string;
  title: string;
  sections: CharterSections;
  acceptedTerms: AcceptedTermVersion[];
  /** Optional client-supplied idempotency key. */
  idempotencyKey?: string;
}

export interface UpdateCharterRequest {
  title?: string;
  sections?: Partial<CharterSections>;
  acceptedTerms?: AcceptedTermVersion[];
  /** Required for optimistic concurrency; must match the stored version. */
  expectedVersion: number;
  idempotencyKey?: string;
}

export interface TransitionCharterRequest {
  /** Target status. */
  status: CharterStatus;
  expectedVersion: number;
  reason?: string;
  idempotencyKey?: string;
}

export interface ListChartersQuery {
  projectId?: string;
  status?: CharterStatus;
  limit?: number;
  cursor?: string;
}

export interface CharterResponse {
  id: string;
  tenantId: string;
  projectId: string;
  title: string;
  version: number;
  status: CharterStatus;
  sections: CharterSections;
  acceptedTerms: AcceptedTermVersion[];
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
  approvedBy?: string;
  approvedAt?: string;
  supersededBy?: string;
  statusReason?: string;
}

export interface CharterListResponse {
  items: CharterResponse[];
  nextCursor?: string;
}

/**
 * Fields that must be redacted before a charter is written to logs, audit
 * payloads or non-privileged responses.
 */
export const CHARTER_SENSITIVE_FIELD_PATHS: readonly string[] = [
  'sections.communication.contactEmails',
  'sections.funding.fundingSources[].accountReference',
  'sections.funding.notes',
  'sections.ip.legalReferences',
  'sections.data.sources',
  'sections.data.storageLocations',
  'sections.publication.privateNotes',
  'sections.conduct.accommodations',
] as const;

/* -------------------------------------------------------------------------- */
/* Transition guards                                                          */
/* -------------------------------------------------------------------------- */

export interface TransitionGuardContext {
  charter: Pick<ProjectCharter, 'status' | 'version' | 'sections' | 'acceptedTerms'>;
  targetStatus: CharterStatus;
  expectedVersion: number;
  actorId: string;
  /** Whether the actor is permitted to approve this charter. */
  canApprove?: boolean;
}

export interface TransitionGuardResult {
  allowed: boolean;
  error?: CharterError;
}

/** Returns true when the transition is structurally permitted. */
export function isTransitionAllowed(from: CharterStatus, to: CharterStatus): boolean {
  return CHARTER_TRANSITIONS[from]?.includes(to) ?? false;
}

/** Returns true when the charter content may be edited in the given status. */
export function isCharterEditable(status: CharterStatus): boolean {
  return CHARTER_EDITABLE_STATUSES.includes(status);
}

/** Returns true when the charter is live for downstream consumers. */
export function isCharterLive(status: CharterStatus): boolean {
  return CHARTER_LIVE_STATUSES.includes(status);
}

/** Returns true when every required section is present on the payload. */
export function hasAllRequiredSections(sections: Partial<CharterSections> | undefined): boolean {
  if (!sections) return false;
  return REQUIRED_CHARTER_SECTIONS.every((key) => sections[key] !== undefined && sections[key] !== null);
}

/** Returns true when all canonical term keys have an accepted version. */
export function hasAllAcceptedTerms(terms: readonly AcceptedTermVersion[] | undefined): boolean {
  if (!terms || terms.length === 0) return false;
  const accepted = new Set(terms.map((t) => t.key));
  return CHARTER_TERM_KEYS.every((key) => accepted.has(key));
}

/**
 * Evaluates a lifecycle transition against structural, version, section and
 * authorization guards. Returns a stable error code on rejection.
 */
export function evaluateTransitionGuard(ctx: TransitionGuardContext): TransitionGuardResult {
  const { charter, targetStatus, expectedVersion, canApprove } = ctx;

  if (!isTransitionAllowed(charter.status, targetStatus)) {
    return {
      allowed: false,
      error: {
        code: CHARTER_ERROR_CODES.CHARTER_INVALID_TRANSITION,
        message: `Cannot transition charter from '${charter.status}' to '${targetStatus}'.`,
        details: { from: charter.status, to: targetStatus },
      },
    };
  }

  if (charter.version !== expectedVersion) {
    return {
      allowed: false,
      error: {
        code: CHARTER_ERROR_CODES.CHARTER_STALE_VERSION,
        message: 'Charter has been modified since it was read; refresh and retry.',
        details: { expectedVersion, currentVersion: charter.version },
      },
    };
  }

  if (targetStatus === 'in_review') {
    if (!hasAllRequiredSections(charter.sections)) {
      return {
        allowed: false,
        error: {
          code: CHARTER_ERROR_CODES.CHARTER_SECTION_MISSING,
          message: 'All required charter sections must be completed before review.',
        },
      };
    }
    if (!hasAllAcceptedTerms(charter.acceptedTerms)) {
      return {
        allowed: false,
        error: {
          code: CHARTER_ERROR_CODES.CHARTER_TERMS_NOT_ACCEPTED,
          message: 'All required term versions must be accepted before review.',
        },
      };
    }
  }

  if (targetStatus === 'approved' && !canApprove) {
    return {
      allowed: false,
      error: {
        code: CHARTER_ERROR_CODES.CHARTER_FORBIDDEN,
        message: 'Actor is not permitted to approve this charter.',
      },
    };
  }

  return { allowed: true };
}