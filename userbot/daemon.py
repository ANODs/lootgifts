"""Пелимида userbot: the Telegram account that takes players' own gifts.

- A player transfers an upgraded (collectible) gift to this account. The daemon
  reports it to the Worker (/userbot/intake), which throws it into the current
  round at its Portals floor and puts it in the pile's stock; the sender gets a
  short receipt.
- When someone buys one of these gifts in the market, the Worker queues a job
  (/userbot/jobs) and the daemon transfers the gift to the buyer, paying the
  transfer fee in Stars from this account when Telegram asks for one (up to
  MAX_TRANSFER_STARS per gift).

Gifts the account held before the first start are recorded as the baseline and
never reported: the owner's own collection is never thrown or sold.

Run:  userbot/.venv/bin/python userbot/daemon.py          (works forever)
      userbot/.venv/bin/python userbot/daemon.py --check  (who am I, what would be reported; changes nothing)
Settings: userbot/.env (see userbot/.env.example).
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

from telethon import TelegramClient, events
from telethon.errors import RPCError
from telethon.tl import functions, types

HERE = Path(__file__).resolve().parent
STATE_FILE = HERE / "state.json"

log = logging.getLogger("userbot")


def load_env() -> dict[str, str]:
    env = dict(os.environ)
    f = HERE / ".env"
    if f.exists():
        for line in f.read_text().splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                env.setdefault(k.strip(), v.strip())
    return env


ENV = load_env()
API_ID = int(ENV.get("TG_API_ID", "0"))
API_HASH = ENV.get("TG_API_HASH", "")
SESSION = os.path.expanduser(ENV.get("TG_SESSION", "~/.tg-userbot/userbot"))
LOOT_API = ENV.get("LOOT_API", "http://127.0.0.1:8787").rstrip("/")
SECRET = ENV.get("USERBOT_SECRET", "")
BOT_USERNAME = ENV.get("BOT_USERNAME", "loot_gifts_bot")
MAX_TRANSFER_STARS = int(ENV.get("MAX_TRANSFER_STARS", "50"))
SCAN_SEC = int(ENV.get("SCAN_SEC", "20"))
JOBS_SEC = int(ENV.get("JOBS_SEC", "5"))
REPLY = ENV.get("REPLY", "1") == "1"

# Errors after which another try cannot help.
FINAL_ERRORS = {
    "STARGIFT_NOT_FOUND",
    "STARGIFT_OWNER_INVALID",
    "PEER_ID_INVALID",
    "USER_ID_INVALID",
    "USERNAME_NOT_OCCUPIED",
    "USERNAME_INVALID",
    "USER_IS_BLOCKED",
    "USER_DELETED",
}


# --- State -------------------------------------------------------------------


def load_state() -> dict:
    if STATE_FILE.exists():
        return json.loads(STATE_FILE.read_text())
    return {"baseline": None, "since": None, "reported": []}


def save_state(state: dict) -> None:
    tmp = STATE_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(state))
    tmp.replace(STATE_FILE)


# --- Worker API ------------------------------------------------------------------


def _call(method: str, path: str, body: dict | None = None) -> dict:
    req = urllib.request.Request(
        LOOT_API + path,
        method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"X-Userbot-Key": SECRET, "Content-Type": "application/json", "User-Agent": "lootgifts-userbot"},
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"{method} {path} -> {e.code}: {e.read()[:200]!r}") from None


async def api(method: str, path: str, body: dict | None = None) -> dict:
    return await asyncio.to_thread(_call, method, path, body)


# --- Gifts -------------------------------------------------------------------------


async def saved_unique(client: TelegramClient) -> list[types.SavedStarGift]:
    """Every collectible gift this account holds (shown on the profile or not)."""
    out: list[types.SavedStarGift] = []
    offset = ""
    while True:
        r = await client(
            functions.payments.GetSavedStarGiftsRequest(peer=types.InputPeerSelf(), offset=offset, limit=100, exclude_unlimited=True)
        )
        out += [g for g in r.gifts if isinstance(g.gift, types.StarGiftUnique) and g.msg_id]
        offset = r.next_offset or ""
        if not offset or not r.gifts:
            return out


def ts(d) -> int:
    return int(d.timestamp()) if d else 0


async def sender_of(client: TelegramClient, g: types.SavedStarGift) -> tuple[int | None, str]:
    """Who sent the gift: the saved gift says so, else the service message's chat."""
    peer = g.from_id
    if not isinstance(peer, types.PeerUser):
        msg = await client.get_messages(None, ids=g.msg_id)
        peer = getattr(msg, "peer_id", None) if msg else None
    if not isinstance(peer, types.PeerUser):
        return None, ""
    try:
        u = await client.get_entity(peer)
        return peer.user_id, (u.first_name or u.username or "Игрок")
    except (RPCError, ValueError):
        return peer.user_id, "Игрок"


