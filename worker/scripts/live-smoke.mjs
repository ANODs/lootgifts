// Two players at the live tables of a local worker.
// BOT_TOKEN=... SETUP_KEY=... node scripts/live-smoke.mjs [workerUrl]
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
  const id = 600_000_000 + Math.floor(Math.random() * 1e6);
  const t = (await call('/api/auth', { method: 'POST', body: { initData: await initData({ id, first_name: name }) } })).data.token;
  await call('/admin/credit', { method: 'POST', admin: true, body: { userId: id, amount: 5000, ref: `live-${id}`, note: 'test' } });
  return { id, t, name };
}
const balance = async (p) => (await call('/api/me', { auth: p.t })).data.balance;

// Watch the roulette table the way the app does.
const seen = [];
const ws = new WebSocket(base.replace(/^http/, 'ws') + '/api/live/roulette/ws');
ws.onmessage = (e) => e.data !== 'pong' && seen.push(JSON.parse(e.data));
await wait(800);
check('socket gets the table state on connect', seen.length >= 1 && seen[0].game === 'roulette', `round ${seen[0]?.round} ${seen[0]?.phase}`);

const A = await player('Аня');
const B = await player('Борис');
const a0 = await balance(A);
const b0 = await balance(B);

// --- Roulette ---
let r = await call('/api/live/roulette/bet', { method: 'POST', auth: A.t, body: { color: 'red', amount: 100 } });
if (r.status === 409) {
  console.log('     table was spinning, waiting for the next round…');
  await wait(8000);
  r = await call('/api/live/roulette/bet', { method: 'POST', auth: A.t, body: { color: 'red', amount: 100 } });
}
check('A bets 100 on red', r.status === 200 && r.data.balance === a0 - 100, JSON.stringify(r.data));
const rb = await call('/api/live/roulette/bet', { method: 'POST', auth: B.t, body: { color: 'green', amount: 50 } });
check('B bets 50 on green', rb.status === 200);
const bad = await call('/api/live/roulette/bet', { method: 'POST', auth: B.t, body: { color: 'blue', amount: 50 } });
check('unknown colour is refused', bad.status === 409);
await wait(300);
const last = seen.at(-1);
check('both bets are broadcast to watchers', last.bets.some((b) => b.uid === A.id) && last.bets.some((b) => b.uid === B.id));
const round = last.round;

console.log('     waiting for the spin…');
let spin;
for (let i = 0; i < 40 && !spin; i++) {
  await wait(1000);
  spin = seen.find((s) => s.round === round && s.phase === 'spinning');
}
check('round spins on its own', !!spin, spin ? `slot ${spin.slot}` : 'no spin');
await wait(1500);
const slot = spin?.slot;
const color = slot === 0 ? 'green' : slot % 2 ? 'red' : 'black';
const expA = a0 - 100 + (color === 'red' ? 200 : 0);
const expB = b0 - 50 + (color === 'green' ? 700 : 0);
check('A paid by the table', (await balance(A)) === expA, `${await balance(A)} vs ${expA}`);
check('B paid by the table', (await balance(B)) === expB, `${await balance(B)} vs ${expB}`);
console.log('     waiting for the seed reveal…');
let next;
for (let i = 0; i < 15 && !next; i++) {
  await wait(1000);
  next = seen.find((s) => s.round === round + 1);
}
const done = next?.history.find((h) => h.round === round);
const { roundRandom, sha256Hex } = await import('../../shared/src/fair.ts');
check(
  'revealed seed matches the hash and the slot',
  !!done && (await sha256Hex(done.seed)) === spin.hash && (await (await roundRandom(done.seed, 'roulette', round)).int(15)) === slot,
);
ws.close();

// --- Honeypot ---
const hp0 = (await call('/api/live/honeypot')).data;
const ha = await balance(A);
const hbal = await balance(B);
let h1 = await call('/api/live/honeypot/bet', { method: 'POST', auth: A.t, body: { amount: 300 } });
check('A puts 300 in the pot', h1.status === 200, JSON.stringify(h1.data));
let st = (await call('/api/live/honeypot')).data;
check('one player: pot waits', st.phase === 'waiting' || hp0.entries.length > 0, st.phase);
const h2 = await call('/api/live/honeypot/bet', { method: 'POST', auth: B.t, body: { amount: 100 } });
check('B puts 100 in the pot', h2.status === 200);
st = (await call('/api/live/honeypot')).data;
check('two players start the timer', st.phase === 'running' && st.total >= 400, `${st.phase} total ${st.total}`);
console.log('     waiting 31 s for the draw…');
await wait(31_500);
st = (await call('/api/live/honeypot')).data;
check('the pot is drawn', st.phase === 'drawing' && !!st.winner, st.winner ? `${st.winner.name} wins ${st.winner.prize} of ${st.total}` : st.phase);
const total = st.total;
const after = (await balance(A)) + (await balance(B));
check('players lose exactly the 5% fee together', ha + hbal - after === total - st.winner.prize, `${ha + hbal - after} vs ${total - st.winner.prize}`);

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
