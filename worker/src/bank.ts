// The single source of truth: users, balances, the ledger and ad limits.
// A Durable Object runs one request at a time, and transactionSync makes each
// balance change and its ledger row atomic, so balances cannot double-spend.

import { DurableObject } from 'cloudflare:workers';
import type {
  ApiOrder,
  ApiUser,
  LedgerEntry,
  LedgerKind,
  LuckyResponse,
  MarketResponse,
  OrderStatus,
  CaseCard,
  CaseDrop,
  CaseItemView,
  MarketItem,
  CaseOpenManyResponse, CaseOpenResponse,
  CasesResponse,
  MinesView,
  PlinkoResponse,
  SlotsResponse,
  PokerHandView,
  PokerResponse,
  RoundProof,
  RouletteSpinResponse,
} from '@lootgifts/shared/api';
import type { FairRotation, FairState } from '@lootgifts/shared/fair';
import { roundRandom, sha256Hex, shuffled, toHex } from '@lootgifts/shared/fair';
import { drawHand, evaluate, HAND_NAMES, PAYTABLE, type HandRank } from '@lootgifts/shared/poker';
import { colorOf, roulettePayout, validBet, type RouletteBet } from '@lootgifts/shared/roulette';
import {
  MINES_TILES,
  minesMultiplier,
  minesPayout,
  PLINKO_ROWS,
  PLINKO_TABLES,
  plinkoPayout,
  type PlinkoRisk,
} from '@lootgifts/shared/modes';
import { SLOT_REELS, slotMultiplier, slotPayout, slotWins } from '@lootgifts/shared/slots';
import { LUCKY_DEFAULTS, luckyQuote, ROLL_SPACE } from '@lootgifts/shared/luckyBuy';
import {
  authorShare,
  casePrice,
  CASE_RTP_OURS_BPS,
  CASE_RTP_USER_BPS,
  pickItem,
  PPM,
  validateCase,
  type CaseItemDef,
} from '@lootgifts/shared/cases';
import { toMicros } from '@lootgifts/shared/pricing';
import {
  DAILY_NEEDS_ADS,
  dailyReward,
  parseRef,
  REF_ACTIVATE_ADS,
  refShareMilli,
  refTier,
  type DailyStatus,
  type RefStatus,
} from '@lootgifts/shared/rewards';
import {
  FREE_CASE_ID,
  FREE_CASE_NAME,
  FREE_DAILY_ADS,
  FREE_REF_FRIEND_OPENS,
  FREE_REF_INVITER_OPENS,
  FREE_TICKET_PRIZES,
  FREE_WELCOME_OPENS,
  freeGiftChance,
  freeTicketChances,
  type FreeCaseResponse,
  type FreeCaseStatus,
  type FreeOpenResponse,
} from '@lootgifts/shared/freecase';
import { maxGramMicros, microsToDecimal, SNAPSHOT_KEY, toItem, type Snapshot } from './catalog';
import type { Env } from './env';
import type { TelegramUser } from './crypto';
import { randomId } from './crypto';
import { portals, PortalsError, PORTALS_GAP_MS, sleep } from './portals';
import { notify } from './telegram';
import { PileBook, PILE_SCHEMA, type Settled } from './pile';
import { ownGiftValue, type PileState, type StockItem } from '@lootgifts/shared/pile';
import { priceInTickets } from '@lootgifts/shared/pricing';

export class OrderError extends Error {
  constructor(
    public code: 'not_found' | 'out_of_stock' | 'daily_limit' | 'no_funds' | 'bad_stake' | 'no_user' | 'claimed' | 'empty' | 'locked',
    message: string,
  ) {
    super(message);
  }
}

