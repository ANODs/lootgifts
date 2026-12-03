// Cases against a local worker wired to scripts/portals-mock.mjs (never the real Portals).
// BOT_TOKEN=... SETUP_KEY=... node scripts/cases-smoke.mjs [workerUrl]
const base = process.argv[2] ?? 'http://127.0.0.1:8794';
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
async function player(name, credit) {
  const id = 400_000_000 + Math.floor(Math.random() * 1e6);
  const t = (await call('/api/auth', { method: 'POST', body: { initData: await initData({ id, first_name: name }) } })).data.token;
  if (credit) await call('/admin/credit', { method: 'POST', admin: true, body: { userId: id, amount: credit, ref: `cases-${id}`, note: 'test' } });
  return { id, t };
}
const bal = async (p) => (await call('/api/me', { auth: p.t })).data.balance;
const key = () => crypto.randomUUID().replace(/-/g, '');

await call('/admin/sync-market', { method: 'POST', admin: true });
const gift = (await call('/api/market')).data.items[0];
check('market from the stand-in has a gift in stock', gift && gift.inStock, gift && `${gift.name} ${gift.priceTickets}`);

// House case: mostly tickets, the gift is rare.
const house = await call('/admin/cases', {
  method: 'POST',
  admin: true,
  body: {
    name: 'Тестовый',
    items: [
      { kind: 'tickets', amount: 20, chance: 600_000 },
      { kind: 'tickets', amount: 200, chance: 399_000 },
      { kind: 'gift', collectionId: gift.id, chance: 1_000 },
    ],
  },
});
const ev = (600_000 * 20 + 399_000 * 200 + 1_000 * gift.priceTickets) / 1e6;
check('house case priced at value / 92%', house.status === 200 && house.data.price === Math.ceil(ev / 0.92) && house.data.inStock, `${house.data?.price}`);

const author = await player('Автор', 0);
const bad = await call('/api/cases', { method: 'POST', auth: author.t, body: { name: 'Плохой', items: [{ kind: 'tickets', amount: 10, chance: 500_000 }, { kind: 'tickets', amount: 20, chance: 500_000 }] } });
check('a case without a gift is refused', bad.status === 409 && /подарок/.test(bad.data.message));
const mineRes = await call('/api/cases', {
  method: 'POST',
  auth: author.t,
  body: {
    name: 'Авторский',
    items: [
      { kind: 'tickets', amount: 100, chance: 989_000 },
      { kind: 'gift', collectionId: gift.id, chance: 11_000 },
    ],
  },
});
const mine = mineRes.data;
check('a player builds a case priced at value / 90%', mineRes.status === 200 && mine.price === Math.ceil(((989_000 * 100 + 11_000 * gift.priceTickets) / 1e6) / 0.9) && mine.author.id === author.id, `${mine?.price}`);

const P = await player('Игрок', 200_000);
const list = (await call('/api/cases', { auth: P.t })).data;
check('lists show house and players cases', list.ours.some((c) => c.id === house.data.id) && list.popular.some((c) => c.id === mine.id));

// Open the player's case a few times; the author earns 3% of each.
const a0 = await bal(author);
const p0 = await bal(P);
let spent = 0;
let won = 0;
let gifts = 0;
const N = 12;
for (let i = 0; i < N; i++) {
  const r = (await call(`/api/cases/${mine.id}/open`, { method: 'POST', auth: P.t, body: { key: key() } })).data;
  spent += r.price;
  if (r.item.kind === 'tickets') won += r.item.value;
  else gifts++;
}
check('author earns 3% of every opening', (await bal(author)) - a0 === N * Math.floor((mine.price * 300) / 10_000), `${(await bal(author)) - a0}`);
check('player balance = spent and won tickets', (await bal(P)) === p0 - spent + won, `${gifts} gift(s)`);

// Same key twice opens once.
const k = key();
const o1 = (await call(`/api/cases/${house.data.id}/open`, { method: 'POST', auth: P.t, body: { key: k } })).data;
const o2 = (await call(`/api/cases/${house.data.id}/open`, { method: 'POST', auth: P.t, body: { key: k } })).data;
check('the same key opens a case once', o1.roll === o2.roll && o1.index === o2.index && (await bal(P)) === o1.balance);
const opens = (await call(`/api/cases/${house.data.id}`, { auth: P.t })).data.opens;
check('opens are counted', opens === 1, String(opens));

// The author opening their own case earns nothing from it.
await call('/admin/credit', { method: 'POST', admin: true, body: { userId: author.id, amount: 5000, ref: `self-${author.id}`, note: 'test' } });
const before = await bal(author);
const self = (await call(`/api/cases/${mine.id}/open`, { method: 'POST', auth: author.t, body: { key: key() } })).data;
check('no author share on your own case', (await bal(author)) === before - self.price + (self.item.kind === 'tickets' ? self.item.value : 0));

// Fairness: rolls recompute.
const { roundRandom } = await import('../../shared/src/fair.ts');
const rot = (await call('/api/fair/rotate', { method: 'POST', auth: P.t, body: {} })).data;
const rounds = (await call('/api/rounds', { auth: P.t })).data.rounds.filter((r) => r.game === 'case');
let okR = 0;
for (const r of rounds) if ((await (await roundRandom(rot.revealedServerSeed, r.clientSeed, r.nonce)).int(1_000_000)) === r.result.roll) okR++;
check('case rolls recompute from the revealed seed', okR === rounds.length && rounds.length >= N, `${okR}/${rounds.length}`);

// Several at once: all or nothing on funds, one key replays all of them.
{
  const price = house.data.price;
  const Q = await player('Multi', price * 3 + 1);
  const q0 = await bal(Q);
  const tooMany = await call(`/api/cases/${house.data.id}/open`, { method: 'POST', auth: Q.t, body: { key: key(), count: 4 } });
  check('×4 without the funds is refused whole', tooMany.status === 402 && (await bal(Q)) === q0, `${tooMany.status}`);
  const over = await call(`/api/cases/${house.data.id}/open`, { method: 'POST', auth: Q.t, body: { key: key(), count: 11 } });
  check('more than 10 at once is refused', over.status === 400, `${over.status}`);
  const km = key();
  const m1 = await call(`/api/cases/${house.data.id}/open`, { method: 'POST', auth: Q.t, body: { key: km, count: 3 } });
  const wonM = m1.data?.opens?.reduce((a, o) => a + (o.item.kind === 'tickets' ? o.item.value : 0), 0) ?? -1;
  check('×3 opens three', m1.status === 200 && m1.data.opens.length === 3, JSON.stringify(m1.data).slice(0, 120));
  check('×3 balance = start − 3 × price + wins', (await bal(Q)) === q0 - 3 * price + wonM && m1.data.balance === q0 - 3 * price + wonM);
  const m2 = await call(`/api/cases/${house.data.id}/open`, { method: 'POST', auth: Q.t, body: { key: km, count: 3 } });
  check('the same key replays the same three', m2.status === 200 && m2.data.opens.map((o) => o.roll).join() === m1.data.opens.map((o) => o.roll).join() && (await bal(Q)) === m1.data.balance);
}

const hide = await call(`/api/cases/${mine.id}/hide`, { method: 'POST', auth: P.t });
check('only the author can hide a case', hide.status === 403);

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
