// Order flow against a local worker wired to scripts/portals-mock.mjs.
// BOT_TOKEN=... SETUP_KEY=... node scripts/orders-smoke.mjs [workerUrl] [mockUrl]
const base = process.argv[2] ?? 'http://127.0.0.1:8792';
const mock = process.argv[3] ?? 'http://127.0.0.1:8899';
const token = process.env.BOT_TOKEN;
const setupKey = process.env.SETUP_KEY;

const enc = new TextEncoder();
const hk = (raw) => crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
async function initData(user) {
  const f = { auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify(user) };
  const secret = await crypto.subtle.sign('HMAC', await hk(enc.encode('WebAppData')), enc.encode(token));
  const check = Object.keys(f).sort().map((k) => `${k}=${f[k]}`).join('\n');
  const hash = Buffer.from(await crypto.subtle.sign('HMAC', await hk(secret), enc.encode(check))).toString('hex');
  return new URLSearchParams({ ...f, hash }).toString();
}
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) failures++;
};
async function call(path, { method = 'GET', body, auth, admin } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
      ...(admin ? { 'X-Setup-Key': setupKey } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitOrder(session, id, want, timeoutMs = 60_000) {
  const end = Date.now() + timeoutMs;
  let o;
  while (Date.now() < end) {
    o = (await call('/api/orders', { auth: session })).data.orders.find((x) => x.id === id);
    if (o && want.includes(o.status)) return o;
    await wait(1500);
  }
  return o;
}

const sync = await call('/admin/sync-market', { method: 'POST', admin: true });
check('market sync from mock', sync.data?.items === 1, JSON.stringify(sync.data));

const uid = 800_000_000 + Math.floor(Math.random() * 1e6);
const login = await call('/api/auth', { method: 'POST', body: { initData: await initData({ id: uid, first_name: 'Buyer' }) } });
const session = login.data.token;

const market = (await call('/api/market')).data;
const item = market.items[0];
check('item priced and in stock', item.priceTickets > 0 && item.inStock === true, `${item.name} ${item.priceTickets} tickets`);

const poor = await call('/api/market/buy', { method: 'POST', auth: session, body: { collectionId: item.id, key: 'poor-key-0001' } });
check('buy without enough tickets is refused', poor.status === 402 && poor.data.error === 'no_funds');

await call('/admin/credit', { method: 'POST', admin: true, body: { userId: uid, amount: item.priceTickets * 3, ref: `test-${uid}`, note: 'test' } });
const before = (await call('/api/me', { auth: session })).data.balance;

const buy = await call('/api/market/buy', { method: 'POST', auth: session, body: { collectionId: item.id, key: 'buy-key-0001' } });
check('buy takes the price', buy.status === 200 && buy.data.balance === before - item.priceTickets, buy.data?.order?.status);
const again = await call('/api/market/buy', { method: 'POST', auth: session, body: { collectionId: item.id, key: 'buy-key-0001' } });
check('same key does not buy twice', again.data?.order?.id === buy.data.order.id && again.data.balance === buy.data.balance);

const done = await waitOrder(session, buy.data.order.id, ['delivered', 'refunded', 'attention']);
check('order delivered after a price change and a locked listing', done?.status === 'delivered', `${done?.status} #${done?.giftNumber}`);
const state = (await fetch(mock + '/partners/_state', { headers: { authorization: 'partners x' } }).then((r) => r.json()));
check('locked listing skipped, unlocked one bought', state.owned.includes('nft-a') && !state.owned.includes('nft-locked'), JSON.stringify(state.owned));
check('withdrawal went to the player with unsafe_transfer', state.withdrawals[0]?.[1]?.recipient_id === uid && state.withdrawals[0][1].unsafe_transfer === true);

// Lucky Buy: many small stakes; every lost roll costs the stake, a win creates an order.
const minStake = Math.ceil(item.priceTickets * 0.05);
let lost = 0, won = null;
for (let i = 0; i < 6 && !won; i++) {
  const r = await call('/api/market/lucky', { method: 'POST', auth: session, body: { collectionId: item.id, stake: minStake, key: `lucky-key-${i}-${uid}` } });
  if (r.status !== 200) { check('lucky roll accepted', false, JSON.stringify(r.data)); break; }
  if (r.data.won) won = r.data; else lost++;
  check(`lucky roll ${i + 1}: roll ${r.data.roll} vs ${r.data.chanceRoll}`, r.data.won === r.data.roll < r.data.chanceRoll);
}
const badStake = await call('/api/market/lucky', { method: 'POST', auth: session, body: { collectionId: item.id, stake: item.priceTickets, key: `lucky-bad-${uid}` } });
check('stake above 90% of the price is refused', badStake.status === 409 && badStake.data.error === 'bad_stake');

const ledger = (await call('/api/ledger', { auth: session })).data.entries;
const luckyRows = ledger.filter((e) => e.kind === 'lucky_buy').length;
check('every lucky roll is one ledger row', luckyRows === lost + (won ? 1 : 0), `${luckyRows} rows`);

const stats = (await call('/admin/stats', { admin: true })).data;
console.log('     stats:', JSON.stringify(stats));
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