type Placed<T> = { ok: true; value: T } | { ok: false; code: OrderError['code']; message: string };

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id         INTEGER PRIMARY KEY,
  first_name TEXT    NOT NULL,
  username   TEXT,
  photo_url  TEXT,
  balance    INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
  created_at INTEGER NOT NULL,
  seen_at    INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ledger (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL,
  delta         INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  kind          TEXT    NOT NULL,
  ref           TEXT,
  note          TEXT,
  ts            INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ledger_ref  ON ledger(kind, ref) WHERE ref IS NOT NULL;
CREATE INDEX        IF NOT EXISTS ledger_user ON ledger(user_id, id);
CREATE TABLE IF NOT EXISTS ads (
  user_id    INTEGER PRIMARY KEY,
  day        TEXT    NOT NULL,
  views      INTEGER NOT NULL DEFAULT 0,
  last_at    INTEGER NOT NULL DEFAULT 0,
  pending    TEXT,
  pending_at INTEGER
);
CREATE TABLE IF NOT EXISTS kv (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
  id            TEXT    PRIMARY KEY,
  user_id       INTEGER NOT NULL,
  kind          TEXT    NOT NULL,           -- buy | lucky
  key           TEXT    NOT NULL,           -- client idempotency key
  collection_id TEXT    NOT NULL,
  slug          TEXT    NOT NULL,
  name          TEXT    NOT NULL,
  price_tickets INTEGER NOT NULL,           -- tickets charged for this order
  max_gram      INTEGER NOT NULL,           -- micro-GRAM we may pay for the gift
  fee_gram      INTEGER NOT NULL,           -- micro-GRAM Portals charges to send it
  paid_gram     INTEGER,
  nft_id        TEXT,
  gift_number   INTEGER,
  withdrawal_id INTEGER,
  attempts      INTEGER NOT NULL DEFAULT 0,
  status        TEXT    NOT NULL,
  note          TEXT,
  next_at       INTEGER NOT NULL,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  UNIQUE (user_id, key)
);
CREATE INDEX IF NOT EXISTS orders_user   ON orders(user_id, created_at);
CREATE INDEX IF NOT EXISTS orders_active ON orders(status, next_at);
CREATE TABLE IF NOT EXISTS lucky (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL,
  key           TEXT    NOT NULL,
  collection_id TEXT    NOT NULL,
  price_tickets INTEGER NOT NULL,
  stake         INTEGER NOT NULL,
  chance_roll   INTEGER NOT NULL,
  roll          INTEGER NOT NULL,
  won           INTEGER NOT NULL,
  order_id      TEXT,
  ts            INTEGER NOT NULL,
  UNIQUE (user_id, key)
);
`;

const REWARDS_SCHEMA = `
CREATE TABLE IF NOT EXISTS daily (
  user_id  INTEGER PRIMARY KEY,
  last_day TEXT    NOT NULL,           -- UTC day of the last claim
  streak   INTEGER NOT NULL            -- streak day that claim paid for
);
CREATE TABLE IF NOT EXISTS referrals (
  user_id      INTEGER PRIMARY KEY,    -- the friend
  inviter_id   INTEGER NOT NULL,
  joined_at    INTEGER NOT NULL,
  ads          INTEGER NOT NULL DEFAULT 0,
  activated_at INTEGER,
  earned_milli INTEGER NOT NULL DEFAULT 0  -- earned for the inviter, thousandths of a ticket
);
CREATE INDEX IF NOT EXISTS referrals_inviter ON referrals(inviter_id, activated_at);
CREATE TABLE IF NOT EXISTS ref_wallet (
  user_id       INTEGER PRIMARY KEY,
  pending_milli INTEGER NOT NULL DEFAULT 0,
  paid          INTEGER NOT NULL DEFAULT 0,
  claims        INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS free_case (
  user_id  INTEGER PRIMARY KEY,
  keys     INTEGER NOT NULL DEFAULT 0,  -- openings in hand (welcome, friends)
  last_day TEXT,                        -- UTC day the daily opening was last used
  opened   INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS free_opens (
  user_id     INTEGER NOT NULL,
  key         TEXT    NOT NULL,
  idx         INTEGER NOT NULL,
  item        TEXT    NOT NULL,         -- the prize as it was shown (JSON)
  roll        INTEGER NOT NULL,
  order_id    TEXT,
  nonce       INTEGER NOT NULL,
  client_seed TEXT    NOT NULL,
  seed_hash   TEXT    NOT NULL,
  ts          INTEGER NOT NULL,
  PRIMARY KEY (user_id, key)
);
`;

const GAMES_SCHEMA = `
CREATE TABLE IF NOT EXISTS fair (
  user_id     INTEGER PRIMARY KEY,
  server_seed TEXT    NOT NULL,
  seed_hash   TEXT    NOT NULL,
  client_seed TEXT    NOT NULL,
  nonce       INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS rounds (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL,
  game        TEXT    NOT NULL,
  nonce       INTEGER NOT NULL,
  client_seed TEXT    NOT NULL,
  seed_hash   TEXT    NOT NULL,
  bet         INTEGER NOT NULL,
  payout      INTEGER NOT NULL,
  result      TEXT    NOT NULL,
  ts          INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS rounds_user ON rounds(user_id, id);
CREATE TABLE IF NOT EXISTS poker_hands (
  id          TEXT    PRIMARY KEY,
  user_id     INTEGER NOT NULL,
  bet         INTEGER NOT NULL,
  deck        TEXT    NOT NULL,           -- JSON: 10 cards, 5 dealt + 5 spare
  nonce       INTEGER NOT NULL,
  client_seed TEXT    NOT NULL,
  seed_hash   TEXT    NOT NULL,
  final       TEXT,                       -- JSON: 5 cards after the draw
  rank        TEXT,
  payout      INTEGER,
  ts          INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS poker_open ON poker_hands(user_id, final);
CREATE TABLE IF NOT EXISTS topups (
  id          TEXT    PRIMARY KEY,        -- Portals deposit id, put in the transfer comment
  user_id     INTEGER NOT NULL,
  method      TEXT    NOT NULL,           -- gram
  status      TEXT    NOT NULL,           -- pending | credited | expired
  amount      INTEGER,                    -- received, nano-GRAM
  tickets     INTEGER,
  tx_hash     TEXT    UNIQUE,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS topups_pending ON topups(status, created_at);
CREATE TABLE IF NOT EXISTS mines_games (
  id          TEXT    PRIMARY KEY,
  user_id     INTEGER NOT NULL,
  bet         INTEGER NOT NULL,
  mines       INTEGER NOT NULL,
  layout      TEXT    NOT NULL,           -- JSON: tiles that hide mines
  revealed    TEXT    NOT NULL,           -- JSON: safe tiles opened so far
  status      TEXT    NOT NULL,           -- active | lost | cashed
  payout      INTEGER,
  nonce       INTEGER NOT NULL,
  client_seed TEXT    NOT NULL,
  seed_hash   TEXT    NOT NULL,
  ts          INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS mines_open ON mines_games(user_id, status);
CREATE TABLE IF NOT EXISTS cases (
  id          TEXT    PRIMARY KEY,
  author_id   INTEGER,                    -- null: the house's own case
  name        TEXT    NOT NULL,
  items       TEXT    NOT NULL,           -- JSON CaseItemDef[]
  opens       INTEGER NOT NULL DEFAULT 0,
  status      TEXT    NOT NULL DEFAULT 'active',
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS cases_list ON cases(status, opens);
CREATE TABLE IF NOT EXISTS case_opens (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL,
  key         TEXT    NOT NULL,
  case_id     TEXT    NOT NULL,
  item        INTEGER NOT NULL,
  roll        INTEGER NOT NULL,
  price       INTEGER NOT NULL,
  order_id    TEXT,
  nonce       INTEGER NOT NULL,
  client_seed TEXT    NOT NULL,
  seed_hash   TEXT    NOT NULL,
  ts          INTEGER NOT NULL,
  UNIQUE (user_id, key)
);
`;

const ACTIVE = `('queued','bought','sending')`;
/** Orders the alarm works on: everything but gifts the userbot delivers itself. */
const DRIVEN = `status IN ('queued','bought','sending') AND source = 'portals'`;

type Row = Record<string, SqlStorageValue>;

export class InsufficientFunds extends Error {}

export interface ApplyResult {
  applied: boolean;
  balance: number;
}

export interface AdStartResult {
  ok: boolean;
  reason?: 'cap' | 'cooldown' | 'no_user';
  nonce?: string;
  viewsToday: number;
  retryAfterSec?: number;
}

export interface AdRewardResult {
  credited: boolean;
  reason?: 'no_session' | 'too_fast' | 'expired' | 'cap' | 'no_user';
  balance: number;
}

export interface AdLimits {
  tickets: number;
  dailyCap: number;
  cooldownSec: number;
  /** A reward that arrives sooner than this after ad start is rejected. */
  minWatchSec: number;
  /** A started ad expires after this many seconds. */
  sessionTtlSec: number;
}

function utcDay(nowSec: number): string {
  return new Date(nowSec * 1000).toISOString().slice(0, 10);
}

function toUser(r: Row): ApiUser {
  return {
    id: Number(r.id),
    firstName: String(r.first_name),
    username: (r.username as string | null) ?? null,
    photoUrl: (r.photo_url as string | null) ?? null,
  };
}

export class Bank extends DurableObject<Env> {
  private sql: SqlStorage;
  private pile: PileBook;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(SCHEMA);
    this.sql.exec(GAMES_SCHEMA);
    this.sql.exec(REWARDS_SCHEMA);
    this.sql.exec(PILE_SCHEMA);
    // v2: whether the bot may message the user (they pressed Start or allowed it in the app).
    const cols = this.sql.exec(`SELECT name FROM pragma_table_info('users')`).toArray().map((r) => r.name);
    if (!cols.includes('write_ok')) this.sql.exec('ALTER TABLE users ADD COLUMN write_ok INTEGER NOT NULL DEFAULT 0');
    // v3: orders that deliver a gift the house already holds (the pile's stock).
    const ocols = this.sql.exec(`SELECT name FROM pragma_table_info('orders')`).toArray().map((r) => r.name);
    if (!ocols.includes('source')) this.sql.exec(`ALTER TABLE orders ADD COLUMN source TEXT NOT NULL DEFAULT 'portals'`);
    if (!ocols.includes('stock_id')) this.sql.exec('ALTER TABLE orders ADD COLUMN stock_id TEXT');
    this.pile = new PileBook({
      sql: this.sql,
      tx: (fn) => this.ctx.storage.transactionSync(fn),
      apply: (userId, delta, kind, ref, note, nowSec) => this.applyInTx(userId, delta, kind, ref, note, nowSec),
      inviter: (userId) => {
        const r = this.sql.exec('SELECT inviter_id FROM referrals WHERE user_id = ?', userId).toArray()[0];
        const id = r ? Number(r.inviter_id) : null;
        return id !== null && this.userRow(id) ? id : null;
      },
      refCredit: (inviter, friend, milli) => {
        this.sql.exec('UPDATE referrals SET earned_milli = earned_milli + ? WHERE user_id = ?', milli, friend);
        this.sql.exec(
          'INSERT INTO ref_wallet (user_id, pending_milli) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET pending_milli = pending_milli + excluded.pending_milli',
          inviter,
          milli,
        );
      },
      getKv: (k) => this.getKv(k),
    });
  }

  setWriteOk(userId: number, ok = true): void {
    this.sql.exec('UPDATE users SET write_ok = ? WHERE id = ? AND write_ok != ?', ok ? 1 : 0, userId, ok ? 1 : 0);
  }

  writeOk(userId: number): boolean {
    return Boolean(this.userRow(userId)?.write_ok);
  }

  private userRow(id: number): Row | undefined {
    return this.sql.exec('SELECT * FROM users WHERE id = ?', id).toArray()[0];
  }

  /**
   * Adds `delta` to a balance and writes the ledger row in one transaction.
   * A repeated (kind, ref) is a no-op, which makes webhooks and retries safe.
   * Throws InsufficientFunds when the balance would go below zero.
   */
  private apply(
    userId: number,
    delta: number,
    kind: LedgerKind,
    ref: string | null,
    note: string | null,
    nowSec: number,
  ): ApplyResult {
    return this.ctx.storage.transactionSync(() =>
      this.applyInTx(userId, delta, kind, ref, note, nowSec),
    );
  }

  /** Body of apply(); call only inside transactionSync. */
  private applyInTx(
    userId: number,
    delta: number,
    kind: LedgerKind,
    ref: string | null,
    note: string | null,
    nowSec: number,
  ): ApplyResult {
    {
      const user = this.userRow(userId);
      if (!user) throw new Error(`unknown user ${userId}`);
      const balance = Number(user.balance);
      if (ref !== null) {
        const dup = this.sql
          .exec('SELECT 1 FROM ledger WHERE kind = ? AND ref = ?', kind, ref)
          .toArray();
        if (dup.length) return { applied: false, balance };
      }
      const next = balance + delta;
      if (next < 0) throw new InsufficientFunds();
      this.sql.exec('UPDATE users SET balance = ? WHERE id = ?', next, userId);
      this.sql.exec(
        `INSERT INTO ledger (user_id, delta, balance_after, kind, ref, note, ts)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        userId,
        delta,
        next,
        kind,
        ref,
        note,
        nowSec,
      );
      return { applied: true, balance: next };
    }
  }

  /** Creates or refreshes a user from verified initData; new users get the welcome bonus. */
  login(
    tg: TelegramUser,
    welcomeTickets: number,
    ref: number | null = null,
    nowSec = Math.floor(Date.now() / 1000),
  ): { user: ApiUser; balance: number; isNew: boolean } {
    const existing = this.userRow(tg.id);
    const firstName = (tg.first_name || 'Игрок').slice(0, 64);
    const username = tg.username?.slice(0, 64) ?? null;
    const photo = tg.photo_url?.slice(0, 512) ?? null;
    if (existing) {
      // Only write when something changed or the last visit is over an hour old,
      // to stay well inside the free daily write quota.
      const changed =
        existing.first_name !== firstName ||
        (existing.username ?? null) !== username ||
        (existing.photo_url ?? null) !== photo;
      if (changed || nowSec - Number(existing.seen_at) > 3600) {
        this.sql.exec(
          'UPDATE users SET first_name = ?, username = ?, photo_url = ?, seen_at = ? WHERE id = ?',
          firstName,
          username,
          photo,
          nowSec,
          tg.id,
        );
      }
      const row = this.userRow(tg.id)!;
      return { user: toUser(row), balance: Number(row.balance), isNew: false };
    }
    const balance = this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        `INSERT INTO users (id, first_name, username, photo_url, balance, created_at, seen_at)
         VALUES (?, ?, ?, ?, 0, ?, ?)`,
        tg.id,
        firstName,
        username,
        photo,
        nowSec,
        nowSec,
      );
      // Who invited them: the signed start_param, or what the bot heard in /start ref_….
      const inviter = ref ?? parseRef(this.getKv(`pref:${tg.id}`));
      if (inviter && inviter !== tg.id && this.userRow(inviter)) {
        this.sql.exec('INSERT OR IGNORE INTO referrals (user_id, inviter_id, joined_at) VALUES (?, ?, ?)', tg.id, inviter, nowSec);
      }
      this.sql.exec('DELETE FROM kv WHERE k = ?', `pref:${tg.id}`);
      this.grantFree(tg.id, FREE_WELCOME_OPENS);
      if (welcomeTickets <= 0) return 0;
      return this.applyInTx(tg.id, welcomeTickets, 'welcome', String(tg.id), 'Приветственный бонус', nowSec)
        .balance;
    });
    return { user: toUser(this.userRow(tg.id)!), balance, isNew: true };
  }

  me(userId: number): { user: ApiUser; balance: number } | null {
    const row = this.userRow(userId);
    return row ? { user: toUser(row), balance: Number(row.balance) } : null;
  }

  ledger(userId: number, limit = 50): LedgerEntry[] {
    return this.sql
      .exec(
        `SELECT id, delta, balance_after, kind, note, ts FROM ledger
         WHERE user_id = ? ORDER BY id DESC LIMIT ?`,
        userId,
        Math.min(Math.max(limit, 1), 200),
      )
      .toArray()
      .map((r) => ({
        id: Number(r.id),
        delta: Number(r.delta),
        balanceAfter: Number(r.balance_after),
        kind: r.kind as LedgerKind,
        note: (r.note as string | null) ?? null,
        ts: Number(r.ts),
      }));
  }

  private adRow(userId: number, nowSec: number) {
    const day = utcDay(nowSec);
    const r = this.sql.exec('SELECT * FROM ads WHERE user_id = ?', userId).toArray()[0];
    if (!r) return { day, views: 0, lastAt: 0, pending: null as string | null, pendingAt: 0, exists: false };
    const sameDay = r.day === day;
    return {
      day,
      views: sameDay ? Number(r.views) : 0,
      lastAt: Number(r.last_at),
      pending: (r.pending as string | null) ?? null,
      pendingAt: Number(r.pending_at ?? 0),
      exists: true,
    };
  }

  /** Registers that the user is about to watch a rewarded ad. */
  adStart(userId: number, limits: AdLimits, nowSec = Math.floor(Date.now() / 1000)): AdStartResult {
    if (!this.userRow(userId)) return { ok: false, reason: 'no_user', viewsToday: 0 };
    const a = this.adRow(userId, nowSec);
    if (a.views >= limits.dailyCap) return { ok: false, reason: 'cap', viewsToday: a.views };
    const wait = a.lastAt + limits.cooldownSec - nowSec;
    if (wait > 0) {
      return { ok: false, reason: 'cooldown', viewsToday: a.views, retryAfterSec: wait };
    }
    const nonce = randomId(9);
    this.sql.exec(
      `INSERT INTO ads (user_id, day, views, last_at, pending, pending_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         day = excluded.day, views = excluded.views, pending = excluded.pending, pending_at = excluded.pending_at`,
      userId,
      a.day,
      a.views,
      a.lastAt,
      nonce,
      nowSec,
    );
    return { ok: true, nonce, viewsToday: a.views };
  }

  /** Credits a finished ad. Needs a fresh adStart, so each start pays at most once. */
  /**
   * Credits a finished ad. From the app (`trusted` false) it needs a fresh
   * adStart, so each start pays at most once. From AdsGram's own server
   * (`trusted`, only when the app may not claim) every callback is one real
   * view: it pays without a session, so a callback that comes after the next
   * ad has started is not lost.
   */
  adReward(userId: number, limits: AdLimits, nowSec = Math.floor(Date.now() / 1000), trusted = false): AdRewardResult {
    const user = this.userRow(userId);
    if (!user) return { credited: false, reason: 'no_user', balance: 0 };
    const balance = Number(user.balance);
    const a = this.adRow(userId, nowSec);
    if (!trusted) {
      if (!a.pending) return { credited: false, reason: 'no_session', balance };
      const age = nowSec - a.pendingAt;
      if (age > limits.sessionTtlSec) {
        this.sql.exec('UPDATE ads SET pending = NULL, pending_at = NULL WHERE user_id = ?', userId);
        return { credited: false, reason: 'expired', balance };
      }
      if (age < limits.minWatchSec) return { credited: false, reason: 'too_fast', balance };
    }
    if (a.views >= limits.dailyCap) return { credited: false, reason: 'cap', balance };

    const nonce = a.pending ?? `cb${nowSec}-${randomId(6)}`;
    return this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        `INSERT INTO ads (user_id, day, views, last_at, pending, pending_at) VALUES (?, ?, ?, ?, NULL, NULL)
         ON CONFLICT(user_id) DO UPDATE SET day = excluded.day, views = excluded.views, last_at = excluded.last_at, pending = NULL, pending_at = NULL`,
        userId,
        a.day,
        a.views + 1,
        nowSec,
      );
      const r = this.applyInTx(userId, limits.tickets, 'ad', `${userId}:${nonce}`, 'Просмотр рекламы', nowSec);
      if (r.applied) this.refEarn(userId, limits.tickets, true, nowSec);
      return { credited: r.applied, balance: this.me(userId)?.balance ?? r.balance };
    });
  }

  // --- AdsGram tasks (subscribe to a channel, open a mini app) ---------------

  /** Tasks rewarded today (UTC). */
  tasksToday(userId: number, nowSec = Math.floor(Date.now() / 1000)): number {
    const dayStart = nowSec - (nowSec % 86_400);
    return Number(
      this.sql.exec("SELECT COUNT(*) AS n FROM ledger WHERE user_id = ? AND kind = 'task' AND ts >= ?", userId, dayStart).one().n,
    );
  }

  /** Pays one completed task, up to `cap` a day. */
  taskReward(userId: number, tickets: number, cap: number, nowSec = Math.floor(Date.now() / 1000)) {
    const user = this.userRow(userId);
    if (!user) return { credited: false, reason: 'no_user', balance: 0, today: 0 };
    const today = this.tasksToday(userId, nowSec);
    if (today >= cap) return { credited: false, reason: 'cap', balance: Number(user.balance), today };
    const r = this.ctx.storage.transactionSync(() => {
      const a = this.applyInTx(userId, tickets, 'task', `${userId}:${utcDay(nowSec)}:${today}`, 'Задание партнёра', nowSec);
      if (a.applied) this.refEarn(userId, tickets, false, nowSec);
      return a;
    });
    return { credited: r.applied, reason: r.applied ? undefined : 'duplicate', balance: this.me(userId)?.balance ?? r.balance, today: today + (r.applied ? 1 : 0) };
  }

  // --- Daily streak --------------------------------------------------------

  dailyStatus(userId: number, nowSec = Math.floor(Date.now() / 1000)): DailyStatus {
    const today = utcDay(nowSec);
    const r = this.sql.exec('SELECT * FROM daily WHERE user_id = ?', userId).toArray()[0];
    const claimedToday = r?.last_day === today;
    const continues = claimedToday || r?.last_day === utcDay(nowSec - 86_400);
    const day = r && continues ? Number(r.streak) + 1 : 1;
    const adsToday = this.adRow(userId, nowSec).views;
    return {
      day,
      claimedToday,
      unlocked: adsToday >= DAILY_NEEDS_ADS,
      adsToday,
      next: dailyReward(day),
      resetsIn: 86_400 - (nowSec % 86_400),
    };
  }

  dailyClaim(userId: number, nowSec = Math.floor(Date.now() / 1000)): Placed<{ balance: number; reward: number; daily: DailyStatus }> {
    if (!this.userRow(userId)) return { ok: false, code: 'no_user', message: 'Войдите заново.' };
    const st = this.dailyStatus(userId, nowSec);
    if (st.claimedToday) return { ok: false, code: 'claimed', message: 'Сегодняшний бонус уже получен. Возвращайтесь завтра.' };
    // Each day's bonus is backed by at least one paid ad view.
    if (!st.unlocked) return { ok: false, code: 'locked', message: 'Посмотрите один ролик сегодня — и бонус ваш.' };
    const today = utcDay(nowSec);
    const r = this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        'INSERT INTO daily (user_id, last_day, streak) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET last_day = excluded.last_day, streak = excluded.streak',
        userId,
        today,
        st.day,
      );
      return this.applyInTx(userId, st.next, 'daily', `${userId}:${today}`, `Ежедневный бонус, день ${st.day}`, nowSec);
    });
    return { ok: true, value: { balance: r.balance, reward: st.next, daily: this.dailyStatus(userId, nowSec) } };
  }

  // --- Friends -------------------------------------------------------------

  /** The bot saw /start ref_…: kept until the player first opens the app. */
  rememberRef(userId: number, inviter: number): void {
    if (this.userRow(userId) || inviter === userId) return;
    this.setKv(`pref:${userId}`, `ref_${inviter}`);
  }

  /**
   * A friend earned `tickets` from an ad or a task: count the ad, activate
   * them at REF_ACTIVATE_ADS (free-case openings to both), and accrue the inviter's share.
   * Runs inside the caller's transaction.
   */
  private refEarn(userId: number, tickets: number, isAd: boolean, nowSec: number) {
    const r = this.sql.exec('SELECT * FROM referrals WHERE user_id = ?', userId).toArray()[0];
    if (!r) return;
    const inviter = Number(r.inviter_id);
    if (!this.userRow(inviter)) return;
    const ads = Number(r.ads) + (isAd ? 1 : 0);
    let earned = Number(r.earned_milli);
    let activatedAt = r.activated_at === null ? null : Number(r.activated_at);
    if (activatedAt === null && ads >= REF_ACTIVATE_ADS) {
      activatedAt = nowSec;
      // Both get openings of the free case instead of tickets.
      this.grantFree(inviter, FREE_REF_INVITER_OPENS);
      this.grantFree(userId, FREE_REF_FRIEND_OPENS);
    }
    const active = Number(
      this.sql.exec('SELECT COUNT(*) AS n FROM referrals WHERE inviter_id = ? AND activated_at IS NOT NULL', inviter).one().n,
    ) + (activatedAt !== null && r.activated_at === null ? 1 : 0);
    const share = refShareMilli(tickets, refTier(active).tier.bps);
    earned += share;
    this.sql.exec('UPDATE referrals SET ads = ?, activated_at = ?, earned_milli = ? WHERE user_id = ?', ads, activatedAt, earned, userId);
    this.sql.exec(
      'INSERT INTO ref_wallet (user_id, pending_milli) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET pending_milli = pending_milli + excluded.pending_milli',
      inviter,
      share,
    );
  }

  refStatus(userId: number, link: string): RefStatus {
    const w = this.sql.exec('SELECT * FROM ref_wallet WHERE user_id = ?', userId).toArray()[0];
    const counts = this.sql
      .exec('SELECT COUNT(*) AS n, COUNT(activated_at) AS a, COALESCE(SUM(earned_milli), 0) AS e FROM referrals WHERE inviter_id = ?', userId)
      .one();
    const active = Number(counts.a);
    const { tier, next } = refTier(active);
    const friends = this.sql
      .exec(
        `SELECT u.first_name, r.ads, r.activated_at, r.earned_milli FROM referrals r JOIN users u ON u.id = r.user_id
         WHERE r.inviter_id = ? ORDER BY r.earned_milli DESC, r.joined_at DESC LIMIT 30`,
        userId,
      )
      .toArray()
      .map((f) => ({ name: String(f.first_name ?? 'Друг'), ads: Number(f.ads), active: f.activated_at !== null, earned: Math.floor(Number(f.earned_milli) / 1000) }));
    return {
      link,
      invited: Number(counts.n),
      active,
      bps: tier.bps,
      next,
      pending: Math.floor(Number(w?.pending_milli ?? 0) / 1000),
      earned: Math.floor(Number(counts.e) / 1000),
      friends,
    };
  }

  /** Moves the whole tickets of the accrued share to the balance. */
  refClaim(userId: number, nowSec = Math.floor(Date.now() / 1000)): Placed<{ balance: number; amount: number }> {
    const w = this.sql.exec('SELECT * FROM ref_wallet WHERE user_id = ?', userId).toArray()[0];
    const whole = Math.floor(Number(w?.pending_milli ?? 0) / 1000);
    if (!w || whole < 1) return { ok: false, code: 'empty', message: 'Пока нечего забирать.' };
    const claims = Number(w.claims) + 1;
    const r = this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        'UPDATE ref_wallet SET pending_milli = pending_milli - ?, paid = paid + ?, claims = ? WHERE user_id = ?',
        whole * 1000,
        whole,
        claims,
        userId,
      );
      return this.applyInTx(userId, whole, 'referral', `claim:${userId}:${claims}`, 'Доля с друзей', nowSec);
    });
    return { ok: true, value: { balance: r.balance, amount: whole } };
  }

  adStatus(userId: number, nowSec = Math.floor(Date.now() / 1000)) {
    const a = this.adRow(userId, nowSec);
    return { viewsToday: a.views, lastAt: a.lastAt };
  }

  // --- Provably fair games -----------------------------------------------

  private gameLimits() {
    const min = Number(this.env.GAME_MIN_BET ?? 10) || 10;
    const max = Number(this.env.GAME_MAX_BET ?? 1000) || 1000;
    return { min, max };
  }

  private async ensureFair(userId: number): Promise<Row> {
    const r = this.sql.exec('SELECT * FROM fair WHERE user_id = ?', userId).toArray()[0];
    if (r) return r;
    const seed = toHex(crypto.getRandomValues(new Uint8Array(32)));
    const hash = await sha256Hex(seed);
    const client = toHex(crypto.getRandomValues(new Uint8Array(8)));
    this.sql.exec(
      'INSERT OR IGNORE INTO fair (user_id, server_seed, seed_hash, client_seed, nonce) VALUES (?, ?, ?, ?, 0)',
      userId,
      seed,
      hash,
      client,
    );
    return this.sql.exec('SELECT * FROM fair WHERE user_id = ?', userId).one();
  }

  /** Reads the seeds and claims the next nonce in one synchronous step, so no two rounds share it. */
  private takeRound(userId: number) {
    const f = this.sql.exec('SELECT * FROM fair WHERE user_id = ?', userId).one();
    this.sql.exec('UPDATE fair SET nonce = nonce + 1 WHERE user_id = ?', userId);
    return {
      serverSeed: String(f.server_seed),
      proof: { nonce: Number(f.nonce), clientSeed: String(f.client_seed), serverSeedHash: String(f.seed_hash) },
    };
  }

  async fairState(userId: number): Promise<FairState> {
    const f = await this.ensureFair(userId);
    return { serverSeedHash: String(f.seed_hash), clientSeed: String(f.client_seed), nonce: Number(f.nonce) };
  }

  /** Reveals the current server seed and starts a new one. */
  async rotateSeed(userId: number, clientSeed?: string): Promise<Placed<FairRotation>> {
    await this.ensureFair(userId);
    if (this.openHand(userId) || this.openMines(userId)) {
      return { ok: false, code: 'bad_stake', message: 'Сначала доиграйте начатую игру.' };
    }
    const seed = toHex(crypto.getRandomValues(new Uint8Array(32)));
    const hash = await sha256Hex(seed);
    const client = (clientSeed ?? '').trim().slice(0, 64) || toHex(crypto.getRandomValues(new Uint8Array(8)));
    const old = this.sql.exec('SELECT * FROM fair WHERE user_id = ?', userId).one();
    this.sql.exec(
      'UPDATE fair SET server_seed = ?, seed_hash = ?, client_seed = ?, nonce = 0 WHERE user_id = ?',
      seed,
      hash,
      client,
      userId,
    );
    return {
      ok: true,
      value: {
        revealedServerSeed: String(old.server_seed),
        revealedServerSeedHash: String(old.seed_hash),
        next: { serverSeedHash: hash, clientSeed: client, nonce: 0 },
      },
    };
  }

  private recordRound(
    userId: number,
    game: string,
    proof: RoundProof,
    bet: number,
    payout: number,
    result: unknown,
    nowSec: number,
  ) {
    this.sql.exec(
      `INSERT INTO rounds (user_id, game, nonce, client_seed, seed_hash, bet, payout, result, ts)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      userId,
      game,
      proof.nonce,
      proof.clientSeed,
      proof.serverSeedHash,
      bet,
      payout,
      JSON.stringify(result),
      nowSec,
    );
  }

  rounds(userId: number, limit = 30) {
    return this.sql
      .exec('SELECT * FROM rounds WHERE user_id = ? ORDER BY id DESC LIMIT ?', userId, limit)
      .toArray()
      .map((r) => ({
        game: String(r.game),
        nonce: Number(r.nonce),
        clientSeed: String(r.client_seed),
        serverSeedHash: String(r.seed_hash),
        bet: Number(r.bet),
        payout: Number(r.payout),
        result: JSON.parse(String(r.result)),
        ts: Number(r.ts),
      }));
  }

  async spinRoulette(userId: number, bets: RouletteBet[]): Promise<Placed<RouletteSpinResponse>> {
    const user = this.userRow(userId);
    if (!user) return { ok: false, code: 'no_user', message: 'Войдите заново.' };
    if (!Array.isArray(bets) || bets.length === 0 || bets.length > 40 || !bets.every(validBet)) {
      return { ok: false, code: 'bad_stake', message: 'Ставки не распознаны.' };
    }
    const staked = bets.reduce((s, b) => s + b.amount, 0);
    const { min, max } = this.gameLimits();
    if (staked < min || staked > max) {
      return { ok: false, code: 'bad_stake', message: `Ставка за спин — от ${min} до ${max} билетов.` };
    }
    if (Number(user.balance) < staked) return { ok: false, code: 'no_funds', message: 'Не хватает билетов.' };

    await this.ensureFair(userId);
    const round = this.takeRound(userId);
    const rng = await roundRandom(round.serverSeed, round.proof.clientSeed, round.proof.nonce);
    const pocket = await rng.int(37);
    const payout = roulettePayout(bets, pocket);
    const nowSec = Math.floor(Date.now() / 1000);
    try {
      const balance = this.ctx.storage.transactionSync(() => {
        const delta = payout - staked;
        const r = this.applyInTx(
          userId,
          delta,
          delta > 0 ? 'game_win' : 'game_bet',
          `roulette:${userId}:${round.proof.serverSeedHash.slice(0, 12)}:${round.proof.nonce}`,
          `Рулетка: ${pocket} ${({ green: 'зеро', red: 'красное', black: 'чёрное' } as const)[colorOf(pocket)]}`,
          nowSec,
        );
        this.recordRound(userId, 'roulette', round.proof, staked, payout, { pocket, bets }, nowSec);
        return r.balance;
      });
      return { ok: true, value: { pocket, staked, payout, balance, proof: round.proof } };
    } catch (e) {
      return this.placeError(e);
    }
  }

  private openHand(userId: number): Row | undefined {
    return this.sql
      .exec('SELECT * FROM poker_hands WHERE user_id = ? AND final IS NULL ORDER BY ts DESC LIMIT 1', userId)
      .toArray()[0];
  }

  private handView(h: Row): PokerHandView {
    const deck = JSON.parse(String(h.deck)) as number[];
    return {
      id: String(h.id),
      bet: Number(h.bet),
      cards: h.final ? (JSON.parse(String(h.final)) as number[]) : deck.slice(0, 5),
      rank: (h.rank as HandRank | null) ?? null,
      payout: h.payout === null ? null : Number(h.payout),
      proof: { nonce: Number(h.nonce), clientSeed: String(h.client_seed), serverSeedHash: String(h.seed_hash) },
    };
  }

  pokerActive(userId: number): PokerResponse {
    const h = this.openHand(userId);
    return { hand: h ? this.handView(h) : null, balance: this.me(userId)?.balance ?? 0 };
  }

  async pokerDeal(userId: number, bet: number): Promise<Placed<PokerResponse>> {
    const open = this.openHand(userId);
    if (open) return { ok: true, value: { hand: this.handView(open), balance: this.me(userId)?.balance ?? 0 } };
    const user = this.userRow(userId);
    if (!user) return { ok: false, code: 'no_user', message: 'Войдите заново.' };
    const { min, max } = this.gameLimits();
    if (!Number.isSafeInteger(bet) || bet < min || bet > max) {
      return { ok: false, code: 'bad_stake', message: `Ставка — от ${min} до ${max} билетов.` };
    }
    if (Number(user.balance) < bet) return { ok: false, code: 'no_funds', message: 'Не хватает билетов.' };

    await this.ensureFair(userId);
    const round = this.takeRound(userId);
    const deck = await shuffled(await roundRandom(round.serverSeed, round.proof.clientSeed, round.proof.nonce), 52, 10);
    const nowSec = Math.floor(Date.now() / 1000);
    try {
      const out = this.ctx.storage.transactionSync(() => {
        // A second tap may have dealt while we were shuffling: keep the first hand.
        const raced = this.openHand(userId);
        if (raced) return { hand: raced, balance: Number(this.userRow(userId)!.balance) };
        const id = randomId(9);
        const r = this.applyInTx(userId, -bet, 'game_bet', `poker:${id}`, 'Видеопокер: ставка', nowSec);
        this.sql.exec(
          `INSERT INTO poker_hands (id, user_id, bet, deck, nonce, client_seed, seed_hash, ts)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          id,
          userId,
          bet,
          JSON.stringify(deck),
          round.proof.nonce,
          round.proof.clientSeed,
          round.proof.serverSeedHash,
          nowSec,
        );
        return { hand: this.sql.exec('SELECT * FROM poker_hands WHERE id = ?', id).one(), balance: r.balance };
      });
      return { ok: true, value: { hand: this.handView(out.hand), balance: out.balance } };
    } catch (e) {
      return this.placeError(e);
    }
  }

  pokerDraw(userId: number, handId: string, hold: boolean[]): Placed<PokerResponse> {
    const h = this.sql
      .exec('SELECT * FROM poker_hands WHERE id = ? AND user_id = ?', handId, userId)
      .toArray()[0];
    if (!h) return { ok: false, code: 'not_found', message: 'Раздача не найдена.' };
    if (h.final) return { ok: true, value: { hand: this.handView(h), balance: this.me(userId)?.balance ?? 0 } };
    if (!Array.isArray(hold) || hold.length !== 5) return { ok: false, code: 'bad_stake', message: 'Неверный выбор карт.' };
    const deck = JSON.parse(String(h.deck)) as number[];
    const final = drawHand(deck, hold.map(Boolean));
    const rank = evaluate(final);
    const bet = Number(h.bet);
    const payout = bet * PAYTABLE[rank];
    const nowSec = Math.floor(Date.now() / 1000);
    const balance = this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        'UPDATE poker_hands SET final = ?, rank = ?, payout = ? WHERE id = ?',
        JSON.stringify(final),
        rank,
        payout,
        handId,
      );
      const proof = { nonce: Number(h.nonce), clientSeed: String(h.client_seed), serverSeedHash: String(h.seed_hash) };
      this.recordRound(userId, 'poker', proof, bet, payout, { deck, hold, final, rank }, nowSec);
      if (payout > 0) {
        return this.applyInTx(userId, payout, 'game_win', `poker:${handId}`, `Видеопокер: ${HAND_NAMES[rank]}`, nowSec)
          .balance;
      }
      return Number(this.userRow(userId)!.balance);
    });
    const done = this.sql.exec('SELECT * FROM poker_hands WHERE id = ?', handId).one();
    return { ok: true, value: { hand: this.handView(done), balance } };
  }

  // --- Mines ----------------------------------------------------------------

  private minesView(g: Row): MinesView {
    const status = String(g.status) as MinesView['status'];
    const revealed = JSON.parse(String(g.revealed)) as number[];
    const mines = Number(g.mines);
    return {
      id: String(g.id),
      bet: Number(g.bet),
      mines,
      revealed,
      status,
      multiplier: minesMultiplier(mines, revealed.length),
      next: revealed.length < MINES_TILES - mines ? minesMultiplier(mines, revealed.length + 1) : null,
      payout: g.payout === null ? null : Number(g.payout),
      // Mine positions only once the game is over.
      layout: status === 'active' ? null : (JSON.parse(String(g.layout)) as number[]),
      proof: { nonce: Number(g.nonce), clientSeed: String(g.client_seed), serverSeedHash: String(g.seed_hash) },
    };
  }

  private openMines(userId: number): Row | undefined {
    return this.sql
      .exec(`SELECT * FROM mines_games WHERE user_id = ? AND status = 'active' ORDER BY ts DESC LIMIT 1`, userId)
      .toArray()[0];
  }

  minesActive(userId: number): { game: MinesView | null; balance: number } {
    const g = this.openMines(userId);
    return { game: g ? this.minesView(g) : null, balance: this.me(userId)?.balance ?? 0 };
  }

  async minesStart(userId: number, bet: number, mines: number): Promise<Placed<{ game: MinesView; balance: number }>> {
    const open = this.openMines(userId);
    if (open) return { ok: true, value: { game: this.minesView(open), balance: this.me(userId)?.balance ?? 0 } };
    const user = this.userRow(userId);
    if (!user) return { ok: false, code: 'no_user', message: 'Войдите заново.' };
    const { min, max } = this.gameLimits();
    if (!Number.isSafeInteger(bet) || bet < min || bet > max) {
      return { ok: false, code: 'bad_stake', message: `Ставка — от ${min} до ${max} билетов.` };
    }
    if (!Number.isInteger(mines) || mines < 1 || mines > 24) return { ok: false, code: 'bad_stake', message: 'Мин — от 1 до 24.' };
    if (Number(user.balance) < bet) return { ok: false, code: 'no_funds', message: 'Не хватает билетов.' };
    await this.ensureFair(userId);
    const round = this.takeRound(userId);
    const layout = (await shuffled(await roundRandom(round.serverSeed, round.proof.clientSeed, round.proof.nonce), MINES_TILES, mines)).sort(
      (a, b) => a - b,
    );
    const nowSec = Math.floor(Date.now() / 1000);
    try {
      const out = this.ctx.storage.transactionSync(() => {
        const raced = this.openMines(userId);
        if (raced) return { game: raced, balance: Number(this.userRow(userId)!.balance) };
        const id = randomId(9);
        const r = this.applyInTx(userId, -bet, 'game_bet', `mines:${id}`, `Мины: ставка, ${mines} мин`, nowSec);
        this.sql.exec(
          `INSERT INTO mines_games (id, user_id, bet, mines, layout, revealed, status, nonce, client_seed, seed_hash, ts)
           VALUES (?, ?, ?, ?, ?, '[]', 'active', ?, ?, ?, ?)`,
          id,
          userId,
          bet,
          mines,
          JSON.stringify(layout),
          round.proof.nonce,
          round.proof.clientSeed,
          round.proof.serverSeedHash,
          nowSec,
        );
        return { game: this.sql.exec('SELECT * FROM mines_games WHERE id = ?', id).one(), balance: r.balance };
      });
      return { ok: true, value: { game: this.minesView(out.game), balance: out.balance } };
    } catch (e) {
      return this.placeError(e);
    }
  }

  private minesFinish(g: Row, status: 'lost' | 'cashed', revealed: number[], nowSec: number): number {
    const bet = Number(g.bet);
    const mines = Number(g.mines);
    const payout = status === 'cashed' ? minesPayout(bet, mines, revealed.length) : 0;
    return this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        'UPDATE mines_games SET status = ?, revealed = ?, payout = ? WHERE id = ?',
        status,
        JSON.stringify(revealed),
        payout,
        g.id,
      );
      const proof = { nonce: Number(g.nonce), clientSeed: String(g.client_seed), serverSeedHash: String(g.seed_hash) };
      this.recordRound(Number(g.user_id), 'mines', proof, bet, payout, { mines, layout: JSON.parse(String(g.layout)), revealed }, nowSec);
      if (payout > 0) {
        return this.applyInTx(Number(g.user_id), payout, 'game_win', `mines:${g.id}`, `Мины: забрал ×${(minesMultiplier(mines, revealed.length) / 100).toFixed(2)}`, nowSec)
          .balance;
      }
      return Number(this.userRow(Number(g.user_id))!.balance);
    });
  }

  minesReveal(userId: number, gameId: string, tile: number): Placed<{ game: MinesView; balance: number }> {
    const g = this.sql.exec(`SELECT * FROM mines_games WHERE id = ? AND user_id = ?`, gameId, userId).toArray()[0];
    if (!g) return { ok: false, code: 'not_found', message: 'Игра не найдена.' };
    const balance0 = Number(this.userRow(userId)?.balance ?? 0);
    if (g.status !== 'active') return { ok: true, value: { game: this.minesView(g), balance: balance0 } };
    if (!Number.isInteger(tile) || tile < 0 || tile >= MINES_TILES) return { ok: false, code: 'bad_stake', message: 'Нет такой клетки.' };
    const layout = JSON.parse(String(g.layout)) as number[];
    const revealed = JSON.parse(String(g.revealed)) as number[];
    if (revealed.includes(tile)) return { ok: true, value: { game: this.minesView(g), balance: balance0 } };
    const nowSec = Math.floor(Date.now() / 1000);
    let balance = balance0;
    if (layout.includes(tile)) {
      balance = this.minesFinish(g, 'lost', revealed, nowSec);
    } else {
      revealed.push(tile);
      if (revealed.length === MINES_TILES - Number(g.mines)) balance = this.minesFinish(g, 'cashed', revealed, nowSec);
      else this.sql.exec('UPDATE mines_games SET revealed = ? WHERE id = ?', JSON.stringify(revealed), gameId);
    }
    const after = this.sql.exec('SELECT * FROM mines_games WHERE id = ?', gameId).one();
    const view = this.minesView(after);
    // A lost game shows which tile blew up.
    return { ok: true, value: { game: { ...view, hit: layout.includes(tile) ? tile : null }, balance } };
  }

  minesCashout(userId: number, gameId: string): Placed<{ game: MinesView; balance: number }> {
    const g = this.sql.exec(`SELECT * FROM mines_games WHERE id = ? AND user_id = ?`, gameId, userId).toArray()[0];
    if (!g) return { ok: false, code: 'not_found', message: 'Игра не найдена.' };
    if (g.status !== 'active') {
      return { ok: true, value: { game: this.minesView(g), balance: Number(this.userRow(userId)?.balance ?? 0) } };
    }
    const revealed = JSON.parse(String(g.revealed)) as number[];
    if (!revealed.length) return { ok: false, code: 'bad_stake', message: 'Откройте хотя бы одну клетку.' };
    const balance = this.minesFinish(g, 'cashed', revealed, Math.floor(Date.now() / 1000));
    return { ok: true, value: { game: this.minesView(this.sql.exec('SELECT * FROM mines_games WHERE id = ?', gameId).one()), balance } };
  }

  // --- Slots ----------------------------------------------------------------

  async slotsSpin(userId: number, bet: number): Promise<Placed<SlotsResponse>> {
    const user = this.userRow(userId);
    if (!user) return { ok: false, code: 'no_user', message: 'Войдите заново.' };
    const { min, max } = this.gameLimits();
    if (!Number.isSafeInteger(bet) || bet < min || bet > max) {
      return { ok: false, code: 'bad_stake', message: `Ставка — от ${min} до ${max} билетов.` };
    }
    if (Number(user.balance) < bet) return { ok: false, code: 'no_funds', message: 'Не хватает билетов.' };
    await this.ensureFair(userId);
    const round = this.takeRound(userId);
    const rng = await roundRandom(round.serverSeed, round.proof.clientSeed, round.proof.nonce);
    const stops: number[] = [];
    for (const reel of SLOT_REELS) stops.push(await rng.int(reel.length));
    const wins = slotWins(stops);
    const multiplier = slotMultiplier(stops);
    const payout = slotPayout(bet, stops);
    const nowSec = Math.floor(Date.now() / 1000);
    try {
      const balance = this.ctx.storage.transactionSync(() => {
        const delta = payout - bet;
        const r = this.applyInTx(
          userId,
          delta,
          delta > 0 ? 'game_win' : 'game_bet',
          `slots:${userId}:${round.proof.serverSeedHash.slice(0, 12)}:${round.proof.nonce}`,
          multiplier > 0 ? `Слоты: ×${(multiplier / 100).toFixed(2)}` : 'Слоты',
          nowSec,
        );
        this.recordRound(userId, 'slots', round.proof, bet, payout, { stops, multiplier }, nowSec);
        return r.balance;
      });
      return { ok: true, value: { stops, wins, multiplier, payout, bet, balance, proof: round.proof } };
    } catch (e) {
      return this.placeError(e);
    }
  }

  // --- Plinko ---------------------------------------------------------------

  async plinkoDrop(userId: number, bet: number, risk: PlinkoRisk): Promise<Placed<PlinkoResponse>> {
    const user = this.userRow(userId);
    if (!user) return { ok: false, code: 'no_user', message: 'Войдите заново.' };
    if (!(risk in PLINKO_TABLES)) return { ok: false, code: 'bad_stake', message: 'Неизвестный риск.' };
    const { min, max } = this.gameLimits();
    if (!Number.isSafeInteger(bet) || bet < min || bet > max) {
      return { ok: false, code: 'bad_stake', message: `Ставка — от ${min} до ${max} билетов.` };
    }
    if (Number(user.balance) < bet) return { ok: false, code: 'no_funds', message: 'Не хватает билетов.' };
    await this.ensureFair(userId);
    const round = this.takeRound(userId);
    const rng = await roundRandom(round.serverSeed, round.proof.clientSeed, round.proof.nonce);
    const path: number[] = [];
    for (let i = 0; i < PLINKO_ROWS; i++) path.push(await rng.int(2)); // 0 = left, 1 = right
    const bin = path.reduce((a, b) => a + b, 0);
    const payout = plinkoPayout(bet, risk, bin);
    const nowSec = Math.floor(Date.now() / 1000);
    try {
      const balance = this.ctx.storage.transactionSync(() => {
        const delta = payout - bet;
        const r = this.applyInTx(
          userId,
          delta,
          delta > 0 ? 'game_win' : 'game_bet',
          `plinko:${userId}:${round.proof.serverSeedHash.slice(0, 12)}:${round.proof.nonce}`,
          `Плинко: ×${(PLINKO_TABLES[risk][bin] / 100).toFixed(2)}`,
          nowSec,
        );
        this.recordRound(userId, 'plinko', round.proof, bet, payout, { risk, path, bin }, nowSec);
        return r.balance;
      });
      return { ok: true, value: { path, bin, multiplier: PLINKO_TABLES[risk][bin], payout, bet, balance, proof: round.proof } };
    } catch (e) {
      return this.placeError(e);
    }
  }

  // --- Cases --------------------------------------------------------------

  /** Today's view of a case: prize values from the market, price, and whether it can be opened. */
  private caseCard(r: Row, s: Snapshot | null): CaseCard {
    const defs = JSON.parse(String(r.items)) as CaseItemDef[];
    const authorId = r.author_id === null ? null : Number(r.author_id);
    const rtp = authorId === null ? CASE_RTP_OURS_BPS : CASE_RTP_USER_BPS;
    let inStock = !!s && r.status === 'active';
    const nowSec = Math.floor(Date.now() / 1000);
    const items: CaseItemView[] = defs.map((d) => {
      if (d.kind === 'tickets') {
        return { kind: 'tickets', chance: d.chance, value: d.amount, name: `${d.amount.toLocaleString('ru-RU')} билетов`, image: null, slug: null, collectionId: null, amount: d.amount };
      }
      const snap = s?.items.find((x) => x.id === d.collectionId);
      if (!snap || !s) {
        inStock = false;
        return { kind: 'gift', chance: d.chance, value: 0, name: 'Нет на рынке', image: null, slug: null, collectionId: d.collectionId, amount: null };
      }
      const it = toItem(s, snap, this.env);
      if (inStock) {
        try {
          this.quote(d.collectionId, nowSec);
        } catch {
          inStock = false; // the fund cannot pay for this gift right now
        }
      }
      return { kind: 'gift', chance: d.chance, value: it.priceTickets, name: it.name, image: it.image, slug: it.slug, collectionId: d.collectionId, amount: null };
    });
    const price = items.every((i) => i.value > 0) ? casePrice(defs, items.map((i) => i.value), rtp) : 0;
    const author = authorId === null ? null : { id: authorId, name: String(this.userRow(authorId)?.first_name ?? 'Игрок') };
    return { id: String(r.id), name: String(r.name), author, price, rtp, opens: Number(r.opens), inStock: inStock && price > 0, items };
  }

  listCases(userId: number): CasesResponse {
    const s = this.snapshot();
    const card = (r: Row) => this.caseCard(r, s);
    const ours = this.sql.exec(`SELECT * FROM cases WHERE author_id IS NULL AND status = 'active' ORDER BY created_at`).toArray().map(card);
    const popular = this.sql
      .exec(`SELECT * FROM cases WHERE author_id IS NOT NULL AND status = 'active' ORDER BY opens DESC, created_at DESC LIMIT 30`)
      .toArray()
      .map(card);
    const mine = this.sql.exec(`SELECT * FROM cases WHERE author_id = ? AND status = 'active' ORDER BY created_at DESC`, userId).toArray().map(card);
    return { ours, popular, mine, drops: this.caseDrops(s) };
  }

  /** The latest openings by anyone, best prizes kept longer: the last 24, at most a day old. */
  private caseDrops(s: Snapshot | null): CaseDrop[] {
    const rows = this.sql
      .exec(
        `SELECT o.id, o.case_id, o.item, o.ts, u.first_name, c.name AS case_name, c.items, c.author_id, c.status, c.opens
         FROM case_opens o JOIN users u ON u.id = o.user_id JOIN cases c ON c.id = o.case_id
         WHERE o.ts > ? ORDER BY o.id DESC LIMIT 24`,
        Math.floor(Date.now() / 1000) - 86_400,
      )
      .toArray();
    const cards = new Map<string, CaseCard>();
    return rows.map((r) => {
      const cid = String(r.case_id);
      let c = cards.get(cid);
      if (!c) {
        c = this.caseCard({ ...r, id: cid, name: r.case_name }, s);
        cards.set(cid, c);
      }
      return { id: Number(r.id), player: String(r.first_name ?? 'Игрок'), caseId: cid, caseName: c.name, item: c.items[Number(r.item)], ts: Number(r.ts) };
    });
  }

  getCase(id: string): CaseCard | null {
    const r = this.sql.exec('SELECT * FROM cases WHERE id = ?', id).toArray()[0];
    return r ? this.caseCard(r, this.snapshot()) : null;
  }

  createCase(authorId: number | null, name: string, items: CaseItemDef[]): Placed<CaseCard> {
    const err = validateCase(name, items);
    if (err) return { ok: false, code: 'bad_stake', message: err };
    const s = this.snapshot();
    for (const i of items) {
      if (i.kind === 'gift' && !s?.items.some((x) => x.id === i.collectionId)) {
        return { ok: false, code: 'not_found', message: 'Одного из подарков сейчас нет на рынке.' };
      }
    }
    if (authorId !== null) {
      if (!this.userRow(authorId)) return { ok: false, code: 'no_user', message: 'Войдите заново.' };
      const n = Number(this.sql.exec(`SELECT COUNT(*) AS n FROM cases WHERE author_id = ? AND status = 'active'`, authorId).one().n);
      if (n >= 5) return { ok: false, code: 'bad_stake', message: 'Можно держать до 5 своих кейсов. Скройте один из старых.' };
    }
    const id = randomId(8);
    const clean = items.map((i) =>
      i.kind === 'gift' ? { kind: 'gift', collectionId: i.collectionId, chance: i.chance } : { kind: 'tickets', amount: i.amount, chance: i.chance },
    );
    this.sql.exec(
      'INSERT INTO cases (id, author_id, name, items, created_at) VALUES (?, ?, ?, ?, ?)',
      id,
      authorId,
      name.trim(),
      JSON.stringify(clean),
      Math.floor(Date.now() / 1000),
    );
    return { ok: true, value: this.getCase(id)! };
  }

  hideCase(userId: number | null, id: string): boolean {
    const r = this.sql.exec('SELECT author_id FROM cases WHERE id = ?', id).toArray()[0];
    if (!r || (userId !== null && Number(r.author_id) !== userId)) return false;
    this.sql.exec(`UPDATE cases SET status = 'hidden' WHERE id = ?`, id);
    return true;
  }

  /**
   * Opens `count` cases in a row. Each open has its own key (`key`, `key-1`, …),
   * so a retried request replays the same opens instead of paying again.
   */
  async openCases(userId: number, caseId: string, key: string, count: number): Promise<Placed<CaseOpenManyResponse>> {
    const keys = Array.from({ length: count }, (_, i) => (i === 0 ? key : `${key}-${i}`));
    const replay = this.sql.exec('SELECT 1 FROM case_opens WHERE user_id = ? AND key = ?', userId, key).toArray().length > 0;
    if (!replay) {
      const row = this.sql.exec('SELECT * FROM cases WHERE id = ?', caseId).toArray()[0];
      if (!row) return { ok: false, code: 'not_found', message: 'Кейс не найден.' };
      const card = this.caseCard(row, this.snapshot());
      const user = this.userRow(userId);
      if (!user) return { ok: false, code: 'no_user', message: 'Войдите заново.' };
      if (Number(user.balance) < card.price * count) return { ok: false, code: 'no_funds', message: 'Не хватает билетов.' };
    }
    const opens: CaseOpenResponse[] = [];
    for (const k of keys) {
      const r = await this.openCase(userId, caseId, k);
      if (!r.ok) {
        if (!opens.length) return r;
        break; // the ones already opened stand
      }
      opens.push(r.value);
    }
    return { ok: true, value: { opens, balance: this.me(userId)?.balance ?? opens[opens.length - 1].balance } };
  }

  async openCase(userId: number, caseId: string, key: string): Promise<Placed<CaseOpenResponse>> {
    const prev = this.sql.exec('SELECT * FROM case_opens WHERE user_id = ? AND key = ?', userId, key).toArray()[0];
    if (prev) {
      const card = this.getCase(String(prev.case_id))!;
      const order = prev.order_id ? this.sql.exec('SELECT * FROM orders WHERE id = ?', prev.order_id).toArray()[0] : undefined;
      return {
        ok: true,
        value: {
          index: Number(prev.item),
          roll: Number(prev.roll),
          item: card.items[Number(prev.item)],
          price: Number(prev.price),
          balance: this.me(userId)?.balance ?? 0,
          order: order ? this.toOrder(order) : null,
          proof: { nonce: Number(prev.nonce), clientSeed: String(prev.client_seed), serverSeedHash: String(prev.seed_hash) },
        },
      };
    }
    const row = this.sql.exec('SELECT * FROM cases WHERE id = ?', caseId).toArray()[0];
    if (!row) return { ok: false, code: 'not_found', message: 'Кейс не найден.' };
    const card = this.caseCard(row, this.snapshot());
    if (!card.inStock) return { ok: false, code: 'out_of_stock', message: 'Кейс сейчас недоступен: призовой фонд пополняется.' };
    const user = this.userRow(userId);
    if (!user) return { ok: false, code: 'no_user', message: 'Войдите заново.' };
    if (Number(user.balance) < card.price) return { ok: false, code: 'no_funds', message: 'Не хватает билетов.' };

    await this.ensureFair(userId);
    const round = this.takeRound(userId);
    const roll = await (await roundRandom(round.serverSeed, round.proof.clientSeed, round.proof.nonce)).int(PPM);
    const defs = JSON.parse(String(row.items)) as CaseItemDef[];
    const index = pickItem(defs, roll);
    const item = card.items[index];
    const nowSec = Math.floor(Date.now() / 1000);
    try {
      const out = this.ctx.storage.transactionSync(() => {
        const ref = `case:${userId}:${key}`;
        let r = this.applyInTx(userId, -card.price, 'game_bet', ref, `Кейс «${card.name}»`, nowSec);
        let orderId: string | null = null;
        if (item.kind === 'tickets') {
          r = this.applyInTx(userId, item.value, 'game_win', `${ref}:win`, `Кейс «${card.name}»: ${item.name}`, nowSec);
        } else {
          const q = this.quote(item.collectionId!, nowSec);
          // The order is worth the prize: if the gift cannot be bought, its value comes back.
          orderId = this.insertOrder(userId, 'case', key, q, item.value, nowSec);
        }
        if (card.author && card.author.id !== userId) {
          const share = authorShare(card.price);
          if (share > 0) this.applyInTx(card.author.id, share, 'author', `${ref}:author`, `Ваш кейс «${card.name}» открыли`, nowSec);
        }
        this.sql.exec('UPDATE cases SET opens = opens + 1 WHERE id = ?', caseId);
        this.sql.exec(
          `INSERT INTO case_opens (user_id, key, case_id, item, roll, price, order_id, nonce, client_seed, seed_hash, ts)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          userId,
          key,
          caseId,
          index,
          roll,
          card.price,
          orderId,
          round.proof.nonce,
          round.proof.clientSeed,
          round.proof.serverSeedHash,
          nowSec,
        );
        this.recordRound(userId, 'case', round.proof, card.price, item.kind === 'tickets' ? item.value : item.value, { caseId, index, roll }, nowSec);
        return { balance: r.balance, orderId };
      });
      if (out.orderId) this.kick();
      const order = out.orderId ? this.toOrder(this.sql.exec('SELECT * FROM orders WHERE id = ?', out.orderId).one()) : null;
      return { ok: true, value: { index, roll, item, price: card.price, balance: out.balance, order, proof: round.proof } };
    } catch (e) {
      return this.placeError(e);
    }
  }

  // --- The free case (shared/src/freecase.ts) -------------------------------

  /** Adds openings in hand. Runs inside the caller's transaction. */
  private grantFree(userId: number, n: number): void {
    if (n <= 0) return;
    this.sql.exec(
      'INSERT INTO free_case (user_id, keys) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET keys = keys + excluded.keys',
      userId,
      n,
    );
  }

  freeStatus(userId: number, nowSec = Math.floor(Date.now() / 1000)): FreeCaseStatus {
    const r = this.sql.exec('SELECT * FROM free_case WHERE user_id = ?', userId).toArray()[0];
    const keys = Number(r?.keys ?? 0);
    const dailyUsed = r?.last_day === utcDay(nowSec);
    const adsToday = this.adRow(userId, nowSec).views;
    return {
      keys,
      dailyUsed,
      adsToday,
      adsNeed: FREE_DAILY_ADS,
      resetsIn: 86_400 - (nowSec % 86_400),
      canOpen: keys > 0 || (!dailyUsed && adsToday >= FREE_DAILY_ADS),
    };
  }

  /**
   * The free case as it stands now: the ticket prizes, and the cheapest gift
   * the fund can buy at a chance that keeps its average worth fixed.
   */
  private freeCard(nowSec: number): CaseCard {
    const s = this.snapshot();
    let gift: MarketItem | null = null;
    if (s) {
      const byPrice = s.items.map((i) => toItem(s, i, this.env)).sort((a, b) => a.priceTickets - b.priceTickets);
      for (const it of byPrice.slice(0, 8)) {
        try {
          this.quote(it.id, nowSec);
          gift = it;
          break;
        } catch {
          // the fund cannot pay for this one right now: try the next cheapest
        }
      }
    }
    const giftPpm = gift ? freeGiftChance(gift.priceTickets) : 0;
    const chances = freeTicketChances(giftPpm);
    const items: CaseItemView[] = FREE_TICKET_PRIZES.map((p, i) => ({
      kind: 'tickets',
      chance: chances[i],
      value: p.amount,
      name: `${p.amount.toLocaleString('ru-RU')} билетов`,
      image: null,
      slug: null,
      collectionId: null,
      amount: p.amount,
    }));
    if (gift && giftPpm > 0) {
      items.push({ kind: 'gift', chance: giftPpm, value: gift.priceTickets, name: gift.name, image: gift.image, slug: gift.slug, collectionId: gift.id, amount: null });
    }
    const opens = Number(this.sql.exec('SELECT COALESCE(SUM(opened), 0) AS n FROM free_case').one().n);
    return { id: FREE_CASE_ID, name: FREE_CASE_NAME, author: null, price: 0, rtp: 0, opens, inStock: true, items };
  }

  freeCase(userId: number, nowSec = Math.floor(Date.now() / 1000)): FreeCaseResponse {
    return { card: this.freeCard(nowSec), status: this.freeStatus(userId, nowSec) };
  }

  /** Opens the free case with today's opening if it is unlocked and unused, otherwise with one in hand. */
  async openFree(userId: number, key: string, nowSec = Math.floor(Date.now() / 1000)): Promise<Placed<FreeOpenResponse>> {
    const prev = this.sql.exec('SELECT * FROM free_opens WHERE user_id = ? AND key = ?', userId, key).toArray()[0];
    if (prev) {
      const order = prev.order_id ? this.sql.exec('SELECT * FROM orders WHERE id = ?', prev.order_id).toArray()[0] : undefined;
      return {
        ok: true,
        value: {
          index: Number(prev.idx),
          roll: Number(prev.roll),
          item: JSON.parse(String(prev.item)) as CaseItemView,
          price: 0,
          balance: this.me(userId)?.balance ?? 0,
          order: order ? this.toOrder(order) : null,
          proof: { nonce: Number(prev.nonce), clientSeed: String(prev.client_seed), serverSeedHash: String(prev.seed_hash) },
          status: this.freeStatus(userId, nowSec),
        },
      };
    }
    if (!this.userRow(userId)) return { ok: false, code: 'no_user', message: 'Войдите заново.' };
    const st = this.freeStatus(userId, nowSec);
    const daily = !st.dailyUsed && st.adsToday >= FREE_DAILY_ADS;
    if (!daily && st.keys < 1) {
      return st.dailyUsed
        ? { ok: false, code: 'claimed', message: 'Сегодняшний кейс уже открыт. Возвращайтесь завтра.' }
        : { ok: false, code: 'locked', message: `Посмотрите ${FREE_DAILY_ADS} ролика сегодня — и кейс ваш.` };
    }
    const card = this.freeCard(nowSec);
    await this.ensureFair(userId);
    const round = this.takeRound(userId);
    const roll = await (await roundRandom(round.serverSeed, round.proof.clientSeed, round.proof.nonce)).int(PPM);
    const index = pickItem(card.items, roll);
    const item = card.items[index];
    try {
      const out = this.ctx.storage.transactionSync(() => {
        if (daily) {
          this.sql.exec(
            'INSERT INTO free_case (user_id, last_day, opened) VALUES (?, ?, 1) ON CONFLICT(user_id) DO UPDATE SET last_day = excluded.last_day, opened = opened + 1',
            userId,
            utcDay(nowSec),
          );
        } else {
          this.sql.exec('UPDATE free_case SET keys = keys - 1, opened = opened + 1 WHERE user_id = ? AND keys > 0', userId);
        }
        const ref = `free:${userId}:${key}`;
        let balance = Number(this.userRow(userId)!.balance);
        let orderId: string | null = null;
        if (item.kind === 'tickets') {
          balance = this.applyInTx(userId, item.value, 'game_win', ref, `Бесплатный кейс: ${item.name}`, nowSec).balance;
        } else {
          // The order is worth the prize: if the gift cannot be bought, its value comes back as tickets.
          orderId = this.insertOrder(userId, 'case', key, this.quote(item.collectionId!, nowSec), item.value, nowSec);
        }
        this.sql.exec(
          `INSERT INTO free_opens (user_id, key, idx, item, roll, order_id, nonce, client_seed, seed_hash, ts)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          userId,
          key,
          index,
          JSON.stringify(item),
          roll,
          orderId,
          round.proof.nonce,
          round.proof.clientSeed,
          round.proof.serverSeedHash,
          nowSec,
        );
        this.recordRound(userId, 'case', round.proof, 0, item.value, { caseId: FREE_CASE_ID, index, roll, chances: card.items.map((i) => i.chance) }, nowSec);
        return { balance, orderId };
      });
      if (out.orderId) this.kick();
      const order = out.orderId ? this.toOrder(this.sql.exec('SELECT * FROM orders WHERE id = ?', out.orderId).one()) : null;
      return {
        ok: true,
        value: { index, roll, item, price: 0, balance: out.balance, order, proof: round.proof, status: this.freeStatus(userId, nowSec) },
      };
    } catch (e) {
      return this.placeError(e);
    }
  }

  // --- Live tables (stakes and payouts; the tables keep their own state) ---

  /** Takes a live-table stake. The ref makes a retried call harmless. */
  liveDebit(userId: number, amount: number, ref: string, note: string): Placed<{ balance: number }> {
    const user = this.userRow(userId);
    if (!user) return { ok: false, code: 'no_user', message: 'Войдите заново.' };
    if (!Number.isSafeInteger(amount) || amount <= 0) return { ok: false, code: 'bad_stake', message: 'Неверная ставка.' };
    try {
      const r = this.apply(userId, -amount, 'game_bet', ref, note, Math.floor(Date.now() / 1000));
      if (!r.applied) return { ok: false, code: 'bad_stake', message: 'Эта ставка уже принята.' };
      return { ok: true, value: { balance: r.balance } };
    } catch (e) {
      return this.placeError(e);
    }
  }

  /** Pays a round's winners (or refunds) in one transaction; each ref pays once. */
  liveCredit(entries: { userId: number; amount: number; ref: string; note: string; kind?: 'game_win' | 'refund' }[]): void {
    const nowSec = Math.floor(Date.now() / 1000);
    this.ctx.storage.transactionSync(() => {
      for (const e of entries) {
        if (e.amount > 0 && this.userRow(e.userId)) {
          this.applyInTx(e.userId, e.amount, e.kind ?? 'game_win', e.ref, e.note, nowSec);
        }
      }
    });
  }

  // --- Top-ups -------------------------------------------------------------

  private ensureUser(userId: number, firstName: string, nowSec: number) {
    this.sql.exec(
      `INSERT OR IGNORE INTO users (id, first_name, balance, created_at, seen_at) VALUES (?, ?, 0, ?, ?)`,
      userId,
      (firstName || 'Игрок').slice(0, 64),
      nowSec,
      nowSec,
    );
  }

  /** Credits a paid Stars invoice once per Telegram charge id. */
  creditStars(userId: number, firstName: string, stars: number, tickets: number, chargeId: string): ApplyResult {
    const nowSec = Math.floor(Date.now() / 1000);
    return this.ctx.storage.transactionSync(() => {
      this.ensureUser(userId, firstName, nowSec);
      return this.applyInTx(userId, tickets, 'topup', `stars:${chargeId}`, `Пополнение: ${stars} ⭐`, nowSec);
    });
  }

  createGramTopup(userId: number, depositId: string): void {
    const nowSec = Math.floor(Date.now() / 1000);
    this.sql.exec(
      `INSERT INTO topups (id, user_id, method, status, created_at, updated_at) VALUES (?, ?, 'gram', 'pending', ?, ?)`,
      depositId,
      userId,
      nowSec,
      nowSec,
    );
  }

  /** Pending GRAM top-ups younger than a day; older ones are marked expired. */
  pendingGramTopups(): { id: string; userId: number; createdAt: number }[] {
    const nowSec = Math.floor(Date.now() / 1000);
    this.sql.exec(
      `UPDATE topups SET status = 'expired', updated_at = ? WHERE status = 'pending' AND created_at < ?`,
      nowSec,
      nowSec - 86_400,
    );
    return this.sql
      .exec(`SELECT id, user_id, created_at FROM topups WHERE status = 'pending' ORDER BY created_at`)
      .toArray()
      .map((r) => ({ id: String(r.id), userId: Number(r.user_id), createdAt: Number(r.created_at) }));
  }

  adminTopups() {
    return this.sql
      .exec('SELECT * FROM topups ORDER BY created_at DESC LIMIT 30')
      .toArray()
      .map((r) => ({ ...r }));
  }

  topupStatus(userId: number, id: string) {
    const r = this.sql.exec('SELECT * FROM topups WHERE id = ? AND user_id = ?', id, userId).toArray()[0];
    return r ? { status: String(r.status), tickets: r.tickets === null ? null : Number(r.tickets) } : null;
  }

  /** Credits a GRAM transfer found on chain; the tx hash keeps it to once. */
  creditGram(id: string, nanoGram: number, txHash: string, ticketsPerGram: number): ApplyResult | null {
    const t = this.sql.exec(`SELECT * FROM topups WHERE id = ?`, id).toArray()[0];
    if (!t || t.status === 'credited') return null;
    const tickets = Math.floor((nanoGram / 1e9) * ticketsPerGram);
    if (tickets <= 0) return null;
    const nowSec = Math.floor(Date.now() / 1000);
    const userId = Number(t.user_id);
    const r = this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        `UPDATE topups SET status = 'credited', amount = ?, tickets = ?, tx_hash = ?, updated_at = ? WHERE id = ?`,
        nanoGram,
        tickets,
        txHash,
        nowSec,
        id,
      );
      return this.applyInTx(userId, tickets, 'topup', `gram:${txHash}`, `Пополнение: ${microsToDecimal(Math.floor(nanoGram / 1000))} GRAM`, nowSec);
    });
    const fund = Number(this.getKv('fund') ?? 0);
    this.setKv('fund', String(fund + Math.floor(nanoGram / 1000)));
    return r;
  }

  // --- Market and prize fund ---------------------------------------------

  private snapshot(): Snapshot | null {
    const raw = this.getKv(SNAPSHOT_KEY);
    return raw ? (JSON.parse(raw) as Snapshot) : null;
  }

  setFund(balanceGram: string): void {
    this.setKv('fund', String(toMicros(balanceGram) || 0));
  }

  private ordersOpen(): boolean {
    if (this.env.ORDERS_ENABLED === '1') return true;
    const at = Date.parse(this.env.ORDERS_OPEN_AT ?? '');
    return Number.isFinite(at) && Date.now() >= at;
  }

  /** Portals balance minus what open orders may still spend, micro-GRAM. */
  private available(ignoreSwitch = false): number {
    // While orders are switched off, nothing is in stock and nothing can be ordered.
    if (!ignoreSwitch && !this.ordersOpen()) return 0;
    const fund = Number(this.getKv('fund') ?? 0);
    const r = this.sql
      .exec(
        `SELECT COALESCE(SUM(CASE WHEN status = 'queued' THEN max_gram + fee_gram
                                  WHEN status = 'bought' THEN fee_gram ELSE 0 END), 0) AS n
         FROM orders WHERE status IN ${ACTIVE}`,
      )
      .one();
    return fund - Number(r.n);
  }

  /** GRAM spent or reserved today, micro-GRAM. */
  private spentToday(nowSec: number): number {
    const dayStart = Math.floor(nowSec / 86_400) * 86_400;
    const r = this.sql
      .exec(
        `SELECT COALESCE(SUM(COALESCE(paid_gram, max_gram) + fee_gram), 0) AS n FROM orders
         WHERE created_at >= ? AND status NOT IN ('refunded')`,
        dayStart,
      )
      .one();
    return Number(r.n);
  }

  market(): MarketResponse {
    const s = this.snapshot();
    if (!s) return { updatedAt: 0, gramUsd: '0', items: [] };
    const available = this.available();
    const dayLeft = toMicros(this.env.MAX_GRAM_PER_DAY ?? '20') - this.spentToday(Math.floor(Date.now() / 1000));
    const fee = toMicros(s.withdrawalFee ?? '0.45');
    const items = s.items
      .map((i) => {
        const need = maxGramMicros(i.floor, this.env) + fee;
        return { ...toItem(s, i, this.env), inStock: need <= available && need <= dayLeft };
      })
      .filter((i) => i.priceTickets > 0);
    return { updatedAt: s.updatedAt, gramUsd: s.gramUsd, items, stock: this.stockList(s) };
  }

  // --- Orders ------------------------------------------------------------

  private toOrder(r: Row): ApiOrder {
    return {
      id: String(r.id),
      kind: r.kind as ApiOrder['kind'],
      slug: String(r.slug),
      name: String(r.name),
      image: `https://fragment.com/file/gifts/${encodeURIComponent(String(r.slug))}/thumb.webp`,
      priceTickets: Number(r.price_tickets),
      status: r.status as OrderStatus,
      giftNumber: r.gift_number === null ? null : Number(r.gift_number),
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    };
  }

  orders(userId: number, limit = 30): ApiOrder[] {
    return this.sql
      .exec(`SELECT * FROM orders WHERE user_id = ? AND kind != 'pile' ORDER BY created_at DESC LIMIT ?`, userId, limit)
      .toArray()
      .map((r) => this.toOrder(r));
  }

  /** Checks that the fund can pay for a gift; returns what the order may spend. */
  private quote(collectionId: string, nowSec: number, ignoreSwitch = false) {
    const s = this.snapshot();
    const i = s?.items.find((x) => x.id === collectionId);
    if (!s || !i) throw new OrderError('not_found', 'Такого подарка нет в маркете.');
    const item = toItem(s, i, this.env);
    const maxGram = maxGramMicros(i.floor, this.env);
    const fee = toMicros(s.withdrawalFee ?? '0.45');
    if (maxGram + fee > this.available(ignoreSwitch)) {
      throw new OrderError('out_of_stock', 'Этот подарок сейчас закончился. Загляните позже.');
    }
    if (this.spentToday(nowSec) + maxGram + fee > toMicros(this.env.MAX_GRAM_PER_DAY ?? '20')) {
      throw new OrderError('daily_limit', 'Подарки на сегодня разобраны. Новые появятся завтра.');
    }
    return { item, maxGram, fee };
  }

  private insertOrder(
    userId: number,
    kind: 'buy' | 'lucky' | 'case' | 'pile',
    key: string,
    q: ReturnType<Bank['quote']>,
    priceTickets: number,
    nowSec: number,
  ): string {
    const id = randomId(9);
    this.sql.exec(
      `INSERT INTO orders (id, user_id, kind, key, collection_id, slug, name, price_tickets, max_gram,
                           fee_gram, status, next_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?)`,
      id,
      userId,
      kind,
      key,
      q.item.id,
      q.item.slug,
      q.item.name,
      priceTickets,
      q.maxGram,
      q.fee,
      nowSec,
      nowSec,
      nowSec,
    );
    return id;
  }

  private kick(): void {
    // Let the alarm handler pick the order up right away.
    void this.ctx.storage.setAlarm(Date.now() + 50);
  }

  // --- Пелимида (worker/src/pile.ts) ---------------------------------------

  /** Pays out a finished round, tells the winners and everyone watching. */
  private settlePile(nowSec = Math.floor(Date.now() / 1000)): Settled | null {
    const s = this.pile.settleIfDue(nowSec);
    if (!s) return null;
    this.pileChanged();
    for (const w of s.winners.slice(0, 10)) {
      if (!this.writeOk(w.userId)) continue;
      void notify(
        this.env,
        w.userId,
        `🏆 <b>Пелимида, раунд ${s.roundId}</b>\nВы на ${w.rank} месте: +${w.prize.toLocaleString('ru-RU')} билетов уже на балансе.`,
        'Открыть',
      );
    }
    return s;
  }

  /** Everyone following the pile refetches; the alarm follows the round clock. */
  private pileChanged(): void {
    const msg = JSON.stringify({ t: 'pile', at: Date.now() });
    for (const ws of this.ctx.getWebSockets('pile')) {
      try {
        ws.send(msg);
      } catch {
        /* closed */
      }
    }
    const end = this.pile.endsAt();
    if (end !== null) {
      void this.ctx.storage.getAlarm().then((at) => {
        if (at === null || at > end * 1000) return this.ctx.storage.setAlarm(Math.max(Date.now() + 50, end * 1000));
      });
    }
  }

  /** WebSocket for the pile's live updates (hibernating: idle sockets cost nothing). */
  async fetch(req: Request): Promise<Response> {
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], ['pile']);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async webSocketMessage(ws: WebSocket, msg: string | ArrayBuffer) {
    if (msg === 'ping') ws.send('pong');
  }

  async webSocketClose(ws: WebSocket, code: number) {
    try {
      ws.close(code, 'bye');
    } catch {
      /* already closed */
    }
  }

  pileState(userId: number | null): PileState {
    const nowSec = Math.floor(Date.now() / 1000);
    this.settlePile(nowSec);
    return this.pile.state(userId, nowSec);
  }

  /**
   * Throws a market gift into the round for its ticket price. The house then
   * buys that gift on Portals into the pile's stock, when the prize fund and
   * the day's limit allow; the throw counts either way.
   */
  pileThrow(userId: number, collectionId: string, key: string): Placed<{ balance: number; value: number; state: PileState }> {
    const nowSec = Math.floor(Date.now() / 1000);
    if (!this.userRow(userId)) return { ok: false, code: 'no_user', message: 'Войдите заново.' };
    this.settlePile(nowSec);
    const ref = `${userId}:${key}`;
    const seen = this.pile.findThrow(ref);
    if (seen) {
      return { ok: true, value: { balance: this.me(userId)?.balance ?? 0, value: Number(seen.value), state: this.pile.state(userId, nowSec) } };
    }
    const s = this.snapshot();
    const i = s?.items.find((x) => x.id === collectionId);
    if (!s || !i) return { ok: false, code: 'not_found', message: 'Такого подарка нет в маркете.' };
    const item = toItem(s, i, this.env);
    if (item.priceTickets <= 0) return { ok: false, code: 'not_found', message: 'Цена ещё не известна.' };
    let restock: ReturnType<Bank['quote']> | null = null;
    try {
      restock = this.quote(collectionId, nowSec);
    } catch {
      restock = null; // fund or day limit: the throw still counts, the pile just gets no new gift
    }
    try {
      const balance = this.ctx.storage.transactionSync(() => {
        this.pile.throwInTx(
          { userId, source: 'market', collectionId, slug: item.slug, name: item.name, number: null, value: item.priceTickets, ref, debit: true },
          nowSec,
        );
        // It stays with us, so nothing is reserved for sending it.
        if (restock) this.insertOrder(userId, 'pile', key, { ...restock, fee: 0 }, 0, nowSec);
        return this.me(userId)?.balance ?? 0;
      });
      if (restock) this.kick();
      this.pileChanged();
      return { ok: true, value: { balance, value: item.priceTickets, state: this.pile.state(userId, nowSec) } };
    } catch (e) {
      return this.placeError(e);
    }
  }

  pileClaim(userId: number): Placed<{ balance: number; amount: number }> {
    const r = this.pile.claim(userId, Math.floor(Date.now() / 1000));
    if (!r) return { ok: false, code: 'empty', message: 'Пока нечего забирать.' };
    this.pileChanged();
    return { ok: true, value: r };
  }

  /** Owner's switch: ends the open round now (it must have a throw) and pays it out. */
  pileEndNow(): Settled | null {
    const nowSec = Math.floor(Date.now() / 1000);
    this.sql.exec(`UPDATE pile_rounds SET ends_at = ? WHERE status = 'open' AND ends_at IS NOT NULL`, nowSec);
    return this.settlePile(nowSec);
  }

  pileAdmin() {
    return { rounds: this.pile.admin(), stock: this.sql.exec('SELECT * FROM stock ORDER BY added_at DESC LIMIT 100').toArray().map((r) => ({ ...r })) };
  }

  // --- The pile's stock: gifts the house holds, sold in the market ---------

  /** Today's ticket price of a stocked gift: its collection's market price, or one from its floor at intake. */
  private stockPrice(r: Row, s: Snapshot | null): number {
    const i = s?.items.find((x) => x.id === r.collection_id);
    if (s && i) return toItem(s, i, this.env).priceTickets;
    if (!s) return 0;
    return priceInTickets(toMicros(String(r.floor)), toMicros(s.gramUsd), {
      ticketUsdMicros: Number(this.env.TICKET_USD_MICROS ?? 100) || 100,
      bufferBps: Number(this.env.PRICE_BUFFER_BPS ?? 1500) || 1500,
    }, toMicros(s.withdrawalFee ?? '0.45'));
  }

  private stockView(r: Row, s: Snapshot | null): StockItem {
    return {
      id: String(r.id),
      collectionId: String(r.collection_id),
      slug: String(r.slug),
      name: String(r.name),
      number: r.number === null ? null : Number(r.number),
      priceTickets: this.stockPrice(r, s),
      unlockAt: Number(r.unlock_at),
      source: r.source as StockItem['source'],
    };
  }

  stockList(s = this.snapshot()): StockItem[] {
    return this.sql
      .exec(`SELECT * FROM stock WHERE status = 'available' ORDER BY added_at DESC LIMIT 200`)
      .toArray()
      .map((r) => this.stockView(r, s))
      .filter((x) => x.priceTickets > 0)
      .sort((a, b) => a.priceTickets - b.priceTickets);
  }

  private addStock(
    source: 'portals' | 'userbot',
    c: { id: string; slug: string; name: string; floor: string },
    number: number | null,
    extRef: string,
    unlockAt: number,
    fromUser: number | null,
    status: 'available' | 'held',
    nowSec: number,
  ): string {
    const id = randomId(9);
    this.sql.exec(
      `INSERT INTO stock (id, source, collection_id, slug, name, number, ext_ref, floor, unlock_at, status, from_user, added_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(source, ext_ref) DO NOTHING`,
      id,
      source,
      c.id,
      c.slug,
      c.name,
      number,
      extRef,
      c.floor,
      unlockAt,
      status,
      fromUser,
      nowSec,
    );
    return id;
  }

  /** Buys a gift from the pile's stock: it leaves at once, no Portals purchase needed. */
  stockBuy(userId: number, stockId: string, key: string): Placed<{ order: ApiOrder; balance: number }> {
    const nowSec = Math.floor(Date.now() / 1000);
    const existing = this.sql.exec('SELECT * FROM orders WHERE user_id = ? AND key = ?', userId, key).toArray()[0];
    if (existing) return { ok: true, value: { order: this.toOrder(existing), balance: this.me(userId)?.balance ?? 0 } };
    const r = this.sql.exec('SELECT * FROM stock WHERE id = ?', stockId).toArray()[0];
    if (!r || r.status !== 'available') return { ok: false, code: 'not_found', message: 'Этот подарок уже забрали.' };
    if (Number(r.unlock_at) > nowSec) {
      const h = Math.ceil((Number(r.unlock_at) - nowSec) / 3600);
      return { ok: false, code: 'locked', message: `Telegram отпустит этот подарок через ${h} ч.` };
    }
    const s = this.snapshot();
    const price = this.stockPrice(r, s);
    if (price <= 0) return { ok: false, code: 'not_found', message: 'Цена ещё не известна.' };
    const userbot = r.source === 'userbot';
    const fee = userbot ? 0 : toMicros(s?.withdrawalFee ?? '0.45');
    if (!userbot && fee > this.available()) return { ok: false, code: 'out_of_stock', message: 'Отправка подарков на минуту занята. Попробуйте позже.' };
    const botName = this.getKv('userbot:username');
    if (userbot && !botName) return { ok: false, code: 'out_of_stock', message: 'Склад сейчас не отвечает. Попробуйте позже.' };
    // The userbot can only send to someone it can find: by @username, or a player who has written to it.
    if (userbot && !this.userRow(userId)?.username && !this.sql.exec(`SELECT 1 FROM stock WHERE from_user = ? AND source = 'userbot' LIMIT 1`, userId).toArray().length) {
      return { ok: false, code: 'not_found', message: `Этот подарок отправляет @${botName}. Задайте себе @username в настройках Telegram и откройте приложение заново.` };
    }
    try {
      const id = randomId(9);
      const balance = this.ctx.storage.transactionSync(() => {
        this.sql.exec(
          `INSERT INTO orders (id, user_id, kind, key, collection_id, slug, name, price_tickets, max_gram, fee_gram, paid_gram,
                               nft_id, gift_number, status, next_at, created_at, updated_at, source, stock_id)
           VALUES (?, ?, 'buy', ?, ?, ?, ?, ?, 0, ?, 0, ?, ?, 'bought', ?, ?, ?, ?, ?)`,
          id,
          userId,
          key,
          String(r.collection_id),
          String(r.slug),
          String(r.name),
          price,
          fee,
          String(r.ext_ref),
          r.number,
          nowSec,
          nowSec,
          nowSec,
          userbot ? 'userbot' : 'portals',
          stockId,
        );
        this.sql.exec(`UPDATE stock SET status = 'reserved', order_id = ? WHERE id = ?`, id, stockId);
        return this.applyInTx(userId, -price, 'market_buy', id, `${r.name}${r.number ? ` #${r.number}` : ''}`, nowSec).balance;
      });
      if (!userbot) this.kick();
      this.pileChanged();
      return { ok: true, value: { order: this.toOrder(this.sql.exec('SELECT * FROM orders WHERE id = ?', id).one()), balance } };
    } catch (e) {
      return this.placeError(e);
    }
  }

  // --- Userbot: the Telegram account that takes players' own gifts ---------

  userbotHello(username: string): void {
    this.setKv('userbot:username', username.replace(/^@/, '').slice(0, 64));
    this.setKv('userbot:seen', String(Math.floor(Date.now() / 1000)));
    this.pileChanged();
  }

  /**
   * A player sent their own gift to the userbot: it joins the stock and is
   * thrown into the round at its bare floor value. Repeats are harmless.
   */
  userbotIntake(g: {
    msgId: number;
    fromId: number;
    fromName: string;
    slug: string;
    title: string;
    number: number;
    canTransferAt: number;
  }): { status: 'thrown' | 'seen' | 'unpriced'; value: number; name: string; roundId: number } {
    const nowSec = Math.floor(Date.now() / 1000);
    this.settlePile(nowSec);
    const ref = `gift:${g.msgId}`;
    const seen = this.pile.findThrow(ref);
    const roundId = this.pile.state(null, nowSec).round.id;
    if (seen) return { status: 'seen', value: Number(seen.value), name: String(seen.name), roundId };
    const s = this.snapshot();
    const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, '');
    const base = norm(g.slug.replace(/-\d+$/, ''));
    const c = s?.items.find((i) => norm(i.slug) === base || norm(i.name) === norm(g.title));
    const value = c && s ? ownGiftValue(toMicros(c.floor), toMicros(s.gramUsd), Number(this.env.TICKET_USD_MICROS ?? 100) || 100) : 0;
    const coll = c ?? { id: `tg:${base}`, slug: base, name: g.title, floor: '0' };
    this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        `INSERT OR IGNORE INTO users (id, first_name, balance, created_at, seen_at) VALUES (?, ?, 0, ?, ?)`,
        g.fromId,
        (g.fromName || 'Игрок').slice(0, 64),
        nowSec,
        nowSec,
      );
      this.addStock('userbot', coll, g.number, String(g.msgId), g.canTransferAt, g.fromId, value > 0 ? 'available' : 'held', nowSec);
      if (value > 0) {
        this.pile.throwInTx(
          { userId: g.fromId, source: 'gift', collectionId: coll.id, slug: coll.slug, name: coll.name, number: g.number, value, ref, debit: false },
          nowSec,
        );
      }
    });
    if (value <= 0) {
      if (this.env.OWNER_ID) {
        void notify(this.env, this.env.OWNER_ID, `⚠️ Юзербот получил ${g.title} #${g.number} от ${g.fromId}, но такой коллекции нет в маркете. Подарок отложен.`);
      }
      return { status: 'unpriced', value: 0, name: g.title, roundId };
    }
    this.pileChanged();
    return { status: 'thrown', value, name: coll.name, roundId };
  }

  /** Stock gifts the userbot must send now. */
  userbotJobs() {
    return this.sql
      .exec(`SELECT * FROM orders WHERE source = 'userbot' AND status = 'bought' ORDER BY created_at LIMIT 20`)
      .toArray()
      .map((o) => ({
        orderId: String(o.id),
        recipientId: Number(o.user_id),
        recipientUsername: (this.userRow(Number(o.user_id))?.username as string | null) ?? null,
        msgId: Number(o.nft_id),
        name: String(o.name),
        number: o.gift_number === null ? null : Number(o.gift_number),
        attempts: Number(o.attempts),
      }));
  }

  /**
   * The userbot's report on a job. Sent: delivered. Failed for good (the gift
   * is gone, or five tries failed): tickets back, and the gift stays in stock
   * only if the userbot still holds it.
   */
  async userbotDone(orderId: string, r: { ok: boolean; reason?: string; final?: boolean; stillOwned?: boolean }): Promise<{ status: string } | null> {
    const nowSec = Math.floor(Date.now() / 1000);
    const o = this.sql.exec(`SELECT * FROM orders WHERE id = ? AND source = 'userbot'`, orderId).toArray()[0];
    if (!o) return null;
    if (o.status !== 'bought') return { status: String(o.status) };
    if (r.ok) {
      this.setOrder(orderId, { status: 'delivered', note: null }, nowSec);
      this.sql.exec(`UPDATE stock SET status = 'gone' WHERE id = ?`, o.stock_id);
      this.pileChanged();
      await notify(
        this.env,
        Number(o.user_id),
        `🎁 <b>${o.name}${o.gift_number ? ` #${o.gift_number}` : ''}</b> уже у вас в Telegram — загляните в профиль, раздел «Подарки».`,
        'Мои подарки',
      );
      return { status: 'delivered' };
    }
    const attempts = Number(o.attempts) + 1;
    if (r.final || attempts >= 5) {
      this.refund(o, `userbot: ${r.reason ?? 'failed'}`, nowSec);
      this.sql.exec(`UPDATE stock SET status = ?, order_id = NULL WHERE id = ?`, r.stillOwned === false ? 'gone' : 'available', o.stock_id);
      this.pileChanged();
      return { status: 'refunded' };
    }
    this.setOrder(orderId, { attempts, note: r.reason ?? null }, nowSec);
    return { status: 'bought' };
  }

  placeBuy(
    userId: number,
    collectionId: string,
    key: string,
    nowSec = Math.floor(Date.now() / 1000),
  ): Placed<{ order: ApiOrder; balance: number }> {
    const existing = this.sql.exec('SELECT * FROM orders WHERE user_id = ? AND key = ?', userId, key).toArray()[0];
    if (existing) return { ok: true, value: { order: this.toOrder(existing), balance: this.me(userId)?.balance ?? 0 } };
    try {
      const q = this.quote(collectionId, nowSec);
      const result = this.ctx.storage.transactionSync(() => {
        const id = this.insertOrder(userId, 'buy', key, q, q.item.priceTickets, nowSec);
        const r = this.applyInTx(userId, -q.item.priceTickets, 'market_buy', id, q.item.name, nowSec);
        return { id, balance: r.balance };
      });
      this.kick();
      const row = this.sql.exec('SELECT * FROM orders WHERE id = ?', result.id).one();
      return { ok: true, value: { order: this.toOrder(row), balance: result.balance } };
    } catch (e) {
      return this.placeError(e);
    }
  }

  placeLucky(
    userId: number,
    collectionId: string,
    stake: number,
    key: string,
    nowSec = Math.floor(Date.now() / 1000),
  ): Placed<LuckyResponse> {
    const prev = this.sql.exec('SELECT * FROM lucky WHERE user_id = ? AND key = ?', userId, key).toArray()[0];
    if (prev) {
      const order = prev.order_id
        ? this.sql.exec('SELECT * FROM orders WHERE id = ?', prev.order_id).toArray()[0]
        : undefined;
      return {
        ok: true,
        value: {
          won: Boolean(prev.won),
          roll: Number(prev.roll),
          chanceRoll: Number(prev.chance_roll),
          rollSpace: ROLL_SPACE,
          stake: Number(prev.stake),
          balance: this.me(userId)?.balance ?? 0,
          order: order ? this.toOrder(order) : null,
        },
      };
    }
    try {
      // The fund must be able to pay even when the player wins.
      const q = this.quote(collectionId, nowSec);
      const lq = luckyQuote(q.item.priceTickets, stake, LUCKY_DEFAULTS);
      if (!lq) throw new OrderError('bad_stake', 'Ставка вне допустимых границ.');
      const roll = crypto.getRandomValues(new Uint32Array(1))[0] % ROLL_SPACE;
      const won = roll < lq.chanceRoll;
      const out = this.ctx.storage.transactionSync(() => {
        const luckyRef = `${userId}:${key}`;
        const r = this.applyInTx(userId, -stake, 'lucky_buy', luckyRef, `Лаки-бай: ${q.item.name}`, nowSec);
        // A won order is worth the full price: if the gift cannot be bought, that is what comes back.
        const orderId = won ? this.insertOrder(userId, 'lucky', key, q, q.item.priceTickets, nowSec) : null;
        this.sql.exec(
          `INSERT INTO lucky (user_id, key, collection_id, price_tickets, stake, chance_roll, roll, won, order_id, ts)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          userId,
          key,
          collectionId,
          q.item.priceTickets,
          stake,
          lq.chanceRoll,
          roll,
          won ? 1 : 0,
          orderId,
          nowSec,
        );
        return { balance: r.balance, orderId };
      });
      if (won) this.kick();
      const order = out.orderId ? this.toOrder(this.sql.exec('SELECT * FROM orders WHERE id = ?', out.orderId).one()) : null;
      return {
        ok: true,
        value: { won, roll, chanceRoll: lq.chanceRoll, rollSpace: ROLL_SPACE, stake, balance: out.balance, order },
      };
    } catch (e) {
      return this.placeError(e);
    }
  }

  private placeError(e: unknown): { ok: false; code: OrderError['code']; message: string } {
    if (e instanceof OrderError) return { ok: false, code: e.code, message: e.message };
    if (e instanceof InsufficientFunds) return { ok: false, code: 'no_funds', message: 'Не хватает билетов.' };
    throw e;
  }

  // --- Fulfilment (runs in the alarm, one Portals call at a time) ----------

  private setOrder(id: string, fields: Record<string, SqlStorageValue>, nowSec: number): void {
    const keys = Object.keys(fields);
    this.sql.exec(
      `UPDATE orders SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`,
      ...keys.map((k) => fields[k]),
      nowSec,
      id,
    );
  }

  private refund(o: Row, reason: string, nowSec: number): void {
    if (o.kind === 'pile') {
      // A restock the house could not buy: the throw already counted, nobody is owed.
      this.setOrder(String(o.id), { status: 'refunded', note: reason }, nowSec);
      return;
    }
    this.ctx.storage.transactionSync(() => {
      this.setOrder(String(o.id), { status: 'refunded', note: reason }, nowSec);
      // Buy orders return the price paid; a won Lucky Buy returns the full value of the prize.
      this.applyInTx(Number(o.user_id), Number(o.price_tickets), 'refund', String(o.id), `Возврат: ${o.name}`, nowSec);
    });
  }

  private async attention(o: Row, reason: string, nowSec: number): Promise<void> {
    this.setOrder(String(o.id), { status: 'attention', note: reason }, nowSec);
    if (this.env.OWNER_ID) {
      await notify(
        this.env,
        this.env.OWNER_ID,
        `⚠️ Заказ <code>${o.id}</code> (${o.name}) куплен, но не доставлен игроку ${o.user_id}.\n${reason}`,
      );
    }
  }

  /** One step of one order. Returns after at most two Portals calls. */
  private async step(o: Row, nowSec: number): Promise<void> {
    const id = String(o.id);
    const attempts = Number(o.attempts);
    const env = this.env;

    if (o.status === 'queued') {
      if (attempts >= 8) return this.refund(o, 'no_listing', nowSec);
      const maxPrice = microsToDecimal(Number(o.max_gram));
      const listings = (await portals.cheapest(env, String(o.collection_id), maxPrice)).filter(
        (n) =>
          n.price &&
          toMicros(n.price) <= Number(o.max_gram) &&
          (!n.unlocks_at || Date.parse(n.unlocks_at) <= Date.now()),
      );
      if (!listings.length) {
        this.setOrder(id, { attempts: attempts + 1, next_at: nowSec + 60 }, nowSec);
        return;
      }
      const pick = listings[0];
      await sleep(PORTALS_GAP_MS);
      const r = await portals.buy(env, pick.id, pick.price!);
      if (r.total_purchased >= 1) {
        this.setOrder(
          id,
          {
            status: 'bought',
            nft_id: pick.id,
            gift_number: pick.external_collection_number,
            paid_gram: toMicros(pick.price!),
            attempts: 0,
            next_at: nowSec,
          },
          nowSec,
        );
        const fund = Number(this.getKv('fund') ?? 0);
        this.setKv('fund', String(fund - toMicros(pick.price!)));
      } else {
        // Someone was faster or the price moved: look again shortly.
        this.setOrder(id, { attempts: attempts + 1, next_at: nowSec + 3 }, nowSec);
      }
      return;
    }

    if (o.status === 'bought' && o.kind === 'pile') {
      const s = this.snapshot();
      const c = s?.items.find((x) => x.id === o.collection_id);
      this.ctx.storage.transactionSync(() => {
        this.addStock(
          'portals',
          { id: String(o.collection_id), slug: String(o.slug), name: String(o.name), floor: c?.floor ?? microsToDecimal(Number(o.paid_gram ?? 0)) },
          o.gift_number === null ? null : Number(o.gift_number),
          String(o.nft_id),
          0,
          Number(o.user_id),
          'available',
          nowSec,
        );
        this.setOrder(id, { status: 'stocked' }, nowSec);
      });
      this.pileChanged();
      return;
    }

    if (o.status === 'bought') {
      if (attempts >= 5) return this.attention(o, 'withdraw failed 5 times', nowSec);
      const wid = await portals.withdraw(env, String(o.nft_id), Number(o.user_id));
      this.setOrder(id, { status: 'sending', withdrawal_id: wid, next_at: nowSec + 15 }, nowSec);
      const fund = Number(this.getKv('fund') ?? 0);
      this.setKv('fund', String(fund - Number(o.fee_gram)));
      return;
    }

    if (o.status === 'sending') {
      const s = await portals.withdrawalStatus(env, Number(o.withdrawal_id));
      if (s.status === 'completed') {
        this.setOrder(id, { status: 'delivered', note: null }, nowSec);
        if (o.stock_id) this.sql.exec(`UPDATE stock SET status = 'gone' WHERE id = ?`, o.stock_id);
        await notify(
          env,
          Number(o.user_id),
          `🎁 <b>${o.name} #${o.gift_number}</b> уже у вас в Telegram — загляните в профиль, раздел «Подарки».`,
          'Мои подарки',
        );
        return;
      }
      if (s.status === 'recovered' || s.status === 'errored') {
        // The gift came back to our Portals account; try sending it again.
        this.setOrder(id, { status: 'bought', attempts: attempts + 1, note: s.details ?? s.status, next_at: nowSec + 30 }, nowSec);
        return;
      }
      const age = nowSec - Number(o.updated_at);
      if (age > 6 * 3600) return this.attention(o, `withdrawal ${o.withdrawal_id} stuck: ${s.status}`, nowSec);
      this.setOrder(id, { next_at: nowSec + 30 }, nowSec);
    }
  }

  /** Safety net run by cron: an active order always has an alarm coming. */
  async ensureAlarm(): Promise<boolean> {
    if ((await this.ctx.storage.getAlarm()) !== null) return false;
    return this.scheduleAlarm(1000);
  }

  /** The next thing the alarm must do: an order step or the end of a pile round. */
  private nextWake(): number | null {
    const order = this.sql.exec(`SELECT MIN(next_at) AS t FROM orders WHERE ${DRIVEN}`).one().t as number | null;
    const pile = this.pile.endsAt();
    const times = [order, pile].filter((t): t is number => t !== null).map(Number);
    return times.length ? Math.min(...times) * 1000 : null;
  }

  /** Sets the alarm to the next wake, no sooner than `minDelayMs` from now. */
  private scheduleAlarm(minDelayMs: number): boolean {
    const at = this.nextWake();
    if (at === null) return false;
    void this.ctx.storage.setAlarm(Math.max(Date.now() + minDelayMs, at));
    return true;
  }

  async alarm(): Promise<void> {
    this.settlePile();
    const deadline = Date.now() + 20_000;
    for (;;) {
      const nowSec = Math.floor(Date.now() / 1000);
      const o = this.sql
        .exec(`SELECT * FROM orders WHERE ${DRIVEN} AND next_at <= ? ORDER BY next_at LIMIT 1`, nowSec)
        .toArray()[0];
      if (!o || Date.now() > deadline) break;
      try {
        await this.step(o, nowSec);
      } catch (e) {
        console.error('order step', o.id, o.status, e);
        if (e instanceof PortalsError && (e.status === 401 || e.status === 403) && o.status === 'queued') {
          // Key without write access, banned or expired: nothing will succeed, give the tickets back.
          this.refund(o, `portals ${e.code}`, nowSec);
        } else {
          this.setOrder(String(o.id), { attempts: Number(o.attempts) + 1, next_at: nowSec + 30 }, nowSec);
        }
      }
      await sleep(PORTALS_GAP_MS);
    }
    this.settlePile();
    this.scheduleAlarm(PORTALS_GAP_MS);
  }

  /** Counts AdsGram's server callbacks, so we can see whether its Reward URLs fire at all. */
  noteCallback(kind: 'reward' | 'task', result: string, userId = 0, nowSec = Math.floor(Date.now() / 1000)): void {
    const key = `adsgram:cb:${kind}`;
    const prev = JSON.parse(this.getKv(key) ?? '{"count":0}') as { count: number };
    // Seconds since this user's ad session started or was last credited: how late AdsGram calls.
    const a = this.sql.exec('SELECT last_at, pending_at FROM ads WHERE user_id = ?', userId).toArray()[0];
    const since = a ? nowSec - Math.max(Number(a.last_at ?? 0), Number(a.pending_at ?? 0)) : null;
    this.setKv(key, JSON.stringify({ count: prev.count + 1, lastAt: nowSec, last: result, secAfterAd: since }));
  }

  callbackStats() {
    const read = (k: string) => JSON.parse(this.getKv(`adsgram:cb:${k}`) ?? '{"count":0,"lastAt":null,"last":null}');
    const today = utcDay(Math.floor(Date.now() / 1000));
    const adsToday = Number(this.sql.exec('SELECT COALESCE(SUM(views), 0) AS n FROM ads WHERE day = ?', today).one().n);
    return { reward: read('reward'), task: read('task'), adsToday };
  }

  getKv(key: string): string | null {
    const r = this.sql.exec('SELECT v FROM kv WHERE k = ?', key).toArray()[0];
    return r ? String(r.v) : null;
  }

  setKv(key: string, value: string): void {
    this.sql.exec(
      'INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v',
      key,
      value,
    );
  }

  /** Manual correction by the owner; ref makes a retried call harmless. */
  adminCredit(userId: number, amount: number, ref: string, note: string): ApplyResult | null {
    if (!this.userRow(userId) || !Number.isSafeInteger(amount) || amount === 0) return null;
    return this.apply(userId, amount, 'admin', ref, note, Math.floor(Date.now() / 1000));
  }

  adminUsers(): { id: number; username: string | null; firstName: string; balance: number; writeOk: boolean }[] {
    return this.sql
      .exec('SELECT id, username, first_name, balance, write_ok FROM users ORDER BY created_at DESC LIMIT 50')
      .toArray()
      .map((r) => ({
        id: Number(r.id),
        username: (r.username as string | null) ?? null,
        firstName: String(r.first_name),
        balance: Number(r.balance),
        writeOk: Boolean(r.write_ok),
      }));
  }

  /**
   * Owner's test purchase: the cheapest gift the fund can pay for, sent to `userId`,
   * paid with tickets credited for the purpose, executed no earlier than notBeforeSec.
   * Works while orders are still switched off for players.
   */
  adminTestOrder(userId: number, notBeforeSec: number, maxTotalGram: string): Placed<{ order: ApiOrder }> {
    const nowSec = Math.floor(Date.now() / 1000);
    const s = this.snapshot();
    if (!s || !this.userRow(userId)) return { ok: false, code: 'no_user', message: 'no snapshot or user' };
    const fee = toMicros(s.withdrawalFee ?? '0.45');
    const cap = toMicros(maxTotalGram);
    const pick = s.items.find((i) => maxGramMicros(i.floor, this.env) + fee <= Math.min(cap, this.available(true)));
    if (!pick) return { ok: false, code: 'out_of_stock', message: 'nothing fits the cap and the fund' };
    try {
      const q = this.quote(pick.id, nowSec, true);
      const key = `owner-test-${notBeforeSec}`;
      const id = this.ctx.storage.transactionSync(() => {
        this.applyInTx(userId, q.item.priceTickets, 'admin', key, 'Билеты на тестовую покупку', nowSec);
        const orderId = this.insertOrder(userId, 'buy', key, q, q.item.priceTickets, nowSec);
        this.applyInTx(userId, -q.item.priceTickets, 'market_buy', orderId, q.item.name, nowSec);
        this.setOrder(orderId, { next_at: notBeforeSec, note: 'owner test' }, nowSec);
        return orderId;
      });
      this.scheduleAlarm(50);
      return { ok: true, value: { order: this.toOrder(this.sql.exec('SELECT * FROM orders WHERE id = ?', id).one()) } };
    } catch (e) {
      return this.placeError(e);
    }
  }

  adminOrders(status?: string): (ApiOrder & { userId: number; note: string | null })[] {
    const rows = status
      ? this.sql.exec('SELECT * FROM orders WHERE status = ? ORDER BY created_at DESC LIMIT 100', status).toArray()
      : this.sql.exec('SELECT * FROM orders ORDER BY created_at DESC LIMIT 100').toArray();
    return rows.map((r) => ({ ...this.toOrder(r), userId: Number(r.user_id), note: (r.note as string | null) ?? null }));
  }

  stats() {
    const one = (q: string) => Number(this.sql.exec(q).toArray()[0]?.n ?? 0);
    return {
      users: one('SELECT COUNT(*) AS n FROM users'),
      ledgerRows: one('SELECT COUNT(*) AS n FROM ledger'),
      ticketsInCirculation: one('SELECT COALESCE(SUM(balance), 0) AS n FROM users'),
      fundGram: microsToDecimal(Math.max(0, Number(this.getKv('fund') ?? 0))),
      availableGram: microsToDecimal(Math.max(0, this.available())),
      activeOrders: one(`SELECT COUNT(*) AS n FROM orders WHERE status IN ${ACTIVE}`),
      dbBytes: this.sql.databaseSize,
    };
  }
}
