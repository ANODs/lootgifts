// Honeypot: everyone's tickets go into one pot. With two players in, a 30-second
// timer starts; then one ticket wins, and its owner takes the pot minus 5%.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { HoneypotState } from '@lootgifts/shared/live';
import { formatTickets } from '@lootgifts/shared/pricing';
import { api, ApiError } from '../api';
import { credit } from '../Topup';
import { setState, useStore } from '../store';
import { play } from '../sound';
import { haptic } from '../tg';
import { useCountdown, useLive } from '../useLive';
import { Tickets } from '../ui';

const CHIPS = [10, 50, 100, 500];
const RUN_MS = 30_000;
// Player colours on the pot bar: distinct on the dark ground, the player's own is always marigold.
const PALETTE = ['#6aa8ff', '#ff5c7a', '#4be3a0', '#c48bff', '#ff9f5a', '#5fd4e8', '#f06ad0', '#a3d65c'];

function colorFor(i: number, mine: boolean) {
  return mine ? '#ffc547' : PALETTE[i % PALETTE.length];
}

const SIZE = 300;
const C = SIZE / 2;
const R_OUT = 138;
const R_IN = 78;
const SPIN_MS = 5600;

/** A point on the circle, angle in degrees clockwise from the top. */
function pt(r: number, deg: number) {
  const a = ((deg - 90) * Math.PI) / 180;
  return [C + r * Math.cos(a), C + r * Math.sin(a)] as const;
}

/** A donut sector from a0 to a1 (degrees, clockwise from the top). */
function sector(a0: number, a1: number): string {
  if (a1 - a0 >= 359.99) {
    // A full ring: two halves, since one arc cannot close on itself.
    return `${sector(a0, a0 + 180)} ${sector(a0 + 180, a0 + 360)}`;
  }
  const large = a1 - a0 > 180 ? 1 : 0;
  const [x0, y0] = pt(R_OUT, a0);
  const [x1, y1] = pt(R_OUT, a1);
  const [x2, y2] = pt(R_IN, a1);
  const [x3, y3] = pt(R_IN, a0);
  return `M${x0},${y0} A${R_OUT},${R_OUT} 0 ${large} 1 ${x1},${y1} L${x2},${y2} A${R_IN},${R_IN} 0 ${large} 0 ${x3},${y3} Z`;
}

interface Slice {
  uid: number;
  a0: number;
  a1: number;
}

/** Each player's slice of the wheel, from their share of the pot. */
function slices(entries: HoneypotState['entries'], total: number): Slice[] {
  let acc = 0;
  return entries.map((e) => {
    const a0 = (acc / Math.max(1, total)) * 360;
    acc += e.amount;
    return { uid: e.uid, a0, a1: (acc / Math.max(1, total)) * 360 };
  });
}

