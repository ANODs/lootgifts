// The house keeps at least MIN_MARGIN from every way tickets come in, worst
// case, with the live config. See shared/src/economy.ts for the model.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CPM_CAUTIOUS_USD,
  MIN_MARGIN,
  TASK_USD_ASSUMED,
  TICKET_USD,
  giftCostRatio,
  margin,
  starNetUsd,
} from '@lootgifts/shared/economy';
import { CASE_AUTHOR_BPS, CASE_RTP_OURS_BPS, CASE_RTP_USER_BPS } from '@lootgifts/shared/cases';
import { CHART_RTP } from '@lootgifts/shared/chart';
import { HONEYPOT_FEE_BPS } from '@lootgifts/shared/live';
import { LUCKY_DEFAULTS, luckyChance } from '@lootgifts/shared/luckyBuy';
import { CRASH_EDGE_BPS, MINES_EDGE_BPS, PLINKO_TABLES, minesMultiplier } from '@lootgifts/shared/modes';
import { SLOT_REELS, slotMultiplier } from '@lootgifts/shared/slots';
import { PAYTABLE } from '@lootgifts/shared/poker';
import { priceInTickets, toMicros } from '@lootgifts/shared/pricing';
import { DAILY_REWARDS, REF_ACTIVATE_ADS, REF_TIERS, refShareMilli } from '@lootgifts/shared/rewards';
import {
  FREE_CASE_EV_MAX,
  FREE_DAILY_ADS,
  FREE_GIFT_BUDGET,
  FREE_GIFT_MAX_PPM,
  FREE_REF_FRIEND_OPENS,
  FREE_REF_INVITER_OPENS,
  FREE_TICKET_PRIZES,
  FREE_WELCOME_OPENS,
  freeCaseEv,
  freeGiftChance,
  freeTicketChances,
} from '@lootgifts/shared/freecase';
import { PPM } from '@lootgifts/shared/cases';
import { STAR_PACKS, packTickets } from '@lootgifts/shared/topup';

const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
const v = (k: string) => {
  const m = new RegExp(`^${k}\\s*=\\s*"([^"]*)"`, 'm').exec(toml);
  if (!m) throw new Error(`${k} missing in wrangler.toml`);
  return Number(m[1]);
};

const k = giftCostRatio(v('PRICE_BUFFER_BPS'), v('MAX_SLIPPAGE_BPS'));
const perAd = v('TICKETS_PER_AD');
const adIncome = (CPM_CAUTIOUS_USD / 1000) / TICKET_USD; // tickets of face per view
const topShare = REF_TIERS[REF_TIERS.length - 1].bps;
const share = (t: number) => refShareMilli(t, topShare) / 1000;

describe('a ticket spent on a gift', () => {
  it('costs at most (1 + slippage) / (1 + buffer) of face', () => {
    expect(v('MAX_SLIPPAGE_BPS')).toBeLessThan(v('PRICE_BUFFER_BPS'));
    expect(k).toBeLessThan(0.92);
  });
  it('holds for cheap and dear gifts alike, the sending fee included', () => {
    const p = { ticketUsdMicros: v('TICKET_USD_MICROS'), bufferBps: v('PRICE_BUFFER_BPS') };
    const usd = toMicros('0.889778');
    const fee = toMicros('0.45');
    for (const floor of ['0.5', '1', '5.91', '11.62', '250', '7800']) {
      const price = priceInTickets(toMicros(floor), usd, p, fee);
      const worstCostUsd = ((toMicros(floor) * (1 + v('MAX_SLIPPAGE_BPS') / 10_000) + fee) / 1e6) * (usd / 1e6);
      expect(worstCostUsd / (price * TICKET_USD)).toBeLessThanOrEqual(k + 1e-9);
    }
  });
});

describe('top-ups', () => {
  const starIncome = starNetUsd() / TICKET_USD;
  it.each(STAR_PACKS)('Stars pack $id keeps the margin after the 20% affiliate cut', (pack) => {
    const perStar = packTickets(pack, v('TICKETS_PER_STAR')) / pack.stars;
    expect(margin(perStar, starIncome, k)).toBeGreaterThanOrEqual(MIN_MARGIN);
  });
  it('GRAM keeps the margin', () => {
    expect(margin(1 - v('TOPUP_FEE_BPS') / 10_000, 1, k)).toBeGreaterThanOrEqual(MIN_MARGIN);
  });
});

