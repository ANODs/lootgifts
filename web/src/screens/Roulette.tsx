// Live roulette: one shared round for everyone online. 15 slots — one green,
// seven red, seven black. Red and black pay x2, green x14.

import { useEffect, useMemo, useRef, useState } from 'react';
import { LIVE_PAYS, ROULETTE_SLOTS, slotColor, type LiveColor } from '@lootgifts/shared/live';
import { formatTickets } from '@lootgifts/shared/pricing';
import { api, ApiError } from '../api';
import { credit } from '../Topup';
import { setState, useStore } from '../store';
import { haptic } from '../tg';
import { play } from '../sound';
import { Rules } from '../ui';
import { useCountdown, useLive } from '../useLive';

const CHIPS = [10, 50, 100, 500];
const FILL: Record<LiveColor, string> = { green: '#1f8a5a', red: '#d63a4f', black: '#2a2236' };
const LABEL: Record<LiveColor, string> = { red: 'Красное', green: 'Зелёное', black: 'Чёрное' };
const TILE = 64; // px, tile width including gap
const LAPS = 8; // the strip repeats the 15 slots this many times
const BET_MS = 15_000;

/** The strip of slots that scrolls under the pointer. */
function Strip({ slot, round, spinning }: { slot: number | null; round: number; spinning: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const tiles = useMemo(() => Array.from({ length: ROULETTE_SLOTS * LAPS }, (_, i) => i % ROULETTE_SLOTS), []);
  // Land on the chosen slot in the second-to-last lap, a little off-centre so it feels physical.
  const jitter = useMemo(() => ((round * 9301 + 49297) % 233280) / 233280 - 0.5, [round]);
  const target = slot === null ? null : (LAPS - 2) * ROULETTE_SLOTS + slot;
  const centre = width / 2 - TILE / 2;
  const inner = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!spinning || !inner.current) return;
    let raf = 0;
    let last = -1;
    const t0 = performance.now();
    const tick = () => {
      const m = new DOMMatrixReadOnly(getComputedStyle(inner.current!).transform);
      const tile = Math.floor((width / 2 - m.m41) / TILE);
      if (tile !== last) {
        if (last !== -1) haptic.soft();
        last = tile;
      }
      if (performance.now() - t0 < 6000) raf = requestAnimationFrame(tick);
      else haptic.heavy();
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [spinning, width]);
  const x = target === null ? -(ROULETTE_SLOTS * TILE) + centre : -(target * TILE) + centre + jitter * (TILE - 16);

  return (
    <div ref={box} className="relative h-20 overflow-hidden rounded-2xl border border-line bg-panel">
      <div
        ref={inner}
        className="absolute inset-y-2 left-0 flex gap-1"
        style={{
          transform: `translateX(${x}px)`,
          transition: spinning ? 'transform 6s cubic-bezier(.1,.7,.12,1)' : 'none',
        }}
      >
        {tiles.map((s, i) => (
          <div
            key={i}
            className="num flex w-[60px] shrink-0 items-center justify-center rounded-xl text-lg font-extrabold text-white"
            style={{ background: FILL[slotColor(s)] }}
          >
            {s}
          </div>
        ))}
      </div>
      <div className="pointer-events-none absolute inset-y-0 left-1/2 w-[3px] -translate-x-1/2 bg-ticket shadow-[0_0_12px_#ffc547]" />
      <div className="pointer-events-none absolute inset-y-0 left-0 w-10 bg-gradient-to-r from-panel to-transparent" />
      <div className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-panel to-transparent" />
    </div>
  );
}

