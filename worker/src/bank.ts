// The single source of truth: users, balances, the ledger and ad limits.
// A Durable Object runs one request at a time, and transactionSync makes each
// balance change and its ledger row atomic, so balances cannot double-spend.

import { DurableObject } from 'cloudflare:workers';
import type { ApiUser, LedgerEntry, LedgerKind } from '@lootgifts/shared/api';
import type { Env } from './env';
import type { TelegramUser } from './crypto';
import { randomId } from './crypto';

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
`;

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

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(SCHEMA);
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
  adReward(userId: number, limits: AdLimits, nowSec = Math.floor(Date.now() / 1000)): AdRewardResult {
    const user = this.userRow(userId);
    if (!user) return { credited: false, reason: 'no_user', balance: 0 };
    const balance = Number(user.balance);
    const a = this.adRow(userId, nowSec);
    if (!a.pending) return { credited: false, reason: 'no_session', balance };
    const age = nowSec - a.pendingAt;
    if (age > limits.sessionTtlSec) {
      this.sql.exec('UPDATE ads SET pending = NULL, pending_at = NULL WHERE user_id = ?', userId);
      return { credited: false, reason: 'expired', balance };
    }
    if (age < limits.minWatchSec) return { credited: false, reason: 'too_fast', balance };
    if (a.views >= limits.dailyCap) return { credited: false, reason: 'cap', balance };

    const nonce = a.pending;
    return this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        `UPDATE ads SET day = ?, views = ?, last_at = ?, pending = NULL, pending_at = NULL
         WHERE user_id = ?`,
        a.day,
        a.views + 1,
        nowSec,
        userId,
      );
      const r = this.applyInTx(userId, limits.tickets, 'ad', `${userId}:${nonce}`, 'Просмотр рекламы', nowSec);
      return { credited: r.applied, balance: r.balance };
    });
  }

  adStatus(userId: number, nowSec = Math.floor(Date.now() / 1000)) {
    const a = this.adRow(userId, nowSec);
    return { viewsToday: a.views, lastAt: a.lastAt };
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

  stats() {
    const one = (q: string) => Number(this.sql.exec(q).toArray()[0]?.n ?? 0);
    return {
      users: one('SELECT COUNT(*) AS n FROM users'),
      ledgerRows: one('SELECT COUNT(*) AS n FROM ledger'),
      ticketsInCirculation: one('SELECT COALESCE(SUM(balance), 0) AS n FROM users'),
      dbBytes: this.sql.databaseSize,
    };
  }
}
