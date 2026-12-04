import { describe, expect, it } from 'vitest';
import { DAILY_REWARDS, dailyReward, parseRef, refShareMilli, refTier } from '@lootgifts/shared/rewards';
import { FREE_REF_FRIEND_OPENS, FREE_REF_INVITER_OPENS } from '@lootgifts/shared/freecase';

describe('daily streak', () => {
  it('pays the week and repeats it', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map(dailyReward)).toEqual([...DAILY_REWARDS]);
    expect(dailyReward(8)).toBe(5);
    expect(dailyReward(14)).toBe(40);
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
  it('pays an active friend in free-case openings: 3 and 2 (margins: economy.test.ts)', () => {
    expect([FREE_REF_INVITER_OPENS, FREE_REF_FRIEND_OPENS]).toEqual([3, 2]);
  });
  it('parses only ref_<id>', () => {
    expect(parseRef('ref_123')).toBe(123);
    expect(parseRef('ref_0')).toBeNull();
    expect(parseRef('ref_x')).toBeNull();
    expect(parseRef('market')).toBeNull();
    expect(parseRef(null)).toBeNull();
  });
});
