// Курс: one live price line for everyone. Ahead of it is a grid — a column is
// two seconds, a row a price band. Tap a cell to bet the line passes through
// it; the closer and sooner, the smaller the multiplier.
//
// The line is drawn a few ticks behind the server's published price, so it
// always has data to move smoothly; the grid's multipliers come from the
// published price, same as the server's.

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CHART_COL,
  CHART_MAX_ROWS,
  CHART_ROW,
  CHART_TICK_MS,
  colStart,
  gridMults,
  hitTick,
  rowOf,
  type ChartBetView,
} from '@lootgifts/shared/chart';
import { formatTickets } from '@lootgifts/shared/pricing';
import { api, ApiError } from '../api';
import { play } from '../sound';
import { credit } from '../Topup';
import { getState, setState, useStore } from '../store';
import { haptic } from '../tg';
import { useLive } from '../useLive';
import { BetChips } from '../ui';

/** How far (ticks) the drawn line runs behind the server clock. */
const DELAY = 12;
/** Ticks visible left of the line's tip, and right of it. */
const BEHIND = 14;
const AHEAD = 60;
const ROW_PX = 30;
const HEIGHT = 420;
/** A cell needs this many ticks of headroom before its column starts, so the bet lands in time. */
const HEADROOM = 4;

const fmtPrice = (p: number) => (p / 100).toFixed(2);
const fmtMult = (m: number) => `×${m >= 1000 ? Math.round(m / 100) : (m / 100).toFixed(m >= 200 ? 1 : 2).replace(/\.?0+$/, '')}`;
const key = (col: number, row: number) => `${col}:${row}`;

interface Pending {
  col: number;
  row: number;
  amount: number;
}

