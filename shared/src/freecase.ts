// The free case: no price, every prize is tickets, with a small chance of a
// real gift. It is opened with free openings, which come from three places:
//
//  - WELCOME. A new player gets FREE_WELCOME_OPENS at once (instead of the old
//    50 welcome tickets), so an invite link lands straight on a case to open.
//  - DAILY. One a day (UTC) after FREE_DAILY_ADS rewarded ads that day.
//  - FRIENDS. When an invited friend becomes active (REF_ACTIVATE_ADS ads) the
//    inviter gets FREE_REF_INVITER_OPENS and the friend FREE_REF_FRIEND_OPENS,
//    instead of tickets.
//
// WHAT AN OPENING COSTS. The ticket prizes below average 24.03 tickets. The
// gift is the cheapest one in the market, at a chance that makes it worth
// FREE_GIFT_BUDGET = 6 tickets on average whatever it costs that day (at
// 61 000 tickets a gift: about 0.01%, one in ten thousand). So an opening is
// worth at most 30.03 tickets of face value, and 0.913 of that to the house.
//
// WHY IT STILL PAYS (worst case, shared/src/economy.ts: an ad brings 30):
//  - Daily: the worst player watches exactly three ads a day and takes the
//    daily streak too: (3 × 12.5 + 17 + 30.03) × 0.913 = 77.2 of the 90 those
//    ads brought — 14% kept.
//  - Friends: ten ads bring 300; they cost (125 + 5 × 30.03) × 0.913 = 251 —
//    16% kept, the same as the ticket bonus this replaces.
//  - Welcome: one opening (30) costs less than the 50 tickets it replaces.
// worker/test/economy.test.ts checks all three against the live config.

import { PPM } from './cases';
import type { CaseCard, CaseOpenResponse } from './api';

/** Not a row in the cases table; the app opens it as a case with this id. */
export const FREE_CASE_ID = 'free';
export const FREE_CASE_NAME = 'Бесплатный';

/** Ticket prizes and their chances (ppm). The gift's chance comes out of the first one. */
export const FREE_TICKET_PRIZES: readonly { amount: number; chance: number }[] = [
  { amount: 10, chance: 520_000 },
  { amount: 20, chance: 300_000 },
  { amount: 40, chance: 120_000 },
  { amount: 75, chance: 45_000 },
  { amount: 150, chance: 12_000 },
  { amount: 500, chance: 2_700 },
  { amount: 5_000, chance: 300 },
];

/** What the gift is worth per opening on average, tickets. */
export const FREE_GIFT_BUDGET = 6;
/** The gift's chance never goes above this, however cheap the gift (0.1%). */
export const FREE_GIFT_MAX_PPM = 1_000;

export const FREE_WELCOME_OPENS = 1;
/** Rewarded ads that day before the daily opening unlocks. */
export const FREE_DAILY_ADS = 3;
export const FREE_REF_INVITER_OPENS = 3;
export const FREE_REF_FRIEND_OPENS = 2;

/** The gift's chance (ppm) for a gift worth `giftValue` tickets: FREE_GIFT_BUDGET on average, rounded down. */
export function freeGiftChance(giftValue: number): number {
  if (!(giftValue > 0)) return 0;
  return Math.max(0, Math.min(FREE_GIFT_MAX_PPM, Math.floor((FREE_GIFT_BUDGET * PPM) / giftValue)));
}

/** Chances of the ticket prizes when the gift takes `giftPpm` (out of the smallest prize). */
export function freeTicketChances(giftPpm: number): number[] {
  return FREE_TICKET_PRIZES.map((p, i) => (i === 0 ? p.chance - giftPpm : p.chance));
}

/** Average worth of one opening, tickets of face value. `giftValue` 0 = no gift in the case right now. */
export function freeCaseEv(giftValue: number): number {
  const g = freeGiftChance(giftValue);
  const tickets = freeTicketChances(g).reduce((a, c, i) => a + c * FREE_TICKET_PRIZES[i].amount, 0);
  return (tickets + g * giftValue) / PPM;
}

/** The most an opening can be worth on average, whatever the gift costs. */
export const FREE_CASE_EV_MAX =
  FREE_TICKET_PRIZES.reduce((a, p) => a + p.chance * p.amount, 0) / PPM + FREE_GIFT_BUDGET;

// --- Wire format ------------------------------------------------------------

export interface FreeCaseStatus {
  /** Openings in hand: welcome and friends. They do not expire. */
  keys: number;
  /** Today's opening has been used. */
  dailyUsed: boolean;
  /** Ads watched today, toward `adsNeed`. */
  adsToday: number;
  adsNeed: number;
  /** Seconds until the next UTC day. */
  resetsIn: number;
  /** An opening is available right now (today's or one in hand). */
  canOpen: boolean;
}

export interface FreeCaseResponse {
  card: CaseCard;
  status: FreeCaseStatus;
}

export type FreeOpenResponse = CaseOpenResponse & { status: FreeCaseStatus };
