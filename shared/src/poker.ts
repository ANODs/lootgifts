// Video poker, Jacks or Better with the full-pay 8/5 table (≈97.3% with best play).
// Cards are 0–51: rank = card % 13 (0 = two … 12 = ace), suit = floor(card / 13).

export const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
export const SUITS = ['♠', '♥', '♦', '♣'];

export type HandRank =
  | 'royal_flush'
  | 'straight_flush'
  | 'four_kind'
  | 'full_house'
  | 'flush'
  | 'straight'
  | 'three_kind'
  | 'two_pair'
  | 'jacks_or_better'
  | 'nothing';

/** Total returned per ticket bet (1 = the bet comes back). */
export const PAYTABLE: Record<HandRank, number> = {
  royal_flush: 800,
  straight_flush: 50,
  four_kind: 25,
  full_house: 8,
  flush: 5,
  straight: 4,
  three_kind: 3,
  two_pair: 2,
  jacks_or_better: 1,
  nothing: 0,
};

export const HAND_NAMES: Record<HandRank, string> = {
  royal_flush: 'Роял-флеш',
  straight_flush: 'Стрит-флеш',
  four_kind: 'Каре',
  full_house: 'Фулл-хаус',
  flush: 'Флеш',
  straight: 'Стрит',
  three_kind: 'Сет',
  two_pair: 'Две пары',
  jacks_or_better: 'Пара от валетов',
  nothing: 'Ничего',
};

export const rankOf = (c: number) => c % 13;
export const suitOf = (c: number) => Math.floor(c / 13);
export const cardLabel = (c: number) => RANKS[rankOf(c)] + SUITS[suitOf(c)];

export function evaluate(cards: number[]): HandRank {
  if (cards.length !== 5) throw new Error('need 5 cards');
  const ranks = cards.map(rankOf).sort((a, b) => a - b);
  const flush = cards.every((c) => suitOf(c) === suitOf(cards[0]));
  const counts = new Map<number, number>();
  for (const r of ranks) counts.set(r, (counts.get(r) ?? 0) + 1);
  const groups = [...counts.values()].sort((a, b) => b - a);
  const unique = counts.size === 5;
  const wheel = ranks.join(',') === '0,1,2,3,12'; // A-2-3-4-5
  const straight = unique && (ranks[4] - ranks[0] === 4 || wheel);

  if (straight && flush) return ranks[0] === 8 && ranks[4] === 12 ? 'royal_flush' : 'straight_flush';
  if (groups[0] === 4) return 'four_kind';
  if (groups[0] === 3 && groups[1] === 2) return 'full_house';
  if (flush) return 'flush';
  if (straight) return 'straight';
  if (groups[0] === 3) return 'three_kind';
  if (groups[0] === 2 && groups[1] === 2) return 'two_pair';
  if (groups[0] === 2) {
    const pair = [...counts].find(([, n]) => n === 2)![0];
    if (pair >= 9) return 'jacks_or_better'; // J, Q, K, A
  }
  return 'nothing';
}

/**
 * The final hand: held positions keep their card, the others take the next
 * cards of the deck in order. `deck` holds the 10 dealt cards (5 shown + 5 spare).
 */
export function drawHand(deck: number[], hold: boolean[]): number[] {
  let next = 5;
  return deck.slice(0, 5).map((c, i) => (hold[i] ? c : deck[next++]));
}
