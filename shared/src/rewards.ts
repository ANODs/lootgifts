// Free tickets beyond ads: a daily streak and inviting friends.
//
// The numbers, with a ticket at $0.0001 and AdsGram paying a CPM between
// $3 (cautious) and the ~$7 this app has seen, i.e. $0.003–0.007 per view
// against the 10 tickets ($0.001) a view pays the player.
//
// DAILY STREAK. Days 1…7 pay 5, 8, 12, 18, 25, 35, 50 = 153 tickets; then the
// week starts over, and a missed day (UTC) starts it over too. A player who
// never misses costs 153 / 7 ≈ 21.9 tickets ≈ $0.0022 a day: less than one ad
// view at the cautious CPM, so one ad a day already pays for the streak.
//
// FRIENDS. Nothing is paid for a sign-up, so fake accounts earn nothing.
//  - A friend becomes "active" after REF_ACTIVATE_ADS = 5 rewarded ads. Then
//    the inviter gets 100 and the friend 50 tickets: 150 = $0.015, against
//    5 views = $0.015–0.035. The bonus never costs more than the views it
//    took to earn it.
//  - From the friend's first ad the inviter gets a share of what the friend
//    earns from ads and tasks — never from top-ups or wins, where the margin
//    is thin or nil. Every share comes out of a view AdsGram has paid for, so
//    even a fake account only ever hands over part of real revenue. The share
//    grows with the number of active friends:
//        0–4 active: 10%   5–19: 15%   20–49: 20%   50+: 25%
//    At the top tier a view costs 10 + 2.5 = 12.5 tickets = $0.00125, which
//    is 42% of the cautious CPM and 18% of the observed one.
//  - Shares accrue in thousandths of a ticket, so 10% of a 10-ticket view is
//    exactly 1 ticket and nothing is lost to rounding; the inviter collects
//    whole tickets whenever they like.

export const DAILY_REWARDS = [5, 8, 12, 18, 25, 35, 50] as const;

/** Tickets for the `day`-th day of a streak (1-based); the week repeats. */
export function dailyReward(day: number): number {
  return DAILY_REWARDS[(Math.max(1, day) - 1) % DAILY_REWARDS.length];
}

export const REF_ACTIVATE_ADS = 5;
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
