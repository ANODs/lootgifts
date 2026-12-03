// Mines, Plinko and Crash against a local worker.
// BOT_TOKEN=... SETUP_KEY=... node --experimental-strip-types scripts/modes-smoke.mjs [workerUrl]
import { roundRandom, shuffled } from '../../shared/src/fair.ts';
import { crashPoint, minesPayout, PLINKO_TABLES } from '../../shared/src/modes.ts';

const base = process.argv[2] ?? 'http://127.0.0.1:8793';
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
async function player(name) {
  const id = 500_000_000 + Math.floor(Math.random() * 1e6);
  const t = (await call('/api/auth', { method: 'POST', body: { initData: await initData({ id, first_name: name }) } })).data.token;
  await call('/admin/credit', { method: 'POST', admin: true, body: { userId: id, amount: 20000, ref: `modes-${id}`, note: 'test' } });
  return { id, t };
}
const bal = async (p) => (await call('/api/me', { auth: p.t })).data.balance;
const A = await player('Мина');

// --- Mines ---
let r = await call('/api/mines/start', { method: 'POST', auth: A.t, body: { bet: 100, mines: 3 } });
check('mines: start takes the bet', r.status === 200 && r.data.game.status === 'active' && r.data.game.layout === null, JSON.stringify(r.data?.game?.next));
const again = await call('/api/mines/start', { method: 'POST', auth: A.t, body: { bet: 100, mines: 3 } });
check('mines: a second start returns the open game', again.data.game.id === r.data.game.id && again.data.balance === r.data.balance);
const early = await call('/api/mines/cashout', { method: 'POST', auth: A.t, body: { gameId: r.data.game.id } });
check('mines: no cash-out before a tile', early.status === 409);
// Play until a mine or 4 safe tiles, then cash out.
let g = r.data.game;
for (let tile = 0; tile < 25 && g.status === 'active' && g.revealed.length < 4; tile++) {
  g = (await call('/api/mines/reveal', { method: 'POST', auth: A.t, body: { gameId: g.id, tile } })).data.game;
}
const beforeOut = await bal(A);
if (g.status === 'active') {
  const out = (await call('/api/mines/cashout', { method: 'POST', auth: A.t, body: { gameId: g.id } })).data;
  check('mines: cash-out pays bet × multiplier', out.game.payout === minesPayout(100, 3, g.revealed.length) && out.balance === beforeOut + out.game.payout, `${g.revealed.length} safe → ${out.game.payout}`);
  g = out.game;
} else {
  check('mines: hitting a mine ends the game and shows the layout', g.status === 'lost' && g.layout.length === 3, `revealed ${g.revealed.length}`);
}
check('mines: the layout is shown after the game', Array.isArray(g.layout) && g.layout.length === 3);

// --- Plinko ---
let sum = 0;
for (const risk of ['low', 'medium', 'high']) {
  const before = await bal(A);
  const p = (await call('/api/plinko/drop', { method: 'POST', auth: A.t, body: { bet: 100, risk } })).data;
  const ok = p.path.length === 12 && p.bin === p.path.reduce((a, b) => a + b, 0) && p.payout === Math.floor((100 * PLINKO_TABLES[risk][p.bin]) / 100);
  check(`plinko ${risk}: bin from path, payout from table`, ok && p.balance === before - 100 + p.payout, `bin ${p.bin} ×${p.multiplier / 100}`);
  sum += p.payout;
}
const badRisk = await call('/api/plinko/drop', { method: 'POST', auth: A.t, body: { bet: 100, risk: 'insane' } });
check('plinko: unknown risk refused', badRisk.status === 409);

