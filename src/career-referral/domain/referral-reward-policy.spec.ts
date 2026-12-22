import {
  computeSettlement,
  retentionUnlocksAt,
  rewardExpiresAt,
  challengeWindowClosesAt,
  validateRewardPolicy,
  DEFAULT_REWARD_POLICY,
  RewardRoundingMode,
  RewardPolicyError,
  ReferralRewardPolicy,
} from './referral-reward-policy';

const BASE_POLICY: ReferralRewardPolicy = {
  ...DEFAULT_REWARD_POLICY,
  maxRewardAmount: 10_000,
  feeRate: 0.02,
  retentionDays: 90,
  expiryDays: 365,
  challengeWindowHours: 72,
  roundingMode: RewardRoundingMode.HALF_EVEN,
};

describe('validateRewardPolicy', () => {
  it('accepts a valid policy', () => {
    expect(() => validateRewardPolicy(BASE_POLICY)).not.toThrow();
  });

  it.each([
    ['maxRewardAmount', { maxRewardAmount: 0 }],
    ['maxRewardAmount negative', { maxRewardAmount: -1 }],
    ['maxRewardAmount non-integer', { maxRewardAmount: 1.5 }],
    ['feeRate < 0', { feeRate: -0.01 }],
    ['feeRate = 1', { feeRate: 1 }],
    ['feeRate > 1', { feeRate: 1.5 }],
    ['retentionDays negative', { retentionDays: -1 }],
    ['expiryDays zero', { expiryDays: 0 }],
    ['challengeWindowHours negative', { challengeWindowHours: -1 }],
    ['invalid roundingMode', { roundingMode: 'bogus' as RewardRoundingMode }],
  ])('rejects invalid policy (%s)', (_label, override) => {
    expect(() =>
      validateRewardPolicy({ ...BASE_POLICY, ...override }),
    ).toThrow(RewardPolicyError);
  });
});

describe('computeSettlement', () => {
  it('computes correct fee and net for 2% rate', () => {
    const result = computeSettlement(10_000, BASE_POLICY);
    expect(result.grossAmount).toBe(10_000);
    expect(result.feeAmount).toBe(200); // 10000 * 0.02 = 200
    expect(result.netAmount).toBe(9_800);
    expect(result.roundingMode).toBe(RewardRoundingMode.HALF_EVEN);
  });

  it('rounds fee with HALF_EVEN when tie (bankers rounding)', () => {
    // 1 * 0.5 = 0.5 → rounds to 0 (nearest even)
    const policy: ReferralRewardPolicy = {
      ...BASE_POLICY,
      feeRate: 0.5,
      roundingMode: RewardRoundingMode.HALF_EVEN,
    };
    const result = computeSettlement(1, policy);
    expect(result.feeAmount).toBe(0); // 0.5 → round-half-even → 0 (even)
    expect(result.netAmount).toBe(1);
  });

  it('rounds fee with HALF_UP', () => {
    const policy: ReferralRewardPolicy = {
      ...BASE_POLICY,
      feeRate: 0.5,
      roundingMode: RewardRoundingMode.HALF_UP,
    };
    const result = computeSettlement(1, policy);
    expect(result.feeAmount).toBe(1); // 0.5 rounds up to 1
    expect(result.netAmount).toBe(0);
  });

  it('floors fee with FLOOR mode', () => {
    const policy: ReferralRewardPolicy = {
      ...BASE_POLICY,
      feeRate: 0.025,
      roundingMode: RewardRoundingMode.FLOOR,
    };
    // 7 * 0.025 = 0.175 → floor = 0
    const result = computeSettlement(7, policy);
    expect(result.feeAmount).toBe(0);
    expect(result.netAmount).toBe(7);
  });

  it('zero fee rate gives zero fee', () => {
    const policy: ReferralRewardPolicy = { ...BASE_POLICY, feeRate: 0 };
    const result = computeSettlement(5_000, policy);
    expect(result.feeAmount).toBe(0);
    expect(result.netAmount).toBe(5_000);
  });

  it('throws when grossAmount exceeds policy cap', () => {
    expect(() => computeSettlement(100_001, BASE_POLICY)).toThrow(
      RewardPolicyError,
    );
  });

  it('throws for zero grossAmount', () => {
    expect(() => computeSettlement(0, BASE_POLICY)).toThrow(RewardPolicyError);
  });

  it('throws for negative grossAmount', () => {
    expect(() => computeSettlement(-1, BASE_POLICY)).toThrow(RewardPolicyError);
  });

  it('fee is never greater than grossAmount', () => {
    const policy: ReferralRewardPolicy = {
      ...BASE_POLICY,
      feeRate: 0.9999,
      maxRewardAmount: 10,
    };
    const result = computeSettlement(10, policy);
    expect(result.feeAmount).toBeLessThanOrEqual(result.grossAmount);
    expect(result.netAmount).toBeGreaterThanOrEqual(0);
  });

  it('fee + net == gross', () => {
    for (const amount of [1, 7, 100, 999, 10_000]) {
      const r = computeSettlement(amount, BASE_POLICY);
      expect(r.feeAmount + r.netAmount).toBe(r.grossAmount);
    }
  });
});

describe('Date utilities', () => {
  const refDate = new Date('2024-01-01T00:00:00.000Z');

  it('retentionUnlocksAt adds retentionDays * 24 h', () => {
    const result = retentionUnlocksAt(refDate, BASE_POLICY);
    expect(result.getTime()).toBe(
      refDate.getTime() + 90 * 24 * 60 * 60 * 1000,
    );
  });

  it('rewardExpiresAt adds expiryDays * 24 h', () => {
    const result = rewardExpiresAt(refDate, BASE_POLICY);
    expect(result.getTime()).toBe(
      refDate.getTime() + 365 * 24 * 60 * 60 * 1000,
    );
  });

  it('challengeWindowClosesAt adds challengeWindowHours * 1 h', () => {
    const result = challengeWindowClosesAt(refDate, BASE_POLICY);
    expect(result.getTime()).toBe(
      refDate.getTime() + 72 * 60 * 60 * 1000,
    );
  });

  it('zero retentionDays unlocks immediately', () => {
    const policy = { ...BASE_POLICY, retentionDays: 0 };
    const result = retentionUnlocksAt(refDate, policy);
    expect(result.getTime()).toBe(refDate.getTime());
  });

  it('zero challengeWindowHours closes immediately', () => {
    const policy = { ...BASE_POLICY, challengeWindowHours: 0 };
    const result = challengeWindowClosesAt(refDate, policy);
    expect(result.getTime()).toBe(refDate.getTime());
  });
});
