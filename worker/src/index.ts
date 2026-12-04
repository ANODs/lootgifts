import type { AuthResponse, PublicConfig } from '@lootgifts/shared/api';
import { CASE_OPEN_MAX } from '@lootgifts/shared/api';
import { LUCKY_DEFAULTS } from '@lootgifts/shared/luckyBuy';
import type { AdLimits } from './bank';
import { readSession, safeEqual, signSession, verifyInitData } from './crypto';
import { bank, chart, crash, honeypot, int, roulette, type Env } from './env';
import type { LiveColor } from '@lootgifts/shared/live';
import type { PlinkoRisk } from '@lootgifts/shared/modes';
import type { CaseItemDef } from '@lootgifts/shared/cases';
import { parseRef } from '@lootgifts/shared/rewards';
import { readMarket, syncMarket } from './market';
import { handleUpdate, setupBot } from './telegram';
import { scanGramDiagnose, scanGramTopups, startGramTopup, starsInvoice, ticketsPerGram, topupOptions } from './topup';
import type { RouletteBet } from '@lootgifts/shared/roulette';

export { Bank } from './bank';
export { CrashTable, Honeypot, RouletteTable } from './live';
export { ChartTable } from './chart';


function corsHeaders(env: Env, req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? '';
  // Sessions travel as Bearer tokens, not cookies, so letting local dev servers in exposes nothing.
  const local = /^http:\/\/(localhost|127\.0\.0\.1):\d{2,5}$/.test(origin);
  if (origin !== new URL(env.WEB_URL).origin && !local) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...extra },
  });
}

function fail(error: string, status: number, message?: string): Response {
  return json({ error, ...(message ? { message } : {}) }, status);
}

function adLimits(env: Env): AdLimits {
  return {
    tickets: int(env.TICKETS_PER_AD, 10),
    dailyCap: int(env.ADS_DAILY_CAP, 30),
    cooldownSec: int(env.ADS_COOLDOWN_SEC, 20),
    minWatchSec: 5,
    sessionTtlSec: 600,
  };
}

function taskLimits(env: Env) {
  return { tickets: int(env.TICKETS_PER_TASK, 50), cap: int(env.TASKS_DAILY_CAP, 10) };
}

function publicConfig(env: Env): PublicConfig {
  return {
    botUsername: env.BOT_USERNAME,
    ticketsPerAd: int(env.TICKETS_PER_AD, 10),
    adsDailyCap: int(env.ADS_DAILY_CAP, 30),
    ticketsPerTask: taskLimits(env).tickets,
    tasksDailyCap: taskLimits(env).cap,
    welcomeTickets: int(env.WELCOME_TICKETS, 50),
    lucky: LUCKY_DEFAULTS,
    adsgram: { rewardBlockId: env.ADSGRAM_REWARD_BLOCK, taskBlockId: env.ADSGRAM_TASK_BLOCK },
    games: { minBet: int(env.GAME_MIN_BET, 10), maxBet: int(env.GAME_MAX_BET, 1000) },
  };
}

async function sessionUser(env: Env, req: Request): Promise<number | null> {
  const auth = req.headers.get('Authorization') ?? '';
  if (!auth.startsWith('Bearer ')) return null;
  const s = await readSession(auth.slice(7), env.SESSION_SECRET);
  return s?.uid ?? null;
}

