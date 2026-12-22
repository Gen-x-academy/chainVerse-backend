/**
 * CAREER-135: Referral reward lifecycle.
 *
 * A reward is reserved when a verified referral is created and released only
 * after the employer-configured placement + retention conditions pass.  It may
 * be held frozen while an eligible dispute is open.  Every transition is
 * applied as a compare-and-set so two workers racing on the same reward cannot
 * both win.
 *
 * ```
 *  reserved ──conditions_met──▶ releasing ──settled──▶ settled
 *     │                              │
 *     │  ◀──dispute_opened──────────┤
 *     │  ◀──dispute_resolved────────┘
 *     │
 *     └──refunded (placement cancelled / referral voided before conditions met)
 *     └──expired  (retention window closed without conditions met)
 * ```
 */
export enum ReferralRewardStatus {
  /** Funds are ring-fenced; conditions not yet satisfied. */
  RESERVED = 'reserved',
  /** A dispute is open; settlement is frozen. */
  DISPUTED = 'disputed',
  /** Conditions met; payout is in progress. */
  RELEASING = 'releasing',
  /** Payout complete. Terminal. */
  SETTLED = 'settled',
  /** Returned to payer (placement cancelled or referral voided). Terminal. */
  REFUNDED = 'refunded',
  /** Retention window elapsed without conditions being met. Terminal. */
  EXPIRED = 'expired',
}

/** Reasons a reward may be held in DISPUTED. */
export enum ReferralDisputeReason {
  PLACEMENT_DISPUTED = 'placement_disputed',
  RETENTION_DISPUTED = 'retention_disputed',
  FRAUD_SUSPECTED = 'fraud_suspected',
  ATTRIBUTION_CONTESTED = 'attribution_contested',
}

const REFERRAL_REWARD_TRANSITIONS: Readonly<
  Record<ReferralRewardStatus, readonly ReferralRewardStatus[]>
> = Object.freeze({
  [ReferralRewardStatus.RESERVED]: Object.freeze([
    ReferralRewardStatus.DISPUTED,
    ReferralRewardStatus.RELEASING,
    ReferralRewardStatus.REFUNDED,
    ReferralRewardStatus.EXPIRED,
  ]),
  [ReferralRewardStatus.DISPUTED]: Object.freeze([
    ReferralRewardStatus.RESERVED,
    ReferralRewardStatus.RELEASING,
    ReferralRewardStatus.REFUNDED,
  ]),
  [ReferralRewardStatus.RELEASING]: Object.freeze([
    ReferralRewardStatus.SETTLED,
    // Payout fails: return to reserved for retry
    ReferralRewardStatus.RESERVED,
  ]),
  [ReferralRewardStatus.SETTLED]: Object.freeze([]),
  [ReferralRewardStatus.REFUNDED]: Object.freeze([]),
  [ReferralRewardStatus.EXPIRED]: Object.freeze([]),
});

export function canTransitionReward(
  from: ReferralRewardStatus,
  to: ReferralRewardStatus,
): boolean {
  return REFERRAL_REWARD_TRANSITIONS[from]?.includes(to) ?? false;
}

/** All statuses from which the given status can be reached. */
export function rewardSourcesOf(
  to: ReferralRewardStatus,
): ReferralRewardStatus[] {
  return (Object.keys(REFERRAL_REWARD_TRANSITIONS) as ReferralRewardStatus[]).filter(
    (from) => canTransitionReward(from, to),
  );
}

/** Statuses in which no settlement action may be taken. */
export const FROZEN_REWARD_STATUSES: readonly ReferralRewardStatus[] = [
  ReferralRewardStatus.DISPUTED,
  ReferralRewardStatus.SETTLED,
  ReferralRewardStatus.REFUNDED,
  ReferralRewardStatus.EXPIRED,
];
