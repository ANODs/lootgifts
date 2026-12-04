import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { giftCostRatio, MIN_MARGIN } from '@lootgifts/shared/economy';
import {
  nextEnd,
  ownGiftValue,
  PILE_EXTEND_SEC,
  PILE_EXTEND_UNDER_SEC,
  PILE_HOUSE_BPS,
  PILE_PLACES,
  PILE_POT_BPS,
  PILE_REF_BPS,
  PILE_ROUND_SEC,
  PILE_ROYALTY_BPS,
  prizeBps,
  prizeFor,
  splitThrow,
} from '@lootgifts/shared/pile';
import { priceInTickets, toMicros } from '@lootgifts/shared/pricing';

const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
const v = (k: string) => Number(new RegExp(`^${k}\\s*=\\s*"([^"]*)"`, 'm').exec(toml)![1]);
const k = giftCostRatio(v('PRICE_BUFFER_BPS'), v('MAX_SLIPPAGE_BPS'));

describe('pile prizes', () => {
  it('100 places share exactly the whole pot, best place first', () => {
    let sum = 0;
    for (let r = 1; r <= PILE_PLACES; r++) {
      sum += prizeBps(r);
      if (r > 1) expect(prizeBps(r)).toBeLessThanOrEqual(prizeBps(r - 1));
    }
    expect(sum).toBe(10_000);
    expect(prizeBps(0)).toBe(0);
    expect(prizeBps(PILE_PLACES + 1)).toBe(0);
  });
  it('never pays more than the pot', () => {
    for (const pot of [0, 1, 999, 1000, 123_457, 98_765_432]) {
      let paid = 0;
      for (let r = 1; r <= PILE_PLACES; r++) paid += prizeFor(pot, r) * 1000;
      expect(paid).toBeLessThanOrEqual(pot);
    }
  });
});

describe('a throw', () => {
  it('is split without losing a thousandth', () => {
    for (const value of [1, 7, 10, 999, 61_175, 5_000_000])
      for (const earlier of [true, false])
        for (const inviter of [true, false]) {
          const s = splitThrow(value, earlier, inviter);
          expect(s.royaltyMilli + s.potMilli + s.refMilli + s.houseMilli).toBe(value * 1000);
          expect(Math.min(s.royaltyMilli, s.potMilli, s.refMilli, s.houseMilli)).toBeGreaterThanOrEqual(0);
          if (!earlier) expect(s.royaltyMilli).toBe(0);
          if (!inviter) expect(s.refMilli).toBe(0);
        }
  });
  it('the shares add up to 100%', () => {
    expect(PILE_ROYALTY_BPS + PILE_POT_BPS + PILE_REF_BPS + PILE_HOUSE_BPS).toBe(10_000);
  });
  it('bought with tickets, keeps the margin even after the house buys the gift at the worst slippage', () => {
    const out = (10_000 - PILE_HOUSE_BPS) / 10_000;
    const slip = v('MAX_SLIPPAGE_BPS') / 10_000;
    // Restocking turns at most V·k of GRAM into a gift worth V·k / (1 + slippage).
    const restockLoss = k * (1 - 1 / (1 + slip));
    expect(1 - out - restockLoss).toBeGreaterThanOrEqual(MIN_MARGIN);
  });
  it('an own gift is valued at its bare floor and keeps the margin', () => {
    const out = (10_000 - PILE_HOUSE_BPS) / 10_000;
    expect(1 - out * k).toBeGreaterThanOrEqual(MIN_MARGIN);
    const p = { ticketUsdMicros: v('TICKET_USD_MICROS'), bufferBps: v('PRICE_BUFFER_BPS') };
    for (const floor of ['0.5', '3.2', '11.62', '7800']) {
      const own = ownGiftValue(toMicros(floor), toMicros('2.5'), p.ticketUsdMicros);
      const market = priceInTickets(toMicros(floor), toMicros('2.5'), p, toMicros('0.45'));
      expect(own).toBeLessThan(market);
      // floor GRAM × $2.5 / $0.0001
      expect(own).toBe(Math.floor((Number(floor) * 2.5) / 0.0001 + 1e-6));
    }
  });
});

describe('the round clock', () => {
  const t = 1_000_000;
  it('starts with the first throw', () => {
    expect(nextEnd(null, t)).toBe(t + PILE_ROUND_SEC);
  });
  it('does not move while more than an hour is left', () => {
    expect(nextEnd(t + 2 * 3600, t)).toBe(t + 2 * 3600);
  });
  it('adds time in the last hour, never past an hour from now', () => {
    expect(nextEnd(t + 30, t)).toBe(t + 30 + PILE_EXTEND_SEC);
    expect(nextEnd(t + PILE_EXTEND_UNDER_SEC - 1, t)).toBe(t + PILE_EXTEND_UNDER_SEC);
  });
});
