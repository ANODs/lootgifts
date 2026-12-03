// "Курс": the live price chart. One object for everyone. The path for each
// epoch comes from a seed whose hash is public an epoch ahead; the line is
// published once per column (every 2 s) while anyone watches or has a bet,
// and the object sleeps otherwise. Bets are debited in the Bank first.

import { DurableObject } from 'cloudflare:workers';
import {
  CHART_COL,
  CHART_EPOCH,
  CHART_MAX_OPEN,
  CHART_START_PRICE,
  CHART_TICK_MS,
  cellMult,
  colStart,
  epochPath,
  hitTick,
  type ChartBetView,
  type ChartState,
} from '@lootgifts/shared/chart';
import { sha256Hex, toHex } from '@lootgifts/shared/fair';
import type { LivePlayer } from '@lootgifts/shared/live';
import { bank, int, type Env } from './env';
import type { BetResult } from './live';

/** Ticks of the line sent with every update. */
const WINDOW = 72;
const HISTORY = 6;

interface Stored {
  /** Server time (ms) of tick 0; 0 while asleep. */
  t0: number;
  /** Tick the current run started at (always an epoch's first tick). */
  runFrom: number;
  epoch: number;
  /** Price before the epoch's first tick. */
  start: number;
  /** Seeds of `epoch` and `epoch + 1`, and their hashes. */
  seeds: [string, string];
  hashes: [string, string];
  bets: ChartBetView[];
  history: ChartState['history'];
  /** The current epoch has been shown to someone: it must never be replayed. */
  ran: boolean;
}

const newSeed = () => toHex(crypto.getRandomValues(new Uint8Array(32)));

