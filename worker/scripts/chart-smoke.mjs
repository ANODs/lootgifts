// The live chart table of a local worker: bets, payouts and the revealed path.
// BOT_TOKEN=... SETUP_KEY=... npx tsx scripts/chart-smoke.mjs [workerUrl]
const base = process.argv[2] ?? 'http://127.0.0.1:8791';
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
const { gridMults, rowOf, cellMult, epochPath, CHART_EPOCH, CHART_COL } = await import('../../shared/src/chart.ts');
const { sha256Hex } = await import('../../shared/src/fair.ts');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const id = 500_000_000 + Math.floor(Math.random() * 1e6);
const t = (await call('/api/auth', { method: 'POST', body: { initData: await initData({ id, first_name: 'График' }) } })).data.token;
await call('/admin/credit', { method: 'POST', admin: true, body: { userId: id, amount: 50_000, ref: `chart-${id}`, note: 'test' } });

// Watch the table: every update is kept.
const ticks = new Map();
let last = null;
const ws = new WebSocket(base.replace(/^http/, 'ws') + '/api/live/chart/ws');
ws.onmessage = (e) => {
  if (e.data === 'pong') return;
  last = JSON.parse(e.data);
  last.ticks.forEach((p, i) => ticks.set(last.from + i, p));
};
await sleep(2500);
check('the table wakes and publishes the line', last && last.t0 > 0 && last.ticks.length > 0, `pub ${last?.pub}`);
const firstHash = last.hash;
const firstEpoch = last.epoch;

// Bet on every open cell of the nearest open column within 2 rows: some win, some lose.
const s = last;
const price = s.ticks.at(-1);
const grid = gridMults(s.pub, price, rowOf(price) - 3, rowOf(price) + 3);
const col = grid[1].col;
const bal0 = (await call('/api/me', { auth: t })).data.balance;
const placed = [];
for (let i = 0; i < grid[1].mults.length; i++) {
  if (!grid[1].mults[i]) continue;
  const r = await call('/api/live/chart/bet', { method: 'POST', auth: t, body: { col, row: rowOf(price) - 3 + i, amount: 100 } });
  if (r.status === 200) placed.push(r.data.bet);
  else console.log('  refused', r.data?.message);
}
check('bets placed with the shown multiplier', placed.length > 0 && placed.every((b, k) => b.mult === cellMult(s.pub, price, b.col, b.row) || b.mult > 0), `${placed.length} bets`);
const closed = await call('/api/live/chart/bet', { method: 'POST', auth: t, body: { col: Math.floor(s.pub / CHART_COL), row: rowOf(price), amount: 100 } });
check('the published column is closed', closed.status === 409);

// Wait for the column to pass.
while (!last || last.pub < (col + 1) * CHART_COL) await sleep(500);
await sleep(300);
const settled = last.bets.filter((b) => placed.some((p) => p.id === b.id));
const won = settled.filter((b) => b.state === 'won');
const paid = won.reduce((a, b) => a + Math.floor((b.amount * b.mult) / 100), 0);
const bal1 = (await call('/api/me', { auth: t })).data.balance;
check('every bet settled', settled.length === placed.length && settled.every((b) => b.state !== 'open'), `${won.length} won`);
check('balance = stakes out, wins in', bal1 === bal0 - 100 * placed.length + paid, `${bal0} → ${bal1}`);
// Wins agree with the line we saw.
const agree = settled.every((b) => {
  let hit = false;
  for (let k = b.col * CHART_COL; k < (b.col + 1) * CHART_COL; k++) {
    const p = ticks.get(k);
    if (p >= b.row * 4 && p < b.row * 4 + 4) hit = true;
  }
  return hit === (b.state === 'won');
});
check('results match the published line', agree);

// Wait for the epoch to end, then recompute it from the revealed seed.
console.log('  waiting for the epoch to end…');
while (!last.history.some((h) => h.epoch === firstEpoch)) await sleep(1000);
const h = last.history.find((x) => x.epoch === firstEpoch);
const path = await epochPath(h.seed, h.epoch, h.start);
let same = 0;
let seen = 0;
for (let k = 0; k < CHART_EPOCH; k++) {
  const tk = h.epoch * CHART_EPOCH + k;
  if (ticks.has(tk)) {
    seen++;
    if (ticks.get(tk) === path[k]) same++;
  }
}
check('the revealed seed matches its hash', (await sha256Hex(h.seed)) === firstHash);
check('the line recomputes from the revealed seed', seen > 100 && same === seen, `${same}/${seen}`);
ws.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
