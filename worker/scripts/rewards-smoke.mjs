// Daily streak and friends against a running local worker.
// Usage: BOT_TOKEN=... WEBHOOK_SECRET=... node scripts/rewards-smoke.mjs [baseUrl]
// Run the worker with ADS_COOLDOWN_SEC=0 and ADS_CLIENT_CLAIM=1; each ad still waits the 5 s minimum.

const base = process.argv[2] ?? 'http://127.0.0.1:8791';
const token = process.env.BOT_TOKEN;
if (!token) throw new Error('BOT_TOKEN is required');

const enc = new TextEncoder();
const hmacKey = (raw) => crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);

async function initData(user, startParam) {
  const fields = { auth_date: String(Math.floor(Date.now() / 1000)), query_id: 'smoke', user: JSON.stringify(user) };
  if (startParam) fields.start_param = startParam;
  const secret = await crypto.subtle.sign('HMAC', await hmacKey(enc.encode('WebAppData')), enc.encode(token));
  const check = Object.keys(fields).sort().map((k) => `${k}=${fields[k]}`).join('\n');
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(check));
  return new URLSearchParams({ ...fields, hash: Buffer.from(sig).toString('hex') }).toString();
}

let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) failures++;
}

async function call(path, { method = 'GET', body, auth, headers = {} } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(auth ? { Authorization: `Bearer ${auth}` } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}

const rnd = () => 910_000_000 + Math.floor(Math.random() * 1_000_000);
async function login(user, startParam) {
  const r = await call('/api/auth', { method: 'POST', body: { initData: await initData(user, startParam) } });
  if (r.status !== 200) throw new Error(`login ${r.status} ${JSON.stringify(r.data)}`);
  return r.data.token;
}
const balance = async (t) => (await call('/api/me', { auth: t })).data.balance;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function watchAd(t) {
  const s = await call('/api/ads/start', { method: 'POST', auth: t });
  if (s.status !== 200) throw new Error(`ad start ${s.status} ${JSON.stringify(s.data)}`);
  await sleep(5200);
  const c = await call('/api/ads/claim', { method: 'POST', auth: t });
  if (c.status !== 200 || !c.data.credited) throw new Error(`ad claim ${c.status} ${JSON.stringify(c.data)}`);
}

// --- Daily ---
const inviter = { id: rnd(), first_name: 'Inviter' };
const ti = await login(inviter);
let r = await call('/api/rewards', { auth: ti });
check('rewards status', r.status === 200 && r.data.daily.day === 1 && !r.data.daily.claimedToday && r.data.daily.next === 5, JSON.stringify(r.data.daily));
check('invite link', /\?start=ref_\d+$/.test(r.data.ref.link), r.data.ref.link);
check('daily locked before an ad', !r.data.daily.unlocked);
r = await call('/api/daily/claim', { method: 'POST', auth: ti });
check('claim refused while locked', r.status === 409 && r.data.error === 'locked', JSON.stringify(r.data));
await watchAd(ti);
const b0 = await balance(ti);
r = await call('/api/daily/claim', { method: 'POST', auth: ti });
check('daily claim pays 5', r.status === 200 && r.data.reward === 5 && r.data.balance === b0 + 5, JSON.stringify(r.data));
check('daily now claimed, next day 2 pays 7', r.data.daily.claimedToday && r.data.daily.day === 2 && r.data.daily.next === 7);
r = await call('/api/daily/claim', { method: 'POST', auth: ti });
check('second claim refused', r.status === 409 && r.data.error === 'claimed', JSON.stringify(r.data));
check('balance unchanged', (await balance(ti)) === b0 + 5);

// --- Friend through the signed start_param ---
const friend = { id: rnd(), first_name: 'Friend' };
const tf = await login(friend, `ref_${inviter.id}`);
r = await call('/api/rewards', { auth: ti });
check('friend attached', r.data.ref.invited === 1 && r.data.ref.active === 0 && r.data.ref.bps === 1000, JSON.stringify({ ...r.data.ref, friends: undefined }));

// Self-invite and a second login don't attach anything.
const selfie = { id: rnd(), first_name: 'Self' };
await login(selfie, `ref_${selfie.id}`);
const ts = await login(selfie, `ref_${inviter.id}`);
check('existing user is not re-attached', (await call('/api/rewards', { auth: ti })).data.ref.invited === 1);

// --- Friend through the bot's /start ---
const botFriend = { id: rnd(), first_name: 'BotFriend' };
if (process.env.WEBHOOK_SECRET) {
  const w = await call('/bot/webhook', {
    method: 'POST',
    headers: { 'X-Telegram-Bot-Api-Secret-Token': process.env.WEBHOOK_SECRET },
    body: { update_id: 1, message: { chat: { id: botFriend.id, type: 'private' }, from: botFriend, text: `/start ref_${inviter.id}` } },
  });
  check('bot /start accepted', w.status === 200);
  await sleep(500);
  await login(botFriend); // opened from the bot's button: no start_param
  check('bot-link friend attached', (await call('/api/rewards', { auth: ti })).data.ref.invited === 2);
}

// --- Activation at the 10th ad ---
const fb0 = await balance(tf);
const ib0 = await balance(ti);
for (let i = 0; i < 9; i++) await watchAd(tf);
r = await call('/api/rewards', { auth: ti });
check('9 ads: not active yet', r.data.ref.active === 0 && r.data.ref.friends.find((f) => f.name === 'Friend')?.ads === 9);
// 10% of 9 × 10 tickets = 9 tickets accrued
check('share accrues before activation', r.data.ref.pending === 9, `pending ${r.data.ref.pending}`);
await watchAd(tf);
r = await call('/api/rewards', { auth: ti });
check('10th ad activates', r.data.ref.active === 1, JSON.stringify({ ...r.data.ref, friends: r.data.ref.friends }));
check('inviter got +100 on the balance', (await balance(ti)) === ib0 + 100, `${(await balance(ti)) - ib0}`);
check('friend got 10×10 + 50', (await balance(tf)) === fb0 + 100 + 50, `${(await balance(tf)) - fb0}`);
check('pending is 10% of 100', r.data.ref.pending === 10, `pending ${r.data.ref.pending}`);
check('earned counts bonus + share', r.data.ref.earned === 110, `earned ${r.data.ref.earned}`);

// --- Collect ---
const ib1 = await balance(ti);
r = await call('/api/ref/claim', { method: 'POST', auth: ti });
check('claim pays pending', r.status === 200 && r.data.amount === 10 && r.data.balance === ib1 + 10, JSON.stringify(r.data));
r = await call('/api/ref/claim', { method: 'POST', auth: ti });
check('empty claim refused', r.status === 409 && r.data.error === 'empty', JSON.stringify(r.data));

// A task (no ad) shares but doesn't count toward activation.
const tk = await call('/api/tasks/claim', { method: 'POST', auth: tf });
if (tk.status === 200 && tk.data.credited) {
  r = await call('/api/rewards', { auth: ti });
  check('task shares 10% of 50', r.data.ref.pending === 5, `pending ${r.data.ref.pending}`);
}

// Ledger shows it under "referral".
const led = await call('/api/ledger?limit=50', { auth: ti });
const kinds = led.data.entries?.map((e) => e.kind) ?? led.data.items?.map((e) => e.kind) ?? [];
check('ledger has referral and daily', kinds.includes('referral') && kinds.includes('daily'), kinds.join(','));
void ts;

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
