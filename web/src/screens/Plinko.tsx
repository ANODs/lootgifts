// Plinko: a ball falls through 12 rows of pegs into one of 13 bins.
// Several balls can be in the air at once.

import { useEffect, useRef, useState } from 'react';
import { fmtX, PLINKO_ROWS, PLINKO_TABLES, type PlinkoRisk } from '@lootgifts/shared/modes';
import { formatTickets } from '@lootgifts/shared/pricing';
import { api, ApiError } from '../api';
import { getState, setState, useStore } from '../store';
import { haptic } from '../tg';
import { play } from '../sound';
import { BetChips, Tickets } from '../ui';
import { Fairness } from './Fairness';

const W = 320;
const TOP = 18;
const DY = 22;
const SP = W / (PLINKO_ROWS + 2); // peg spacing
const H = TOP + DY * PLINKO_ROWS + 34;
const RISKS: { id: PlinkoRisk; label: string }[] = [
  { id: 'low', label: 'Низкий' },
  { id: 'medium', label: 'Средний' },
  { id: 'high', label: 'Высокий' },
];
const BALL_MS = 1800;

function binColor(x100: number) {
  if (x100 >= 1000) return '#ff5c7a';
  if (x100 >= 300) return '#ff9f5a';
  if (x100 >= 130) return '#ffc547';
  if (x100 >= 100) return '#4be3a0';
  return '#5b5172';
}

interface Ball {
  id: number;
  path: number[];
  bin: number;
  payout: number;
  started: number;
}

/** Where a ball is `t` (0..1) of the way down its path, with a little hop between rows. */
function ballAt(path: number[], t: number) {
  const steps = PLINKO_ROWS + 1;
  const f = Math.min(steps - 1e-6, t * steps);
  const row = Math.floor(f);
  const local = f - row;
  const xAt = (r: number) => W / 2 + path.slice(0, r).reduce((a, b) => a + (b ? 1 : -1), 0) * (SP / 2);
  const x0 = xAt(row);
  const x1 = xAt(Math.min(row + 1, PLINKO_ROWS));
  const y0 = TOP - 10 + row * DY;
  const x = x0 + (x1 - x0) * local;
  const y = y0 + DY * local - Math.sin(local * Math.PI) * 6;
  return { x, y };
}

