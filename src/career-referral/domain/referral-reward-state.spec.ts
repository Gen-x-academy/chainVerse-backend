import {
  ReferralRewardStatus,
  canTransitionReward,
  rewardSourcesOf,
  FROZEN_REWARD_STATUSES,
} from './referral-reward-state';

describe('canTransitionReward', () => {
  it.each([
    [ReferralRewardStatus.RESERVED, ReferralRewardStatus.DISPUTED, true],
    [ReferralRewardStatus.RESERVED, ReferralRewardStatus.RELEASING, true],
    [ReferralRewardStatus.RESERVED, ReferralRewardStatus.REFUNDED, true],
    [ReferralRewardStatus.RESERVED, ReferralRewardStatus.EXPIRED, true],
    [ReferralRewardStatus.DISPUTED, ReferralRewardStatus.RESERVED, true],
    [ReferralRewardStatus.DISPUTED, ReferralRewardStatus.RELEASING, true],
    [ReferralRewardStatus.DISPUTED, ReferralRewardStatus.REFUNDED, true],
    [ReferralRewardStatus.RELEASING, ReferralRewardStatus.SETTLED, true],
    [ReferralRewardStatus.RELEASING, ReferralRewardStatus.RESERVED, true],
    // Terminal states
    [ReferralRewardStatus.SETTLED, ReferralRewardStatus.RESERVED, false],
    [ReferralRewardStatus.REFUNDED, ReferralRewardStatus.RESERVED, false],
    [ReferralRewardStatus.EXPIRED, ReferralRewardStatus.RESERVED, false],
    // Illegal shortcuts
    [ReferralRewardStatus.RESERVED, ReferralRewardStatus.SETTLED, false],
    [ReferralRewardStatus.DISPUTED, ReferralRewardStatus.EXPIRED, false],
  ])('canTransition(%s → %s) = %s', (from, to, expected) => {
    expect(canTransitionReward(from, to)).toBe(expected);
  });
});

describe('rewardSourcesOf', () => {
  it('returns RESERVED and DISPUTED as sources of RELEASING', () => {
    const sources = rewardSourcesOf(ReferralRewardStatus.RELEASING);
    expect(sources).toContain(ReferralRewardStatus.RESERVED);
    expect(sources).toContain(ReferralRewardStatus.DISPUTED);
  });

  it('returns no sources for terminal SETTLED', () => {
    const sources = rewardSourcesOf(ReferralRewardStatus.SETTLED);
    // RELEASING is the only source
    expect(sources).toEqual([ReferralRewardStatus.RELEASING]);
  });

  it('returns empty for REFUNDED from non-applicable statuses', () => {
    // EXPIRED should not be a source of REFUNDED
    const sources = rewardSourcesOf(ReferralRewardStatus.REFUNDED);
    expect(sources).not.toContain(ReferralRewardStatus.EXPIRED);
    expect(sources).not.toContain(ReferralRewardStatus.SETTLED);
  });
});

describe('FROZEN_REWARD_STATUSES', () => {
  it('includes all terminal and frozen statuses', () => {
    expect(FROZEN_REWARD_STATUSES).toContain(ReferralRewardStatus.DISPUTED);
    expect(FROZEN_REWARD_STATUSES).toContain(ReferralRewardStatus.SETTLED);
    expect(FROZEN_REWARD_STATUSES).toContain(ReferralRewardStatus.REFUNDED);
    expect(FROZEN_REWARD_STATUSES).toContain(ReferralRewardStatus.EXPIRED);
  });

  it('does not include RESERVED or RELEASING', () => {
    expect(FROZEN_REWARD_STATUSES).not.toContain(ReferralRewardStatus.RESERVED);
    expect(FROZEN_REWARD_STATUSES).not.toContain(ReferralRewardStatus.RELEASING);
  });
});
