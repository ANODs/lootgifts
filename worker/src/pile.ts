// Пелимида inside the Bank: rounds, throws, royalties and prizes. The rules
// and the numbers are in shared/src/pile.ts. Everything here runs inside the
// Bank's Durable Object, so a throw, its royalties and its ledger row are one
// transaction.

import type { LedgerKind } from '@lootgifts/shared/api';
import {
  nextEnd,
  PILE_EXTEND_SEC,
  PILE_EXTEND_UNDER_SEC,
  PILE_PLACES,
  PILE_POT_BPS,
  PILE_REF_BPS,
  PILE_ROUND_SEC,
  PILE_ROYALTY_BPS,
  prizeFor,
  splitThrow,
  type PileEntry,
  type PileMe,
  type PileResult,
  type PileState,
  type PileThrowView,
} from '@lootgifts/shared/pile';

export const PILE_SCHEMA = `
CREATE TABLE IF NOT EXISTS pile_rounds (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at  INTEGER NOT NULL,
  ends_at     INTEGER,                    -- null until the first throw
  pot_milli   INTEGER NOT NULL DEFAULT 0, -- thousandths of a ticket
  volume      INTEGER NOT NULL DEFAULT 0, -- tickets thrown
  throws      INTEGER NOT NULL DEFAULT 0,
  status      TEXT    NOT NULL DEFAULT 'open', -- open | done
  settled_at  INTEGER,
  paid        INTEGER                     -- tickets paid as prizes
);
CREATE TABLE IF NOT EXISTS pile_players (
  round_id      INTEGER NOT NULL,
  user_id       INTEGER NOT NULL,
  sent          INTEGER NOT NULL DEFAULT 0,
  throws        INTEGER NOT NULL DEFAULT 0,
  royalty_milli INTEGER NOT NULL DEFAULT 0, -- earned in this round
  last_at       INTEGER NOT NULL,
  rank          INTEGER,                    -- set when the round is settled
  prize         INTEGER,
  PRIMARY KEY (round_id, user_id)
);
CREATE INDEX IF NOT EXISTS pile_rank ON pile_players(round_id, sent DESC, last_at);
CREATE TABLE IF NOT EXISTS pile_throws (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  round_id      INTEGER NOT NULL,
  user_id       INTEGER NOT NULL,
  source        TEXT    NOT NULL,           -- market | gift
  collection_id TEXT,
  slug          TEXT    NOT NULL,
  name          TEXT    NOT NULL,
  number        INTEGER,
  value         INTEGER NOT NULL,
  ref           TEXT    NOT NULL UNIQUE,    -- idempotency: user:key or gift:<telegram id>
  ts            INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pile_throws_round ON pile_throws(round_id, id);
CREATE TABLE IF NOT EXISTS pile_wallet (
  user_id       INTEGER PRIMARY KEY,
  pending_milli INTEGER NOT NULL DEFAULT 0,
  paid          INTEGER NOT NULL DEFAULT 0,
  claims        INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS stock (
  id            TEXT    PRIMARY KEY,
  source        TEXT    NOT NULL,           -- portals | userbot
  collection_id TEXT    NOT NULL,
  slug          TEXT    NOT NULL,
  name          TEXT    NOT NULL,
  number        INTEGER,
  ext_ref       TEXT    NOT NULL,           -- Portals nft id, or the userbot's message id of the gift
  floor         TEXT    NOT NULL,           -- GRAM floor when it came in (price fallback)
  unlock_at     INTEGER NOT NULL DEFAULT 0, -- Telegram lets it move from then on
  status        TEXT    NOT NULL,           -- available | reserved | gone | held
  from_user     INTEGER,
  order_id      TEXT,
  added_at      INTEGER NOT NULL,
  UNIQUE (source, ext_ref)
);
CREATE INDEX IF NOT EXISTS stock_status ON stock(status, added_at);
`;

type Row = Record<string, SqlStorageValue>;

/** What the pile needs from the Bank; every call runs inside the caller's transaction. */
export interface PileHost {
  sql: SqlStorage;
  tx<T>(fn: () => T): T;
  /** Bank.applyInTx: moves a balance and writes the ledger row; throws InsufficientFunds. */
  apply(userId: number, delta: number, kind: LedgerKind, ref: string | null, note: string | null, nowSec: number): { applied: boolean; balance: number };
  /** Who invited this player, if they still exist. */
  inviter(userId: number): number | null;
  /** Adds to the inviter's friends' share wallet, thousandths of a ticket. */
  refCredit(inviter: number, friend: number, milli: number): void;
  getKv(k: string): string | null;
}

