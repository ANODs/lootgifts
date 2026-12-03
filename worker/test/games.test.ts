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

import {
  crashAt,
  crashPoint,
  crashTime,
  minesMultiplier,
  MINES_TILES,
  PLINKO_ROWS,
  PLINKO_TABLES,
} from '@lootgifts/shared/modes';

describe('mines', () => {
  it('starts at x1 and grows with each safe tile', () => {
    expect(minesMultiplier(3, 0)).toBe(100);
    expect(minesMultiplier(3, 1)).toBeGreaterThan(100);
    expect(minesMultiplier(3, 2)).toBeGreaterThan(minesMultiplier(3, 1));
  });

  it('pays 96% of fair odds', () => {
    // one safe tile with 1 mine: fair 25/24 = 1.0417 -> x1.00 after the edge
    expect(minesMultiplier(1, 1)).toBe(100);
    // 24 mines, one safe tile: fair 25 -> x24.00
    expect(minesMultiplier(24, 1)).toBe(2400);
  });

  it('returns at most 96% for any stopping point', () => {
    for (const m of [1, 3, 5, 10, 24]) {
      for (let k = 1; k <= MINES_TILES - m; k++) {
        // chance to survive k picks times the multiplier
        let survive = 1;
        for (let i = 0; i < k; i++) survive *= (MINES_TILES - m - i) / (MINES_TILES - i);
        expect(survive * (minesMultiplier(m, k) / 100), `m=${m} k=${k}`).toBeLessThanOrEqual(0.9601);
      }
    }
  });
});

describe('plinko', () => {
  const binom = (n: number, k: number) => {
    let r = 1;
    for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
    return r;
  };
  it.each(['low', 'medium', 'high'] as const)('%s returns about 96%%', (risk) => {
    const t = PLINKO_TABLES[risk];
    expect(t).toHaveLength(PLINKO_ROWS + 1);
    const rtp = t.reduce((s, m, k) => s + (binom(PLINKO_ROWS, k) / 2 ** PLINKO_ROWS) * (m / 100), 0);
    expect(rtp).toBeGreaterThan(0.955);
    expect(rtp).toBeLessThan(0.97);
  });
});

describe('crash', () => {
  it('maps uniform draws to the 0.96/x distribution', () => {
    expect(crashPoint(0)).toBe(100); // u=0 -> 0.96 -> floor at x1.00
    expect(crashPoint(2 ** 31)).toBe(192); // u=0.5 -> 1.92
    expect(crashPoint(2 ** 32 - 1)).toBe(100_000); // capped
  });

  it('returns 96% at any cash-out target', () => {
    const N = 200_000;
    for (const target of [150, 200, 500]) {
      let back = 0;
      for (let i = 0; i < N; i++) {
        const u = Math.floor(((i + 0.5) / N) * 2 ** 32);
        if (crashPoint(u) >= target) back += target / 100;
      }
      expect(back / N, `x${target / 100}`).toBeCloseTo(0.96, 2);
    }
  });

  it('grows and inverts consistently', () => {
    expect(crashAt(0)).toBe(100);
    expect(crashAt(crashTime(200))).toBeGreaterThanOrEqual(199);
    expect(crashAt(crashTime(1000) + 1)).toBeGreaterThanOrEqual(1000);
    expect(Math.round(crashTime(200) / 1000)).toBe(10);
  });
});

import { authorShare, casePrice, CASE_RTP_USER_BPS, fmtChance, pickItem, PPM, validateCase } from '@lootgifts/shared/cases';

describe('cases', () => {
  const items = [
    { kind: 'tickets' as const, amount: 20, chance: 450_000 },
    { kind: 'tickets' as const, amount: 150, chance: 449_000 },
    { kind: 'tickets' as const, amount: 1000, chance: 100_000 },
    { kind: 'gift' as const, collectionId: 'lolpop', chance: 1_000 },
  ];
  const values = [20, 150, 1000, 60_000];

  it('accepts a valid design and rejects broken ones', () => {
    expect(validateCase('Сладкий', items)).toBeNull();
    expect(validateCase('x', items)).toMatch(/Название/);
    expect(validateCase('Без подарков', items.slice(0, 3).map((i, k) => ({ ...i, chance: k === 0 ? 450_000 + 551_000 - 1_000 : i.chance }))))
      .toMatch(/подарок/);
    expect(validateCase('Не 100', [items[0], { ...items[3], chance: 1 }])).toMatch(/0,01%/);
    expect(validateCase('Сумма', [items[0], items[3]])).toMatch(/100%/);
    expect(validateCase('Дубль', [{ ...items[3], chance: 500_000 }, { ...items[3], chance: 500_000 }])).toMatch(/дважды/);
  });

  it('prices at expected value over RTP, rounded up', () => {
    const ev = (450_000 * 20 + 449_000 * 150 + 100_000 * 1000 + 1_000 * 60_000) / PPM; // 236.35
    const price = casePrice(items, values, CASE_RTP_USER_BPS);
    expect(price).toBe(Math.ceil(ev / 0.9));
    expect(ev / price).toBeLessThanOrEqual(0.9);
  });

  it('follows the market: a dearer gift makes a dearer case', () => {
    const cheap = casePrice(items, values, CASE_RTP_USER_BPS);
    const dear = casePrice(items, [20, 150, 1000, 120_000], CASE_RTP_USER_BPS);
    expect(dear).toBeGreaterThan(cheap);
  });

  it('picks prizes by cumulative chance', () => {
    expect(pickItem(items, 0)).toBe(0);
    expect(pickItem(items, 449_999)).toBe(0);
    expect(pickItem(items, 450_000)).toBe(1);
    expect(pickItem(items, 998_999)).toBe(2);
    expect(pickItem(items, 999_000)).toBe(3);
    expect(pickItem(items, PPM - 1)).toBe(3);
  });

  it('pays the author 3%', () => {
    expect(authorShare(1000)).toBe(30);
    expect(authorShare(33)).toBe(0);
  });

  it('formats chances', () => {
    expect(fmtChance(450_000)).toBe('45%');
    expect(fmtChance(1_000)).toBe('0.10%');
    expect(fmtChance(12_500)).toBe('1.25%');
  });
});
