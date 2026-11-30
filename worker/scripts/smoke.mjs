// End-to-end smoke test against a running worker (local `wrangler dev` by default).
// Usage: BOT_TOKEN=... SETUP_KEY=... node scripts/smoke.mjs [baseUrl]
// Signs initData with BOT_TOKEN exactly like Telegram, so only use the local test token.

const base = process.argv[2] ?? 'http://127.0.0.1:8791';
const token = process.env.BOT_TOKEN;
const setupKey = process.env.SETUP_KEY;
if (!token) throw new Error('BOT_TOKEN is required');

const enc = new TextEncoder();
const hmacKey = (raw) => crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);

async function initData(user) {
  const fields = { auth_date: String(Math.floor(Date.now() / 1000)), query_id: 'smoke', user: JSON.stringify(user) };
  const secret = await crypto.subtle.sign('HMAC', await hmacKey(enc.encode('WebAppData')), enc.encode(token));
  const check = Object.keys(fields).sort().map((k) => `${k}=${fields[k]}`).join('\n');
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(check));
  const hash = Buffer.from(sig).toString('hex');
  return new URLSearchParams({ ...fields, hash }).toString();
}

let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) failures++;
}

async function call(path, { method = 'GET', body, auth, headers = {} } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}

const uid = 900_000_000 + Math.floor(Math.random() * 1_000_000);
const user = { id: uid, first_name: 'Smoke', username: 'smoke_test' };

check('health', (await call('/health')).status === 200);

const cfg = await call('/api/config');
check('config', cfg.status === 200 && cfg.data.ticketsPerAd > 0, JSON.stringify(cfg.data?.adsgram));

check('auth rejects garbage', (await call('/api/auth', { method: 'POST', body: { initData: 'hash=00' } })).status === 401);

const login = await call('/api/auth', { method: 'POST', body: { initData: await initData(user) } });
check('auth accepts signed initData', login.status === 200 && login.data.isNew === true, `balance ${login.data?.balance}`);
const session = login.data?.token;
const welcome = login.data?.balance ?? 0;

const again = await call('/api/auth', { method: 'POST', body: { initData: await initData(user) } });
check('second login pays no second bonus', again.data?.isNew === false && again.data?.balance === welcome);

check('me needs a session', (await call('/api/me')).status === 401);
const me = await call('/api/me', { auth: session });
check('me', me.status === 200 && me.data.user.id === uid && me.data.balance === welcome);

const claimNoStart = await call('/api/ads/claim', { method: 'POST', auth: session });
check('ad claim without start pays nothing', claimNoStart.data?.credited === false, claimNoStart.data?.reason);

const start = await call('/api/ads/start', { method: 'POST', auth: session });
check('ad start', start.status === 200 && start.data.ok === true);

const tooFast = await call('/api/ads/claim', { method: 'POST', auth: session });
check('ad claim right after start is rejected', tooFast.data?.credited === false && tooFast.data?.reason === 'too_fast');

console.log('     waiting 6 s for the minimum watch time…');
await new Promise((r) => setTimeout(r, 6000));
const claim = await call('/api/ads/claim', { method: 'POST', auth: session });
check('ad claim after watching credits', claim.data?.credited === true && claim.data.balance === welcome + cfg.data.ticketsPerAd);

const replay = await call('/api/ads/claim', { method: 'POST', auth: session });
check('replayed claim pays nothing', replay.data?.credited === false);

const cooldown = await call('/api/ads/start', { method: 'POST', auth: session });
check('cooldown blocks the next ad', cooldown.status === 429 && cooldown.data?.reason === 'cooldown');

const ledger = await call('/api/ledger', { auth: session });
check(
  'ledger has welcome + ad',
  ledger.data?.entries?.length === 2 && ledger.data.entries[0].kind === 'ad' && ledger.data.entries[1].kind === 'welcome',
);

check('adsgram reward with wrong secret is refused', (await call(`/adsgram/reward/nope?userid=${uid}`)).status === 403);
check('webhook without secret is refused', (await call('/bot/webhook', { method: 'POST', body: {} })).status === 403);

if (setupKey) {
  const sync = await call('/admin/sync-market', { method: 'POST', headers: { 'X-Setup-Key': setupKey } });
  check('market sync from Portals', sync.status === 200 && sync.data.items > 0, JSON.stringify(sync.data));
}
const market = await call('/api/market');
const first = market.data?.items?.[0];
check(
  'market lists gifts priced in tickets',
  market.status === 200 && (market.data.items.length === 0 || first.priceTickets > 0),
  first ? `${market.data.items.length} items, cheapest ${first.name} ${first.floorGram} GRAM = ${first.priceTickets} tickets` : 'empty',
);

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
