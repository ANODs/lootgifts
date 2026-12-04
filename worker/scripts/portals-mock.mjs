// Minimal stand-in for the Portals Partners API, for local order tests.
// node scripts/portals-mock.mjs [port]   then run the worker with
// --var PORTALS_BASE:http://127.0.0.1:<port>/partners
import http from 'node:http';

const port = Number(process.argv[2] ?? 8899);
const COLLECTION = { id: 'c0ffee00-0000-4000-8000-000000000001', short_name: 'lolpop', name: 'Lol Pop' };
// MOCK_RICH=1: a big fund and a few more real collections (their pictures load), to look at the app.
const RICH = process.env.MOCK_RICH === '1';
const EXTRA = RICH
  ? [
      ['c0ffee00-0000-4000-8000-000000000002', 'santahat', 'Santa Hat', '9.80'],
      ['c0ffee00-0000-4000-8000-000000000003', 'snowglobe', 'Snow Globe', '14.20'],
      ['c0ffee00-0000-4000-8000-000000000004', 'jollychimp', 'Jolly Chimp', '22.00'],
      ['c0ffee00-0000-4000-8000-000000000005', 'icecream', 'Ice Cream', '6.10'],
      ['c0ffee00-0000-4000-8000-000000000006', 'plushpepe', 'Plush Pepe', '4800'],
      ['c0ffee00-0000-4000-8000-000000000007', 'lootbag', 'Loot Bag', '310'],
    ].map(([id, short_name, name, floor_price]) => ({ id, short_name, name, floor_price }))
  : [];
let balance = RICH ? 1_000_000 : 20; // GRAM
const listings = [
  // The cheapest one is still locked for transfer and must be skipped.
  { id: 'nft-locked', price: '5.40', unlocks_at: '2099-01-01T00:00:00Z', external_collection_number: 1 },
  { id: 'nft-a', price: '5.49', unlocks_at: '2025-01-01T00:00:00Z', external_collection_number: 101 },
  { id: 'nft-b', price: '5.52', external_collection_number: 102 },
];
const owned = new Set();
const withdrawals = new Map();
let nextWithdrawal = 1;
let priceChangeOnce = true;
const log = [];

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    let body = '';
    for await (const c of req) body += c;
    const p = url.pathname.replace(/^\/partners/, '');
    log.push(`${req.method} ${p}`);
    if (!req.headers.authorization?.startsWith('partners ')) return send(res, 401, { code: 'UNAUTHORIZED' });

    if (p === '/market/config')
      return send(res, 200, { commission: '0.02', withdrawal_fee: '0.45', usd_course: '0.95', deposit_wallet: 'x' });
    if (p === '/users/wallets/') return send(res, 200, { balance: String(balance), frozen_funds: '0' });
    if (p === '/collections/preview')
      return send(res, 200, {
        collections: [{ ...COLLECTION, floor_price: '5.49' }, ...EXTRA].map((c) => ({ ...c, supply: '1000', day_volume: '1', is_new: false, is_premarket: false })),
      });
    if (p === '/nfts/search') {
      const max = Number(url.searchParams.get('max_price') ?? 1e9);
      const extra = EXTRA.find((c) => c.id === url.searchParams.get('collection_id'));
      const results = (extra ? [{ id: `nft-${extra.short_name}`, price: extra.floor_price, external_collection_number: 7 }] : listings)
        .filter((l) => !owned.has(l.id) && Number(l.price) <= max)
        .map((l) => ({ ...l, name: (extra ?? COLLECTION).name, status: 'listed', collection_id: (extra ?? COLLECTION).id }));
      return send(res, 200, { results, total_count: 0 });
    }
    if (p === '/nfts' && req.method === 'POST') {
      const { id, price } = JSON.parse(body).nft_details[0];
      const extra = EXTRA.find((c) => `nft-${c.short_name}` === id);
      const l = listings.find((x) => x.id === id) ?? (extra && { id, price: extra.floor_price });
      if (priceChangeOnce) {
        priceChangeOnce = false;
        return send(res, 200, { total_purchased: 0, updated_nfts: [{ id, old_price: price, current_price: '5.60' }] });
      }
      if (!l || owned.has(id) || l.price !== price) return send(res, 200, { total_purchased: 0, invalid_nfts: [{ id, reason: 'PRICE_CHANGED' }] });
      if (Number(price) > balance) return send(res, 422, { code: 'INSUFFICIENT_FUNDS' });
      balance -= Number(price);
      owned.add(id);
      return send(res, 200, { total_purchased: 1, total_spent: price });
    }
    if (p === '/nfts/withdraw' && req.method === 'POST') {
      const { gift_ids, recipient_id, unsafe_transfer } = JSON.parse(body);
      if (!owned.has(gift_ids[0])) return send(res, 422, { code: 'NOT_OWNED' });
      balance -= 0.45;
      const id = nextWithdrawal++;
      withdrawals.set(id, { polls: 0, recipient_id, unsafe_transfer });
      return send(res, 200, { withdrawals_ids: [id] });
    }
    if (p === '/nfts/withdrawals/statuses') {
      const id = Number(url.searchParams.get('ids'));
      const w = withdrawals.get(id);
      if (!w) return send(res, 200, { statuses: [] });
      w.polls++;
      return send(res, 200, { statuses: [{ id, status: w.polls >= 2 ? 'completed' : 'pending' }] });
    }
    if (p === '/_state') return send(res, 200, { balance, owned: [...owned], withdrawals: [...withdrawals], log });
    send(res, 404, { code: 'NOT_FOUND', path: p });
  })
  .listen(port, '127.0.0.1', () => console.log(`portals mock on :${port}`));