export function Roulette() {
  const me = useStore((s) => s.user);
  const balance = useStore((s) => s.balance);
  const status = useStore((s) => s.status);
  const { state, online, serverNow } = useLive('roulette');
  const left = useCountdown(state?.endsAt ?? 0, serverNow);
  const [chip, setChip] = useState(CHIPS[1]);
  const [busy, setBusy] = useState<LiveColor | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{ round: number; won: number; staked: number } | null>(null);
  const lastSpun = useRef(0);

  const spinning = state?.phase === 'spinning';
  const myBets = (state?.bets ?? []).filter((b) => b.uid === me?.id);
  const myStake = myBets.reduce((a, b) => a + b.amount, 0);

  // After the strip stops, tell the player how their bets did.
  useEffect(() => {
    if (!state || state.phase !== 'spinning' || state.slot === null || lastSpun.current === state.round) return;
    lastSpun.current = state.round;
    const round = state.round;
    const slot = state.slot;
    const mine = state.bets.filter((b) => b.uid === me?.id);
    const t = setTimeout(async () => {
      if (!mine.length) return;
      const won = mine.reduce((a, b) => a + (slotColor(slot) === b.color ? b.amount * LIVE_PAYS[b.color] : 0), 0);
      setOutcome({ round, won, staked: mine.reduce((a, b) => a + b.amount, 0) });
      if (won > 0) {
        haptic.success();
        const fresh = await api.me().catch(() => null);
        if (fresh) credit(fresh.balance);
      } else haptic.error();
    }, 6200);
    return () => clearTimeout(t);
  }, [state, me?.id]);

  useEffect(() => {
    if (state?.phase === 'spinning') play('whoosh');
  }, [state?.phase, state?.round]);

  async function bet(color: LiveColor) {
    if (busy || !state || state.phase !== 'betting') return;
    if (chip > balance) return setError('Не хватает билетов.');
    setBusy(color);
    setError(null);
    try {
      const r = await api.liveBet('roulette', chip, color);
      setState({ balance: r.balance });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Связь прервалась.');
      haptic.error();
    } finally {
      setBusy(null);
    }
  }

  const byColor = (c: LiveColor) => (state?.bets ?? []).filter((b) => b.color === c).sort((a, b) => b.amount - a.amount);
  const progress = state?.phase === 'betting' ? Math.min(1, left / BET_MS) : 0;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-end">
        <span className="flex items-center gap-1.5 t-label text-muted">
          <span className={`size-2 rounded-full ${online ? 'bg-win' : 'bg-hot'}`} aria-hidden="true" />
          {online ? `Раунд ${state?.round ?? '…'}` : 'Подключаемся…'}
        </span>
      </div>

      <Strip slot={state?.slot ?? null} round={state?.round ?? 0} spinning={spinning} />

      <div className="flex flex-col gap-1.5" role="status" aria-live="polite">
        <div className="flex items-center justify-between text-sm font-bold">
          <span>
            {!state
              ? 'Загружаем стол…'
              : spinning
                ? 'Крутим…'
                : state.bets.length === 0
                  ? 'Ждём ставок'
                  : `Ставки ещё ${Math.ceil(left / 1000)} с`}
          </span>
          {outcome && (
            <span className={outcome.won > 0 ? 'text-win' : 'text-muted'}>
              {outcome.won > 0 ? `+${formatTickets(outcome.won - outcome.staked)}` : `−${formatTickets(outcome.staked)}`}
            </span>
          )}
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-line">
          <div className="h-full rounded-full bg-ticket transition-[width] duration-200" style={{ width: `${progress * 100}%` }} />
        </div>
        <div className="flex gap-1 overflow-hidden pt-1">
          {(state?.history ?? []).map((h) => (
            <span
              key={h.round}
              title={`Раунд ${h.round}`}
              className="num flex size-6 shrink-0 items-center justify-center rounded-md text-[12px] font-extrabold text-white"
              style={{ background: FILL[slotColor(h.slot)] }}
            >
              {h.slot}
            </span>
          ))}
        </div>
      </div>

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

      <div className="grid grid-cols-3 gap-2">
        {(['red', 'green', 'black'] as const).map((c) => {
          const list = byColor(c);
          const total = list.reduce((a, b) => a + b.amount, 0);
          const mine = myBets.find((b) => b.color === c)?.amount ?? 0;
          const winning = spinning && state?.slot !== null && slotColor(state!.slot!) === c;
          return (
            <div key={c} className="flex min-w-0 flex-col gap-1.5">
              <button
                type="button"
                disabled={!state || spinning || status !== 'ready' || busy !== null}
                onClick={() => bet(c)}
                className={`press flex h-16 flex-col items-center justify-center rounded-2xl text-white disabled:opacity-60 ${
                  winning ? 'ring-4 ring-ticket' : ''
                }`}
                style={{ background: FILL[c] }}
              >
                <span className="text-[13px] font-extrabold">{LABEL[c]}</span>
                <span className="num text-[12px] font-bold opacity-80">×{LIVE_PAYS[c]}</span>
              </button>
              <div className="num flex items-center justify-between px-1 t-label text-muted">
                <span>{list.length} игр.</span>
                <span className="font-bold text-fg">{formatTickets(total)}</span>
              </div>
              {mine > 0 && (
                <div className="num rounded-lg bg-ticket/15 px-2 py-1 text-center text-[12px] font-bold text-ticket">
                  Ваша: {formatTickets(mine)}
                </div>
              )}
              <ul className="flex flex-col gap-1">
                {list.slice(0, 6).map((b) => (
                  <li key={`${b.uid}`} className="flex min-w-0 items-center justify-between gap-1 rounded-lg bg-panel px-2 py-1 text-[12px]">
                    <span className="truncate">{b.uid === me?.id ? 'Вы' : b.name}</span>
                    <span className="num shrink-0 font-bold">{formatTickets(b.amount)}</span>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>

      {myStake > 0 && !spinning && (
        <p className="num text-center t-label text-muted">В этом раунде вы поставили {formatTickets(myStake)}</p>
      )}
      <Rules>
        <p>
        Один общий раунд для всех за столом. Хэш раунда <span className="num font-mono">{state?.hash.slice(0, 12)}…</span>{' '}
        публикуется до ставок, сид раскрывается после — его видно в «Честности».
        </p>
      </Rules>
    </div>
  );
}