export interface ThrowInput {
  userId: number;
  source: 'market' | 'gift';
  collectionId: string | null;
  slug: string;
  name: string;
  number: number | null;
  value: number;
  ref: string;
  /** Take `value` tickets from the thrower (a gift bought for tickets). */
  debit: boolean;
}

export interface Settled {
  roundId: number;
  winners: { userId: number; rank: number; prize: number }[];
}

const NAME = 'Пелимида';

export class PileBook {
  constructor(private h: PileHost) {}

  private get sql() {
    return this.h.sql;
  }

  /** The open round, created on first use. */
  private current(nowSec: number): Row {
    const r = this.sql.exec(`SELECT * FROM pile_rounds WHERE status = 'open' ORDER BY id DESC LIMIT 1`).toArray()[0];
    if (r) return r;
    this.sql.exec('INSERT INTO pile_rounds (started_at) VALUES (?)', nowSec);
    return this.sql.exec(`SELECT * FROM pile_rounds WHERE status = 'open' ORDER BY id DESC LIMIT 1`).one();
  }

  /** When the open round ends, seconds; null while it waits for its first throw. */
  endsAt(): number | null {
    const r = this.sql.exec(`SELECT ends_at FROM pile_rounds WHERE status = 'open' ORDER BY id DESC LIMIT 1`).toArray()[0];
    return r && r.ends_at !== null ? Number(r.ends_at) : null;
  }

  /** A throw already recorded under this ref, if any. */
  findThrow(ref: string): Row | undefined {
    return this.sql.exec('SELECT * FROM pile_throws WHERE ref = ?', ref).toArray()[0];
  }

