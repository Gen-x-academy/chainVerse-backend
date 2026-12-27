export enum DisputeSubjectType {
  REFERENCE = 'professional_reference',
  REWARD = 'referral_reward',
}

export enum DisputeCategory {
  CORRECTION = 'correction',
  AUTHORSHIP = 'authorship',
  RELATIONSHIP = 'relationship',
  ATTRIBUTION = 'attribution',
  DUPLICATE = 'duplicate',
  FRAUD = 'fraud',
  ELIGIBILITY = 'eligibility',
  PAYMENT = 'payment',
  RETALIATION = 'retaliation',
}

export enum PartyRole {
  CANDIDATE = 'candidate',
  REFEREE = 'referee',
  REFERRER = 'referrer',
  EMPLOYER = 'employer',
}

export enum DisputeSide {
  CLAIMANT = 'claimant',
  RESPONDENT = 'respondent',
}

/**
 * open -> decided -> final
 *            \-> appealed -> final
 * open -> withdrawn
 */
export enum DisputeStatus {
  OPEN = 'open',
  DECIDED = 'decided',
  APPEALED = 'appealed',
  FINAL = 'final',
  WITHDRAWN = 'withdrawn',
}

export enum DisputeAction {
  FILED = 'filed',
  STATEMENT_ADDED = 'statement_added',
  DECIDED = 'decided',
  APPEALED = 'appealed',
  APPEAL_DECIDED = 'appeal_decided',
  APPEAL_WINDOW_ENDED = 'appeal_window_ended',
  WITHDRAWN = 'withdrawn',
  CONCLUDED = 'concluded',
}

export enum DisputeOutcome {
  UPHELD = 'upheld',
  PARTIALLY_UPHELD = 'partially_upheld',
  DISMISSED = 'dismissed',
}

export enum DisputeRemedy {
  /** Puts the finding on record; the disputed item itself is unchanged. */
  RECORD_CORRECTION = 'record_correction',
  CANCEL_REFERENCE = 'cancel_reference',
  RELEASE_REWARD = 'release_reward',
  REFUND_REWARD = 'refund_reward',
}

export enum EvidenceVisibility {
  SHARED = 'shared',
  MODERATOR_ONLY = 'moderator_only',
}

export enum HoldState {
  PENDING = 'pending',
  HELD = 'held',
  NONE = 'none',
}

export const TERMINAL_STATUSES: readonly DisputeStatus[] = [
  DisputeStatus.FINAL,
  DisputeStatus.WITHDRAWN,
];

export const otherSide = (side: DisputeSide): DisputeSide =>
  side === DisputeSide.CLAIMANT ? DisputeSide.RESPONDENT : DisputeSide.CLAIMANT;

export const DAY_MS = 86_400_000;
export const RESPONSE_DAYS = 10;
export const APPEAL_DAYS = 14;
export const APPEAL_RESPONSE_DAYS = 7;
export const PARTY_INTENT_DAYS = 180;
export const PRIVATE_RETENTION_DAYS = 730;
export const MAX_STATEMENTS_PER_SIDE = 10;
