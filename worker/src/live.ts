// Live tables: one Durable Object per game, shared by everyone online.
// Rounds advance on the object's alarm; players follow over WebSockets
// (hibernating, so idle sockets cost nothing). Tickets move only through
// the Bank: a bet is debited there first and only then shown on the table.

import { DurableObject } from 'cloudflare:workers';
import { roundRandom, sha256Hex, toHex } from '@lootgifts/shared/fair';
import {
  livePayout,
  potPrize,
  potWinner,
  ROULETTE_SLOTS,
  slotColor,
  type HoneypotState,
  type LiveColor,
  type LivePlayer,
  type RouletteState,
} from '@lootgifts/shared/live';
import { bank, int, type Env } from './env';

const ROULETTE_BET_MS = 15_000;
const ROULETTE_SPIN_MS = 7_000;
const HONEYPOT_RUN_MS = 30_000;
const HONEYPOT_DRAW_MS = 8_000;
/** A lone honeypot entry waits this long for a second player, then is refunded. */
const HONEYPOT_LONE_MS = 10 * 60_000;
const HISTORY = 12;

export type BetResult = { ok: true; balance: number } | { ok: false; code: string; message: string };

abstract class LiveTable<S extends { round: number; endsAt: number }> extends DurableObject<Env> {
  protected state!: S;
  /** The current round's secret; its SHA-256 is public in the state. */
  protected seed = '';
  protected loaded: Promise<void>;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.loaded = ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.get<{ state: S; seed: string }>('table');
      if (saved) {
        this.state = saved.state;
        this.seed = saved.seed;
      } else {
        const hash = await this.newSeed();
        this.state = { ...this.initial(1), hash };
      }
    });
  }

  protected abstract initial(round: number): S;
  protected abstract view(): S & { now: number };
  protected abstract tick(now: number): Promise<void>;

  protected async newSeed() {
    this.seed = toHex(crypto.getRandomValues(new Uint8Array(32)));
    return sha256Hex(this.seed);
  }

  protected async save() {
    await this.ctx.storage.put('table', { state: this.state, seed: this.seed });
  }

  protected broadcast() {
    const msg = JSON.stringify(this.view());
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(msg);
      } catch {
        /* closed */
      }
    }
  }

  protected async schedule(at: number) {
    await this.ctx.storage.setAlarm(Math.max(Date.now() + 50, at));
  }

  async snapshot() {
    await this.loaded;
    return this.view();
  }

  async fetch(req: Request): Promise<Response> {
    await this.loaded;
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    await this.wake();
    pair[1].send(JSON.stringify(this.view()));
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

  /** Makes sure the round clock is running while anyone watches or plays. */
  protected abstract wake(): Promise<void>;

  async alarm() {
    await this.loaded;
    await this.tick(Date.now());
  }

  protected watchers() {
    return this.ctx.getWebSockets().length;
  }
}

// --- Roulette -----------------------------------------------------------------

type RState = Omit<RouletteState, 'now'>;

export class RouletteTable extends LiveTable<RState> {
  protected initial(round: number): RState {
    return { game: 'roulette', round, phase: 'betting', endsAt: 0, hash: '', bets: [], slot: null, history: [] };
  }

  protected view() {
    return { ...this.state, now: Date.now() };
  }

  protected async wake() {
    if (this.state.endsAt === 0 || this.state.endsAt < Date.now() - 1000) {
      // Idle table: open a fresh betting window.
      if (this.state.phase === 'betting' && this.state.bets.length === 0) {
        this.state.hash = this.state.hash || (await sha256Hex(this.seed));
        this.state.endsAt = Date.now() + ROULETTE_BET_MS;
        await this.save();
        this.broadcast();
      }
      await this.schedule(this.state.endsAt);
    }
  }

