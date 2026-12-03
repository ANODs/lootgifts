// Games and Stars top-up against a local worker.
// BOT_TOKEN=... SETUP_KEY=... node scripts/games-smoke.mjs [workerUrl]
import { roundRandom, sha256Hex, shuffled } from '../../shared/src/fair.ts';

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

const uid = 700_000_000 + Math.floor(Math.random() * 1e6);
const t = (await call('/api/auth', { method: 'POST', body: { initData: await initData({ id: uid, first_name: 'Gamer' }) } })).data.token;
const balance0 = (await call('/api/me', { auth: t })).data.balance;

// Stars: Telegram's successful_payment arrives through the webhook.
const pay = (charge) => ({
  update_id: 1,
  message: {
    chat: { id: uid, type: 'private' },
    from: { id: uid, first_name: 'Gamer' },
    successful_payment: { currency: 'XTR', total_amount: 100, invoice_payload: `stars:${uid}:s100`, telegram_payment_charge_id: charge },
  },
});
const wh = { 'X-Telegram-Bot-Api-Secret-Token': setupKey };
check('webhook accepts a payment', (await call('/bot/webhook', { method: 'POST', body: pay('charge-1'), headers: wh })).status === 200);
await new Promise((r) => setTimeout(r, 800));
const afterStars = (await call('/api/me', { auth: t })).data.balance;
check('100 stars credit 10 500 tickets (5% bonus)', afterStars - balance0 === 10_500, `${afterStars - balance0}`);
await call('/bot/webhook', { method: 'POST', body: pay('charge-1'), headers: wh });
await new Promise((r) => setTimeout(r, 800));
check('the same charge is not credited twice', (await call('/api/me', { auth: t })).data.balance === afterStars);

const opts = (await call('/api/topup/options', { auth: t })).data;
check('top-up options list star packs', opts.stars.length === 5 && opts.stars[1].tickets === 10_500, JSON.stringify(opts.gram));

// Fairness: hash is shown before playing.
const fair0 = (await call('/api/fair', { auth: t })).data;
check('fair state has a seed hash', /^[0-9a-f]{64}$/.test(fair0.serverSeedHash) && fair0.nonce === 0);

// Roulette
const bad = await call('/api/roulette/spin', { method: 'POST', auth: t, body: { bets: [{ type: 'red', amount: 5 }] } });
check('stake below the minimum is refused', bad.status === 409);
let spins = [];
for (let i = 0; i < 5; i++) {
  const r = await call('/api/roulette/spin', {
    method: 'POST',
    auth: t,
    body: { bets: [{ type: 'red', amount: 50 }, { type: 'number', value: 17, amount: 10 }] },
  });
  spins.push(r.data);
}
check('five spins went through', spins.every((s) => s && Number.isInteger(s.pocket) && s.staked === 60), spins.map((s) => s?.pocket).join(','));
check('payouts follow the table', spins.every((s) => s.payout === (s.pocket === 17 ? 360 + 100 : [1,3,5,7,9,12,14,16,18,19,21,23,25,27,30,32,34,36].includes(s.pocket) ? 100 : 0)));

// Video poker
const deal = (await call('/api/poker/deal', { method: 'POST', auth: t, body: { bet: 100 } })).data;
check('deal shows five cards and takes the bet', deal.hand.cards.length === 5 && deal.hand.rank === null);
const again = (await call('/api/poker/deal', { method: 'POST', auth: t, body: { bet: 100 } })).data;
check('a second deal returns the open hand', again.hand.id === deal.hand.id && again.balance === deal.balance);
const rotateBlocked = await call('/api/fair/rotate', { method: 'POST', auth: t, body: {} });
check('seed cannot change mid-hand', rotateBlocked.status === 409);
const drawn = (await call('/api/poker/draw', { method: 'POST', auth: t, body: { handId: deal.hand.id, hold: [true, true, false, false, false] } })).data;
check('draw keeps held cards', drawn.hand.cards[0] === deal.hand.cards[0] && drawn.hand.cards[1] === deal.hand.cards[1] && drawn.hand.rank !== null, `${drawn.hand.rank} +${drawn.hand.payout}`);

// Reveal and recompute every round.
const rot = (await call('/api/fair/rotate', { method: 'POST', auth: t, body: { clientSeed: 'my-seed' } })).data;
check('rotation reveals the old seed', (await sha256Hex(rot.revealedServerSeed)) === fair0.serverSeedHash && rot.next.clientSeed === 'my-seed');
const rounds = (await call('/api/rounds', { auth: t })).data.rounds;
let verified = 0;
for (const r of rounds) {
  const rng = await roundRandom(rot.revealedServerSeed, r.clientSeed, r.nonce);
  if (r.game === 'roulette' && (await rng.int(37)) === r.result.pocket) verified++;
  if (r.game === 'poker' && JSON.stringify(await shuffled(rng, 52, 10)) === JSON.stringify(r.result.deck)) verified++;
}
check('every round recomputes from the revealed seed', verified === rounds.length && rounds.length === 6, `${verified}/${rounds.length}`);

// Ledger adds up.
const me = (await call('/api/me', { auth: t })).data.balance;
const ledger = (await call('/api/ledger?limit=200', { auth: t })).data.entries;
const sum = ledger.reduce((s, e) => s + e.delta, 0);
check('ledger sums to the balance', sum === me, `${sum} vs ${me}`);

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
