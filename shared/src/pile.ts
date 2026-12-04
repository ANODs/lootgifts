// Пелимида: a round-based pile of gifts, ported from lootpile (Pilemida).
//
// Players throw gifts into the round. A gift is either bought for tickets at
// its market price (the house then buys that gift on Portals and keeps it in
// the pile) or a player's own Telegram gift sent to the userbot account. The
// pile's gifts are sold in the market for tickets and arrive at once.
//
// Every throw of value V (tickets) is split:
//   - ROYALTY 40%: to everyone who threw earlier in the round, in proportion
//     to what each has thrown; collected whenever the player likes;
//   - POT 40%: the round's prize pot, paid to the top 100 at the end;
//   - INVITER 5%: to whoever invited the thrower (friends' share wallet);
//     with no inviter, or no earlier throwers, that part goes to the pot;
//   - HOUSE 15%.
//
// ROUND. The timer starts with the first throw: ROUND_SEC. A throw in the last
// EXTEND_UNDER_SEC adds EXTEND_SEC, never past EXTEND_UNDER_SEC from now. At the
// end the pot is paid by place (PRIZE_BPS); unfilled places and rounding go
// into the next round's pot, which starts at once and waits for its first throw.
//
// WORST CASE for the house (shared/src/economy.ts: a ticket spent on a gift
// costs k = 0.913 of face):
//   - a throw bought with tickets: V tickets come in, at most 85% of V go out,
//     so the house keeps 15% of V whether or not the gift is ever bought;
//   - an own gift is valued at its bare floor (no buffer, no sending fee), so
//     the house holds a gift worth F and owes at most 0.85 × F × 0.913 =
//     0.776 F in tickets: 22% kept. Tests check both.

export const PILE_ROYALTY_BPS = 4000;
export const PILE_POT_BPS = 4000;
export const PILE_REF_BPS = 500;
export const PILE_HOUSE_BPS = 1500;

export const PILE_ROUND_SEC = 48 * 3600;
export const PILE_EXTEND_UNDER_SEC = 3600;
export const PILE_EXTEND_SEC = 60;

/** Places paid at the end of a round. */
export const PILE_PLACES = 100;

/** Share of the pot for place `rank` (1-based), basis points. 100 places add up to 100%. */
export function prizeBps(rank: number): number {
  if (rank === 1) return 3000;
  if (rank === 2) return 1500;
  if (rank === 3) return 1000;
  if (rank >= 4 && rank <= 10) return 200;
  if (rank >= 11 && rank <= 50) return 60;
  if (rank >= 51 && rank <= PILE_PLACES) return 14;
  return 0;
}

/** Whole tickets a place gets from a pot held in thousandths of a ticket. */
export function prizeFor(potMilli: number, rank: number): number {
  return Math.floor((potMilli * prizeBps(rank)) / 10_000 / 1000);
}

export interface ThrowSplit {
  /** To earlier throwers, thousandths of a ticket. */
  royaltyMilli: number;
  /** To the pot, thousandths. */
  potMilli: number;
  /** To the inviter, thousandths. */
  refMilli: number;
  /** Kept by the house, thousandths. */
  houseMilli: number;
}

/**
 * How a throw of `value` tickets is divided. With nobody to pay royalties to
 * or no inviter, those parts go to the pot. The parts always add up to value.
 */
export function splitThrow(value: number, hasEarlier: boolean, hasInviter: boolean): ThrowSplit {
  const total = value * 1000;
  const royalty = hasEarlier ? Math.floor((total * PILE_ROYALTY_BPS) / 10_000) : 0;
  const ref = hasInviter ? Math.floor((total * PILE_REF_BPS) / 10_000) : 0;
  const house = Math.floor((total * PILE_HOUSE_BPS) / 10_000);
  return { royaltyMilli: royalty, refMilli: ref, houseMilli: house, potMilli: total - royalty - ref - house };
}

/** The round's end after a throw at `nowSec`; `endsAt` is null before the first throw. */
export function nextEnd(endsAt: number | null, nowSec: number): number {
  if (endsAt === null) return nowSec + PILE_ROUND_SEC;
  const left = endsAt - nowSec;
  if (left >= PILE_EXTEND_UNDER_SEC) return endsAt;
  return Math.min(endsAt + PILE_EXTEND_SEC, nowSec + PILE_EXTEND_UNDER_SEC);
}

/**
 * Ticket value of a player's own gift: the bare marketplace floor, without the
 * buffer and the sending fee the market price carries.
 */
export function ownGiftValue(floorGramMicros: number, gramUsdMicros: number, ticketUsdMicros: number): number {
  if (!(floorGramMicros > 0) || !(gramUsdMicros > 0) || !(ticketUsdMicros > 0)) return 0;
  const usdPico = BigInt(floorGramMicros) * BigInt(gramUsdMicros);
  return Number(usdPico / (BigInt(ticketUsdMicros) * 1_000_000n)); // floor
}

// --- Wire format ------------------------------------------------------------

export interface PileEntry {
  rank: number;
  userId: number;
  name: string;
  photo: string | null;
  /** Tickets thrown this round. */
  sent: number;
  /** What the place pays if the round ended now (or what it paid). */
  prize: number;
}

export interface PileThrowView {
  id: number;
  name: string;
  photo: string | null;
  /** 'market': bought for tickets; 'gift': the player's own Telegram gift. */
  source: 'market' | 'gift';
  slug: string;
  giftName: string;
  number: number | null;
  value: number;
  ts: number;
}

export interface PileRoundView {
  id: number;
  /** Null until the first throw starts the clock. */
  endsAt: number | null;
  /** Prize pot, whole tickets. */
  pot: number;
  /** Tickets thrown this round. */
  volume: number;
  throws: number;
  players: number;
}

export interface PileMe {
  rank: number | null;
  sent: number;
  prize: number;
  /** Royalties ready to collect, whole tickets. */
  royalty: number;
  /** Royalties earned this round. */
  royaltyRound: number;
  /** Royalties collected over all rounds. */
  royaltyTotal: number;
}

export interface PileResult {
  roundId: number;
  pot: number;
  settledAt: number;
  top: PileEntry[];
  /** The player's own place and prize in that round, when they played. */
  mine: { rank: number; sent: number; prize: number } | null;
}

export interface PileState {
  round: PileRoundView;
  top: PileEntry[];
  recent: PileThrowView[];
  me: PileMe | null;
  /** The last finished round. */
  last: PileResult | null;
  /** Where to send your own gift; null while the userbot is not connected. */
  userbot: string | null;
  /** Unix seconds, server clock. */
  now: number;
  rules: { royaltyBps: number; potBps: number; refBps: number; roundSec: number; extendSec: number; extendUnderSec: number };
}

export interface StockItem {
  id: string;
  collectionId: string;
  slug: string;
  name: string;
  number: number | null;
  priceTickets: number;
  /** Unix seconds when Telegram lets it move again; 0 = now. */
  unlockAt: number;
  source: 'portals' | 'userbot';
}

export interface PileThrowResponse {
  balance: number;
  value: number;
  state: PileState;
}