  async bet(player: LivePlayer, color: LiveColor, amount: number): Promise<BetResult> {
    await this.loaded;
    if (!['red', 'black', 'green'].includes(color)) return { ok: false, code: 'bad_stake', message: 'Неизвестный цвет.' };
    const min = int(this.env.GAME_MIN_BET, 10);
    const max = int(this.env.GAME_MAX_BET, 1000);
    if (!Number.isSafeInteger(amount) || amount < min) return { ok: false, code: 'bad_stake', message: `Ставка от ${min} билетов.` };
    await this.wake();
    const s = this.state;
    if (s.phase !== 'betting' || Date.now() > s.endsAt - 300) {
      return { ok: false, code: 'closed', message: 'Ставки на этот раунд закрыты — дождитесь следующего.' };
    }
    const mine = s.bets.filter((b) => b.uid === player.uid).reduce((a, b) => a + b.amount, 0);
    if (mine + amount > max) return { ok: false, code: 'bad_stake', message: `За раунд не больше ${max} билетов.` };

    const round = s.round;
    const n = toHex(crypto.getRandomValues(new Uint8Array(6))); // unique per bet, even for taps in a row
    const r = await bank(this.env).liveDebit(player.uid, amount, `live-r:${round}:${player.uid}:${n}`, `Рулетка: ставка на ${color === 'red' ? 'красное' : color === 'black' ? 'чёрное' : 'зелёное'}`);
    if (!r.ok) return { ok: false, code: r.code, message: r.message };
    // The round may have moved on while the Bank answered: put the stake back.
    if (this.state.round !== round || this.state.phase !== 'betting') {
      await bank(this.env).liveCredit([
        { userId: player.uid, amount, ref: `live-r:${round}:${player.uid}:${n}:back`, note: 'Рулетка: возврат ставки', kind: 'refund' },
      ]);
      return { ok: false, code: 'closed', message: 'Ставки на этот раунд закрыты — дождитесь следующего.' };
    }
    const same = this.state.bets.find((b) => b.uid === player.uid && b.color === color);
    if (same) same.amount += amount;
    else this.state.bets.push({ ...player, color, amount });
    await this.save();
    this.broadcast();
    return { ok: true, balance: r.value.balance };
  }

  protected async tick(now: number) {
    const s = this.state;
    if (s.phase === 'betting' && now >= s.endsAt) {
      if (s.bets.length === 0 && this.watchers() === 0) {
        s.endsAt = 0; // nobody around: let the table sleep
        await this.save();
        return;
      }
      if (s.bets.length === 0) {
        s.endsAt = now + ROULETTE_BET_MS; // keep the window open for whoever watches
        await this.save();
        this.broadcast();
        return this.schedule(s.endsAt);
      }
      const rng = await roundRandom(this.seed, 'roulette', s.round);
      const slot = await rng.int(ROULETTE_SLOTS);
      s.phase = 'spinning';
      s.slot = slot;
      s.endsAt = now + ROULETTE_SPIN_MS;
      const wins = new Map<number, number>();
      for (const b of s.bets) {
        const p = livePayout(b.color, b.amount, slot);
        if (p > 0) wins.set(b.uid, (wins.get(b.uid) ?? 0) + p);
      }
      const color = slotColor(slot);
      await bank(this.env).liveCredit(
        [...wins].map(([uid, amount]) => ({
          userId: uid,
          amount,
          ref: `live-r:${s.round}:${uid}:win`,
          note: `Рулетка: выпало ${color === 'red' ? 'красное' : color === 'black' ? 'чёрное' : 'зелёное'}`,
        })),
      );
      await this.save();
      this.broadcast();
      return this.schedule(s.endsAt);
    }
    if (s.phase === 'spinning' && now >= s.endsAt) {
      const done = { round: s.round, slot: s.slot!, hash: s.hash, seed: this.seed };
      const hash = await this.newSeed();
      this.state = {
        ...this.initial(s.round + 1),
        hash,
        endsAt: this.watchers() ? now + ROULETTE_BET_MS : 0,
        history: [done, ...s.history].slice(0, HISTORY),
      };
      await this.save();
      this.broadcast();
      if (this.state.endsAt) return this.schedule(this.state.endsAt);
      return;
    }
    if (s.endsAt) await this.schedule(s.endsAt);
  }
}

// --- Honeypot -----------------------------------------------------------------

type HState = Omit<HoneypotState, 'now'> & { loneSince: number | null };

export class Honeypot extends LiveTable<HState> {
  protected initial(round: number): HState {
    return {
      game: 'honeypot',
      round,
      phase: 'waiting',
      endsAt: 0,
      hash: '',
      entries: [],
      total: 0,
      ticket: null,
      winner: null,
      history: [],
      loneSince: null,
    };
  }

  protected view() {
    const { loneSince: _lone, ...pub } = this.state;
    return { ...pub, now: Date.now() } as HState & { now: number };
  }

