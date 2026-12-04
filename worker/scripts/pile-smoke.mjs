// Пелимида end to end, against a local worker wired to scripts/portals-mock.mjs (MOCK_RICH=1).
// BOT_TOKEN=... SETUP_KEY=... USERBOT_SECRET=... node scripts/pile-smoke.mjs [workerUrl]
const base = process.argv[2] ?? 'http://127.0.0.1:8793';
const token = process.env.BOT_TOKEN;
const setupKey = process.env.SETUP_KEY;
const botKey = process.env.USERBOT_SECRET;

const enc = new TextEncoder();
const hk = (raw) => crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
async function initData(user, startParam) {
  const f = { auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify(user), ...(startParam ? { start_param: startParam } : {}) };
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
async function call(path, { method = 'GET', body, auth, admin, bot } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
      ...(admin ? { 'X-Setup-Key': setupKey } : {}),
      ...(bot ? { 'X-Userbot-Key': botKey } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const run = Math.floor(Math.random() * 1e6);
const key = (s) => `${s}-${run}-key`;

async function player(id, name, username, ref) {
  const r = await call('/api/auth', { method: 'POST', body: { initData: await initData({ id, first_name: name, ...(username ? { username } : {}) }, ref) } });
  await call('/admin/credit', { method: 'POST', admin: true, body: { userId: id, amount: 2_000_000, ref: `pile-${id}`, note: 'test' } });
  return { id, s: r.data.token };
}
const balance = async (p) => (await call('/api/me', { auth: p.s })).data.balance;
const pile = async (p) => (await call('/api/pile', { auth: p?.s })).data;

const sync = await call('/admin/sync-market', { method: 'POST', admin: true });
check('market synced', sync.data?.items >= 2, JSON.stringify(sync.data));
const market = (await call('/api/market')).data;
const lolpop = market.items.find((i) => i.slug === 'lolpop');
const santa = market.items.find((i) => i.slug === 'santahat');
check('market has the test gifts', Boolean(lolpop && santa), `${lolpop?.priceTickets} / ${santa?.priceTickets}`);

// A clean round to work in: end whatever earlier runs left open.
await call('/admin/pile/end', { method: 'POST', admin: true });

const base0 = 900_000_000 + run * 10;
const A = await player(base0 + 1, 'Аня', `anya${run}`);
const B = await player(base0 + 2, 'Борис', null);
const C = await player(base0 + 3, 'Вика', `vika${run}`, `ref_${A.id}`);

const watch = new WebSocket(base.replace(/^http/, 'ws') + '/api/pile/ws');
let pings = 0;
watch.onmessage = (e) => e.data !== 'pong' && pings++;
await new Promise((r) => (watch.onopen = r));

const s0 = await pile(A);
check('a fresh round waits for its first throw', s0.round.endsAt === null && s0.round.throws === 0, `round ${s0.round.id}, carried pot ${s0.round.pot}`);
const pot0Milli = s0.round.pot * 1000; // carried in from the last round (whole tickets shown)

// A throws first: nobody earlier, no inviter → 85% to the pot.
const a0 = await balance(A);
const tA = await call('/api/pile/throw', { method: 'POST', auth: A.s, body: { collectionId: lolpop.id, key: key('a1') } });
check('A throws a Lol Pop for its price', tA.status === 200 && tA.data.balance === a0 - lolpop.priceTickets, `${tA.status} ${JSON.stringify(tA.data).slice(0, 120)}`);
const now = Math.floor(Date.now() / 1000);
check('the clock starts at 48 h', Math.abs(tA.data.state.round.endsAt - (now + 48 * 3600)) <= 5);
const potA = Math.floor((pot0Milli + lolpop.priceTickets * 850) / 1000);
check('85% of the first throw goes to the pot', Math.abs(tA.data.state.round.pot - potA) <= 1, `${tA.data.state.round.pot} vs ${potA}`);

// B throws a Santa Hat: 40% royalty to A, 5% (no inviter) to the pot.
const tB = await call('/api/pile/throw', { method: 'POST', auth: B.s, body: { collectionId: santa.id, key: key('b1') } });
check('B throws a Santa Hat', tB.status === 200);
const sA1 = await pile(A);
const royA1 = Math.floor((santa.priceTickets * 400) / 1000);
check('A earns 40% of B’s throw as royalty', sA1.me.royalty === royA1 && sA1.me.royaltyRound === royA1, `${sA1.me.royalty} vs ${royA1}`);

// C, invited by A, throws: royalties split between A and B by what they threw; A also gets 5% as the inviter.
const refBefore = (await call('/api/rewards', { auth: A.s })).data.ref.pending;
const tC = await call('/api/pile/throw', { method: 'POST', auth: C.s, body: { collectionId: lolpop.id, key: key('c1') } });
check('C throws', tC.status === 200);
const again = await call('/api/pile/throw', { method: 'POST', auth: C.s, body: { collectionId: lolpop.id, key: key('c1') } });
check('the same key does not throw twice', again.status === 200 && again.data.balance === tC.data.balance && again.data.state.round.throws === tC.data.state.round.throws);
const refAfter = (await call('/api/rewards', { auth: A.s })).data.ref.pending;
check('the inviter gets 5% in the friends’ wallet', refAfter - refBefore === Math.floor((lolpop.priceTickets * 50) / 1000) || refAfter - refBefore === Math.floor((lolpop.priceTickets * 50) / 1000) - 1, `${refAfter - refBefore}`);
const sA2 = await pile(A);
const sB2 = await pile(B);
const roy = lolpop.priceTickets * 400; // milli
const total = lolpop.priceTickets + santa.priceTickets;
const expA = Math.floor((royA1 * 1000 + Math.floor((lolpop.priceTickets * roy) / total)) / 1000);
const expB = Math.floor(Math.floor((santa.priceTickets * roy) / total) / 1000);
check('royalties split by what each threw', Math.abs(sA2.me.royalty - expA) <= 1 && Math.abs(sB2.me.royalty - expB) <= 1, `A ${sA2.me.royalty}/${expA}, B ${sB2.me.royalty}/${expB}`);
check('ranks follow what was thrown', sB2.top[0].userId === B.id && sB2.top.length === 3, sB2.top.map((e) => `${e.rank}:${e.name}`).join(' '));
check('the top shows possible prizes from the pot', sB2.top[0].prize === Math.floor((sB2.round.pot * 1000 * 0.3) / 1000) || Math.abs(sB2.top[0].prize - Math.floor(sB2.round.pot * 0.3)) <= 1);

const aBefore = await balance(A);
const claim = await call('/api/pile/claim', { method: 'POST', auth: A.s });
check('A collects the royalties', claim.status === 200 && claim.data.amount === sA2.me.royalty && claim.data.balance === aBefore + sA2.me.royalty);
const claim2 = await call('/api/pile/claim', { method: 'POST', auth: A.s });
check('nothing to collect twice', claim2.status === 409);
await wait(600);
check('watchers hear about every change', pings >= 3, `${pings} messages`);

// Restocks: the house buys the thrown gifts on Portals into the pile.
let stock = [];
for (let i = 0; i < 20 && stock.length < 2; i++) {
  await wait(1500);
  stock = (await call('/api/market')).data.stock ?? [];
}
check('thrown gifts land in the pile’s stock', stock.length >= 2, stock.map((s) => `${s.name} #${s.number} ${s.source}`).join(', '));
const orders = (await call('/api/orders', { auth: A.s })).data.orders;
check('restocks are not shown as the player’s orders', orders.every((o) => o.status !== 'stocked'));

// Own gifts through the userbot.
check('userbot needs its key', (await call('/userbot/jobs')).status === 403);
await call('/userbot/hello', { method: 'POST', bot: true, body: { username: 'pilemidaBank' } });
const D = base0 + 4;
const msgId = 5_000_000 + (run % 1_000_000);
const gift = { msgId, fromId: D, fromName: 'Даша', slug: 'LolPop-555', title: 'Lol Pop', number: 555, canTransferAt: 0 };
const in1 = await call('/userbot/intake', { method: 'POST', bot: true, body: gift });
const own = Math.floor((5.49 * 0.95) / 0.0001 + 1e-6);
check('an own gift is thrown at its bare floor', in1.data?.status === 'thrown' && in1.data.value === own, JSON.stringify(in1.data));
const in2 = await call('/userbot/intake', { method: 'POST', bot: true, body: gift });
check('the same gift is counted once', in2.data?.status === 'seen');
const in3 = await call('/userbot/intake', { method: 'POST', bot: true, body: { ...gift, msgId: msgId + 1, slug: 'NoSuchThing-1', title: 'No Such Thing' } });
check('a gift the market does not know is held, not thrown', in3.data?.status === 'unpriced');
const sD = await pile();
check('the sender joins the round without opening the app', sD.top.some((e) => e.userId === D && e.sent === own) && sD.userbot === 'pilemidaBank');

const mk = (await call('/api/market')).data.stock;
const fromBot = mk.find((s) => s.source === 'userbot' && s.number === 555);
const fromPortals = mk.find((s) => s.source === 'portals');
check('the userbot’s gift is for sale', Boolean(fromBot), JSON.stringify(fromBot));
const noName = await call('/api/market/stock', { method: 'POST', auth: B.s, body: { stockId: fromBot.id, key: key('b-stock') } });
check('without a @username the userbot gift is refused up front', noName.status === 409 && /username/.test(noName.data.message), noName.data?.message);
const c0 = await balance(C);
const buyBot = await call('/api/market/stock', { method: 'POST', auth: C.s, body: { stockId: fromBot.id, key: key('c-stock') } });
check('C buys the userbot’s gift', buyBot.status === 200 && buyBot.data.balance === c0 - fromBot.priceTickets && buyBot.data.order.status === 'bought');
const twice = await call('/api/market/stock', { method: 'POST', auth: A.s, body: { stockId: fromBot.id, key: key('a-stock') } });
check('a reserved gift cannot be bought again', twice.status === 409);
const jobs = (await call('/userbot/jobs', { bot: true })).data.jobs;
const job = jobs.find((j) => j.orderId === buyBot.data.order.id);
check('the userbot gets the job with the buyer’s username', job?.msgId === msgId && job.recipientUsername === `vika${run}`, JSON.stringify(job));
const done = await call(`/userbot/jobs/${job.orderId}`, { method: 'POST', bot: true, body: { ok: true } });
const cOrders = (await call('/api/orders', { auth: C.s })).data.orders;
check('the job is reported and the order delivered', done.data?.status === 'delivered' && cOrders.find((o) => o.id === job.orderId)?.status === 'delivered');
check('a delivered gift leaves the stock', !(await call('/api/market')).data.stock.some((s) => s.id === fromBot.id));

// A failed userbot delivery returns the tickets.
await call('/userbot/intake', { method: 'POST', bot: true, body: { ...gift, msgId: msgId + 2, number: 556 } });
const s556 = (await call('/api/market')).data.stock.find((s) => s.number === 556);
const a1 = await balance(A);
const b556 = await call('/api/market/stock', { method: 'POST', auth: A.s, body: { stockId: s556.id, key: key('a-556') } });
await call(`/userbot/jobs/${b556.data.order.id}`, { method: 'POST', bot: true, body: { ok: false, reason: 'PEER_ID_INVALID', final: true, stillOwned: true } });
check('a failed transfer refunds and puts the gift back', (await balance(A)) === a1 && (await call('/api/market')).data.stock.some((s) => s.id === s556.id));

// A gift from the Portals side of the stock goes out through Portals.
if (fromPortals) {
  const bp = await call('/api/market/stock', { method: 'POST', auth: A.s, body: { stockId: fromPortals.id, key: key('a-portals') } });
  check('a Portals stock gift is bought', bp.status === 200, JSON.stringify(bp.data).slice(0, 160));
  let o;
  for (let i = 0; i < 30; i++) {
    await wait(1500);
    o = (await call('/api/orders', { auth: A.s })).data.orders.find((x) => x.id === bp.data.order.id);
    if (o?.status === 'delivered') break;
  }
  check('…and delivered without buying it again', o?.status === 'delivered', o?.status);
}

// The round ends: the top shares the pot, the rest carries over.
const before = await pile(A);
const balances = Object.fromEntries(await Promise.all([A, B, C].map(async (p) => [p.id, await balance(p)])));
const end = await call('/admin/pile/end', { method: 'POST', admin: true });
check('the round is settled', end.status === 200 && end.data.roundId === before.round.id, JSON.stringify(end.data));
const after = await pile(A);
check('a new round starts and waits for its first throw', after.round.id === before.round.id + 1 && after.round.endsAt === null);
const potMilli = before.round.pot * 1000;
for (const w of end.data.winners.filter((w) => [A.id, B.id, C.id].includes(w.userId))) {
  const p = [A, B, C].find((x) => x.id === w.userId);
  const got = (await balance(p)) - balances[w.userId];
  check(`place ${w.rank} is paid`, got === w.prize && Math.abs(w.prize - Math.floor((potMilli * [0.3, 0.15, 0.1, 0.02][w.rank - 1]) / 1000)) <= 4, `${got} / ${w.prize}`);
}
check('the unpaid places carry into the next pot', after.round.pot > 0 && after.round.pot < before.round.pot, `${after.round.pot} of ${before.round.pot}`);
check('the last round shows my place', after.last.roundId === before.round.id && after.last.mine?.rank >= 1, JSON.stringify(after.last.mine));

watch.close();
console.log(failures ? `\n${failures} FAILED` : '\nall good');
process.exit(failures ? 1 : 0);
