# Loot Gifts

Telegram mini app [@loot_gifts_bot](https://t.me/loot_gifts_bot): watch ads, collect tickets, spend them in games and on real Telegram gifts bought on [Portals](https://docs.portals.tg/developers/api/).

| Part | Where | Stack |
|---|---|---|
| `web/` | GitHub Pages, `loot.adsroulette.online` | Vite, React, Tailwind |
| `worker/` | Cloudflare Worker `lootgifts` | Workers, one SQLite Durable Object (`Bank`) |
| `shared/` | imported by both | pricing, Lucky Buy curve, API types |

## How money moves

- Every balance change is a row in the `ledger` table, written in the same transaction as the balance. A repeated `(kind, ref)` is ignored, so retries never pay twice.
- Ads: the app calls `POST /api/ads/start`, shows an AdsGram rewarded video, and AdsGram calls `GET /adsgram/reward/<ADSGRAM_SECRET>?userid=[userId]`. A reward is paid only for a started ad, at least 5 s after the start, within the daily cap and cooldown.
- Market prices follow the Portals floor (synced every 10 minutes by cron): `tickets = ceil(floor_GRAM × USD/GRAM × (1 + buffer) / ticket_USD)`.
- Lucky Buy: paying share `s` of the price wins with `p = 0.75 × (s / 0.9)^1.15` (`shared/src/luckyBuy.ts`).

## Develop

```bash
npm install
npm test                    # unit tests
npm run dev:worker          # worker on :8787, reads worker/.dev.vars
VITE_API_URL=http://127.0.0.1:8787 npm run dev:web
node worker/scripts/smoke.mjs http://127.0.0.1:8787   # end-to-end check (needs BOT_TOKEN of the local env)
```

`worker/.dev.vars` (never committed):

```
BOT_TOKEN=123456:LOCAL-TEST-TOKEN
SESSION_SECRET=…
WEBHOOK_SECRET=…
ADSGRAM_SECRET=…
PORTALS_API_KEY=…
ADS_CLIENT_CLAIM=1
```

## Deploy

```bash
npm run deploy:worker
npx wrangler secret put BOT_TOKEN      # from @BotFather, run inside worker/
curl -X POST -H "X-Setup-Key: $WEBHOOK_SECRET" https://lootgifts.timoshkin-timofey.workers.dev/bot/setup
```

The mini app deploys itself from `main` through `.github/workflows/pages.yml`.
