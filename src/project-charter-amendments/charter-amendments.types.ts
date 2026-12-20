/**
 * CAPSTONE-052 — Amend active project charters.
 *
 * An amendment is a versioned proposal against the currently active charter
 * version: it carries an impact preview, the approvals required before it
 * may take effect, an effective date, and — once effective — an immutable
 * snapshot of the new charter version. Prior versions are never mutated.
 */

export enum CharterProjectRole {
  OWNER = 'owner',
  APPROVER = 'approver',
  REVIEWER = 'reviewer',
  VIEWER = 'viewer',
}

export enum CharterSection {
  SCOPE = 'scope',
  OUTCOMES = 'outcomes',
  ROLES = 'roles',
  GOVERNANCE = 'governance',
  COMMUNICATION = 'communication',
  TIMELINE = 'timeline',
  FUNDING = 'funding',
  INTELLECTUAL_PROPERTY = 'intellectual_property',
  DATA = 'data',
  PUBLICATION = 'publication',
  CONDUCT = 'conduct',
  ACCEPTED_TERMS = 'accepted_terms',
}

/** Sections whose proposed content is never shown to plain viewers. */
export const SENSITIVE_CHARTER_SECTIONS: ReadonlySet<CharterSection> = new Set([
  CharterSection.FUNDING,
  CharterSection.INTELLECTUAL_PROPERTY,
  CharterSection.DATA,
  CharterSection.CONDUCT,
]);

/** Sections whose change forces members to re-accept charter terms. */
export const REACCEPTANCE_SECTIONS: ReadonlySet<CharterSection> = new Set([
  CharterSection.GOVERNANCE,
  CharterSection.FUNDING,
  CharterSection.INTELLECTUAL_PROPERTY,
  CharterSection.DATA,
  CharterSection.CONDUCT,
  CharterSection.ACCEPTED_TERMS,
]);

export enum AmendmentStatus {
  PROPOSED = 'proposed',
  APPROVED = 'approved',
  REJECTED = 'rejected',
  WITHDRAWN = 'withdrawn',
  EFFECTIVE = 'effective',
  SUPERSEDED = 'superseded',
}

export const ALLOWED_AMENDMENT_TRANSITIONS: Readonly<
  Record<AmendmentStatus, readonly AmendmentStatus[]>
> = {
  [AmendmentStatus.PROPOSED]: [
    AmendmentStatus.APPROVED,
    AmendmentStatus.REJECTED,
    AmendmentStatus.WITHDRAWN,
    AmendmentStatus.SUPERSEDED,
  ],
  [AmendmentStatus.APPROVED]: [
    AmendmentStatus.EFFECTIVE,
    AmendmentStatus.WITHDRAWN,
    AmendmentStatus.SUPERSEDED,
  ],
  [AmendmentStatus.REJECTED]: [],
  [AmendmentStatus.WITHDRAWN]: [],
  [AmendmentStatus.EFFECTIVE]: [],
  [AmendmentStatus.SUPERSEDED]: [],
};

export interface CharterAmendmentsActor {
  actorId: string;
  tenantId: string;
  /** Platform roles (admin, moderator, tutor, student). */
  roles: string[];
}

/** The active charter an amendment is proposed against (head pointer). */
export interface ActiveCharterHead {
  tenantId: string;
  charterId: string;
  projectId: string;
  /** Version currently in force; only an effective amendment moves it. */
  currentVersion: number;
  members: Record<string, CharterProjectRole>;
}

export interface CharterSectionChange {
  section: CharterSection;
  /** Short, non-sensitive description of what changes. */
  summary: string;
  /** Proposed replacement content. Private: minimised in views/audit. */
  content: string;
  contentHash: string;
}

export interface AmendmentApproval {
  approverId: string;
  decision: 'approved' | 'rejected';
  decidedAt: string;
  /** Hash of the optional reason; the reason itself stays private. */
  reasonHash?: string;
}

export interface AmendmentImpactPreview {
  changedSections: CharterSection[];
  sensitiveSections: CharterSection[];
  requiresTermsReacceptance: boolean;
  requiredApprovals: number;
  /** Deterministic flags, e.g. `funding_change`, `timeline_change`. */
  flags: string[];
}

export interface CharterAmendmentRecord {
  id: string;
  tenantId: string;
  charterId: string;
  projectId: string;
  title: string;
  /** Hash of the private rationale; never the rationale in audit/views. */
  rationaleHash: string;
  rationale: string;
  baseVersion: number;
  proposedVersion: number;
  /** Optimistic-concurrency revision of the amendment itself. */
  revision: number;
  status: AmendmentStatus;
  changes: CharterSectionChange[];
  impact: AmendmentImpactPreview;
  requiredApprovers: string[];
  approvals: AmendmentApproval[];
  effectiveDate: string;
  proposedBy: string;
  createdAt: string;
  updatedAt: string;
  effectiveAt?: string;
}

/** Immutable snapshot created when an amendment takes effect. */
export interface CharterVersionSnapshot {
  tenantId: string;
  charterId: string;
  projectId: string;
  version: number;
  previousVersion: number;
  amendmentId: string;
  changedSections: CharterSection[];
  /** Hash over the applied section contents; content stays in the amendment. */
  contentHash: string;
  effectiveDate: string;
  effectiveAt: string;
  appliedBy: string;
}

export interface AmendmentChangeView {
  section: CharterSection;
  summary: string;
  contentHash: string;
  /** Present only for privileged readers; omitted for viewers/sensitive. */
  content?: string;
}

export interface CharterAmendmentView {
  id: string;
  tenantId: string;
  charterId: string;
  projectId: string;
  title: string;
  baseVersion: number;
  proposedVersion: number;
  revision: number;
  status: AmendmentStatus;
  changes: AmendmentChangeView[];
  impact: AmendmentImpactPreview;
  requiredApprovers: string[];
  approvals: AmendmentApproval[];
  pendingApprovers: string[];
  effectiveDate: string;
  proposedBy: string;
  createdAt: string;
  updatedAt: string;
  effectiveAt?: string;
}

export interface CharterAmendmentAuditEntry {
  id: string;
  action: string;
  tenantId: string;
  actorId: string;
  actorRoles: readonly string[];
  resourceType: 'project_charter_amendment';
  resourceId: string;
  outcome: 'success' | 'failure' | 'denied';
  fingerprint: string;
  requestHash: string;
  timestamp: string;
}

export const PLATFORM_ADMIN_ROLES: readonly string[] = ['admin', 'moderator'];
export const AMENDMENT_PROPOSE_ROLES: readonly CharterProjectRole[] = [
  CharterProjectRole.OWNER,
  CharterProjectRole.APPROVER,
];
export const AMENDMENT_APPROVE_ROLES: readonly CharterProjectRole[] = [
  CharterProjectRole.OWNER,
  CharterProjectRole.APPROVER,
];