  /**
   * Records a throw: takes the tickets (when bought), pays the royalties to
   * earlier throwers, the inviter's share and the pot, and moves the clock.
   * Runs inside the caller's transaction. Returns false when the ref was seen.
   */
  throwInTx(t: ThrowInput, nowSec: number): boolean {
    if (this.findThrow(t.ref)) return false;
    const round = this.current(nowSec);
    const roundId = Number(round.id);
    if (t.debit) {
      const r = this.h.apply(t.userId, -t.value, 'pile_throw', t.ref, `${NAME}: ${t.name}`, nowSec);
      if (!r.applied) return false;
    }

    const others = this.sql
      .exec('SELECT user_id, sent FROM pile_players WHERE round_id = ? AND user_id != ? AND sent > 0', roundId, t.userId)
      .toArray();
    const othersSent = others.reduce((a, o) => a + BigInt(Number(o.sent)), 0n);
    const inviter = this.h.inviter(t.userId);
    const split = splitThrow(t.value, othersSent > 0n, inviter !== null);

    // Royalties in proportion to what each earlier thrower has thrown; the
    // rounding left over goes to the pot. BigInt: sent × milli can pass 2^53.
    let paid = 0;
    if (split.royaltyMilli > 0) {
      for (const o of others) {
        const share = Number((BigInt(Number(o.sent)) * BigInt(split.royaltyMilli)) / othersSent);
        if (share <= 0) continue;
        paid += share;
        this.sql.exec(
          'INSERT INTO pile_wallet (user_id, pending_milli) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET pending_milli = pending_milli + excluded.pending_milli',
          Number(o.user_id),
          share,
        );
        this.sql.exec('UPDATE pile_players SET royalty_milli = royalty_milli + ? WHERE round_id = ? AND user_id = ?', share, roundId, Number(o.user_id));
      }
    }
    if (inviter !== null && split.refMilli > 0) this.h.refCredit(inviter, t.userId, split.refMilli);

    const pot = split.potMilli + (split.royaltyMilli - paid);
    const endsAt = nextEnd(round.ends_at === null ? null : Number(round.ends_at), nowSec);
    this.sql.exec(
      'UPDATE pile_rounds SET pot_milli = pot_milli + ?, volume = volume + ?, throws = throws + 1, ends_at = ? WHERE id = ?',
      pot,
      t.value,
      endsAt,
      roundId,
    );
    this.sql.exec(
      `INSERT INTO pile_players (round_id, user_id, sent, throws, last_at) VALUES (?, ?, ?, 1, ?)
       ON CONFLICT(round_id, user_id) DO UPDATE SET sent = sent + excluded.sent, throws = throws + 1, last_at = excluded.last_at`,
      roundId,
      t.userId,
      t.value,
      nowSec,
    );
    this.sql.exec(
      `INSERT INTO pile_throws (round_id, user_id, source, collection_id, slug, name, number, value, ref, ts)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      roundId,
      t.userId,
      t.source,
      t.collectionId,
      t.slug,
      t.name,
      t.number,
      t.value,
      t.ref,
      nowSec,
    );
    return true;
  }

  /** Pays out a round whose clock has run out and opens the next. Null when nothing is due. */
  settleIfDue(nowSec: number): Settled | null {
    const round = this.sql.exec(`SELECT * FROM pile_rounds WHERE status = 'open' ORDER BY id DESC LIMIT 1`).toArray()[0];
    if (!round || round.ends_at === null || Number(round.ends_at) > nowSec) return null;
    const roundId = Number(round.id);
    const pot = Number(round.pot_milli);
    return this.h.tx(() => {
      const top = this.sql
        .exec('SELECT user_id FROM pile_players WHERE round_id = ? AND sent > 0 ORDER BY sent DESC, last_at ASC LIMIT ?', roundId, PILE_PLACES)
        .toArray();
      const winners: Settled['winners'] = [];
      let paid = 0;
      top.forEach((p, i) => {
        const rank = i + 1;
        const userId = Number(p.user_id);
        const prize = prizeFor(pot, rank);
        this.sql.exec('UPDATE pile_players SET rank = ?, prize = ? WHERE round_id = ? AND user_id = ?', rank, prize, roundId, userId);
        if (prize > 0) {
          this.h.apply(userId, prize, 'pile_prize', `${roundId}:${userId}`, `${NAME}, раунд ${roundId}: ${rank} место`, nowSec);
          paid += prize;
          winners.push({ userId, rank, prize });
        }
      });
      this.sql.exec(`UPDATE pile_rounds SET status = 'done', settled_at = ?, paid = ? WHERE id = ?`, nowSec, paid, roundId);
      // Unfilled places and the thousandths start the next round's pot.
      this.sql.exec('INSERT INTO pile_rounds (started_at, pot_milli) VALUES (?, ?)', nowSec, pot - paid * 1000);
      return { roundId, winners };
    });
  }

  /** Moves the whole tickets of collected royalties to the balance. */
  claim(userId: number, nowSec: number): { amount: number; balance: number } | null {
    const w = this.sql.exec('SELECT * FROM pile_wallet WHERE user_id = ?', userId).toArray()[0];
    const whole = Math.floor(Number(w?.pending_milli ?? 0) / 1000);
    if (!w || whole < 1) return null;
    const claims = Number(w.claims) + 1;
    return this.h.tx(() => {
      this.sql.exec(
        'UPDATE pile_wallet SET pending_milli = pending_milli - ?, paid = paid + ?, claims = ? WHERE user_id = ?',
        whole * 1000,
        whole,
        claims,
        userId,
      );
      const r = this.h.apply(userId, whole, 'pile_royalty', `claim:${userId}:${claims}`, `${NAME}: роялти`, nowSec);
      return { amount: whole, balance: r.balance };
    });
  }

  private entries(roundId: number, potMilli: number, settled: boolean): PileEntry[] {
    return this.sql
      .exec(
        `SELECT p.user_id, p.sent, p.prize, u.first_name, u.photo_url FROM pile_players p LEFT JOIN users u ON u.id = p.user_id
         WHERE p.round_id = ? AND p.sent > 0 ORDER BY p.sent DESC, p.last_at ASC LIMIT ?`,
        roundId,
        PILE_PLACES,
      )
      .toArray()
      .map((r, i) => ({
        rank: i + 1,
        userId: Number(r.user_id),
        name: String(r.first_name ?? 'Игрок'),
        photo: (r.photo_url as string | null) ?? null,
        sent: Number(r.sent),
        prize: settled ? Number(r.prize ?? 0) : prizeFor(potMilli, i + 1),
      }));
  }

  private rankOf(roundId: number, userId: number): { rank: number; sent: number; royaltyMilli: number; prize: number | null } | null {
    const me = this.sql.exec('SELECT * FROM pile_players WHERE round_id = ? AND user_id = ?', roundId, userId).toArray()[0];
    if (!me || Number(me.sent) <= 0) return null;
    const ahead = Number(
      this.sql
        .exec(
          'SELECT COUNT(*) AS n FROM pile_players WHERE round_id = ? AND (sent > ? OR (sent = ? AND last_at < ?))',
          roundId,
          Number(me.sent),
          Number(me.sent),
          Number(me.last_at),
        )
        .one().n,
    );
    return {
      rank: me.rank !== null ? Number(me.rank) : ahead + 1,
      sent: Number(me.sent),
      royaltyMilli: Number(me.royalty_milli),
      prize: me.prize === null ? null : Number(me.prize),
    };
  }

  state(userId: number | null, nowSec: number): PileState {
    const round = this.current(nowSec);
    const roundId = Number(round.id);
    const pot = Number(round.pot_milli);
    const players = Number(this.sql.exec('SELECT COUNT(*) AS n FROM pile_players WHERE round_id = ? AND sent > 0', roundId).one().n);

    const recent: PileThrowView[] = this.sql
      .exec(
        `SELECT t.*, u.first_name, u.photo_url FROM pile_throws t LEFT JOIN users u ON u.id = t.user_id
         WHERE t.round_id = ? ORDER BY t.id DESC LIMIT 15`,
        roundId,
      )
      .toArray()
      .map((r) => ({
        id: Number(r.id),
        name: String(r.first_name ?? 'Игрок'),
        photo: (r.photo_url as string | null) ?? null,
        source: r.source as PileThrowView['source'],
        slug: String(r.slug),
        giftName: String(r.name),
        number: r.number === null ? null : Number(r.number),
        value: Number(r.value),
        ts: Number(r.ts),
      }));

    let me: PileMe | null = null;
    if (userId !== null) {
      const mine = this.rankOf(roundId, userId);
      const w = this.sql.exec('SELECT * FROM pile_wallet WHERE user_id = ?', userId).toArray()[0];
      me = {
        rank: mine?.rank ?? null,
        sent: mine?.sent ?? 0,
        prize: mine ? prizeFor(pot, mine.rank) : 0,
        royalty: Math.floor(Number(w?.pending_milli ?? 0) / 1000),
        royaltyRound: Math.floor((mine?.royaltyMilli ?? 0) / 1000),
        royaltyTotal: Number(w?.paid ?? 0),
      };
    }

    let last: PileResult | null = null;
    const done = this.sql.exec(`SELECT * FROM pile_rounds WHERE status = 'done' ORDER BY id DESC LIMIT 1`).toArray()[0];
    if (done) {
      const id = Number(done.id);
      const mine = userId !== null ? this.rankOf(id, userId) : null;
      last = {
        roundId: id,
        pot: Math.floor(Number(done.pot_milli) / 1000),
        settledAt: Number(done.settled_at),
        top: this.entries(id, Number(done.pot_milli), true).slice(0, 10),
        mine: mine ? { rank: mine.rank, sent: mine.sent, prize: mine.prize ?? 0 } : null,
      };
    }

    return {
      round: {
        id: roundId,
        endsAt: round.ends_at === null ? null : Number(round.ends_at),
        pot: Math.floor(pot / 1000),
        volume: Number(round.volume),
        throws: Number(round.throws),
        players,
      },
      top: this.entries(roundId, pot, false),
      recent,
      me,
      last,
      userbot: this.h.getKv('userbot:username'),
      now: nowSec,
      rules: {
        royaltyBps: PILE_ROYALTY_BPS,
        potBps: PILE_POT_BPS,
        refBps: PILE_REF_BPS,
        roundSec: PILE_ROUND_SEC,
        extendSec: PILE_EXTEND_SEC,
        extendUnderSec: PILE_EXTEND_UNDER_SEC,
      },
    };
  }

  admin() {
    return this.sql.exec('SELECT * FROM pile_rounds ORDER BY id DESC LIMIT 10').toArray().map((r) => ({ ...r }));
  }
}
