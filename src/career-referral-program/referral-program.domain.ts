export enum ProgramStatus {
  DRAFT = 'draft',
  PUBLISHED = 'published',
  PAUSED = 'paused',
  SUSPENDED = 'suspended',
  CLOSED = 'closed',
}

export enum ReferralStatus {
  INVITED = 'invited',
  ACCEPTED = 'accepted',
  ATTRIBUTED = 'attributed',
  DECLINED = 'declined',
  CANCELLED = 'cancelled',
  WITHDRAWN = 'withdrawn',
  SUPERSEDED = 'superseded',
  EXPIRED = 'expired',
  REJECTED = 'rejected',
}

export enum ReferrerAudience {
  ANYONE = 'anyone',
  ORGANIZATION_MEMBERS = 'organization_members',
  EXTERNAL_ONLY = 'external_only',
}

export enum ReferralConflict {
  FAMILY_OR_HOUSEHOLD = 'family_or_household',
  FINANCIAL_INTEREST = 'financial_interest',
  REPORTING_LINE = 'reporting_line',
  PAID_RECRUITER = 'paid_recruiter',
  EMPLOYER_STAFF = 'employer_staff',
}

export enum DuplicateHandling {
  FIRST_ACCEPTED = 'first_accepted',
  LATEST_ACCEPTED = 'latest_accepted',
}

export enum RewardMilestone {
  OFFER_ACCEPTED = 'offer_accepted',
  PLACEMENT_STARTED = 'placement_started',
  RETENTION_COMPLETED = 'retention_completed',
}

export enum ReferralReason {
  UNDISCLOSED_CONFLICT = 'undisclosed_conflict',
  POLICY_VIOLATION = 'policy_violation',
  FRAUD_CONFIRMED = 'fraud_confirmed',
  LATER_REFERRAL_ACCEPTED = 'later_referral_accepted',
  INVITE_EXPIRED = 'invite_expired',
  ATTRIBUTION_WINDOW_ENDED = 'attribution_window_ended',
}

const S = ReferralStatus;

export const REFERRAL_TRANSITIONS: Readonly<
  Record<ReferralStatus, readonly ReferralStatus[]>
> = {
  [S.INVITED]: [S.ACCEPTED, S.DECLINED, S.CANCELLED, S.EXPIRED, S.REJECTED],
  [S.ACCEPTED]: [
    S.ATTRIBUTED,
    S.WITHDRAWN,
    S.CANCELLED,
    S.SUPERSEDED,
    S.EXPIRED,
    S.REJECTED,
  ],
  [S.ATTRIBUTED]: [S.REJECTED],
  [S.DECLINED]: [],
  [S.CANCELLED]: [],
  [S.WITHDRAWN]: [],
  [S.SUPERSEDED]: [],
  [S.EXPIRED]: [],
  [S.REJECTED]: [],
};

/** Statuses that hold the candidate/opportunity claim and a program slot. */
export const HOLDING_STATUSES: readonly ReferralStatus[] = [
  S.ACCEPTED,
  S.ATTRIBUTED,
];

export const PROGRAM_TRANSITIONS: Readonly<
  Record<ProgramStatus, readonly ProgramStatus[]>
> = {
  [ProgramStatus.DRAFT]: [ProgramStatus.PUBLISHED, ProgramStatus.CLOSED],
  [ProgramStatus.PUBLISHED]: [
    ProgramStatus.PAUSED,
    ProgramStatus.SUSPENDED,
    ProgramStatus.CLOSED,
  ],
  [ProgramStatus.PAUSED]: [
    ProgramStatus.PUBLISHED,
    ProgramStatus.SUSPENDED,
    ProgramStatus.CLOSED,
  ],
  // Reinstating returns to paused, so the employer decides when to reopen.
  [ProgramStatus.SUSPENDED]: [ProgramStatus.PAUSED],
  [ProgramStatus.CLOSED]: [],
};

export const DAY_MS = 86_400_000;
export const INVITE_TTL_MS = 14 * DAY_MS;
/** A slot reserved by an acceptance that never completed is freed after this. */
export const ORPHAN_SLOT_MS = 5 * 60_000;
export const MAX_PROGRAM_VERSIONS = 50;
export const MAX_PROGRAM_SLOTS = 1000;
export const CANDIDATE_CONSENT_VERSION = 'employer-referral-consent-v1';
