// Slots: 3 reels, 3 rows, 5 lines. Rules shared by the server (which spins)
// and the app (which draws and re-checks rounds).
//
// Each reel is a fixed strip of 24 symbols; the server picks where each reel
// stops (uniform, from the round's seed). The bet covers all five lines.
// Three of a kind on a line pays its multiple of the bet; two tickets from the
// left pay ×0.4. Over every stop combination the return is 94.3%, a line wins
// on about 43% of spins, ×10 or more on about 1.6% (worker/test checks it).

export type SlotSymbol = 'ticket' | 'clover' | 'star' | 'diamond' | 'crown' | 'gift';

export const SLOT_SYMBOLS: SlotSymbol[] = ['ticket', 'clover', 'star', 'diamond', 'crown', 'gift'];

const CODE: Record<string, SlotSymbol> = { T: 'ticket', C: 'clover', S: 'star', D: 'diamond', R: 'crown', G: 'gift' };

/** The three reel strips, top to bottom as they scroll. */
export const SLOT_REELS: SlotSymbol[][] = [
  'CSCCRTTCDTTRDTGTSSCSDCTS',
  'TTTRDCSTCTCCSDSSTGRTDCCS',
  'RTSSCCTTCDCTTGCDSDTTSCSR',
].map((s) => [...s].map((c) => CODE[c]));

export const SLOT_ROWS = 3;

/** Rows per reel for each line: top, middle, bottom, then the two diagonals. */
export const SLOT_LINES: [number, number, number][] = [
  [0, 0, 0],
  [1, 1, 1],
  [2, 2, 2],
  [0, 1, 2],
  [2, 1, 0],
];

/** Three of a kind on a line, in hundredths of the bet. */
export const SLOT_PAY3: Record<SlotSymbol, number> = {
  ticket: 100,
  clover: 200,
  star: 500,
  diamond: 1500,
  crown: 4000,
  gift: 15_000,
};

/** Two tickets from the left, in hundredths of the bet. */
export const SLOT_PAY2_TICKET = 40;

/** What each reel shows, rows top to bottom, for the given stops (index of the top row). */
export function slotGrid(stops: number[]): SlotSymbol[][] {
  return stops.map((s, r) => {
    const reel = SLOT_REELS[r];
    return Array.from({ length: SLOT_ROWS }, (_, row) => reel[(s + row) % reel.length]);
  });
}

export interface SlotLineWin {
  line: number;
  symbol: SlotSymbol;
  /** 2 or 3 matching from the left. */
  count: number;
  /** Hundredths of the bet. */
  pay: number;
}

export function slotWins(stops: number[]): SlotLineWin[] {
  const grid = slotGrid(stops);
  const wins: SlotLineWin[] = [];
  SLOT_LINES.forEach((rows, line) => {
    const [a, b, c] = rows.map((row, reel) => grid[reel][row]);
    if (a === b && b === c) wins.push({ line, symbol: a, count: 3, pay: SLOT_PAY3[a] });
    else if (a === 'ticket' && b === 'ticket') wins.push({ line, symbol: a, count: 2, pay: SLOT_PAY2_TICKET });
  });
  return wins;
}

/** Hundredths of the bet over all lines. */
export function slotMultiplier(stops: number[]): number {
  return slotWins(stops).reduce((a, w) => a + w.pay, 0);
}

export function slotPayout(bet: number, stops: number[]): number {
  return Math.floor((bet * slotMultiplier(stops)) / 100);
}
