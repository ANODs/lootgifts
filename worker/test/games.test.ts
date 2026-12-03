import { describe, expect, it } from 'vitest';
import { roundRandom, sha256Hex, shuffled } from '@lootgifts/shared/fair';
import { colorOf, roulettePayout, validBet, WHEEL, wins, type RouletteBet } from '@lootgifts/shared/roulette';
import { cardLabel, drawHand, evaluate, PAYTABLE } from '@lootgifts/shared/poker';

// Cards by label, e.g. c('A♠').
const RANK = '23456789TJQKA';
const c = (s: string) => {
  const r = s.startsWith('10') ? 8 : RANK.indexOf(s[0]);
  const suit = '♠♥♦♣'.indexOf(s.at(-1)!);
  return suit * 13 + r;
};

describe('fair randomness', () => {
  it('is deterministic for the same seeds and nonce', async () => {
    const a = await roundRandom('server-seed', 'client', 7);
    const b = await roundRandom('server-seed', 'client', 7);
    const xs = [await a.int(37), await a.int(37), await a.int(52)];
    const ys = [await b.int(37), await b.int(37), await b.int(52)];
    expect(xs).toEqual(ys);
  });

  it('changes with the nonce and the client seed', async () => {
    const first = async (s: string, n: number) => (await roundRandom('server-seed', s, n)).int(2 ** 32);
    const base = await first('client', 1);
    expect(await first('client', 2)).not.toBe(base);
    expect(await first('other', 1)).not.toBe(base);
  });

  it('stays in range and covers every pocket', async () => {
    const seen = new Set<number>();
    for (let n = 0; n < 2000; n++) {
      const v = await (await roundRandom('seed', 'c', n)).int(37);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(37);
      seen.add(v);
    }
    expect(seen.size).toBe(37);
  });

  it('shuffles into distinct cards', async () => {
    const deck = await shuffled(await roundRandom('seed', 'c', 1), 52, 10);
    expect(deck).toHaveLength(10);
    expect(new Set(deck).size).toBe(10);
    expect(deck.every((x) => x >= 0 && x < 52)).toBe(true);
  });

  it('hashes like sha256', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('roulette', () => {
  it('has 37 pockets on the wheel, each once', () => {
    expect(new Set(WHEEL).size).toBe(37);
    expect(WHEEL[0]).toBe(0);
    expect(colorOf(0)).toBe('green');
    expect(colorOf(32)).toBe('red');
    expect(colorOf(15)).toBe('black');
  });

  it('returns 36/37 on every bet type', () => {
    const bets: RouletteBet[] = [
      { type: 'number', value: 17, amount: 1 },
      { type: 'number', value: 0, amount: 1 },
      { type: 'red', amount: 1 },
      { type: 'black', amount: 1 },
      { type: 'even', amount: 1 },
      { type: 'odd', amount: 1 },
      { type: 'low', amount: 1 },
      { type: 'high', amount: 1 },
      { type: 'dozen', value: 2, amount: 1 },
      { type: 'column', value: 3, amount: 1 },
    ];
    for (const b of bets) {
      let back = 0;
      for (let n = 0; n <= 36; n++) back += roulettePayout([b], n);
      expect(back, `${b.type} ${b.value ?? ''}`).toBe(36);
    }
  });

  it('pays zero to outside bets on 0', () => {
    expect(wins({ type: 'even' }, 0)).toBe(false);
    expect(wins({ type: 'red' }, 0)).toBe(false);
    expect(roulettePayout([{ type: 'number', value: 0, amount: 10 }], 0)).toBe(360);
  });

  it('knows dozens and columns', () => {
    expect(wins({ type: 'dozen', value: 3 }, 25)).toBe(true);
    expect(wins({ type: 'dozen', value: 3 }, 24)).toBe(false);
    expect(wins({ type: 'column', value: 1 }, 34)).toBe(true);
    expect(wins({ type: 'column', value: 3 }, 36)).toBe(true);
  });

  it('rejects malformed bets', () => {
    expect(validBet({ type: 'number', value: 37, amount: 1 })).toBe(false);
    expect(validBet({ type: 'dozen', value: 0, amount: 1 })).toBe(false);
    expect(validBet({ type: 'red', amount: 0 })).toBe(false);
    expect(validBet({ type: 'red', value: 3, amount: 5 })).toBe(false);
    expect(validBet({ type: 'red', amount: 1.5 })).toBe(false);
    expect(validBet({ type: 'column', value: 2, amount: 5 })).toBe(true);
  });
});

describe('video poker', () => {
  const hand = (s: string) => s.split(' ').map(c);
  it.each([
    ['10♠ J♠ Q♠ K♠ A♠', 'royal_flush'],
    ['9♥ 10♥ J♥ Q♥ K♥', 'straight_flush'],
    ['A♦ 2♦ 3♦ 4♦ 5♦', 'straight_flush'],
    ['7♠ 7♥ 7♦ 7♣ 2♠', 'four_kind'],
    ['K♠ K♥ K♦ 3♣ 3♠', 'full_house'],
    ['2♣ 8♣ J♣ 4♣ 9♣', 'flush'],
    ['A♠ 2♥ 3♦ 4♣ 5♠', 'straight'],
    ['10♠ J♥ Q♦ K♣ A♠', 'straight'],
    ['5♠ 5♥ 5♦ K♣ 2♠', 'three_kind'],
    ['5♠ 5♥ 9♦ 9♣ 2♠', 'two_pair'],
    ['J♠ J♥ 3♦ 8♣ 2♠', 'jacks_or_better'],
    ['10♠ 10♥ 3♦ 8♣ 2♠', 'nothing'],
    ['Q♠ K♥ A♦ 2♣ 3♠', 'nothing'],
  ])('%s is %s', (cards, rank) => {
    expect(evaluate(hand(cards))).toBe(rank);
  });

  it('pays the 8/5 table', () => {
    expect(PAYTABLE.full_house).toBe(8);
    expect(PAYTABLE.flush).toBe(5);
    expect(PAYTABLE.jacks_or_better).toBe(1);
  });

  it('draws spare cards in order for the cards not held', () => {
    const deck = [0, 1, 2, 3, 4, 10, 11, 12, 13, 14];
    expect(drawHand(deck, [true, false, true, false, false])).toEqual([0, 10, 2, 11, 12]);
    expect(drawHand(deck, [true, true, true, true, true])).toEqual([0, 1, 2, 3, 4]);
    expect(cardLabel(c('10♥'))).toBe('10♥');
  });
});

import { livePayout, potPrize, potWinner, ROULETTE_SLOTS, slotColor } from '@lootgifts/shared/live';

describe('live roulette', () => {
  it('has 7 red, 7 black and one green slot', () => {
    const colors = Array.from({ length: ROULETTE_SLOTS }, (_, s) => slotColor(s));
    expect(colors.filter((c) => c === 'red')).toHaveLength(7);
    expect(colors.filter((c) => c === 'black')).toHaveLength(7);
    expect(colors.filter((c) => c === 'green')).toHaveLength(1);
  });

  it('returns 14/15 on every colour', () => {
    for (const color of ['red', 'black', 'green'] as const) {
      let back = 0;
      for (let s = 0; s < ROULETTE_SLOTS; s++) back += livePayout(color, 15, s);
      expect(back, color).toBe(14 * 15);
    }
  });
});

describe('honeypot', () => {
  const entries = [
    { uid: 1, amount: 10 },
    { uid: 2, amount: 30 },
    { uid: 3, amount: 60 },
  ];
  it('maps every ticket to the right player', () => {
    expect(potWinner(entries, 0)).toBe(0);
    expect(potWinner(entries, 9)).toBe(0);
    expect(potWinner(entries, 10)).toBe(1);
    expect(potWinner(entries, 39)).toBe(1);
    expect(potWinner(entries, 40)).toBe(2);
    expect(potWinner(entries, 99)).toBe(2);
    expect(() => potWinner(entries, 100)).toThrow();
  });

  it('wins in proportion to tickets', () => {
    const wins = [0, 0, 0];
    for (let t = 0; t < 100; t++) wins[potWinner(entries, t)]++;
    expect(wins).toEqual([10, 30, 60]);
  });

  it('keeps 5% of the pot', () => {
    expect(potPrize(100)).toBe(95);
    expect(potPrize(1234)).toBe(1173);
  });
});
