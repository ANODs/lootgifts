// Lucky Buy: the player pays a share of the full ticket price and gets a
// chance to win the gift. The curve is deliberately below the "fair" line
// p = share, and bends further below it for small shares:
//
//   p(share) = maxChance * (share / maxShare) ^ exponent
//
// With the defaults: 90% of the price -> 80% chance, 50% -> 43.2%, 10% -> 8.0%:
// close enough to "pay half, get about half a chance" to feel fair, and the
// return in tickets is 77–89%. The gift's ticket price already carries the
// 15% buffer, so the house pays at most 0.89 × 0.913 = 81% of the stake in
// the worst case (shared/src/economy.ts) and keeps 19% or more.

export interface LuckyParams {
  /** Smallest share of the price a player may pay (0..1). */
  minShare: number;
  /** Largest share of the price a player may pay (0..1). */
  maxShare: number;
  /** Win chance at maxShare (0..1). */
  maxChance: number;
  /** Curve exponent; > 1 bends the curve in the house's favour. */
  exponent: number;
}

export const LUCKY_DEFAULTS: LuckyParams = {
  minShare: 0.05,
  maxShare: 0.9,
  maxChance: 0.8,
  exponent: 1.05,
};

/** Rolls are drawn uniformly from [0, ROLL_SPACE). */
export const ROLL_SPACE = 1_000_000;

export function luckyChance(share: number, p: LuckyParams = LUCKY_DEFAULTS): number {
  if (!Number.isFinite(share) || share <= 0) return 0;
  const s = Math.min(share, p.maxShare);
  return p.maxChance * Math.pow(s / p.maxShare, p.exponent);
}

export interface LuckyQuote {
  /** Tickets the player pays. */
  stake: number;
  /** stake / price. */
  share: number;
  /** Win chance as an integer out of ROLL_SPACE; the roll wins when roll < chanceRoll. */
  chanceRoll: number;
  /** Win chance, 0..1 (chanceRoll / ROLL_SPACE). */
  chance: number;
  /** Expected return to player: chance * price / stake. */
  rtp: number;
}

export function luckyStakeBounds(price: number, p: LuckyParams = LUCKY_DEFAULTS) {
  const min = Math.max(1, Math.ceil(price * p.minShare));
  const max = Math.max(min, Math.floor(price * p.maxShare));
  return { min, max };
}

/**
 * Quote for paying `stake` tickets towards a gift priced at `price` tickets.
 * Returns null when the stake is outside the allowed range.
 */
export function luckyQuote(
  price: number,
  stake: number,
  p: LuckyParams = LUCKY_DEFAULTS,
): LuckyQuote | null {
  if (!Number.isInteger(price) || !Number.isInteger(stake) || price <= 0) return null;
  const { min, max } = luckyStakeBounds(price, p);
  if (stake < min || stake > max) return null;
  const share = stake / price;
  // Round down: rounding never works in the player's favour beyond the curve.
  const chanceRoll = Math.floor(luckyChance(share, p) * ROLL_SPACE);
  const chance = chanceRoll / ROLL_SPACE;
  return { stake, share, chanceRoll, chance, rtp: (chance * price) / stake };
}