async function route(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;
  const method = req.method;

  if (path === '/health') return json({ ok: true });
  // Whether AdsGram's Reward URLs fire: counts and the last result, nothing about users.
  if (path === '/adsgram/status' && method === 'GET') return json(await bank(env).callbackStats());

  // --- Telegram ---------------------------------------------------------
  if (path === '/bot/webhook' && method === 'POST') {
    const secret = req.headers.get('X-Telegram-Bot-Api-Secret-Token') ?? '';
    if (!env.WEBHOOK_SECRET || !safeEqual(secret, env.WEBHOOK_SECRET)) return fail('forbidden', 403);
    const update = await req.json<Parameters<typeof handleUpdate>[1]>();
    // Answer Telegram at once; a failed reply must not make it resend the update.
    ctx.waitUntil(handleUpdate(env, update).catch((e) => console.error('update', e)));
    return json({ ok: true });
  }

  if (path === '/bot/setup' && method === 'POST') {
    const key = req.headers.get('X-Setup-Key') ?? '';
    if (!env.WEBHOOK_SECRET || !safeEqual(key, env.WEBHOOK_SECRET)) return fail('forbidden', 403);
    return json(await setupBot(env, url.origin));
  }

  if (path === '/admin/sync-market' && method === 'POST') {
    const key = req.headers.get('X-Setup-Key') ?? '';
    if (!env.WEBHOOK_SECRET || !safeEqual(key, env.WEBHOOK_SECRET)) return fail('forbidden', 403);
    return json(await syncMarket(env));
  }

  if (path.startsWith('/admin/')) {
    const key = req.headers.get('X-Setup-Key') ?? '';
    if (!env.WEBHOOK_SECRET || !safeEqual(key, env.WEBHOOK_SECRET)) return fail('forbidden', 403);
    if (path === '/admin/stats' && method === 'GET') {
      return json(await bank(env).stats());
    }
    if (path === '/admin/orders' && method === 'GET') {
      return json({ orders: await bank(env).adminOrders(url.searchParams.get('status') ?? undefined) });
    }
    if (path === '/admin/cases' && method === 'POST') {
      const b = await req.json<{ name: string; items: CaseItemDef[] }>();
      const r = await bank(env).createCase(null, b.name, b.items);
      return r.ok ? json(r.value) : fail(r.code, 409, r.message);
    }
    if (path === '/admin/cases/hide' && method === 'POST') {
      const b = await req.json<{ id: string }>();
      return (await bank(env).hideCase(null, b.id)) ? json({ ok: true }) : fail('not_found', 404);
    }
    if (path === '/admin/topups' && method === 'GET') {
      return json({ topups: await bank(env).adminTopups() });
    }
    // Credit a GRAM top-up by hand from a transfer the owner looked up on chain.
    if (path === '/admin/credit-gram' && method === 'POST') {
      const b = await req.json<{ id: string; nano: number; txHash: string }>();
      const r = await bank(env).creditGram(String(b.id), Number(b.nano), String(b.txHash), await ticketsPerGram(env));
      return r ? json(r) : fail('not_pending', 409);
    }
    if (path === '/admin/scan-gram' && method === 'POST') {
      return json(await scanGramDiagnose(env));
    }
    if (path === '/admin/pile' && method === 'GET') {
      return json(await bank(env).pileAdmin());
    }
    if (path === '/admin/pile/end' && method === 'POST') {
      const r = await bank(env).pileEndNow();
      return r ? json(r) : fail('no_round', 409, 'The open round has no throws yet');
    }
    if (path === '/admin/users' && method === 'GET') {
      return json({ users: await bank(env).adminUsers() });
    }
    if (path === '/admin/test-order' && method === 'POST') {
      const b = await req.json<{ userId: number; notBefore: string; maxTotalGram: string }>();
      const at = Math.floor(Date.parse(b.notBefore) / 1000);
      if (!Number.isFinite(at)) return fail('bad_time', 400);
      const r = await bank(env).adminTestOrder(Number(b.userId), at, String(b.maxTotalGram));
      return r.ok ? json(r.value) : fail(r.code, 409, r.message);
    }
    if (path === '/admin/credit' && method === 'POST') {
      const b = await req.json<{ userId: number; amount: number; ref: string; note?: string }>();
      const r = await bank(env).adminCredit(b.userId, b.amount, String(b.ref), b.note ?? 'Корректировка');
      return r ? json(r) : fail('bad_request', 400);
    }
    return fail('not_found', 404);
  }

  // --- Userbot daemon (userbot/daemon.py) --------------------------------
  if (path.startsWith('/userbot/')) {
    const key = req.headers.get('X-Userbot-Key') ?? '';
    if (!env.USERBOT_SECRET || !safeEqual(key, env.USERBOT_SECRET)) return fail('forbidden', 403);
    if (path === '/userbot/hello' && method === 'POST') {
      const b = await req.json<{ username?: string }>().catch(() => ({}) as { username?: string });
      if (!b.username) return fail('bad_request', 400);
      await bank(env).userbotHello(String(b.username));
      return json({ ok: true });
    }
    if (path === '/userbot/intake' && method === 'POST') {
      const b = await req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
      const g = {
        msgId: Number(b.msgId),
        fromId: Number(b.fromId),
        fromName: String(b.fromName ?? ''),
        slug: String(b.slug ?? ''),
        title: String(b.title ?? ''),
        number: Number(b.number),
        canTransferAt: Number(b.canTransferAt ?? 0) || 0,
      };
      if (![g.msgId, g.fromId, g.number].every((n) => Number.isSafeInteger(n) && n > 0) || !g.slug) return fail('bad_request', 400);
      return json(await bank(env).userbotIntake(g));
    }
    if (path === '/userbot/jobs' && method === 'GET') {
      return json({ jobs: await bank(env).userbotJobs() });
    }
    const job = path.match(/^\/userbot\/jobs\/([A-Za-z0-9_-]{4,32})$/);
    if (job && method === 'POST') {
      const b = await req.json<{ ok?: boolean; reason?: string; final?: boolean; stillOwned?: boolean }>().catch(() => ({}) as { ok?: boolean });
      const r = await bank(env).userbotDone(job[1], { ok: Boolean(b.ok), reason: (b as { reason?: string }).reason, final: (b as { final?: boolean }).final, stillOwned: (b as { stillOwned?: boolean }).stillOwned });
      return r ? json(r) : fail('not_found', 404);
    }
    return fail('not_found', 404);
  }

  // --- AdsGram reward URL: /adsgram/reward/<ADSGRAM_SECRET>?userid=[userId] ---
  if (path.startsWith('/adsgram/reward/')) {
    const secret = path.slice('/adsgram/reward/'.length);
    if (!env.ADSGRAM_SECRET || !safeEqual(secret, env.ADSGRAM_SECRET)) return fail('forbidden', 403);
    const userId = Number(url.searchParams.get('userid') ?? url.searchParams.get('userId'));
    if (!Number.isSafeInteger(userId) || userId <= 0) return fail('bad_user', 400);
    // While the app may claim views itself, a callback must find the app's
    // session (or the view would pay twice); otherwise the callback is the view.
    const r = await bank(env).adReward(userId, adLimits(env), undefined, env.ADS_CLIENT_CLAIM !== '1');
    // AdsGram only needs a 200; the reason is for our own logs.
    console.log('adsgram reward callback', userId, r.credited ? 'credited' : r.reason);
    ctx.waitUntil(bank(env).noteCallback('reward', r.credited ? 'credited' : String(r.reason), userId).catch(() => {}));
    return json({ ok: true });
  }

  // --- AdsGram task reward URL: /adsgram/task/<ADSGRAM_SECRET>?userid=[userId] ---
  if (path.startsWith('/adsgram/task/')) {
    const secret = path.slice('/adsgram/task/'.length);
    if (!env.ADSGRAM_SECRET || !safeEqual(secret, env.ADSGRAM_SECRET)) return fail('forbidden', 403);
    const userId = Number(url.searchParams.get('userid') ?? url.searchParams.get('userId'));
    if (!Number.isSafeInteger(userId) || userId <= 0) return fail('bad_user', 400);
    // While the app credits tasks itself, this callback would pay the same task twice.
    if (env.ADS_CLIENT_CLAIM === '1') {
      console.log('adsgram task callback (app claims)', userId);
      ctx.waitUntil(bank(env).noteCallback('task', 'app_claims').catch(() => {}));
      return json({ ok: true });
    }
    const t = taskLimits(env);
    const r = await bank(env).taskReward(userId, t.tickets, t.cap);
    if (!r.credited) console.log('adsgram task skipped', userId, r.reason);
    ctx.waitUntil(bank(env).noteCallback('task', r.credited ? 'credited' : String(r.reason)).catch(() => {}));
    return json({ ok: true });
  }

  // --- Mini app API -----------------------------------------------------
  if (!path.startsWith('/api/')) return fail('not_found', 404);

  if (path === '/api/config' && method === 'GET') {
    return json(publicConfig(env), 200, { 'Cache-Control': 'public, max-age=300' });
  }

  if (path === '/api/market' && method === 'GET') {
    return json(await readMarket(env), 200, { 'Cache-Control': 'public, max-age=30' });
  }

  // Live tables: anyone may watch; betting needs a session (below).
  const live = path.match(/^\/api\/live\/(roulette|honeypot|crash|chart)(\/ws)?$/);
  if (live && method === 'GET') {
    const table = live[1] === 'roulette' ? roulette(env) : live[1] === 'crash' ? crash(env) : live[1] === 'chart' ? chart(env) : honeypot(env);
    if (live[2]) return table.fetch(req);
    return json(await table.snapshot());
  }

  // Пелимида: anyone may watch; the session, when there is one, adds the player's own numbers.
  if (path === '/api/pile/ws' && method === 'GET') return bank(env).fetch(req);
  if (path === '/api/pile' && method === 'GET') {
    return json(await bank(env).pileState(await sessionUser(env, req)));
  }

  if (path === '/api/auth' && method === 'POST') {
    const body = await req.json<{ initData?: string }>().catch(() => ({}) as { initData?: string });
    const data = await verifyInitData(body.initData ?? '', env.BOT_TOKEN);
    if (!data) return fail('bad_init_data', 401, 'Откройте приложение из Telegram');
    const r = await bank(env).login(data.user, int(env.WELCOME_TICKETS, 50), parseRef(data.startParam));
    const token = await signSession(data.user.id, env.SESSION_SECRET);
    const res: AuthResponse = { token, user: r.user, balance: r.balance, isNew: r.isNew };
    return json(res);
  }

  const uid = await sessionUser(env, req);
  if (!uid) return fail('unauthorized', 401);

  if (path === '/api/me' && method === 'GET') {
    const me = await bank(env).me(uid);
    if (!me) return fail('unauthorized', 401);
    const ads = await bank(env).adStatus(uid);
    const writeOk = await bank(env).writeOk(uid);
    const tasksToday = await bank(env).tasksToday(uid);
    return json({ ...me, ads, writeOk, tasksToday });
  }

  // The player allowed the bot to message them (Telegram.WebApp.requestWriteAccess).
  if (path === '/api/me/write-access' && method === 'POST') {
    await bank(env).setWriteOk(uid);
    return json({ ok: true });
  }

  if (path === '/api/ledger' && method === 'GET') {
    return json({ entries: await bank(env).ledger(uid, int(url.searchParams.get('limit'), 50)) });
  }

  if (path === '/api/ads/start' && method === 'POST') {
    const r = await bank(env).adStart(uid, adLimits(env));
    return json(r, r.ok ? 200 : 429);
  }

  // --- Games ---
  if (path === '/api/fair' && method === 'GET') {
    return json(await bank(env).fairState(uid));
  }
  if (path === '/api/fair/rotate' && method === 'POST') {
    const b = await req.json<{ clientSeed?: string }>().catch(() => ({}) as { clientSeed?: string });
    const r = await bank(env).rotateSeed(uid, b.clientSeed);
    return r.ok ? json(r.value) : fail(r.code, 409, r.message);
  }
  if (path === '/api/rounds' && method === 'GET') {
    return json({ rounds: await bank(env).rounds(uid) });
  }
  if (path === '/api/roulette/spin' && method === 'POST') {
    const b = await req.json<{ bets?: RouletteBet[] }>().catch(() => ({}) as { bets?: RouletteBet[] });
    const r = await bank(env).spinRoulette(uid, b.bets ?? []);
    return r.ok ? json(r.value) : fail(r.code, r.code === 'no_funds' ? 402 : 409, r.message);
  }
  if (path === '/api/poker' && method === 'GET') {
    return json(await bank(env).pokerActive(uid));
  }
  if (path === '/api/poker/deal' && method === 'POST') {
    const b = await req.json<{ bet?: number }>().catch(() => ({}) as { bet?: number });
    const r = await bank(env).pokerDeal(uid, Number(b.bet));
    return r.ok ? json(r.value) : fail(r.code, r.code === 'no_funds' ? 402 : 409, r.message);
  }
  if (path === '/api/poker/draw' && method === 'POST') {
    const b = await req
      .json<{ handId?: string; hold?: boolean[] }>()
      .catch(() => ({}) as { handId?: string; hold?: boolean[] });
    const r = await bank(env).pokerDraw(uid, String(b.handId ?? ''), b.hold ?? []);
    return r.ok ? json(r.value) : fail(r.code, 409, r.message);
  }

  if ((path === '/api/live/roulette/bet' || path === '/api/live/honeypot/bet') && method === 'POST') {
    const b = await req.json<{ color?: string; amount?: number }>().catch(() => ({}) as { color?: string; amount?: number });
    const me = await bank(env).me(uid);
    if (!me) return fail('unauthorized', 401);
    const player = { uid, name: me.user.firstName, photo: me.user.photoUrl };
    const r = path.includes('roulette')
      ? await roulette(env).bet(player, String(b.color) as LiveColor, Number(b.amount))
      : await honeypot(env).bet(player, Number(b.amount));
    return r.ok ? json({ balance: r.balance }) : fail(r.code, r.code === 'no_funds' ? 402 : 409, r.message);
  }

  if (path === '/api/live/crash/bet' && method === 'POST') {
    const b = await req.json<{ amount?: number; auto?: number | null }>().catch(() => ({}) as { amount?: number; auto?: number | null });
    const me = await bank(env).me(uid);
    if (!me) return fail('unauthorized', 401);
    const auto = b.auto === null || b.auto === undefined ? null : Math.round(Number(b.auto));
    const r = await crash(env).bet({ uid, name: me.user.firstName, photo: me.user.photoUrl }, Number(b.amount), auto);
    return r.ok ? json({ balance: r.balance }) : fail(r.code, r.code === 'no_funds' ? 402 : 409, r.message);
  }
  if (path === '/api/live/chart/bet' && method === 'POST') {
    const b = await req.json<{ col?: number; row?: number; amount?: number }>().catch(() => ({}) as { col?: number; row?: number; amount?: number });
    const me = await bank(env).me(uid);
    if (!me) return fail('unauthorized', 401);
    const r = await chart(env).bet({ uid, name: me.user.firstName, photo: null }, Number(b.col), Number(b.row), Number(b.amount));
    return r.ok ? json({ balance: r.balance, bet: r.bet }) : fail(r.code, r.code === 'no_funds' ? 402 : 409, r.message);
  }
  if (path === '/api/live/crash/cashout' && method === 'POST') {
    const r = await crash(env).cashout(uid);
    return r.ok ? json({ balance: r.balance, at: r.at }) : fail(r.code, 409, r.message);
  }

  // --- Cases ---
  if (path === '/api/cases' && method === 'GET') {
    return json(await bank(env).listCases(uid));
  }
  if (path === '/api/cases' && method === 'POST') {
    const b = await req.json<{ name?: string; items?: CaseItemDef[] }>().catch(() => ({}) as { name?: string; items?: CaseItemDef[] });
    const r = await bank(env).createCase(uid, String(b.name ?? ''), b.items ?? []);
    return r.ok ? json(r.value) : fail(r.code, 409, r.message);
  }
  const caseRoute = path.match(/^\/api\/cases\/([A-Za-z0-9_-]{4,32})(\/open|\/hide)?$/);
  if (caseRoute) {
    const [, id, action] = caseRoute;
    if (!action && method === 'GET') {
      const c = await bank(env).getCase(id);
      return c ? json(c) : fail('not_found', 404);
    }
    if (action === '/open' && method === 'POST') {
      const b = await req.json<{ key?: string; count?: number }>().catch(() => ({}) as { key?: string; count?: number });
      const key = String(b.key ?? '');
      if (!/^[A-Za-z0-9_-]{8,60}$/.test(key)) return fail('bad_key', 400);
      if (b.count !== undefined) {
        const count = Number(b.count);
        if (!Number.isInteger(count) || count < 1 || count > CASE_OPEN_MAX) return fail('bad_count', 400);
        const m = await bank(env).openCases(uid, id, key, count);
        return m.ok ? json(m.value) : fail(m.code, m.code === 'no_funds' ? 402 : 409, m.message);
      }
      const r = await bank(env).openCase(uid, id, key);
      return r.ok ? json(r.value) : fail(r.code, r.code === 'no_funds' ? 402 : 409, r.message);
    }
    if (action === '/hide' && method === 'POST') {
      return (await bank(env).hideCase(uid, id)) ? json({ ok: true }) : fail('forbidden', 403);
    }
  }

  // --- Mines and Plinko ---
  if (path === '/api/mines' && method === 'GET') {
    return json(await bank(env).minesActive(uid));
  }
  if (path.startsWith('/api/mines/') && method === 'POST') {
    const b = await req
      .json<{ bet?: number; mines?: number; gameId?: string; tile?: number }>()
      .catch(() => ({}) as { bet?: number; mines?: number; gameId?: string; tile?: number });
    const action = path.slice('/api/mines/'.length);
    const r =
      action === 'start'
        ? await bank(env).minesStart(uid, Number(b.bet), Number(b.mines))
        : action === 'reveal'
          ? await bank(env).minesReveal(uid, String(b.gameId ?? ''), Number(b.tile))
          : action === 'cashout'
            ? await bank(env).minesCashout(uid, String(b.gameId ?? ''))
            : null;
    if (!r) return fail('not_found', 404);
    return r.ok ? json(r.value) : fail(r.code, r.code === 'no_funds' ? 402 : 409, r.message);
  }
  if (path === '/api/slots/spin' && method === 'POST') {
    const b = await req.json<{ bet?: number }>().catch(() => ({}) as { bet?: number });
    const r = await bank(env).slotsSpin(uid, Number(b.bet));
    return r.ok ? json(r.value) : fail(r.code, r.code === 'no_funds' ? 402 : 409, r.message);
  }
  if (path === '/api/plinko/drop' && method === 'POST') {
    const b = await req.json<{ bet?: number; risk?: string }>().catch(() => ({}) as { bet?: number; risk?: string });
    const r = await bank(env).plinkoDrop(uid, Number(b.bet), String(b.risk) as PlinkoRisk);
    return r.ok ? json(r.value) : fail(r.code, r.code === 'no_funds' ? 402 : 409, r.message);
  }

  // --- Top-ups ---
  if (path === '/api/topup/options' && method === 'GET') {
    return json(await topupOptions(env));
  }
  if (path === '/api/topup/stars' && method === 'POST') {
    const b = await req.json<{ packId?: string }>().catch(() => ({}) as { packId?: string });
    const link = await starsInvoice(env, uid, String(b.packId ?? ''));
    return link ? json({ link }) : fail('bad_pack', 400);
  }
  if (path === '/api/topup/gram' && method === 'POST') {
    const t = await startGramTopup(env, uid);
    return t ? json(t) : fail('unavailable', 503, 'Пополнение GRAM временно недоступно.');
  }
  if (path.startsWith('/api/topup/gram/') && method === 'GET') {
    const id = path.slice('/api/topup/gram/'.length);
    ctx.waitUntil(scanGramTopups(env).catch((e) => console.error('scan', e)));
    const s = await bank(env).topupStatus(uid, id);
    if (!s) return fail('not_found', 404);
    const me = await bank(env).me(uid);
    return json({ ...s, balance: me?.balance ?? 0 });
  }

  if (path === '/api/orders' && method === 'GET') {
    return json({ orders: await bank(env).orders(uid) });
  }

  if ((path === '/api/market/buy' || path === '/api/market/lucky') && method === 'POST') {
    const body = await req
      .json<{ collectionId?: string; stake?: number; key?: string }>()
      .catch(() => ({}) as { collectionId?: string; stake?: number; key?: string });
    const key = String(body.key ?? '');
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(key)) return fail('bad_key', 400);
    if (typeof body.collectionId !== 'string') return fail('bad_item', 400);
    const r =
      path === '/api/market/buy'
        ? await bank(env).placeBuy(uid, body.collectionId, key)
        : await bank(env).placeLucky(uid, body.collectionId, Number(body.stake), key);
    if (!r.ok) return fail(r.code, r.code === 'no_funds' ? 402 : 409, r.message);
    return json(r.value);
  }

  if (path === '/api/pile/throw' && method === 'POST') {
    const b = await req.json<{ collectionId?: string; key?: string }>().catch(() => ({}) as { collectionId?: string; key?: string });
    const key = String(b.key ?? '');
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(key)) return fail('bad_key', 400);
    if (typeof b.collectionId !== 'string') return fail('bad_item', 400);
    const r = await bank(env).pileThrow(uid, b.collectionId, key);
    return r.ok ? json(r.value) : fail(r.code, r.code === 'no_funds' ? 402 : 409, r.message);
  }
  if (path === '/api/pile/claim' && method === 'POST') {
    const r = await bank(env).pileClaim(uid);
    return r.ok ? json(r.value) : fail(r.code, 409, r.message);
  }
  if (path === '/api/market/stock' && method === 'POST') {
    const b = await req.json<{ stockId?: string; key?: string }>().catch(() => ({}) as { stockId?: string; key?: string });
    const key = String(b.key ?? '');
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(key)) return fail('bad_key', 400);
    if (typeof b.stockId !== 'string') return fail('bad_item', 400);
    const r = await bank(env).stockBuy(uid, b.stockId, key);
    return r.ok ? json(r.value) : fail(r.code, r.code === 'no_funds' ? 402 : 409, r.message);
  }

  // --- Daily streak and friends ---
  if (path === '/api/rewards' && method === 'GET') {
    // Through the bot's /start: works without a registered Main Mini App, and the
    // bot remembers the inviter before the friend first opens the app.
    const link = `https://t.me/${env.BOT_USERNAME}?start=ref_${uid}`;
    const [daily, ref, free] = await Promise.all([bank(env).dailyStatus(uid), bank(env).refStatus(uid, link), bank(env).freeStatus(uid)]);
    return json({ daily, ref, free });
  }
  if (path === '/api/free' && method === 'GET') {
    return json(await bank(env).freeCase(uid));
  }
  if (path === '/api/free/open' && method === 'POST') {
    const body = await req.json<{ key?: string }>().catch(() => ({}) as { key?: string });
    if (typeof body.key !== 'string' || !/^[A-Za-z0-9_-]{8,60}$/.test(body.key)) return fail('bad_key', 400);
    const r = await bank(env).openFree(uid, body.key);
    return r.ok ? json(r.value) : fail(r.code, 409, r.message);
  }
  if (path === '/api/daily/claim' && method === 'POST') {
    const r = await bank(env).dailyClaim(uid);
    return r.ok ? json(r.value) : fail(r.code, 409, r.message);
  }
  if (path === '/api/ref/claim' && method === 'POST') {
    const r = await bank(env).refClaim(uid);
    return r.ok ? json(r.value) : fail(r.code, 409, r.message);
  }

  // Same fallback for tasks: the app reports AdsGram's "reward" event.
  if (path === '/api/tasks/claim' && method === 'POST') {
    if (env.ADS_CLIENT_CLAIM !== '1') return fail('disabled', 403);
    const t = taskLimits(env);
    return json(await bank(env).taskReward(uid, t.tickets, t.cap));
  }

  // Fallback while AdsGram's server-side reward URL is not enabled for the platform.
  if (path === '/api/ads/claim' && method === 'POST') {
    if (env.ADS_CLIENT_CLAIM !== '1') return fail('disabled', 403);
    return json(await bank(env).adReward(uid, adLimits(env)));
  }

  return fail('not_found', 404);
}

export default {
  async fetch(req, env, ctx): Promise<Response> {
    const cors = corsHeaders(env, req);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    let res: Response;
    try {
      res = await route(req, env, ctx);
    } catch (e) {
      console.error('unhandled', e);
      res = fail('internal', 500);
    }
    // A WebSocket upgrade (101) has immutable headers, and CORS does not apply to sockets anyway.
    if (res.status !== 101) for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
    return res;
  },

  async scheduled(_event, env, ctx) {
    ctx.waitUntil(syncMarket(env).catch((e) => console.error('market sync', e)));
    ctx.waitUntil(scanGramTopups(env, true).catch((e) => console.error('gram scan', e)));
    ctx.waitUntil(
      bank(env)
        .ensureAlarm()
        .then((set) => set && console.log('order alarm restored'))
        .catch((e) => console.error('ensureAlarm', e)),
    );
  },
} satisfies ExportedHandler<Env>;
