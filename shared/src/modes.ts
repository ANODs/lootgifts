// Mines, Plinko and Crash: rules shared by the server (which decides) and the
// app (which draws and lets players re-check rounds). Multipliers are kept as
// integers in hundredths (x2.35 = 235) so both sides round the same way.

// --- Mines -------------------------------------------------------------------
//
// 25 tiles, the player picks how many hide mines. After k safe tiles the fair
// multiplier is C(25,k)/C(25-m,k); the house keeps 4%.

export const MINES_TILES = 25;
export const MINES_EDGE_BPS = 400;

/** Multiplier in hundredths after `safe` safe tiles with `mines` mines (rounded down). */
export function minesMultiplier(mines: number, safe: number): number {
  if (safe <= 0) return 100;
  let fair = 1;
  for (let i = 0; i < safe; i++) fair *= (MINES_TILES - i) / (MINES_TILES - mines - i);
  return Math.floor(fair * (10_000 - MINES_EDGE_BPS) / 100);
}

export function minesPayout(bet: number, mines: number, safe: number): number {
  return Math.floor((bet * minesMultiplier(mines, safe)) / 100);
}

// --- Plinko ------------------------------------------------------------------
//
// 12 rows of pegs: the ball goes left or right at each, so it lands in one of
// 13 bins. The tables return about 96%.

export const PLINKO_ROWS = 12;
export type PlinkoRisk = 'low' | 'medium' | 'high';

const sym = (half: number[]) => [...half, ...half.slice(0, -1).reverse()];

/** Multipliers in hundredths, bin 0 (all left) to bin 12 (all right). */
export const PLINKO_TABLES: Record<PlinkoRisk, number[]> = {
  low: sym([960, 290, 155, 135, 106, 97, 50]),
  medium: sym([3200, 1050, 390, 195, 106, 58, 30]),
  high: sym([16500, 2300, 790, 195, 68, 20, 20]),
};

export function plinkoPayout(bet: number, risk: PlinkoRisk, bin: number): number {
  return Math.floor((bet * PLINKO_TABLES[risk][bin]) / 100);
}

// --- Crash -------------------------------------------------------------------
//
// The multiplier grows as e^(0.07·t). The round's crash point is drawn so that
// P(crash ≥ x) = 0.96 / x: whatever target a player cashes out at, the return
// is 96%. About 4% of rounds end at x1.00 straight away.

export const CRASH_RATE = 0.07; // per second
export const CRASH_EDGE_BPS = 400;
export const CRASH_MAX = 100_000; // x1000.00, in hundredths

/** Crash point in hundredths from a uniform 32-bit integer. */
export function crashPoint(u32: number): number {
  const u = u32 / 2 ** 32; // [0, 1)
  const x = Math.floor(((10_000 - CRASH_EDGE_BPS) / 100 / (1 - u)));
  return Math.max(100, Math.min(CRASH_MAX, x));
}

/** Multiplier in hundredths `ms` after the round started. */
export function crashAt(ms: number): number {
  return Math.floor(100 * Math.exp((CRASH_RATE * Math.max(0, ms)) / 1000));
}

/** Milliseconds after the start when the multiplier reaches `x100`. */
export function crashTime(x100: number): number {
  return (Math.log(x100 / 100) / CRASH_RATE) * 1000;
}

export const fmtX = (x100: number) => `×${(x100 / 100).toFixed(2)}`;
