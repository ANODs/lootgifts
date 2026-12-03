import { describe, expect, it } from 'vitest';
import { luckyChance, luckyQuote, luckyStakeBounds, LUCKY_DEFAULTS } from '@lootgifts/shared/luckyBuy';
import { formatTickets, priceInTickets, toMicros } from '@lootgifts/shared/pricing';
import { readSession, signSession, verifyInitData } from '../src/crypto';

const BOT_TOKEN = '123456:TEST-token';

/** Builds initData signed exactly the way Telegram does. */
async function makeInitData(fields: Record<string, string>, token = BOT_TOKEN): Promise<string> {
  const enc = new TextEncoder();
  const key = async (raw: ArrayBuffer | Uint8Array) =>
    crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const secret = await crypto.subtle.sign('HMAC', await key(enc.encode('WebAppData')), enc.encode(token));
  const check = Object.keys(fields)
    .sort()
    .map((k) => `${k}=${fields[k]}`)
    .join('\n');
  const sig = await crypto.subtle.sign('HMAC', await key(secret), enc.encode(check));
  const hash = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return new URLSearchParams({ ...fields, hash }).toString();
}

describe('initData', () => {
  const now = 1_800_000_000;
  const user = JSON.stringify({ id: 42, first_name: 'Тим', username: 'tim' });

  it('accepts data signed with the bot token', async () => {
    const init = await makeInitData({ auth_date: String(now - 10), user, start_param: 'ref_7' });
    const r = await verifyInitData(init, BOT_TOKEN, 86_400, now);
    expect(r?.user.id).toBe(42);
    expect(r?.user.first_name).toBe('Тим');
    expect(r?.startParam).toBe('ref_7');
  });

  it('rejects another bot token', async () => {
    const init = await makeInitData({ auth_date: String(now), user }, '999:OTHER');
    expect(await verifyInitData(init, BOT_TOKEN, 86_400, now)).toBeNull();
  });

  it('rejects a tampered user', async () => {
    const init = await makeInitData({ auth_date: String(now), user });
    const forged = init.replace(encodeURIComponent('"id":42'), encodeURIComponent('"id":43'));
    expect(forged).not.toBe(init);
    expect(await verifyInitData(forged, BOT_TOKEN, 86_400, now)).toBeNull();
  });

  it('rejects stale data', async () => {
    const init = await makeInitData({ auth_date: String(now - 90_000), user });
    expect(await verifyInitData(init, BOT_TOKEN, 86_400, now)).toBeNull();
  });

  it('rejects data without a hash', async () => {
    expect(await verifyInitData(`auth_date=${now}&user=${encodeURIComponent(user)}`, BOT_TOKEN, 86_400, now)).toBeNull();
  });
});

describe('session tokens', () => {
  it('round-trips and expires', async () => {
    const t = await signSession(7, 's3cret', 60, 1000);
    expect(await readSession(t, 's3cret', 1030)).toEqual({ uid: 7, exp: 1060 });
    expect(await readSession(t, 's3cret', 1061)).toBeNull();
  });

  it('rejects a wrong secret or edited body', async () => {
    const t = await signSession(7, 's3cret', 60, 1000);
    expect(await readSession(t, 'other', 1000)).toBeNull();
    const [, sig] = t.split('.');
    const forgedBody = btoa(JSON.stringify({ uid: 8, exp: 9e9 })).replace(/=+$/, '');
    expect(await readSession(`${forgedBody}.${sig}`, 's3cret', 1000)).toBeNull();
  });
});

describe('lucky buy curve', () => {
  it('gives 80% at 90% of the price', () => {
    expect(luckyChance(0.9)).toBeCloseTo(0.8, 10);
  });

  it('matches the planned table', () => {
    expect(luckyChance(0.5)).toBeCloseTo(0.4316, 3);
    expect(luckyChance(0.25)).toBeCloseTo(0.2084, 3);
    expect(luckyChance(0.1)).toBeCloseTo(0.0796, 3);
  });

  it('never pays the player back more than they put in on average', () => {
    for (let share = 0.05; share <= 0.9; share += 0.01) {
      expect(luckyChance(share) / share).toBeLessThan(0.9);
    }
  });

  it('is monotonic', () => {
    let prev = 0;
    for (let share = 0.05; share <= 0.9; share += 0.005) {
      const c = luckyChance(share);
      expect(c).toBeGreaterThan(prev);
      prev = c;
    }
  });

  it('bounds stakes to 5%..90% of the price', () => {
    expect(luckyStakeBounds(1000)).toEqual({ min: 50, max: 900 });
    expect(luckyQuote(1000, 49)).toBeNull();
    expect(luckyQuote(1000, 901)).toBeNull();
    expect(luckyQuote(1000, 900)?.chanceRoll).toBe(800_000);
  });

  it('rounds the chance down', () => {
    const q = luckyQuote(60_000, 3_333)!;
    expect(q.chance).toBeLessThanOrEqual(luckyChance(3_333 / 60_000, LUCKY_DEFAULTS));
    expect(Number.isInteger(q.chanceRoll)).toBe(true);
  });
});

describe('pricing', () => {
  it('parses decimals into micro-units exactly', () => {
    expect(toMicros('5.49')).toBe(5_490_000);
    expect(toMicros('0.958751')).toBe(958_751);
    expect(toMicros('6799')).toBe(6_799_000_000);
    expect(toMicros('1.1234567')).toBe(1_123_456);
    expect(toMicros('-1')).toBeNaN();
  });

  it('prices the cheapest gift in tickets with the buffer', () => {
    // 5.49 GRAM * $0.958751 = $5.2635..., +15% = $6.0530..., / $0.0001 = 60531 tickets (ceil)
    const t = priceInTickets(toMicros('5.49'), toMicros('0.958751'), { ticketUsdMicros: 100, bufferBps: 1500 });
    expect(t).toBe(60_531);
  });

  it('adds the sending fee before the buffer', () => {
    // (5.49 + 0.45) GRAM * $0.958751 = $5.69498…, +15% = $6.54923…, / $0.0001 = 65493 tickets (ceil)
    const t = priceInTickets(toMicros('5.49'), toMicros('0.958751'), { ticketUsdMicros: 100, bufferBps: 1500 }, toMicros('0.45'));
    expect(t).toBe(65_493);
  });

  it('returns 0 for missing inputs', () => {
    expect(priceInTickets(0, 958_751, { ticketUsdMicros: 100, bufferBps: 0 })).toBe(0);
  });

  it('formats large numbers compactly', () => {
    expect(formatTickets(950)).toBe('950');
    expect(formatTickets(60_531)).toBe('60.5K');
    expect(formatTickets(1_250_000)).toBe('1.25M');
  });
});
