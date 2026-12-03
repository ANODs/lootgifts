// Free tickets beyond ads: a daily streak and inviting friends.
//
// Worst case throughout (shared/src/economy.ts): an ad view brings $0.003
// (CPM $3; ~$7 has been observed) = 30 tickets of face value, and a ticket
// spent on a gift costs the house 0.913 of face. Every rule below keeps at
// least 10% of what the ads behind it bring in; the tests check it.
//
// DAILY STREAK. Days 1…7 pay 5, 7, 10, 14, 18, 25, 40 = 119 tickets, 17 a day
// on average; then the week starts over, and a missed day (UTC) starts it over
// too. It opens after one ad that day, so the worst player — one ad a day,
// invited by someone at the top 25% tier — costs (10 + 2.5 + 17) × 0.913 =
// 26.9 of the 30 that ad brought: 10.2% kept. Every further ad keeps 62%.
//
// FRIENDS. Nothing is paid for a sign-up, so fake accounts earn nothing.
//  - A friend becomes "active" after REF_ACTIVATE_ADS = 10 rewarded ads. Then
//    the inviter gets 100 and the friend 50 tickets. Those 10 views bring 300;
//    they cost (100 ad tickets + 25 share + 150 bonus) × 0.913 = 251: 16% kept.
//  - From the friend's first ad the inviter gets a share of what the friend
//    earns from ads and tasks — never from top-ups or wins, where the margin
//    is thin or nil. Every share comes out of a view AdsGram has paid for, so
//    even a fake account only ever hands over part of real revenue. The share
//    grows with the number of active friends:
//        0–4 active: 10%   5–19: 15%   20–49: 20%   50+: 25%
//    At the top tier a view costs (10 + 2.5) × 0.913 = 11.4 of 30: 62% kept.
//  - Shares accrue in thousandths of a ticket, so 10% of a 10-ticket view is
//    exactly 1 ticket and nothing is lost to rounding; the inviter collects
//    whole tickets whenever they like.

export const DAILY_REWARDS = [5, 7, 10, 14, 18, 25, 40] as const;
/** Rewarded ads the player must watch that day before the bonus opens. */
export const DAILY_NEEDS_ADS = 1;

/** Tickets for the `day`-th day of a streak (1-based); the week repeats. */
export function dailyReward(day: number): number {
  return DAILY_REWARDS[(Math.max(1, day) - 1) % DAILY_REWARDS.length];
}

export const REF_ACTIVATE_ADS = 10;
export const REF_INVITER_BONUS = 100;
export const REF_FRIEND_BONUS = 50;

export interface RefTier {
  /** Active friends needed. */
  min: number;
  /** Share of a friend's ad and task tickets, basis points. */
  bps: number;
}

export const REF_TIERS: readonly RefTier[] = [
  { min: 0, bps: 1000 },
  { min: 5, bps: 1500 },
  { min: 20, bps: 2000 },
  { min: 50, bps: 2500 },
];

export function refTier(active: number): { tier: RefTier; next: RefTier | null } {
  let i = 0;
  while (i + 1 < REF_TIERS.length && active >= REF_TIERS[i + 1].min) i++;
  return { tier: REF_TIERS[i], next: REF_TIERS[i + 1] ?? null };
}

/** The share of `tickets` at `bps`, in thousandths of a ticket. */
export function refShareMilli(tickets: number, bps: number): number {
  return Math.floor((tickets * bps) / 10);
}

/** start_param / bot /start payload carrying an inviter: ref_<telegram id>. */
export function parseRef(param: string | null | undefined): number | null {
  const m = /^ref_(\d{1,15})$/.exec(param ?? '');
  const id = m ? Number(m[1]) : NaN;
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

// --- Wire format ------------------------------------------------------------

export interface DailyStatus {
  /** Streak day the next claim pays for (1-based, keeps counting past 7). */
  day: number;
  claimedToday: boolean;
  /** Today's bonus is open: the player has watched DAILY_NEEDS_ADS ads today. */
  unlocked: boolean;
  /** Ads watched today, toward DAILY_NEEDS_ADS. */
  adsToday: number;
  /** Tickets the next claim gives. */
  next: number;
  /** Seconds until the next UTC day. */
  resetsIn: number;
}

export interface RefFriend {
  name: string;
  ads: number;
  active: boolean;
  /** Tickets this friend has earned their inviter, bonus included. */
  earned: number;
}

export interface RefStatus {
  link: string;
  invited: number;
  active: number;
  bps: number;
  next: RefTier | null;
  /** Whole tickets waiting to be collected. */
  pending: number;
  /** Tickets collected so far, bonuses included. */
  earned: number;
  friends: RefFriend[];
}

export interface RewardsResponse {
  daily: DailyStatus;
  ref: RefStatus;
}