async def scan(client: TelegramClient, state: dict, dry: bool = False) -> int:
    gifts = await saved_unique(client)
    if state["baseline"] is None:
        # First start: whatever is here already belongs to the owner.
        state["baseline"] = [g.msg_id for g in gifts]
        state["since"] = int(time.time())
        save_state(state)
        log.info("baseline: %d gifts already held are never reported", len(gifts))
        return 0
    skip = set(state["baseline"]) | set(state["reported"])
    n = 0
    for g in sorted(gifts, key=lambda x: ts(x.date)):
        if g.msg_id in skip or ts(g.date) < state["since"]:
            continue
        uid, name = await sender_of(client, g)
        gift: types.StarGiftUnique = g.gift
        if uid is None:
            log.warning("gift %s #%s (msg %s) has no visible sender; left for the owner", gift.title, gift.num, g.msg_id)
            state["reported"].append(g.msg_id)
            save_state(state)
            continue
        if dry:
            log.info("would report %s #%s from %s (%s)", gift.title, gift.num, uid, name)
            n += 1
            continue
        r = await api(
            "POST",
            "/userbot/intake",
            {
                "msgId": g.msg_id,
                "fromId": uid,
                "fromName": name,
                "slug": gift.slug,
                "title": gift.title,
                "number": gift.num,
                "canTransferAt": g.can_transfer_at or 0,
            },
        )
        state["reported"].append(g.msg_id)
        save_state(state)
        n += 1
        log.info("intake %s #%s from %s: %s", gift.title, gift.num, uid, r)
        if REPLY and r.get("status") in ("thrown", "unpriced"):
            value = f"{r['value']:,}".replace(",", " ")
            text = (
                f"🎁 {r['name']} #{gift.num} в Пелимиде: +{value} билетов в раунде {r['roundId']}.\n"
                f"https://t.me/{BOT_USERNAME}?startapp=pile"
                if r["status"] == "thrown"
                else f"Получили {gift.title} #{gift.num}, но такого подарка нет на Portals, и мы не можем его оценить. Вернём вручную."
            )
            try:
                await client.send_message(uid, text, link_preview=False)
            except RPCError as e:
                log.warning("receipt to %s failed: %s", uid, e)
    return n


async def recipient(client: TelegramClient, job: dict):
    if job.get("recipientUsername"):
        try:
            return await client.get_input_entity(job["recipientUsername"])
        except (RPCError, ValueError):
            pass
    return await client.get_input_entity(job["recipientId"])  # known only if they wrote or sent a gift here


async def deliver(client: TelegramClient, job: dict) -> dict:
    held = {g.msg_id: g for g in await saved_unique(client)}
    g = held.get(job["msgId"])
    if g is None:
        return {"ok": False, "reason": "not_held", "final": True, "stillOwned": False}
    if (g.can_transfer_at or 0) > time.time():
        return {"ok": False, "reason": "locked"}
    try:
        to = await recipient(client, job)
    except (RPCError, ValueError) as e:
        return {"ok": False, "reason": f"no_recipient: {e}", "final": True, "stillOwned": True}
    gift = types.InputSavedStarGiftUser(msg_id=job["msgId"])
    stars = g.transfer_stars or 0
    try:
        if stars > MAX_TRANSFER_STARS:
            return {"ok": False, "reason": f"transfer costs {stars} stars", "final": True, "stillOwned": True}
        if stars > 0:
            invoice = types.InputInvoiceStarGiftTransfer(stargift=gift, to_id=to)
            form = await client(functions.payments.GetPaymentFormRequest(invoice=invoice))
            await client(functions.payments.SendStarsFormRequest(form_id=form.form_id, invoice=invoice))
        else:
            await client(functions.payments.TransferStarGiftRequest(stargift=gift, to_id=to))
    except RPCError as e:
        code = getattr(e, "message", str(e))
        return {"ok": False, "reason": code, "final": code in FINAL_ERRORS, "stillOwned": True}
    return {"ok": True}


async def work_jobs(client: TelegramClient) -> None:
    jobs = (await api("GET", "/userbot/jobs")).get("jobs", [])
    for job in jobs:
        r = await deliver(client, job)
        log.info("job %s (%s #%s -> %s): %s", job["orderId"], job["name"], job["number"], job["recipientId"], r)
        await api("POST", f"/userbot/jobs/{job['orderId']}", r)
        await asyncio.sleep(1.5)


# --- Main ---------------------------------------------------------------------------


async def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    check = "--check" in sys.argv
    if not API_ID or not API_HASH:
        sys.exit("TG_API_ID and TG_API_HASH are required (userbot/.env)")
    if not check and not SECRET:
        sys.exit("USERBOT_SECRET is required (the same value as the Worker's secret)")
    client = TelegramClient(SESSION, API_ID, API_HASH)
    await client.connect()
    if not await client.is_user_authorized():
        sys.exit(f"The session {SESSION}.session is not logged in")
    me = await client.get_me()
    log.info("logged in as @%s (%s)", me.username, me.id)
    state = load_state()

    if check:
        gifts = await saved_unique(client)
        log.info("holds %d collectible gifts; baseline %s", len(gifts), "set" if state["baseline"] is not None else "not set yet (first start sets it)")
        if state["baseline"] is not None:
            await scan(client, state, dry=True)
        await client.disconnect()
        return

    if not me.username:
        sys.exit("The userbot account needs a @username: players send their gifts to it")
    await api("POST", "/userbot/hello", {"username": me.username})

    wake = asyncio.Event()

    @client.on(events.Raw(types.UpdateNewMessage))
    async def on_message(update):  # a gift arrived: scan now instead of waiting
        action = getattr(update.message, "action", None)
        if isinstance(action, (types.MessageActionStarGiftUnique, types.MessageActionStarGift)):
            wake.set()

    async def scanner():
        while True:
            try:
                await scan(client, state)
            except Exception:  # noqa: BLE001 — keep running; the next pass retries
                log.exception("scan failed")
            try:
                await asyncio.wait_for(wake.wait(), timeout=SCAN_SEC)
            except asyncio.TimeoutError:
                pass
            wake.clear()

    async def jobs():
        beat = 0.0
        while True:
            try:
                await work_jobs(client)
                if time.time() - beat > 600:  # keeps "the userbot is online" fresh on the Worker
                    await api("POST", "/userbot/hello", {"username": me.username})
                    beat = time.time()
            except Exception:  # noqa: BLE001
                log.exception("jobs failed")
            await asyncio.sleep(JOBS_SEC)

    await asyncio.gather(scanner(), jobs(), client.run_until_disconnected())


if __name__ == "__main__":
    asyncio.run(main())