/** Slices glide to their new size when someone joins or adds. */
function useGlide(target: Slice[]): Slice[] {
  const [shown, setShown] = useState(target);
  const from = useRef(target);
  const key = target.map((s) => `${s.uid}:${s.a1.toFixed(3)}`).join('|');
  useEffect(() => {
    const start = from.current;
    const t0 = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / 520);
      const e = 1 - Math.pow(1 - k, 3);
      const cur = target.map((s) => {
        // A newcomer grows out of the end of the wheel.
        const was = start.find((x) => x.uid === s.uid) ?? { a0: 360, a1: 360 };
        return { uid: s.uid, a0: was.a0 + (s.a0 - was.a0) * e, a1: was.a1 + (s.a1 - was.a1) * e };
      });
      setShown(cur);
      from.current = cur;
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return shown;
}

/**
 * The pot as a wheel: one slice per player, sized by their share. When the
 * timer runs out it spins and stops with the winning ticket under the pointer.
 */
function PotWheel({
  state,
  myId,
  left,
  onLanded,
}: {
  state: HoneypotState;
  myId: number | undefined;
  left: number;
  onLanded: (round: number) => void;
}) {
  const target = useMemo(() => slices(state.entries, state.total), [state.entries, state.total]);
  const shown = useGlide(target);
  const [rot, setRot] = useState(0);
  const [landed, setLanded] = useState<number | null>(null);
  const spunRound = useRef(0);
  const drawing = state.phase === 'drawing' && state.ticket !== null && state.total > 0;

  useEffect(() => {
    if (!drawing) {
      if (state.entries.length === 0) setRot(0);
      setLanded(null);
      return;
    }
    if (spunRound.current === state.round) return;
    spunRound.current = state.round;
    // Land the middle of the winning ticket under the pointer, after five full turns.
    const f = (state.ticket! + 0.5) / state.total;
    const start = rot % 360;
    const end = 360 * 6 - f * 360;
    const t0 = performance.now();
    let raf = 0;
    let lastOwner = -1;
    const at = slices(state.entries, state.total);
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / SPIN_MS);
      const e = 1 - Math.pow(1 - k, 4);
      const r = start + (end - start) * e;
      setRot(r);
      const under = (((-r % 360) + 360) % 360);
      const owner = at.findIndex((s) => under >= s.a0 && under < s.a1);
      if (owner !== lastOwner) {
        if (lastOwner !== -1 && k < 0.97) {
          haptic.soft();
          play('tick');
        }
        lastOwner = owner;
      }
      if (k < 1) raf = requestAnimationFrame(step);
      else {
        haptic.heavy();
        setLanded(state.round);
        onLanded(state.round);
      }
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [drawing, state.round]); // eslint-disable-line react-hooks/exhaustive-deps

  const winner = landed === state.round ? state.winner : null;
  const running = state.phase === 'running';
  const timer = running ? Math.max(0, Math.min(1, left / RUN_MS)) : 0;
  const idx = (uid: number) => state.entries.findIndex((e) => e.uid === uid);

  return (
    <div className="relative mx-auto" style={{ width: SIZE, height: SIZE }}>
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="absolute inset-0 size-full overflow-visible" aria-hidden="true">
        <defs>
          <radialGradient id="hp-glow" cx="50%" cy="50%" r="50%">
            <stop offset="55%" stopColor="#ffc547" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#ffc547" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="hp-shade" cx="50%" cy="50%" r="50%">
            <stop offset="56%" stopColor="#000" stopOpacity="0" />
            <stop offset="100%" stopColor="#000" stopOpacity="0.28" />
          </radialGradient>
        </defs>
        <circle cx={C} cy={C} r={C + 6} fill="url(#hp-glow)" />
        {/* Countdown ring */}
        <circle cx={C} cy={C} r={R_OUT + 9} fill="none" stroke="#342b47" strokeWidth={4} />
        {running && (
          <circle
            cx={C}
            cy={C}
            r={R_OUT + 9}
            fill="none"
            stroke="#ffc547"
            strokeWidth={4}
            strokeLinecap="round"
            strokeDasharray={`${2 * Math.PI * (R_OUT + 9) * timer} 9999`}
            transform={`rotate(-90 ${C} ${C})`}
          />
        )}
        <g transform={`rotate(${rot} ${C} ${C})`}>
          {shown.length === 0 ? (
            <>
              <circle cx={C} cy={C} r={(R_OUT + R_IN) / 2} fill="none" stroke="#221c30" strokeWidth={R_OUT - R_IN} />
              <circle cx={C} cy={C} r={R_OUT - 3} fill="none" stroke="#ffc547" strokeOpacity={0.3} strokeWidth={1.5} strokeDasharray="4 7" />
            </>
          ) : (
            shown.map((s) => {
              const i = idx(s.uid);
              const e = state.entries[i];
              if (!e) return null;
              const mine = s.uid === myId;
              const dim = winner && winner.uid !== s.uid;
              const mid = (s.a0 + s.a1) / 2;
              const [ax, ay] = pt((R_OUT + R_IN) / 2, mid);
              const wide = s.a1 - s.a0 > 26;
              return (
                <g key={s.uid} opacity={dim ? 0.28 : 1} style={{ transition: 'opacity 400ms' }}>
                  <path d={sector(s.a0, s.a1)} fill={colorFor(i, mine)} stroke="#120f1a" strokeWidth={s.a1 - s.a0 >= 359.99 ? 0 : 2} />
                  {wide && (
                    <g transform={`rotate(${-rot} ${ax} ${ay})`}>
                      <circle cx={ax} cy={ay} r={17} fill="#120f1a" opacity={0.35} />
                      {e.photo ? (
                        <>
                          <clipPath id={`hp-av-${s.uid}`}>
                            <circle cx={ax} cy={ay} r={15} />
                          </clipPath>
                          <image href={e.photo} x={ax - 15} y={ay - 15} width={30} height={30} clipPath={`url(#hp-av-${s.uid})`} preserveAspectRatio="xMidYMid slice" />
                        </>
                      ) : (
                        <text x={ax} y={ay + 5} textAnchor="middle" fontSize={15} fontWeight={800} fill="#fff">
                          {(mine ? 'Вы' : e.name).slice(0, 1).toUpperCase()}
                        </text>
                      )}
                    </g>
                  )}
                </g>
              );
            })
          )}
          <circle cx={C} cy={C} r={R_OUT} fill="url(#hp-shade)" pointerEvents="none" />
        </g>
        <circle cx={C} cy={C} r={R_IN - 4} fill="#151020" stroke="#ffc547" strokeOpacity={0.25} strokeWidth={1.5} />
        {/* Pointer */}
        <path d={`M${C - 11},${C - R_OUT - 16} L${C + 11},${C - R_OUT - 16} L${C},${C - R_OUT + 8} Z`} fill="#f5f0ff" stroke="#120f1a" strokeWidth={2} strokeLinejoin="round" />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center" role="status" aria-live="polite">
        {winner ? (
          <>
            <span className="eyebrow">{winner.uid === myId ? 'Вы забрали' : winner.name}</span>
            <Tickets n={winner.prize} className="font-display text-[24px] leading-tight text-win" />
          </>
        ) : (
          <>
            <span className="eyebrow">{state.phase === 'drawing' ? 'Крутим…' : 'В банке'}</span>
            <Tickets n={state.total} className="font-display text-[26px] leading-tight" />
            <span className="num mt-0.5 text-[12px] font-bold text-muted">
              {running ? `${Math.ceil(left / 1000)} с` : state.entries.length === 1 ? 'ждём второго' : state.entries.length ? '' : 'пусто'}
            </span>
          </>
        )}
      </div>
    </div>
  );
}

export function Honeypot() {
  const me = useStore((s) => s.user);
  const balance = useStore((s) => s.balance);
  const status = useStore((s) => s.status);
  const { state, online, serverNow } = useLive('honeypot');
  const left = useCountdown(state?.endsAt ?? 0, serverNow);
  const [chip, setChip] = useState(CHIPS[1]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<number | null>(null);

  // The winner shows once the wheel has stopped.
  async function landed(round: number) {
    setRevealed(round);
    if (!state?.winner) return;
    if (state.winner.uid === me?.id) {
      haptic.success();
      play('bigwin');
      const fresh = await api.me().catch(() => null);
      if (fresh) credit(fresh.balance);
    } else if (state.entries.some((e) => e.uid === me?.id)) play('lose');
  }

  // A soft knock whenever someone joins or adds to the pot.
  const seen = useRef({ round: 0, total: 0 });
  useEffect(() => {
    if (!state) return;
    const prev = seen.current;
    if (prev.round === state.round && state.total > prev.total) {
      play('coin');
      haptic.soft();
    }
    seen.current = { round: state.round, total: state.total };
  }, [state?.round, state?.total]); // eslint-disable-line react-hooks/exhaustive-deps

  async function join() {
    if (busy || !state) return;
    if (chip > balance) return setError('Не хватает билетов.');
    setBusy(true);
    setError(null);
    try {
      const r = await api.liveBet('honeypot', chip);
      setState({ balance: r.balance });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Связь прервалась.');
      haptic.error();
    } finally {
      setBusy(false);
    }
  }

  const mine = state?.entries.find((e) => e.uid === me?.id);
  const myChance = mine && state ? mine.amount / state.total : 0;
  const showWinner = state?.phase === 'drawing' && revealed === state.round && state.winner;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-end">
        <span className="flex items-center gap-1.5 text-[12px] text-muted">
          <span className={`size-2 rounded-full ${online ? 'bg-win' : 'bg-hot'}`} aria-hidden="true" />
          {online ? `Банк №${state?.round ?? '…'}` : 'Подключаемся…'}
        </span>
      </div>

      <section className="relative overflow-hidden rounded-card border border-ticket/30 bg-[radial-gradient(90%_70%_at_50%_45%,#3a2a0a,#1c1727_75%)] py-5">
        {state ? (
          <PotWheel state={state} myId={me?.id} left={left} onLanded={landed} />
        ) : (
          <div className="mx-auto size-[300px] animate-pulse rounded-full bg-panel-2" />
        )}
        <p className="mt-3 px-4 text-center text-[13px] font-bold" aria-live="polite">
          {!state
            ? 'Загружаем…'
            : showWinner
              ? state.winner!.uid === me?.id
                ? `Банк ваш: +${formatTickets(state.winner!.prize)}`
                : `${state.winner!.name} забирает банк`
              : state.phase === 'drawing'
                ? 'Колесо решает…'
                : state.phase === 'running'
                  ? 'Ещё можно вложить — доля растёт с вкладом'
                  : state.entries.length === 1
                    ? 'Розыгрыш начнётся, как только зайдёт второй игрок'
                    : 'Банк пуст — вложите первым'}
        </p>
      </section>

      <div className="grid grid-cols-4 gap-2">
        {CHIPS.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => setChip(c)}
            className={`press num flex h-11 items-center justify-center rounded-full border-2 border-dashed text-sm font-extrabold ${
              chip === c ? 'border-ticket-ink bg-ticket text-ticket-ink' : 'border-line bg-panel text-fg'
            }`}
          >
            {c}
          </button>
        ))}
      </div>
      {error && <p className="text-sm text-hot">{error}</p>}
      <button
        type="button"
        disabled={!state || state.phase === 'drawing' || busy || status !== 'ready'}
        onClick={join}
        className="press font-display flex h-14 items-center justify-center gap-2 rounded-2xl bg-ticket text-[15px] font-bold text-ticket-ink disabled:bg-panel-2 disabled:text-muted"
      >
        {busy ? '…' : mine ? <>Добавить · <Tickets n={chip} /></> : <>Вложить · <Tickets n={chip} /></>}
      </button>
      {mine && (
        <p className="num text-center text-[12px] text-muted">
          Ваш вклад {formatTickets(mine.amount)} · шанс {(myChance * 100).toFixed(1)}%
        </p>
      )}

      {state && state.entries.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {[...state.entries]
            .map((e, i) => ({ e, i }))
            .sort((a, b) => b.e.amount - a.e.amount)
            .map(({ e, i }) => (
              <li key={e.uid} className="flex items-center gap-2.5 rounded-xl bg-panel px-3 py-2">
                <span className="size-3 shrink-0 rounded-full" style={{ background: colorFor(i, e.uid === me?.id) }} />
                <span className="min-w-0 flex-1 truncate text-sm font-bold">{e.uid === me?.id ? 'Вы' : e.name}</span>
                <span className="num text-[12px] text-muted">{((e.amount / state.total) * 100).toFixed(1)}%</span>
                <Tickets n={e.amount} className="text-sm" />
              </li>
            ))}
        </ul>
      )}

      {state && state.history.length > 0 && (
        <section className="flex flex-col gap-1.5">
          <div className="eyebrow px-1">Прошлые банки</div>
          {state.history.slice(0, 5).map((h) => (
            <div key={h.round} className="flex items-center justify-between rounded-xl bg-panel/60 px-3 py-2 text-[12.5px]">
              <span className="truncate">
                №{h.round} · <span className="font-bold">{h.winner}</span>
              </span>
              <span className="num shrink-0 text-muted">
                {formatTickets(h.prize)} из {formatTickets(h.total)}
              </span>
            </div>
          ))}
        </section>
      )}

      <p className="text-[12px] leading-relaxed text-muted">
        Каждый билет — один шанс. Победный билет выбирается из хэша раунда{' '}
        <span className="num font-mono">{state?.hash.slice(0, 12)}…</span>, сид раскрывается после розыгрыша. Комиссия 5%. Если за 10
        минут никто не присоединится, вклад вернётся.
      </p>
    </div>
  );
}
