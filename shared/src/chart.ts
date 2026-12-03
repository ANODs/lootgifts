// "Курс": one price line for everyone, moving every 250 ms. Ahead of it is a
// grid of cells — a column is 2 seconds, a row is a price band. A player bets
// that the line will pass through a cell; if any price inside that column
// lands in the band, the bet pays its multiplier.
//
// The path is a random walk drawn from a server seed per epoch (64 seconds).
// The hash of the current and the next epoch's seed is public before any bet
// on them; the seed is revealed when the epoch ends.
//
// A cell's multiplier is 94% divided by its exact chance to be hit, computed
// from what players can already see: the last published price and how far
// ahead the column is. The server publishes the line every column, so a bet
// never prices in anything the player could not know.

import { roundRandom } from './fair';

export const CHART_TICK_MS = 250;
/** Ticks per column. */
export const CHART_COL = 8;
/** Ticks per epoch (one seed). A whole number of columns. */
export const CHART_EPOCH = 256;
/** Price units per row. */
export const CHART_ROW = 4;
/** Bets are taken on columns starting at most this many ticks after the published one. */
export const CHART_MAX_AHEAD = 5 * CHART_COL;
/** …and on rows at most this far from the price's row. */
export const CHART_MAX_ROWS = 10;
export const CHART_RTP = 0.94;
/** Multipliers in hundredths. */
export const CHART_MIN_MULT = 110;
export const CHART_MAX_MULT = 5000;
export const CHART_START_PRICE = 10_000;
export const CHART_MAX_OPEN = 12;

/** One step of the walk: [move in units, weight out of 1000]. Mostly small, sometimes a jump. */
export const CHART_STEPS: readonly (readonly [number, number])[] = [
  [-6, 5],
  [-3, 25],
  [-2, 70],
  [-1, 220],
  [0, 360],
  [1, 220],
  [2, 70],
  [3, 25],
  [6, 5],
];

export function stepFor(r: number): number {
  for (const [d, w] of CHART_STEPS) {
    if (r < w) return d;
    r -= w;
  }
  throw new Error('roll out of range');
}

/** Prices for the 256 ticks of an epoch, starting from `start` (the price before its first tick). */
export async function epochPath(seed: string, epoch: number, start: number): Promise<Int32Array> {
  const rng = await roundRandom(seed, 'chart', epoch);
  const out = new Int32Array(CHART_EPOCH);
  let p = start;
  for (let i = 0; i < CHART_EPOCH; i++) {
    p += stepFor(await rng.int(1000));
    out[i] = p;
  }
  return out;
}

export const colStart = (col: number) => col * CHART_COL;
export const rowOf = (price: number) => Math.floor(price / CHART_ROW);

// --- Chances -----------------------------------------------------------------
//
// Exact, by dynamic programming over the walk's distribution. Positions are
// offsets from the published price within ±R; R is far past anything a
// 50-tick walk reaches with any real probability.

const R = 160;
const N = 2 * R + 1;

function step(d: Float64Array): Float64Array {
  const out = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const m = d[i];
    if (m === 0) continue;
    for (const [s, w] of CHART_STEPS) {
      const j = i + s;
      if (j >= 0 && j < N) out[j] += (m * w) / 1000;
    }
  }
  return out;
}

/** Chance that a column whose first tick is `gap` ticks away hits the band [lo, lo + ROW) (offsets from now). */
function hitFrom(atStart: Float64Array, lo: number): number {
  const a = Math.max(0, lo + R);
  const b = Math.min(N, lo + CHART_ROW + R);
  if (a >= b) return 0;
  let d: Float64Array = atStart;
  let hit = 0;
  for (let t = 0; t < CHART_COL; t++) {
    if (t > 0) d = step(d);
    else d = Float64Array.from(d);
    for (let i = a; i < b; i++) {
      hit += d[i];
      d[i] = 0;
    }
  }
  return hit;
}

/** Distribution of the price `gap` ticks after the published one. */
function after(gap: number): Float64Array {
  let d: Float64Array = new Float64Array(N);
  d[R] = 1;
  for (let t = 0; t < gap; t++) d = step(d);
  return d;
}

/** Hundredths; 0 for cells too unlikely to price within the cap (they are not offered). */
export function multFor(chance: number): number {
  if (!(chance > 0)) return 0;
  const m = Math.floor((CHART_RTP / chance) * 100);
  return m > CHART_MAX_MULT ? 0 : m;
}

/**
 * Multiplier (hundredths) for a bet on (col, row), seen from the published
 * tick `pub` with price `price`; 0 when the cell is not open for bets.
 */
export function cellMult(pub: number, price: number, col: number, row: number): number {
  const gap = colStart(col) - pub;
  if (gap < 1 || gap > CHART_MAX_AHEAD) return 0;
  if (Math.abs(row - rowOf(price)) > CHART_MAX_ROWS) return 0;
  const m = multFor(hitFrom(after(gap), row * CHART_ROW - price));
  return m >= CHART_MIN_MULT ? m : 0;
}

/**
 * Multipliers for every open cell, as the app draws them: by column, then by
 * row from `rowLo` to `rowHi`. Same numbers as cellMult, in one pass.
 */
export function gridMults(pub: number, price: number, rowLo: number, rowHi: number): { col: number; mults: number[] }[] {
  const out: { col: number; mults: number[] }[] = [];
  const first = Math.floor(pub / CHART_COL) + 1;
  let d: Float64Array = new Float64Array(N);
  d[R] = 1;
  let at = 0;
  const base = rowOf(price);
  for (let col = first; colStart(col) - pub <= CHART_MAX_AHEAD; col++) {
    const gap = colStart(col) - pub;
    while (at < gap) {
      d = step(d);
      at++;
    }
    const mults: number[] = [];
    for (let row = rowLo; row <= rowHi; row++) {
      if (Math.abs(row - base) > CHART_MAX_ROWS) {
        mults.push(0);
        continue;
      }
      const m = multFor(hitFrom(d, row * CHART_ROW - price));
      mults.push(m >= CHART_MIN_MULT ? m : 0);
    }
    out.push({ col, mults });
  }
  return out;
}

/** The first tick in the column (≤ `upto`) whose price is inside the row, or null. */
export function hitTick(col: number, row: number, priceAt: (tick: number) => number | undefined, upto: number): number | null {
  const lo = row * CHART_ROW;
  for (let t = colStart(col); t < colStart(col) + CHART_COL && t <= upto; t++) {
    const p = priceAt(t);
    if (p !== undefined && p >= lo && p < lo + CHART_ROW) return t;
  }
  return null;
}

// --- Wire format ------------------------------------------------------------

export interface ChartBetView {
  id: string;
  uid: number;
  name: string;
  col: number;
  row: number;
  amount: number;
  /** Hundredths. */
  mult: number;
  state: 'open' | 'won' | 'lost';
}

export interface ChartState {
  game: 'chart';
  now: number;
  /** Server time (ms) of tick 0. */
  t0: number;
  /** Last published tick; prices after it are not known to anyone but the server. */
  pub: number;
  /** Tick of `ticks[0]`. */
  from: number;
  ticks: number[];
  epoch: number;
  /** SHA-256 of the seeds of this epoch and the next. */
  hash: string;
  nextHash: string;
  bets: ChartBetView[];
  history: { epoch: number; start: number; hash: string; seed: string }[];
}
