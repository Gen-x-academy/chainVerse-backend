/**
 * Domain types for capstone guardian consent (CAPSTONE-051).
 *
 * Privacy contract: only opaque references and status are stored. Guardian
 * identity documents, contact details, dates of birth, consent-form bodies
 * and free-text reasons never enter this module, its audit trail, logs or
 * any public ledger. `verifiedRelationshipRef` points at the verification
 * provider's record; the evidence itself stays with that provider.
 */

export const GUARDIAN_CONSENT_ADMIN_ROLES = ['admin', 'moderator'] as const;

/** Why guardian consent is required for a participant on a project. */
export enum GuardianConsentBasis {
  MINOR_PARTICIPANT = 'minor_participant',
  INSTITUTIONAL_POLICY = 'institutional_policy',
  FIELDWORK_OR_TRAVEL = 'fieldwork_or_travel',
  SENSITIVE_DATA_PROCESSING = 'sensitive_data_processing',
}

/** Activities a guardian may consent to. Consent is granted per scope. */
export enum CapstoneConsentScope {
  PROJECT_PARTICIPATION = 'project_participation',
  FIELDWORK_OR_TRAVEL = 'fieldwork_or_travel',
  DATA_PROCESSING = 'data_processing',
  MEDIA_RECORDING = 'media_recording',
  PUBLIC_SHOWCASE = 'public_showcase',
}

export enum GuardianRelationshipKind {
  PARENT = 'parent',
  LEGAL_GUARDIAN = 'legal_guardian',
  OTHER = 'other',
}

export enum RelationshipVerificationStatus {
  VERIFIED = 'verified',
  PENDING = 'pending',
  REJECTED = 'rejected',
  EXPIRED = 'expired',
}

/** Stored lifecycle of one consent decision. Expiry is also evaluated lazily. */
export enum CapstoneGuardianConsentStatus {
  GRANTED = 'granted',
  REVOKED = 'revoked',
  EXPIRED = 'expired',
  SUPERSEDED = 'superseded',
}

export const ALLOWED_CONSENT_TRANSITIONS: Record<
  CapstoneGuardianConsentStatus,
  readonly CapstoneGuardianConsentStatus[]
> = {
  [CapstoneGuardianConsentStatus.GRANTED]: [
    CapstoneGuardianConsentStatus.REVOKED,
    CapstoneGuardianConsentStatus.EXPIRED,
    CapstoneGuardianConsentStatus.SUPERSEDED,
  ],
  [CapstoneGuardianConsentStatus.REVOKED]: [],
  [CapstoneGuardianConsentStatus.EXPIRED]: [],
  [CapstoneGuardianConsentStatus.SUPERSEDED]: [],
};

/** Why a consent was revoked. Codes only — never free text. */
export enum ConsentRevocationReason {
  GUARDIAN_REQUEST = 'guardian_request',
  RELATIONSHIP_ENDED = 'relationship_ended',
  SAFEGUARDING_CONCERN = 'safeguarding_concern',
  ADMINISTRATIVE = 'administrative',
}

/** A participant's current standing for one project. */
export enum GuardianConsentStanding {
  NOT_REQUIRED = 'not_required',
  MISSING = 'missing',
  PARTIAL = 'partial',
  CURRENT = 'current',
  EXPIRED = 'expired',
  REVOKED = 'revoked',
  RECONSENT_REQUIRED = 'reconsent_required',
}

export interface GuardianConsentRequirementRecord {
  id: string;
  tenantId: string;
  projectId: string;
  participantId: string;
  basis: GuardianConsentBasis;
  requiredScopes: CapstoneConsentScope[];
  /** Version of the material terms presented to the guardian. */
  materialVersion: number;
  /** SHA-256 of the material terms. The terms text is never stored here. */
  materialHash: string;
  /** Optimistic-concurrency version; increments on every material change. */
  version: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface GuardianRelationshipRecord {
  id: string;
  tenantId: string;
  participantId: string;
  guardianId: string;
  relationship: GuardianRelationshipKind;
  /** Opaque provider reference. Never a document, contact or identity number. */
  verifiedRelationshipRef: string;
  verificationStatus: RelationshipVerificationStatus;
  verifiedAt: string | null;
  verificationExpiresAt: string | null;
  recordedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface CapstoneGuardianConsentRecord {
  id: string;
  tenantId: string;
  projectId: string;
  participantId: string;
  guardianId: string;
  relationshipId: string;
  scopes: CapstoneConsentScope[];
  materialVersion: number;
  materialHash: string;
  status: CapstoneGuardianConsentStatus;
  grantedAt: string;
  expiresAt: string;
  revokedAt: string | null;
  revocationReason: ConsentRevocationReason | null;
  supersededBy: string | null;
  recordedBy: string;
  version: number;
}

// ── Views (minimised) ───────────────────────────────────────────────────────

export interface GuardianConsentRequirementView {
  id: string;
  projectId: string;
  participantId: string;
  basis: GuardianConsentBasis;
  requiredScopes: CapstoneConsentScope[];
  materialVersion: number;
  materialHash: string;
  version: number;
  updatedAt: string;
}

export interface GuardianRelationshipView {
  id: string;
  participantId: string;
  guardianId: string;
  relationship: GuardianRelationshipKind;
  verificationStatus: RelationshipVerificationStatus;
  verificationExpiresAt: string | null;
  /** Present only for admin/moderator and the guardian themselves. */
  verifiedRelationshipRef?: string;
}

export interface CapstoneGuardianConsentView {
  id: string;
  projectId: string;
  participantId: string;
  guardianId: string;
  scopes: CapstoneConsentScope[];
  materialVersion: number;
  status: CapstoneGuardianConsentStatus;
  grantedAt: string;
  expiresAt: string;
  revokedAt: string | null;
  revocationReason: ConsentRevocationReason | null;
  version: number;
  created: boolean;
}

export interface GuardianConsentStandingView {
  projectId: string;
  participantId: string;
  standing: GuardianConsentStanding;
  requiredScopes: CapstoneConsentScope[];
  grantedScopes: CapstoneConsentScope[];
  missingScopes: CapstoneConsentScope[];
  materialVersion: number | null;
  consentId: string | null;
  expiresAt: string | null;
  /** True only when every required scope holds a live, current consent. */
  compliant: boolean;
}

// ── Actor / audit / ports ───────────────────────────────────────────────────

export interface GuardianConsentActor {
  actorId: string;
  tenantId: string;
  roles: string[];
}

export interface GuardianConsentAuditEntry {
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

/**
 * Outbound notification port (e.g. re-consent reminders). Payloads carry
 * identifiers and scope codes only. Failures never roll back a decision.
 */
export interface GuardianConsentNotifier {
  reconsentRequired(input: {
    tenantId: string;
    projectId: string;
    participantId: string;
    materialVersion: number;
  }): Promise<void>;
}

export const GUARDIAN_CONSENT_NOTIFIER = Symbol('GUARDIAN_CONSENT_NOTIFIER');
