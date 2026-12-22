/**
 * CAREER-135: Policy-defined placement and retention conditions that gate
 * reward release, plus deterministic fee and rounding rules.
 *
 * All monetary amounts are integer minor units of the asset so arithmetic
 * never loses precision.  Policy values come from the employer's configured
 * reward programme and are validated here, never trusted raw.
 */

/** Rounding modes for fee and net-amount calculation. */
export enum RewardRoundingMode {
  /** Truncate toward zero (conservative: recipients never get a subunit extra). */
  FLOOR = 'floor',
  /** Round half-up (conventional). */
  HALF_UP = 'half_up',
  /** Bankers' rounding — ties go to the nearest even value. */
  HALF_EVEN = 'half_even',
}

/** Employer-configured policy for a referral reward programme. */
export interface ReferralRewardPolicy {
  /** Minor-unit maximum per reward.  Caps funded value. */
  maxRewardAmount: number;
  /** Fee rate as a decimal in [0, 1).  E.g. 0.02 = 2 %. */
  feeRate: number;
  /** Days after confirmed placement before the retention condition is tested. */
  retentionDays: number;
  /** Days after reservation creation until the reward expires if conditions never met. */
  expiryDays: number;
  /** Dispute challenge window in hours after conditions are met. */
  challengeWindowHours: number;
  /** Rounding mode for fee and net-amount computation. */
  roundingMode: RewardRoundingMode;
}

export const DEFAULT_REWARD_POLICY: Readonly<ReferralRewardPolicy> = Object.freeze({
  maxRewardAmount: 1_000_000, // 1 000 000 minor units (e.g. $10 000.00 at 2dp)
  feeRate: 0.02,
  retentionDays: 90,
  expiryDays: 365,
  challengeWindowHours: 72,
  roundingMode: RewardRoundingMode.HALF_EVEN,
});

export class RewardPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RewardPolicyError';
  }
}

export function validateRewardPolicy(policy: ReferralRewardPolicy): void {
  if (
    !Number.isInteger(policy.maxRewardAmount) ||
    policy.maxRewardAmount <= 0
  ) {
    throw new RewardPolicyError('maxRewardAmount must be a positive integer');
  }
  if (
    typeof policy.feeRate !== 'number' ||
    policy.feeRate < 0 ||
    policy.feeRate >= 1
  ) {
    throw new RewardPolicyError('feeRate must be in [0, 1)');
  }
  if (!Number.isInteger(policy.retentionDays) || policy.retentionDays < 0) {
    throw new RewardPolicyError('retentionDays must be a non-negative integer');
  }
  if (!Number.isInteger(policy.expiryDays) || policy.expiryDays <= 0) {
    throw new RewardPolicyError('expiryDays must be a positive integer');
  }
  if (
    !Number.isInteger(policy.challengeWindowHours) ||
    policy.challengeWindowHours < 0
  ) {
    throw new RewardPolicyError(
      'challengeWindowHours must be a non-negative integer',
    );
  }
  if (!Object.values(RewardRoundingMode).includes(policy.roundingMode)) {
    throw new RewardPolicyError('roundingMode is invalid');
  }
}

function divideRounded(
  numerator: bigint,
  denominator: bigint,
  mode: RewardRoundingMode,
): bigint {
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  if (remainder === 0n) return quotient;
  switch (mode) {
    case RewardRoundingMode.FLOOR:
      return quotient;
    case RewardRoundingMode.HALF_UP:
      return remainder * 2n >= denominator ? quotient + 1n : quotient;
    case RewardRoundingMode.HALF_EVEN: {
      const twice = remainder * 2n;
      if (twice > denominator) return quotient + 1n;
      if (twice < denominator) return quotient;
      return quotient % 2n === 0n ? quotient : quotient + 1n;
    }
  }
}

export interface RewardSettlement {
  /** Gross amount before fee (minor units). */
  grossAmount: number;
  /** Platform/intermediary fee (minor units, rounded per policy). */
  feeAmount: number;
  /** Net amount paid to the referee (minor units). */
  netAmount: number;
  roundingMode: RewardRoundingMode;
}

/**
 * Compute fee and net amounts deterministically.
 *
 * - `grossAmount` must be a positive safe integer ≤ `policy.maxRewardAmount`.
 * - Fee is `floor(grossAmount × feeRate)` using the policy rounding mode.
 * - `netAmount = grossAmount − feeAmount`.  It is never negative.
 */
export function computeSettlement(
  grossAmount: number,
  policy: ReferralRewardPolicy,
): RewardSettlement {
  if (!Number.isSafeInteger(grossAmount) || grossAmount <= 0) {
    throw new RewardPolicyError('grossAmount must be a positive safe integer');
  }
  if (grossAmount > policy.maxRewardAmount) {
    throw new RewardPolicyError(
      `grossAmount ${grossAmount} exceeds policy cap ${policy.maxRewardAmount}`,
    );
  }

  // Use BigInt for lossless integer arithmetic.
  // feeRate is a decimal; convert to numerator/denominator pair at sufficient precision.
  // We represent feeRate with 10^8 precision to handle up to 8 decimal places.
  const PRECISION = 100_000_000n;
  const feeNumerator = BigInt(Math.round(policy.feeRate * Number(PRECISION)));
  const feeBig = divideRounded(
    BigInt(grossAmount) * feeNumerator,
    PRECISION,
    policy.roundingMode,
  );

  if (feeBig < 0n || feeBig > BigInt(grossAmount)) {
    throw new RewardPolicyError('computed fee is out of bounds');
  }

  const feeAmount = Number(feeBig);
  const netAmount = grossAmount - feeAmount;

  if (!Number.isSafeInteger(feeAmount) || !Number.isSafeInteger(netAmount)) {
    throw new RewardPolicyError('computed settlement amounts overflow safe integer');
  }

  return { grossAmount, feeAmount, netAmount, roundingMode: policy.roundingMode };
}

/** Returns the UTC Date at which the retention condition window opens. */
export function retentionUnlocksAt(
  placementConfirmedAt: Date,
  policy: ReferralRewardPolicy,
): Date {
  validateRewardPolicy(policy);
  return new Date(
    placementConfirmedAt.getTime() + policy.retentionDays * 24 * 60 * 60 * 1000,
  );
}

/** Returns the UTC Date at which the reward reservation expires. */
export function rewardExpiresAt(
  reservedAt: Date,
  policy: ReferralRewardPolicy,
): Date {
  validateRewardPolicy(policy);
  return new Date(
    reservedAt.getTime() + policy.expiryDays * 24 * 60 * 60 * 1000,
  );
}

/** Returns the UTC Date at which the dispute challenge window closes. */
export function challengeWindowClosesAt(
  conditionsMetAt: Date,
  policy: ReferralRewardPolicy,
): Date {
  validateRewardPolicy(policy);
  return new Date(
    conditionsMetAt.getTime() +
      policy.challengeWindowHours * 60 * 60 * 1000,
  );
}
