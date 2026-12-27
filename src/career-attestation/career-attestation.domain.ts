/** CAREER-133: referee attestation lifecycle and policy. */

export enum AttestationStatus {
  /** Content captured, not yet signed. Never visible to employers. */
  DRAFT = 'draft',
  ACTIVE = 'active',
  /** Hidden by a moderator while under review. */
  SUSPENDED = 'suspended',
  REVOKED = 'revoked',
  EXPIRED = 'expired',
  /** Draft never signed in time, or the request was cancelled first. */
  ABANDONED = 'abandoned',
}

export enum AttestationRelationship {
  MANAGER = 'manager',
  PEER = 'peer',
  DIRECT_REPORT = 'direct_report',
  CLIENT = 'client',
  MENTOR = 'mentor',
  INSTRUCTOR = 'instructor',
}

export enum AttestationAssessment {
  CONFIRMED = 'confirmed',
  PARTIALLY_CONFIRMED = 'partially_confirmed',
  NOT_CONFIRMED = 'not_confirmed',
  NOT_OBSERVED = 'not_observed',
}

export enum AttestationReuse {
  /** Only the employer named in the request. */
  SINGLE_OPPORTUNITY = 'single_opportunity',
  /** Candidate may share with up to `maxEmployers` active employers. */
  CANDIDATE_CONTROLLED = 'candidate_controlled',
}

export enum AttestationReasonCode {
  REFEREE_WITHDREW = 'referee_withdrew',
  REFEREE_CORRECTION = 'referee_correction',
  NOT_THE_REFEREE = 'not_the_referee',
  CANDIDATE_WITHDREW = 'candidate_withdrew',
  REQUEST_CANCELLED = 'request_cancelled',
  MODERATION_REVIEW = 'moderation_review',
  MODERATION_CLEARED = 'moderation_cleared',
  POLICY_VIOLATION = 'policy_violation',
  FRAUD_CONFIRMED = 'fraud_confirmed',
}

export type AttestationActorType =
  | 'referee'
  | 'candidate'
  | 'moderator'
  | 'system';

const S = AttestationStatus;
export const ATTESTATION_TRANSITIONS: Readonly<
  Record<AttestationStatus, readonly AttestationStatus[]>
> = Object.freeze({
  [S.DRAFT]: [S.ACTIVE, S.ABANDONED],
  [S.ACTIVE]: [S.SUSPENDED, S.REVOKED, S.EXPIRED],
  [S.SUSPENDED]: [S.ACTIVE, S.REVOKED, S.EXPIRED],
  [S.REVOKED]: [],
  [S.EXPIRED]: [],
  [S.ABANDONED]: [],
});

export function attestationSourcesOf(
  to: AttestationStatus,
): AttestationStatus[] {
  return Object.values(AttestationStatus).filter((from) =>
    ATTESTATION_TRANSITIONS[from].includes(to),
  );
}

export const ATTESTATION_CONSENT_VERSION = 'career-reference-attestation-v1';
export const MIN_VALID_DAYS = 30;
export const MAX_VALID_DAYS = 730;
export const MAX_SHARED_EMPLOYERS = 20;
/** Statements stay recoverable for disputes, then are erased. */
export const STATEMENT_RETENTION_DAYS = 180;
export const SIGNING_TTL_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;
