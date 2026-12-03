// European roulette: 37 pockets, one zero. Every bet returns 36/37 ≈ 97.3% on average.

export const RED = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);

/** Pocket order on a real European wheel, clockwise from zero. */
export const WHEEL = [
  0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7,
  28, 12, 35, 3, 26,
];

export type RouletteBetType =
  | 'number' //  one number 0–36, pays 35:1
  | 'red'
  | 'black'
  | 'even'
  | 'odd'
  | 'low' //    1–18
  | 'high' //   19–36
  | 'dozen' //  value 1 | 2 | 3, pays 2:1
  | 'column'; // value 1 | 2 | 3, pays 2:1

export interface RouletteBet {
  type: RouletteBetType;
  /** For number: 0–36. For dozen and column: 1–3. Otherwise omitted. */
  value?: number;
  amount: number;
}

/** Profit multiple on a win (the stake comes back on top). */
export const ROULETTE_PAYS: Record<RouletteBetType, number> = {
  number: 35,
  red: 1,
  black: 1,
  even: 1,
  odd: 1,
  low: 1,
  high: 1,
  dozen: 2,
  column: 2,
};

export function colorOf(n: number): 'green' | 'red' | 'black' {
  return n === 0 ? 'green' : RED.has(n) ? 'red' : 'black';
}

export function wins(bet: Pick<RouletteBet, 'type' | 'value'>, n: number): boolean {
  if (n === 0) return bet.type === 'number' && bet.value === 0;
  switch (bet.type) {
    case 'number':
      return bet.value === n;
    case 'red':
      return RED.has(n);
    case 'black':
      return !RED.has(n);
    case 'even':
      return n % 2 === 0;
    case 'odd':
      return n % 2 === 1;
    case 'low':
      return n <= 18;
    case 'high':
      return n >= 19;
    case 'dozen':
      return Math.ceil(n / 12) === bet.value;
    case 'column':
      return ((n - 1) % 3) + 1 === bet.value;
  }
}

/** Null when the bet is malformed. */
export function validBet(b: RouletteBet): boolean {
  if (!b || !(b.type in ROULETTE_PAYS) || !Number.isSafeInteger(b.amount) || b.amount <= 0) return false;
  if (b.type === 'number') return Number.isInteger(b.value) && b.value! >= 0 && b.value! <= 36;
  if (b.type === 'dozen' || b.type === 'column') return b.value === 1 || b.value === 2 || b.value === 3;
  return b.value === undefined;
}

/** Total returned to the player (stakes of winning bets included). */
export function roulettePayout(bets: RouletteBet[], n: number): number {
  return bets.reduce((sum, b) => sum + (wins(b, n) ? b.amount * (ROULETTE_PAYS[b.type] + 1) : 0), 0);
}

export function betLabel(b: Pick<RouletteBet, 'type' | 'value'>): string {
  switch (b.type) {
    case 'number':
      return String(b.value);
    case 'red':
      return 'Красное';
    case 'black':
      return 'Чёрное';
    case 'even':
      return 'Чёт';
    case 'odd':
      return 'Нечет';
    case 'low':
      return '1–18';
    case 'high':
      return '19–36';
    case 'dozen':
      return `${(b.value! - 1) * 12 + 1}–${b.value! * 12}`;
    case 'column':
      return `Колонка ${b.value}`;
  }
}