export function Plinko() {
  const balance = useStore((s) => s.balance);
  const status = useStore((s) => s.status);
  const maxBet = useStore((s) => s.config?.games.maxBet) ?? 1000;
  const [bet, setBet] = useState(50);
  const [risk, setRisk] = useState<PlinkoRisk>('medium');
  const [balls, setBalls] = useState<Ball[]>([]);
  const [flash, setFlash] = useState<{ bin: number; at: number } | null>(null);
  const [recent, setRecent] = useState<{ x: number; at: number }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [fair, setFair] = useState(false);
  const [, force] = useState(0);
  const seq = useRef(0);
  const knocked = useRef<{ id: number; row: number }>({ id: 0, row: -1 });
  const inFlight = useRef(0);

  // One animation loop for every ball in the air.
  useEffect(() => {
    if (!balls.length) return;
    let raf = 0;
    const tick = () => {
      const now = performance.now();
      const landed = balls.filter((b) => now - b.started >= BALL_MS);
      if (landed.length) {
        for (const b of landed) {
          setFlash({ bin: b.bin, at: now });
          setRecent((r) => [{ x: PLINKO_TABLES[risk][b.bin], at: now }, ...r].slice(0, 8));
          if (b.payout > 0) {
            setState((s) => ({ balance: s.balance + b.payout, lastCredit: { amount: b.payout, at: Date.now() } }));
            if (PLINKO_TABLES[risk][b.bin] >= 1000) {
              haptic.success();
              play('bigwin');
            } else if (PLINKO_TABLES[risk][b.bin] >= 200) haptic.success();
            else if (PLINKO_TABLES[risk][b.bin] >= 100) play('coin');
            else haptic.select();
          } else haptic.select();
        }
        setBalls((bs) => bs.filter((b) => now - b.started < BALL_MS));
      }
      const newest = balls.at(-1);
      if (newest) {
        const row = Math.floor(Math.min(1, (now - newest.started) / BALL_MS) * (PLINKO_ROWS + 1));
        if (knocked.current.id !== newest.id || knocked.current.row !== row) {
          if (knocked.current.id === newest.id && row <= PLINKO_ROWS) {
            haptic.impact('soft');
            play('knock');
          }
          knocked.current = { id: newest.id, row };
        }
      }
      force((n) => n + 1);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [balls, risk]);

  async function drop() {
    if (bet > getState().balance) return setError('Не хватает билетов.');
    if (inFlight.current >= 6) return;
    setError(null);
    inFlight.current++;
    try {
      const r = await api.plinko(bet, risk);
      // The stake leaves now; the win lands with the ball.
      setState((s) => ({ balance: s.balance - bet }));
      setBalls((bs) => [...bs, { id: ++seq.current, path: r.path, bin: r.bin, payout: r.payout, started: performance.now() }]);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Связь прервалась.');
    } finally {
      inFlight.current--;
    }
  }

  const table = PLINKO_TABLES[risk];
  const now = performance.now();

  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-end">
        <button type="button" onClick={() => setFair(true)} className="press text-[12px] font-bold text-ticket">
          Честность ✓
        </button>
      </div>
      <Fairness open={fair} onClose={() => setFair(false)} />

      <div className="overflow-hidden rounded-card border border-line bg-[radial-gradient(120%_80%_at_50%_0%,#2b2140,#151020_70%)] p-2">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full" aria-label="Доска плинко">
          {Array.from({ length: PLINKO_ROWS }, (_, r) =>
            Array.from({ length: r + 3 }, (_, i) => (
              <circle key={`${r}-${i}`} cx={W / 2 + (i - (r + 2) / 2) * SP} cy={TOP + r * DY} r={2.6} fill="#f5f0ff" opacity={0.55} />
            )),
          )}
          {table.map((x, i) => {
            const cx = W / 2 + (i - PLINKO_ROWS / 2) * SP;
            const lit = flash && flash.bin === i && now - flash.at < 400;
            return (
              <g key={i} transform={`translate(${cx - SP / 2 + 1}, ${TOP + DY * PLINKO_ROWS - 4})`}>
                <rect
                  width={SP - 2}
                  height={22}
                  rx={5}
                  fill={binColor(x)}
                  opacity={lit ? 1 : 0.82}
                  style={{ transform: lit ? 'translateY(4px)' : 'none', transition: 'transform 150ms' }}
                />
                <text
                  x={(SP - 2) / 2}
                  y={14.5}
                  textAnchor="middle"
                  fontSize={x >= 1000 ? 6.6 : 7.4}
                  fontWeight={800}
                  fill="#120f1a"
                  fontFamily="Manrope Variable, system-ui, sans-serif"
                >
                  {x >= 1000 ? Math.round(x / 100) : (x / 100).toFixed(x % 100 === 0 ? 0 : 1)}
                </text>
              </g>
            );
          })}
          {balls.map((b) => {
            const p = ballAt(b.path, Math.min(1, (now - b.started) / BALL_MS));
            return <circle key={b.id} cx={p.x} cy={p.y} r={5} fill="#ffc547" stroke="#3a2400" strokeWidth={1.2} />;
          })}
        </svg>
      </div>

      <div className="flex min-h-7 gap-1 overflow-hidden" aria-label="Последние броски">
        {recent.map((r) => (
          <span
            key={r.at}
            className="num shrink-0 rounded-lg px-2 py-1 text-[11px] font-extrabold text-ink"
            style={{ background: binColor(r.x) }}
          >
            {fmtX(r.x)}
          </span>
        ))}
      </div>

      <div className="grid grid-cols-3 gap-1 rounded-2xl bg-panel-2 p-1" role="tablist" aria-label="Риск">
        {RISKS.map((r) => (
          <button
            key={r.id}
            type="button"
            role="tab"
            aria-selected={risk === r.id}
            disabled={balls.length > 0}
            onClick={() => setRisk(r.id)}
            className={`press rounded-xl py-2 text-sm font-bold ${risk === r.id ? 'bg-panel text-fg' : 'text-muted'}`}
          >
            {r.label}
          </button>
        ))}
      </div>
      <BetChips value={bet} onChange={setBet} max={maxBet} />
      {error && <p className="text-sm text-hot">{error}</p>}
      <button
        type="button"
        disabled={status !== 'ready' || bet > balance}
        onClick={drop}
        className="press font-display flex h-14 items-center justify-center gap-2 rounded-2xl bg-hot text-[15px] font-bold text-white disabled:bg-panel-2 disabled:text-muted"
      >
        Бросить · <Tickets n={bet} />
      </button>
      <p className="text-[12px] leading-relaxed text-muted">
        Путь шарика — 12 честных «влево/вправо» из вашего сида. Крайние лунки редкие: ×{formatTickets(table[0] / 100)} выпадает
        примерно раз в 4096 бросков. Отдача около 96% на любом риске.
      </p>
    </div>
  );
}
