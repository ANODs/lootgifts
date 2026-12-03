// Slots against a running local worker: balance math and seed re-check.
// Usage: BOT_TOKEN=... node --experimental-strip-types scripts/slots-smoke.mjs [baseUrl]
import { roundRandom } from '../../shared/src/fair.ts';
import { SLOT_REELS, slotPayout } from '../../shared/src/slots.ts';

const base = process.argv[2] ?? 'http://127.0.0.1:8791';
const token = process.env.BOT_TOKEN;
if (!token) throw new Error('BOT_TOKEN is required');
const enc = new TextEncoder();
const hmacKey = (raw) => crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
async function initData(user) {
  const fields = { auth_date: String(Math.floor(Date.now() / 1000)), query_id: 'smoke', user: JSON.stringify(user) };
  const secret = await crypto.subtle.sign('HMAC', await hmacKey(enc.encode('WebAppData')), enc.encode(token));
  const check = Object.keys(fields).sort().map((k) => `${k}=${fields[k]}`).join('\n');
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(check));
  return new URLSearchParams({ ...fields, hash: Buffer.from(sig).toString('hex') }).toString();
}
let failures = 0;
const check = (name, ok, detail = '') => (console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`), ok || failures++);
async function call(path, { method = 'GET', body, auth } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}

const user = { id: 920_000_000 + Math.floor(Math.random() * 1e6), first_name: 'Slots' };
const t = (await call('/api/auth', { method: 'POST', body: { initData: await initData(user) } })).data.token;
const b0 = (await call('/api/me', { auth: t })).data.balance;
const bad = await call('/api/slots/spin', { method: 'POST', auth: t, body: { bet: 3 } });
check('a bet below the minimum is refused', bad.status === 409, `${bad.status}`);
const poor = await call('/api/slots/spin', { method: 'POST', auth: t, body: { bet: b0 + 1000 } });
check('a bet over the balance is refused', poor.status === 402 || poor.status === 409, `${poor.status}`);

let spent = 0;
let won = 0;
const spins = [];
for (let i = 0; i < 4 && b0 - spent + won >= 10; i++) {
  const r = await call('/api/slots/spin', { method: 'POST', auth: t, body: { bet: 10 } });
  if (r.status !== 200) break;
  spins.push(r.data);
  spent += 10;
  won += r.data.payout;
  check(`spin ${i + 1}: payout matches the stops`, r.data.payout === slotPayout(10, r.data.stops), `${r.data.stops} → ${r.data.payout}`);
}
check('balance = start − bets + wins', (await call('/api/me', { auth: t })).data.balance === b0 - spent + won, `${spins.length} spins`);

const rot = (await call('/api/fair/rotate', { method: 'POST', auth: t, body: {} })).data;
let same = 0;
for (const s of spins) {
  const rng = await roundRandom(rot.revealedServerSeed, s.proof.clientSeed, s.proof.nonce);
  const stops = [];
  for (const reel of SLOT_REELS) stops.push(await rng.int(reel.length));
  if (stops.join() === s.stops.join()) same++;
}
check('stops recompute from the revealed seed', spins.length > 0 && same === spins.length, `${same}/${spins.length}`);
const ledger = (await call('/api/rounds', { auth: t })).data.rounds.filter((r) => r.game === 'slots').length;
check('rounds are listed for re-checking', ledger === spins.length, `${ledger}`);

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