// --- Fairness: rotate and recompute mines and plinko ---
const rot = (await call('/api/fair/rotate', { method: 'POST', auth: A.t, body: {} })).data;
const rounds = (await call('/api/rounds', { auth: A.t })).data.rounds;
let ok = 0;
for (const x of rounds) {
  const rng = await roundRandom(rot.revealedServerSeed, x.clientSeed, x.nonce);
  if (x.game === 'mines') {
    const layout = (await shuffled(rng, 25, x.result.mines)).sort((a, b) => a - b);
    if (JSON.stringify(layout) === JSON.stringify(x.result.layout)) ok++;
  } else if (x.game === 'plinko') {
    const path = [];
    for (let i = 0; i < 12; i++) path.push(await rng.int(2));
    if (JSON.stringify(path) === JSON.stringify(x.result.path)) ok++;
  }
}
check('mines and plinko rounds recompute from the revealed seed', ok === rounds.length && rounds.length === 4, `${ok}/${rounds.length}`);

// --- Crash: two players, one cashes out by hand, one with auto x1.01 ---
const B = await player('Краш');
const seen = [];
const ws = new WebSocket(base.replace(/^http/, 'ws') + '/api/live/crash/ws');
ws.onmessage = (e) => e.data !== 'pong' && seen.push(JSON.parse(e.data));
await wait(800);
let st = seen.at(-1);
if (st.phase !== 'betting') {
  console.log('     waiting for a betting window…');
  for (let i = 0; i < 40 && seen.at(-1).phase !== 'betting'; i++) await wait(500);
  st = seen.at(-1);
}
const a0 = await bal(A);
const b0 = await bal(B);
const ba = await call('/api/live/crash/bet', { method: 'POST', auth: A.t, body: { amount: 200, auto: null } });
const bb = await call('/api/live/crash/bet', { method: 'POST', auth: B.t, body: { amount: 100, auto: 101 } });
check('crash: both bets accepted', ba.status === 200 && bb.status === 200, JSON.stringify([ba.data, bb.data]));
const dup = await call('/api/live/crash/bet', { method: 'POST', auth: A.t, body: { amount: 50, auto: null } });
check('crash: one bet per round', dup.status === 409);
const round = st.round;
console.log('     waiting for the start…');
for (let i = 0; i < 40 && !seen.some((s) => s.round === round && s.phase === 'running'); i++) await wait(250);
const running = seen.find((s) => s.round === round && s.phase === 'running');
check('crash: round starts and hides the crash point', !!running && running.crash === null && !('secret' in running));
await wait(1200); // about x1.08 if it has not crashed
const out = await call('/api/live/crash/cashout', { method: 'POST', auth: A.t });
console.log('     waiting for the crash…');
let end;
for (let i = 0; i < 400 && !end; i++) {
  await wait(250);
  end = seen.find((s) => s.round === round && s.phase === 'crashed');
}
const final = end.bets;
const fa = final.find((b) => b.uid === A.id);
const fb = final.find((b) => b.uid === B.id);
check('crash: the round crashed and revealed its point', !!end && end.crash >= 100, `×${end.crash / 100}`);
if (out.status === 200) {
  check('crash: manual cash-out below the crash point', fa.cashedAt === out.data.at && fa.cashedAt <= end.crash && fa.payout === Math.floor((200 * fa.cashedAt) / 100), `×${fa.cashedAt / 100}`);
} else {
  check('crash: late cash-out refused only because it had crashed', end.crash <= 109 && fa.cashedAt === null, `crash ×${end.crash / 100}`);
}
check('crash: auto x1.01 paid exactly when reached', end.crash >= 101 ? fb.cashedAt === 101 && fb.payout === 101 : fb.cashedAt === null);
await wait(1500);
check('crash: balances match the table', (await bal(A)) === a0 - 200 + fa.payout && (await bal(B)) === b0 - 100 + fb.payout);
for (let i = 0; i < 30 && !seen.some((s) => s.round === round + 1); i++) await wait(250);
const done = seen.find((s) => s.round === round + 1)?.history.find((h) => h.round === round);
const u = await (await roundRandom(done.seed, 'crash', round)).int(2 ** 32);
check('crash: revealed seed gives the same crash point', crashPoint(u) === end.crash);
ws.close();

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
