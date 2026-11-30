#!/usr/bin/env bash
# Asks for the bot token (input is hidden), stores it as the BOT_TOKEN Worker
# secret and points the bot at the Worker: webhook, menu button, /start.
# Run from anywhere: bash worker/scripts/connect-bot.sh
set -euo pipefail
cd "$(dirname "$0")/.."

API="https://lootgifts.timoshkin-timofey.workers.dev"
[ -f .secrets.prod ] || { echo "Нет worker/.secrets.prod — секреты не созданы."; exit 1; }
WEBHOOK_SECRET=$(grep '^WEBHOOK_SECRET=' .secrets.prod | cut -d= -f2-)

echo "Вставьте токен @loot_gifts_bot из @BotFather и нажмите Enter (символы не отображаются):"
read -rs TOKEN
echo
TOKEN=$(printf '%s' "$TOKEN" | tr -d '[:space:]')
if ! [[ "$TOKEN" =~ ^[0-9]+:[A-Za-z0-9_-]{30,}$ ]]; then
  echo "Это не похоже на токен бота (формат 123456789:AA...). Запустите скрипт ещё раз."
  exit 1
fi

BOT=$(curl -sS -m 15 "https://api.telegram.org/bot${TOKEN}/getMe" | python3 -c 'import sys,json; d=json.load(sys.stdin); print(d["result"]["username"] if d.get("ok") else "")')
if [ -z "$BOT" ]; then
  echo "Telegram не принял токен. Проверьте его в @BotFather → API Token."
  exit 1
fi
echo "Токен от @$BOT"
if [ "$BOT" != "loot_gifts_bot" ]; then
  echo "Ожидался @loot_gifts_bot. Отмена."
  exit 1
fi

printf '%s' "$TOKEN" | npx --yes wrangler secret put BOT_TOKEN >/dev/null
unset TOKEN
echo "Токен сохранён в Cloudflare."

sleep 3
RESULT=$(curl -sS -m 30 -X POST -H "X-Setup-Key: ${WEBHOOK_SECRET}" "$API/bot/setup")
echo "Бот подключён: $RESULT"
echo "Готово. Откройте @$BOT в Telegram и нажмите «Играть»."