export function Chart() {
  const me = useStore((s) => s.user);
  const status = useStore((s) => s.status);
  const maxBet = useStore((s) => s.config?.games.maxBet) ?? 1000;
  const { state, online, serverNow } = useLive('chart');
  const [amount, setAmount] = useState(50);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending[]>([]);

  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const prices = useRef(new Map<number, number>());
  /** Bets whose result the player has already seen; ids → when. */
  const shown = useRef(new Map<string, { at: number; won: boolean }>());

  // Keep every tick we have been sent.
  useEffect(() => {
    if (!state) return;
    const m = prices.current;
    state.ticks.forEach((p, i) => m.set(state.from + i, p));
    for (const t of m.keys()) if (t < state.pub - 400) m.delete(t);
  }, [state]);

  // Multipliers for the open cells, from the published price.
  const mults = useMemo(() => {
    const out = new Map<string, number>();
    if (!state || !state.t0) return out;
    const price = state.ticks[state.ticks.length - 1];
    const base = rowOf(price);
    for (const { col, mults: ms } of gridMults(state.pub, price, base - CHART_MAX_ROWS, base + CHART_MAX_ROWS)) {
      ms.forEach((m, i) => m && out.set(key(col, base - CHART_MAX_ROWS + i), m));
    }
    return out;
  }, [state?.pub, state?.t0]); // eslint-disable-line react-hooks/exhaustive-deps

  // Everything the drawing loop reads, without restarting it.
  const live = useRef({ state, mults, pending, me: me?.id ?? 0, amount });
  live.current = { state, mults, pending, me: me?.id ?? 0, amount };

  const tap = useRef<(x: number, y: number) => void>(() => {});

  useEffect(() => {
    const cv = canvas.current!;
    const ctx = cv.getContext('2d')!;
    let raf = 0;
    let cam = NaN;
    let last = performance.now();
    let W = 0;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const resize = () => {
      W = box.current!.clientWidth;
      cv.width = W * dpr;
      cv.height = HEIGHT * dpr;
      cv.style.width = `${W}px`;
      cv.style.height = `${HEIGHT}px`;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(box.current!);

    const priceAt = (t: number) => prices.current.get(t);
    let geo = { disp: 0, xNow: 0, ppt: 1, cam: 0 };

    tap.current = (x, y) => {
      const { state: s, mults: ms } = live.current;
      if (!s || !s.t0) return;
      const tick = geo.disp + (x - geo.xNow) / geo.ppt;
      const col = Math.floor((tick + 0.5) / CHART_COL);
      const price = geo.cam + (HEIGHT / 2 - y) / (ROW_PX / CHART_ROW);
      const row = Math.floor((price + 0.5) / CHART_ROW);
      const m = ms.get(key(col, row));
      const serverTick = (serverNow() - s.t0) / CHART_TICK_MS;
      if (!m || colStart(col) - serverTick < HEADROOM) {
        haptic.warning();
        return;
      }
      place(col, row);
    };

    const frame = (nowMs: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.1, (nowMs - last) / 1000);
      last = nowMs;
      const { state: s, mults: ms, pending: pend, me: myId } = live.current;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, HEIGHT);
      if (!s || !s.t0) return;

      // Where the line is now: behind the server clock, never past what was published.
      const newest = s.from + s.ticks.length - 1;
      let disp = (serverNow() - s.t0) / CHART_TICK_MS - DELAY;
      disp = Math.max(s.from, Math.min(disp, newest));
      const t0 = Math.floor(disp);
      const a = priceAt(t0) ?? s.ticks[0];
      const b = priceAt(t0 + 1) ?? a;
      const tip = a + (b - a) * (disp - t0);
      cam = Number.isNaN(cam) ? tip : cam + (tip - cam) * Math.min(1, dt * 2.5);

      const xNow = Math.round(W * 0.2);
      const ppt = (W - xNow) / AHEAD;
      const ppu = ROW_PX / CHART_ROW;
      geo = { disp, xNow, ppt, cam };
      const X = (t: number) => xNow + (t - disp) * ppt;
      const Y = (p: number) => HEIGHT / 2 - (p - cam) * ppu;

      const colA = Math.floor((disp - BEHIND) / CHART_COL);
      const colB = Math.ceil((disp + AHEAD) / CHART_COL);
      const rowA = rowOf(cam - (HEIGHT / 2 / ppu)) - 1;
      const rowB = rowOf(cam + (HEIGHT / 2 / ppu)) + 1;
      const serverTick = (serverNow() - s.t0) / CHART_TICK_MS;

      // Grid and open cells.
      ctx.font = '700 10px "Manrope Variable", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let col = colA; col <= colB; col++) {
        const x0 = X(colStart(col) - 0.5);
        const x1 = X(colStart(col) + CHART_COL - 0.5);
        const open = colStart(col) - serverTick >= HEADROOM;
        for (let row = rowA; row <= rowB; row++) {
          const y1 = Y(row * CHART_ROW - 0.5);
          const y0 = Y((row + 1) * CHART_ROW - 0.5);
          const m = ms.get(key(col, row));
          ctx.strokeStyle = 'rgba(255,255,255,0.05)';
          ctx.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0 - 1, y1 - y0 - 1);
          if (m && open) {
            const heat = Math.min(1, Math.log(m / 100) / Math.log(50));
            ctx.fillStyle = `rgba(${Math.round(106 + 149 * heat)},${Math.round(168 - 76 * heat)},${Math.round(255 - 133 * heat)},${0.05 + 0.1 * heat})`;
            ctx.fillRect(x0 + 1.5, y0 + 1.5, x1 - x0 - 3, y1 - y0 - 3);
            ctx.fillStyle = `rgba(245,240,255,${0.45 + 0.4 * heat})`;
            ctx.fillText(fmtMult(m), (x0 + x1) / 2, (y0 + y1) / 2);
          }
        }
      }

      // Bets on the board.
      const others = new Map<string, number>();
      for (const bet of s.bets) {
        if (bet.uid !== myId) {
          others.set(key(bet.col, bet.row), (others.get(key(bet.col, bet.row)) ?? 0) + 1);
          continue;
        }
        drawBet(bet);
      }
      for (const p of pend) {
        const x0 = X(colStart(p.col) - 0.5);
        const x1 = X(colStart(p.col) + CHART_COL - 0.5);
        const y0 = Y((p.row + 1) * CHART_ROW - 0.5);
        const y1 = Y(p.row * CHART_ROW - 0.5);
        ctx.strokeStyle = `rgba(255,197,71,${0.5 + 0.5 * Math.sin(nowMs / 90)})`;
        ctx.lineWidth = 2;
        ctx.strokeRect(x0 + 2, y0 + 2, x1 - x0 - 4, y1 - y0 - 4);
        ctx.lineWidth = 1;
      }
      for (const [k, n] of others) {
        const [col, row] = k.split(':').map(Number);
        const x = X(colStart(col) + CHART_COL - 0.5) - 6;
        const y = Y((row + 1) * CHART_ROW - 0.5) + 6;
        ctx.fillStyle = '#c48bff';
        ctx.beginPath();
        ctx.arc(x, y, n > 1 ? 5 : 3.5, 0, Math.PI * 2);
        ctx.fill();
      }

      function drawBet(bet: ChartBetView) {
        const x0 = X(colStart(bet.col) - 0.5);
        const x1 = X(colStart(bet.col) + CHART_COL - 0.5);
        const y0 = Y((bet.row + 1) * CHART_ROW - 0.5);
        const y1 = Y(bet.row * CHART_ROW - 0.5);
        if (x1 < 0 || x0 > W) return;
        // The result shows when the drawn line gets there, not when the server knew it.
        const hit = hitTick(bet.col, bet.row, priceAt, Math.floor(disp));
        const over = hit === null && Math.floor(disp) >= colStart(bet.col) + CHART_COL - 1;
        const seen = shown.current.get(bet.id);
        if (!seen && (hit !== null || over)) {
          shown.current.set(bet.id, { at: nowMs, won: hit !== null });
          announce(bet, hit !== null);
        }
        const won = hit !== null;
        ctx.fillStyle = won ? 'rgba(75,227,160,0.9)' : over ? 'rgba(255,92,122,0.25)' : 'rgba(255,197,71,0.92)';
        roundRect(ctx, x0 + 2, y0 + 2, x1 - x0 - 4, y1 - y0 - 4, 7);
        ctx.fill();
        ctx.fillStyle = won ? '#06281a' : over ? 'rgba(255,255,255,0.55)' : '#3a2400';
        ctx.font = '800 10px "Manrope Variable", system-ui, sans-serif';
        ctx.fillText(won ? `+${short(Math.floor((bet.amount * bet.mult) / 100))}` : short(bet.amount), (x0 + x1) / 2, (y0 + y1) / 2 - 5);
        ctx.font = '700 9px "Manrope Variable", system-ui, sans-serif';
        ctx.fillText(fmtMult(bet.mult), (x0 + x1) / 2, (y0 + y1) / 2 + 6);
        const t = seen ? (nowMs - seen.at) / 700 : 1;
        if (seen?.won && t < 1) {
          ctx.strokeStyle = `rgba(75,227,160,${1 - t})`;
          ctx.lineWidth = 3;
          const g = 10 * t;
          roundRect(ctx, x0 - g, y0 - g, x1 - x0 + 2 * g, y1 - y0 + 2 * g, 10);
          ctx.stroke();
          ctx.lineWidth = 1;
        }
      }

      // The columns already closed for bets.
      const firstOpen = X(Math.ceil((serverTick + HEADROOM) / CHART_COL) * CHART_COL - 0.5);
      const grad = ctx.createLinearGradient(xNow, 0, firstOpen, 0);
      grad.addColorStop(0, 'rgba(18,15,26,0.55)');
      grad.addColorStop(1, 'rgba(18,15,26,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(xNow, 0, Math.max(0, firstOpen - xNow), HEIGHT);

      // The line.
      ctx.save();
      ctx.beginPath();
      let started = false;
      for (let t = Math.max(s.from, Math.floor(disp - BEHIND) - 1); t <= t0; t++) {
        const p = priceAt(t);
        if (p === undefined) continue;
        if (started) ctx.lineTo(X(t), Y(p));
        else ctx.moveTo(X(t), Y(p));
        started = true;
      }
      ctx.lineTo(xNow, Y(tip));
      ctx.strokeStyle = '#ffc547';
      ctx.lineWidth = 2.5;
      ctx.lineJoin = 'round';
      ctx.shadowColor = '#ffc547';
      ctx.shadowBlur = 12;
      ctx.stroke();
      ctx.restore();

      // Price marker.
      ctx.setLineDash([3, 5]);
      ctx.strokeStyle = 'rgba(255,197,71,0.35)';
      ctx.beginPath();
      ctx.moveTo(xNow, Y(tip));
      ctx.lineTo(W, Y(tip));
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#ffc547';
      ctx.beginPath();
      ctx.arc(xNow, Y(tip), 5, 0, Math.PI * 2);
      ctx.fill();
      const label = fmtPrice(Math.round(tip));
      ctx.font = '800 11px "Manrope Variable", system-ui, sans-serif';
      const lw = ctx.measureText(label).width + 12;
      ctx.fillStyle = '#ffc547';
      roundRect(ctx, 4, Y(tip) - 10, lw, 20, 6);
      ctx.fill();
      ctx.fillStyle = '#3a2400';
      ctx.textAlign = 'left';
      ctx.fillText(label, 10, Y(tip) + 0.5);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [serverNow]); // eslint-disable-line react-hooks/exhaustive-deps

  function announce(bet: ChartBetView, won: boolean) {
    if (won) {
      haptic.success();
      play(bet.mult >= 1000 ? 'bigwin' : 'win');
      api
        .me()
        .then((m) => credit(m.balance))
        .catch(() => {});
    } else {
      haptic.soft();
    }
  }

  async function place(col: number, row: number) {
    const amt = live.current.amount;
    if (amt > getState().balance) {
      setError('Не хватает билетов.');
      haptic.error();
      return;
    }
    if (live.current.pending.some((p) => p.col === col && p.row === row)) return;
    setError(null);
    haptic.impact('light');
    play('knock');
    const p = { col, row, amount: amt };
    setPending((ps) => [...ps, p]);
    try {
      const r = await api.chartBet(col, row, amt);
      setState({ balance: r.balance });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Связь прервалась.');
      haptic.error();
    } finally {
      setPending((ps) => ps.filter((x) => x !== p));
    }
  }

  const mine = (state?.bets ?? []).filter((b) => b.uid === me?.id);
  const open = mine.filter((b) => b.state === 'open');

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between text-[12px] text-muted">
        <span>{open.length ? `Открыто ставок: ${open.length} · ${formatTickets(open.reduce((a, b) => a + b.amount, 0))} билетов` : 'Жмите клетку впереди линии'}</span>
        <span className="flex items-center gap-1.5">
          <span className={`size-2 rounded-full ${online ? 'bg-win' : 'bg-hot'}`} aria-hidden="true" />
          {online ? 'В эфире' : 'Подключаемся…'}
        </span>
      </div>

      <div
        ref={box}
        className="relative -mx-1 overflow-hidden rounded-card border border-line bg-[radial-gradient(120%_80%_at_0%_50%,#1d2a3f,#151020_70%)]"
        style={{ height: HEIGHT }}
      >
        <canvas
          ref={canvas}
          className="block touch-none"
          onPointerDown={(e) => {
            if (status !== 'ready') return;
            const r = e.currentTarget.getBoundingClientRect();
            tap.current(e.clientX - r.left, e.clientY - r.top);
          }}
          aria-label="График курса: нажмите клетку, чтобы поставить"
        />
        {(!state || !state.t0) && <div className="absolute inset-0 flex items-center justify-center text-sm text-muted">Загружаем график…</div>}
      </div>

      {error && <p className="text-sm text-hot">{error}</p>}
      <div className="flex flex-col gap-2">
        <div className="eyebrow px-1">Ставка на клетку</div>
        <BetChips value={amount} onChange={setAmount} max={maxBet} />
      </div>

      <p className="text-[12px] leading-relaxed text-muted">
        Колонка — 2 секунды, строка — коридор цены. Если курс хоть раз окажется в клетке, ставка умножается на её множитель.
        Множитель — 94% от честного шанса, посчитанного по уже опубликованному курсу. Путь курса задан заранее: хэш сида{' '}
        <span className="num font-mono">{state?.hash.slice(0, 12)}…</span> публикуется за эпоху вперёд, сид раскрывается после.
      </p>
    </div>
  );
}

function short(n: number) {
  return n >= 10_000 ? `${Math.round(n / 1000)}K` : n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K` : String(n);
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, Math.max(0, w), Math.max(0, h), r);
}