  protected async wake() {
    if (!this.state.hash) {
      this.state.hash = await sha256Hex(this.seed);
      await this.save();
    }
  }

  async bet(player: LivePlayer, amount: number): Promise<BetResult> {
    await this.loaded;
    await this.wake();
    const min = int(this.env.GAME_MIN_BET, 10);
    const max = int(this.env.GAME_MAX_BET, 1000);
    if (!Number.isSafeInteger(amount) || amount < min) return { ok: false, code: 'bad_stake', message: `Ставка от ${min} билетов.` };
    const s = this.state;
    if (s.phase === 'drawing' || (s.phase === 'running' && Date.now() > s.endsAt - 300)) {
      return { ok: false, code: 'closed', message: 'Банк уже разыгрывается — следующий раунд через пару секунд.' };
    }
    const mine = s.entries.find((e) => e.uid === player.uid)?.amount ?? 0;
    if (mine + amount > max) return { ok: false, code: 'bad_stake', message: `В один банк не больше ${max} билетов.` };

    const round = s.round;
    const ref = `live-h:${round}:${player.uid}:${toHex(crypto.getRandomValues(new Uint8Array(6)))}`;
    const r = await bank(this.env).liveDebit(player.uid, amount, ref, 'Honeypot: вклад в банк');
    if (!r.ok) return { ok: false, code: r.code, message: r.message };
    if (this.state.round !== round || this.state.phase === 'drawing') {
      await bank(this.env).liveCredit([{ userId: player.uid, amount, ref: `${ref}:back`, note: 'Honeypot: возврат', kind: 'refund' }]);
      return { ok: false, code: 'closed', message: 'Банк уже разыгрывается — следующий раунд через пару секунд.' };
    }
    const e = this.state.entries.find((x) => x.uid === player.uid);
    if (e) e.amount += amount;
    else this.state.entries.push({ ...player, amount });
    this.state.total += amount;

    const now = Date.now();
    if (this.state.phase === 'waiting') {
      if (this.state.entries.length >= 2) {
        this.state.phase = 'running';
        this.state.endsAt = now + HONEYPOT_RUN_MS;
        this.state.loneSince = null;
        await this.schedule(this.state.endsAt);
      } else if (this.state.loneSince === null) {
        this.state.loneSince = now;
        await this.schedule(now + HONEYPOT_LONE_MS);
      }
    }
    await this.save();
    this.broadcast();
    return { ok: true, balance: r.value.balance };
  }

  protected async tick(now: number) {
    const s = this.state;
    if (s.phase === 'waiting' && s.loneSince !== null && now >= s.loneSince + HONEYPOT_LONE_MS) {
      // Nobody joined: give the lone stake back and start over.
      await bank(this.env).liveCredit(
        s.entries.map((e) => ({ userId: e.uid, amount: e.amount, ref: `live-h:${s.round}:${e.uid}:lone`, note: 'Honeypot: никто не присоединился', kind: 'refund' as const })),
      );
      this.state = { ...this.initial(s.round + 1), hash: await this.newSeed(), history: s.history };
      await this.save();
      this.broadcast();
      return;
    }
    if (s.phase === 'running' && now >= s.endsAt) {
      const rng = await roundRandom(this.seed, 'honeypot', s.round);
      const ticket = await rng.int(s.total);
      const w = s.entries[potWinner(s.entries, ticket)];
      const prize = potPrize(s.total);
      await bank(this.env).liveCredit([
        { userId: w.uid, amount: prize, ref: `live-h:${s.round}:win`, note: `Honeypot: выигрыш банка ${s.total}` },
      ]);
      s.phase = 'drawing';
      s.ticket = ticket;
      s.winner = { uid: w.uid, name: w.name, photo: w.photo, prize };
      s.endsAt = now + HONEYPOT_DRAW_MS;
      await this.save();
      this.broadcast();
      return this.schedule(s.endsAt);
    }
    if (s.phase === 'drawing' && now >= s.endsAt) {
      const done = { round: s.round, winner: s.winner!.name, total: s.total, prize: s.winner!.prize, hash: s.hash, seed: this.seed };
      this.state = { ...this.initial(s.round + 1), hash: await this.newSeed(), history: [done, ...s.history].slice(0, HISTORY) };
      await this.save();
      this.broadcast();
      return;
    }
    if (s.endsAt > now) await this.schedule(s.endsAt);
  }
}