export class ChartTable extends DurableObject<Env> {
  private s!: Stored;
  private paths: [Int32Array, Int32Array] | null = null;
  /** The finished epoch before the current one, for the line still on screen. */
  private prev: Int32Array | null = null;
  private loaded: Promise<void>;
  /** Bets being paid, so an alarm and a bet never settle the same one twice. */
  private settling = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.loaded = ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.get<Stored>('chart');
      if (saved) this.s = saved;
      else {
        const seeds: [string, string] = [newSeed(), newSeed()];
        this.s = {
          t0: 0,
          runFrom: 0,
          epoch: 0,
          start: CHART_START_PRICE,
          seeds,
          hashes: [await sha256Hex(seeds[0]), await sha256Hex(seeds[1])],
          bets: [],
          history: [],
          ran: false,
        };
        await this.save();
      }
    });
  }

  private async save() {
    await this.ctx.storage.put('chart', this.s);
  }

  private async ensurePaths() {
    if (this.paths) return this.paths;
    const p0 = await epochPath(this.s.seeds[0], this.s.epoch, this.s.start);
    const p1 = await epochPath(this.s.seeds[1], this.s.epoch + 1, p0[CHART_EPOCH - 1]);
    this.paths = [p0, p1];
    const h = this.s.history[0];
    if (h && h.epoch === this.s.epoch - 1) this.prev = await epochPath(h.seed, h.epoch, h.start);
    return this.paths;
  }

  /** Price at a tick of the current or next epoch; the start price just before the current one. */
  private priceAt(t: number): number | undefined {
    const p = this.paths!;
    const base = this.s.epoch * CHART_EPOCH;
    if (t === base - 1) return this.s.start;
    if (t >= base - CHART_EPOCH && t < base) return this.prev?.[t - base + CHART_EPOCH];
    if (t >= base && t < base + CHART_EPOCH) return p[0][t - base];
    if (t >= base + CHART_EPOCH && t < base + 2 * CHART_EPOCH) return p[1][t - base - CHART_EPOCH];
    return undefined;
  }

  /** The last published tick: the start of the column the clock is in. */
  private pubAt(now: number): number {
    const cur = Math.floor((now - this.s.t0) / CHART_TICK_MS);
    return Math.max(this.s.runFrom, Math.floor(cur / CHART_COL) * CHART_COL);
  }

  /** Moves to the next epoch: reveals the finished seed and commits a new one. */
  private async roll() {
    const [p0, p1] = await this.ensurePaths();
    this.s.history = [{ epoch: this.s.epoch, start: this.s.start, hash: this.s.hashes[0], seed: this.s.seeds[0] }, ...this.s.history].slice(0, HISTORY);
    const seed = newSeed();
    this.s.start = p0[CHART_EPOCH - 1];
    this.s.epoch += 1;
    this.s.seeds = [this.s.seeds[1], seed];
    this.s.hashes = [this.s.hashes[1], await sha256Hex(seed)];
    this.prev = p0;
    this.paths = [p1, await epochPath(seed, this.s.epoch + 1, p1[CHART_EPOCH - 1])];
  }

  /** Starts the clock if the table sleeps: the run begins at the next epoch's first tick. */
  private async wake() {
    if (this.s.t0) {
      await this.ensurePaths();
      return;
    }
    // The epoch that was partly played when the table fell asleep is finished and revealed.
    if (this.s.ran) await this.roll();
    else await this.ensurePaths();
    this.s.ran = true;
    this.s.runFrom = this.s.epoch * CHART_EPOCH;
    this.s.t0 = Date.now() - this.s.runFrom * CHART_TICK_MS;
    await this.save();
    await this.ctx.storage.setAlarm(this.s.t0 + (this.s.runFrom + CHART_COL) * CHART_TICK_MS + 30);
  }

  private view(now = Date.now()): ChartState {
    const pub = this.s.t0 ? this.pubAt(now) : this.s.runFrom;
    const from = Math.max(this.s.runFrom - 1, pub - WINDOW);
    const ticks: number[] = [];
    for (let t = from; t <= pub; t++) ticks.push(this.priceAt(t) ?? this.s.start);
    // (Only a run's very first tick has no price before it; it is the run's start.)
    return {
      game: 'chart',
      now,
      t0: this.s.t0,
      pub,
      from,
      ticks,
      epoch: this.s.epoch,
      hash: this.s.hashes[0],
      nextHash: this.s.hashes[1],
      bets: this.s.bets,
      history: this.s.history,
    };
  }

  private broadcast() {
    const msg = JSON.stringify(this.view());
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(msg);
      } catch {
        /* closed */
      }
    }
  }

  async snapshot() {
    await this.loaded;
    await this.ensurePaths();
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

  async bet(player: LivePlayer, col: number, row: number, amount: number): Promise<BetResult & { bet?: ChartBetView }> {
    await this.loaded;
    const min = int(this.env.GAME_MIN_BET, 10);
    const max = int(this.env.GAME_MAX_BET, 1000);
    if (!Number.isSafeInteger(amount) || amount < min || amount > max) {
      return { ok: false, code: 'bad_stake', message: `Ставка — от ${min} до ${max} билетов.` };
    }
    if (!Number.isSafeInteger(col) || !Number.isSafeInteger(row)) return { ok: false, code: 'bad_stake', message: 'Неизвестная клетка.' };
    await this.wake();
    if (this.s.bets.filter((b) => b.uid === player.uid && b.state === 'open').length >= CHART_MAX_OPEN) {
      return { ok: false, code: 'bad_stake', message: `Не больше ${CHART_MAX_OPEN} открытых ставок.` };
    }
    const pub = this.pubAt(Date.now());
    const mult = cellMult(pub, this.priceAt(pub)!, col, row);
    if (!mult) return { ok: false, code: 'closed', message: 'Эта клетка уже закрыта — выберите дальше.' };

    const id = toHex(crypto.getRandomValues(new Uint8Array(6)));
    const ref = `live-g:${id}`;
    const r = await bank(this.env).liveDebit(player.uid, amount, ref, `Курс: ставка ×${(mult / 100).toFixed(2)}`);
    if (!r.ok) return { ok: false, code: r.code, message: r.message };
    // The column must still be ahead of the line once the stake is in.
    if (!this.s.t0 || colStart(col) <= this.pubAt(Date.now())) {
      await bank(this.env).liveCredit([{ userId: player.uid, amount, ref: `${ref}:back`, note: 'Курс: возврат ставки', kind: 'refund' }]);
      return { ok: false, code: 'closed', message: 'Не успели — клетка закрылась.' };
    }
    const bet: ChartBetView = { id, uid: player.uid, name: player.name, col, row, amount, mult, state: 'open' };
    this.s.bets.push(bet);
    await this.save();
    this.broadcast();
    return { ok: true, balance: r.value.balance, bet };
  }

  /** Pays bets whose cell the published line has passed through, closes the ones it missed. */
  private async settle(pub: number) {
    if (this.settling) return;
    this.settling = true;
    try {
      const pay: { userId: number; amount: number; ref: string; note: string }[] = [];
      for (const b of this.s.bets) {
        if (b.state !== 'open' || colStart(b.col) > pub) continue;
        if (hitTick(b.col, b.row, (t) => this.priceAt(t), pub) !== null) {
          b.state = 'won';
          pay.push({ userId: b.uid, amount: Math.floor((b.amount * b.mult) / 100), ref: `live-g:${b.id}:win`, note: `Курс: клетка ×${(b.mult / 100).toFixed(2)}` });
        } else if (colStart(b.col) + CHART_COL - 1 <= pub) b.state = 'lost';
      }
      // Settled bets stay on the board for a while so the app can show them.
      this.s.bets = this.s.bets.filter((b) => b.state === 'open' || colStart(b.col) + CHART_COL >= pub - WINDOW);
      if (pay.length) {
        try {
          await bank(this.env).liveCredit(pay);
        } catch (e) {
          // Not paid: reopen them, the next update pays (the refs make it once only).
          const ids = new Set(pay.map((p) => p.ref.slice('live-g:'.length, -':win'.length)));
          for (const b of this.s.bets) if (ids.has(b.id)) b.state = 'open';
          throw e;
        }
      }
    } finally {
      this.settling = false;
    }
  }

  async alarm() {
    await this.loaded;
    if (!this.s.t0) return;
    await this.ensurePaths();
    const now = Date.now();
    const pub = this.pubAt(now);
    // Settle each epoch the line has gone through before its path is dropped.
    for (;;) {
      const end = (this.s.epoch + 1) * CHART_EPOCH - 1;
      await this.settle(Math.min(pub, end));
      if (pub <= end) break;
      await this.roll();
    }

    const open = this.s.bets.some((b) => b.state === 'open');
    if (!open && this.ctx.getWebSockets().length === 0) {
      // Nobody watches and nothing is at stake: stop the clock until someone comes back.
      this.s.t0 = 0;
      await this.save();
      return;
    }
    await this.save();
    this.broadcast();
    await this.ctx.storage.setAlarm(this.s.t0 + (pub + CHART_COL) * CHART_TICK_MS + 30);
  }
}
