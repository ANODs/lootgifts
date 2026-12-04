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

- Пелимида (`worker/src/pile.ts`, `shared/src/pile.ts`): players throw gifts into a pile, bought for tickets at the market price or their own gifts sent to the userbot (valued at the bare Portals floor). Each throw splits 40% royalties to earlier throwers in proportion to what they threw, 40% to the round pot, 5% to the inviter (else the pot) and 15% to the house. A round's 48 h clock starts with its first throw; a throw in the last hour adds 1 minute. At the end the pot goes to the top 100 (30%, 15%, 10%, then smaller shares); unpaid shares carry over. Gifts bought for a throw land in `stock` and are sold in the market for instant delivery.

## Userbot (Пелимида)

`userbot/daemon.py` runs the Telegram account players send their own gifts to. It reports each new collectible to `POST /userbot/intake`, which throws it into the round, and transfers stock gifts sold in the market (`/userbot/jobs`), paying the transfer fee in Stars up to `MAX_TRANSFER_STARS`. Gifts the account held before its first start are never reported.

```bash
python3 -m venv userbot/.venv && userbot/.venv/bin/pip install -r userbot/requirements.txt
cp userbot/.env.example userbot/.env    # TG_API_ID, TG_API_HASH, TG_SESSION, LOOT_API, USERBOT_SECRET
userbot/.venv/bin/python userbot/daemon.py --check   # who am I, what would be reported; changes nothing
userbot/.venv/bin/python userbot/daemon.py           # runs forever
```

The account needs a @username and a Stars balance for transfer fees. Admin: `GET /admin/pile` (the last 10 rounds) and `POST /admin/pile/end` (ends the round now), both with `X-Setup-Key`. Local end-to-end check: `node worker/scripts/pile-smoke.mjs` against a worker wired to `scripts/portals-mock.mjs` with `MOCK_RICH=1`.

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
npx wrangler secret put USERBOT_SECRET # same value as in userbot/.env
curl -X POST -H "X-Setup-Key: $WEBHOOK_SECRET" https://lootgifts.timoshkin-timofey.workers.dev/bot/setup
```

The mini app deploys itself from `main` through `.github/workflows/pages.yml`.