describe('ads, tasks and free tickets', () => {
  it('every ad, with the top friends share, keeps the margin', () => {
    expect(margin(perAd + share(perAd), adIncome, k)).toBeGreaterThanOrEqual(MIN_MARGIN);
  });
  it('a week of one ad a day pays for the whole streak', () => {
    const week = DAILY_REWARDS.reduce((a, b) => a + b, 0);
    expect(margin(7 * (perAd + share(perAd)) + week, 7 * adIncome, k)).toBeGreaterThanOrEqual(MIN_MARGIN);
  });
  it('activating a friend pays for the free-case openings both get', () => {
    const n = REF_ACTIVATE_ADS;
    const out = n * (perAd + share(perAd)) + (FREE_REF_INVITER_OPENS + FREE_REF_FRIEND_OPENS) * FREE_CASE_EV_MAX;
    expect(margin(out, n * adIncome, k)).toBeGreaterThanOrEqual(MIN_MARGIN);
  });
  it('the free case never averages more than its cap, whatever the gift costs', () => {
    expect(FREE_TICKET_PRIZES.reduce((a, p) => a + p.chance, 0)).toBe(PPM);
    for (const gift of [0, 1, 500, 5_999, 6_000, 20_000, 61_175, 250_000, 5_000_000, 80_000_000]) {
      const g = freeGiftChance(gift);
      expect(g).toBeGreaterThanOrEqual(0);
      expect(g).toBeLessThanOrEqual(FREE_GIFT_MAX_PPM);
      expect(g * gift).toBeLessThanOrEqual(FREE_GIFT_BUDGET * PPM);
      const chances = freeTicketChances(g);
      expect(chances.every((c) => c > 0)).toBe(true);
      expect(chances.reduce((a, c) => a + c, 0) + g).toBe(PPM);
      expect(freeCaseEv(gift)).toBeLessThanOrEqual(FREE_CASE_EV_MAX);
    }
    // Every prize is tickets or a gift: the least an opening gives is the smallest ticket prize.
    expect(Math.min(...FREE_TICKET_PRIZES.map((p) => p.amount))).toBeGreaterThan(0);
  });
  it('the daily free case is paid for by the ads that unlock it, streak included', () => {
    const n = FREE_DAILY_ADS;
    const week = DAILY_REWARDS.reduce((a, b) => a + b, 0);
    // A week of exactly the ads that unlock the case, taking the streak every day
    // (the streak alone, on one ad a day, is the test above).
    expect(margin(7 * (n * (perAd + share(perAd)) + FREE_CASE_EV_MAX) + week, 7 * n * adIncome, k)).toBeGreaterThanOrEqual(MIN_MARGIN);
  });
  it('the welcome opening costs no more than the welcome tickets it replaced', () => {
    expect(v('WELCOME_TICKETS') + FREE_WELCOME_OPENS * FREE_CASE_EV_MAX).toBeLessThanOrEqual(50);
  });
  it('a task keeps the margin if AdsGram pays at least the assumed amount', () => {
    const t = v('TICKETS_PER_TASK');
    expect(margin(t + share(t), TASK_USD_ASSUMED / TICKET_USD, k)).toBeGreaterThanOrEqual(MIN_MARGIN);
  });
});

describe('games return less than they take', () => {
  it('roulette, video poker, mines, plinko, slots, crash, chart, honeypot', () => {
    expect(36 / 37).toBeLessThan(1);
    expect(PAYTABLE.full_house).toBe(8); // 8/5 Jacks or Better: 97.3% with perfect play
    expect(PAYTABLE.flush).toBe(5);
    for (let mines = 1; mines < 25; mines++)
      for (let safe = 1; safe <= 25 - mines; safe++) {
        let fair = 1;
        for (let i = 0; i < safe; i++) fair *= (25 - i) / (25 - mines - i);
        expect(minesMultiplier(mines, safe) / 100 / fair).toBeLessThan(1);
      }
    const binom = (n: number, r: number) => { let x = 1; for (let i = 0; i < r; i++) x = (x * (n - i)) / (i + 1); return x; };
    for (const t of Object.values(PLINKO_TABLES)) {
      const rtp = t.reduce((a, m, i) => a + (binom(12, i) * m) / 100, 0) / 4096;
      expect(rtp).toBeLessThan(0.97);
    }
    // Slots: every stop combination, exactly.
    let slotSum = 0;
    let slotHits = 0;
    const [r0, r1, r2] = SLOT_REELS.map((r) => r.length);
    for (let a = 0; a < r0; a++)
      for (let b = 0; b < r1; b++)
        for (let c = 0; c < r2; c++) {
          const m = slotMultiplier([a, b, c]);
          slotSum += m;
          if (m > 0) slotHits++;
        }
    const slotRtp = slotSum / 100 / (r0 * r1 * r2);
    expect(slotRtp).toBeLessThan(0.95);
    expect(slotRtp).toBeGreaterThan(0.93);
    expect(slotHits / (r0 * r1 * r2)).toBeGreaterThan(0.4);
    expect(MINES_EDGE_BPS).toBeGreaterThan(0);
    expect(CRASH_EDGE_BPS).toBeGreaterThan(0);
    expect(CHART_RTP).toBeLessThan(1);
    expect(HONEYPOT_FEE_BPS).toBeGreaterThan(0);
  });
  it('cases and Lucky Buy pay gifts for less than their stake, worst case', () => {
    expect((CASE_RTP_OURS_BPS / 10_000) * k).toBeLessThanOrEqual(1 - MIN_MARGIN);
    expect((CASE_RTP_USER_BPS / 10_000) * k + CASE_AUTHOR_BPS / 10_000).toBeLessThanOrEqual(1 - MIN_MARGIN);
    for (let s = LUCKY_DEFAULTS.minShare; s <= LUCKY_DEFAULTS.maxShare + 1e-9; s += 0.01) {
      const rtp = luckyChance(s) / s;
      expect(rtp).toBeLessThan(0.9);
      expect(rtp * k).toBeLessThanOrEqual(1 - MIN_MARGIN);
    }
  });
});
