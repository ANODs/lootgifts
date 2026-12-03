import { describe, expect, it } from 'vitest';
import { DAILY_REWARDS, REF_FRIEND_BONUS, REF_INVITER_BONUS, dailyReward, parseRef, refShareMilli, refTier } from '@lootgifts/shared/rewards';

describe('daily streak', () => {
  it('pays the week and repeats it', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map(dailyReward)).toEqual([...DAILY_REWARDS]);
    expect(dailyReward(8)).toBe(5);
    expect(dailyReward(14)).toBe(50);
  });
  it('costs less than one cautious-CPM view a day', () => {
    const perDay = DAILY_REWARDS.reduce((a, b) => a + b, 0) / 7;
    // $3 CPM = $0.003 a view = 30 tickets.
    expect(perDay).toBeLessThan(30);
  });
});

describe('friends', () => {
  it('tiers by active friends', () => {
    expect(refTier(0).tier.bps).toBe(1000);
    expect(refTier(4).tier.bps).toBe(1000);
    expect(refTier(5).tier.bps).toBe(1500);
    expect(refTier(19).next?.min).toBe(20);
    expect(refTier(20).tier.bps).toBe(2000);
    expect(refTier(50).tier.bps).toBe(2500);
    expect(refTier(500).next).toBeNull();
  });
  it('shares exactly, in thousandths', () => {
    expect(refShareMilli(10, 1000)).toBe(1000);
    expect(refShareMilli(10, 2500)).toBe(2500);
    expect(refShareMilli(50, 1500)).toBe(7500);
  });
  it('never pays more than the ads it took', () => {
    // Activation bonus vs. 5 views at a $3 CPM (30 tickets each) minus what the views pay the friend.
    expect(REF_INVITER_BONUS + REF_FRIEND_BONUS).toBeLessThanOrEqual(5 * 30);
    // Top-tier view: 10 to the player + 25% share, under the cautious CPM.
    expect(10 + refShareMilli(10, 2500) / 1000).toBeLessThan(30);
  });
  it('parses only ref_<id>', () => {
    expect(parseRef('ref_123')).toBe(123);
    expect(parseRef('ref_0')).toBeNull();
    expect(parseRef('ref_x')).toBeNull();
    expect(parseRef('market')).toBeNull();
    expect(parseRef(null)).toBeNull();
  });
});
