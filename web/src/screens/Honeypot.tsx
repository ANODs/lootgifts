// Honeypot: everyone's tickets go into one pot. With two players in, a 30-second
// timer starts; then one ticket wins, and its owner takes the pot minus 5%.

import { useEffect, useRef, useState } from 'react';
import type { HoneypotState } from '@lootgifts/shared/live';
import { formatTickets } from '@lootgifts/shared/pricing';
import { api, ApiError } from '../api';
import { credit } from '../Topup';
import { setState, useStore } from '../store';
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

/** The pot as one bar, one segment per player; the needle lands on the winning ticket. */
function PotBar({ state, myId }: { state: HoneypotState; myId: number | undefined }) {
  const [pos, setPos] = useState(0);
  const raf = useRef(0);
  const drawing = state.phase === 'drawing' && state.ticket !== null && state.total > 0;
  useEffect(() => {
    if (!drawing) {
      setPos(0);
      return;
    }
    const target = (state.ticket! + 0.5) / state.total;
    const total = 4 + target; // four passes across the bar, then land
    const t0 = performance.now();
    const dur = 5000;
    let lastOwner = -1;
    const ownerAt = (p: number) => {
      let acc = 0;
      for (let i = 0; i < state.entries.length; i++) {
        acc += state.entries[i].amount / state.total;
        if (p < acc) return i;
      }
      return state.entries.length - 1;
    };
    const tick = (now: number) => {
      const t = Math.min(1, (now - t0) / dur);
      const d = total * (1 - Math.pow(1 - t, 3));
      const phase = d % 2;
      const p = phase <= 1 ? phase : 2 - phase;
      setPos(p);
      const owner = ownerAt(p);
      if (owner !== lastOwner) {
        if (lastOwner !== -1) haptic.soft();
        lastOwner = owner;
      }
      if (t < 1) raf.current = requestAnimationFrame(tick);
      else {
        setPos(target);
        haptic.heavy();
      }
    };
    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current);
  }, [drawing, state.ticket, state.total, state.round]);

  return (
    <div className="relative h-12 overflow-hidden rounded-2xl bg-panel-2" aria-hidden="true">
      <div className="flex size-full">
        {state.entries.map((e, i) => (
          <div
            key={e.uid}
            style={{ width: `${(e.amount / Math.max(1, state.total)) * 100}%`, background: colorFor(i, e.uid === myId) }}
            className="h-full border-r border-ink/60 transition-[width] duration-300"
          />
        ))}
      </div>
      {drawing && (
        <div className="absolute inset-y-0 w-1 -translate-x-1/2 bg-fg shadow-[0_0_14px_#fff]" style={{ left: `${pos * 100}%` }} />
      )}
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

  // Show the winner once the needle has stopped.
  useEffect(() => {
    if (state?.phase !== 'drawing') return;
    const round = state.round;
    const t = setTimeout(async () => {
      setRevealed(round);
      if (state.winner?.uid === me?.id) {
        haptic.success();
        const fresh = await api.me().catch(() => null);
        if (fresh) credit(fresh.balance);
      }
    }, 5200);
    return () => clearTimeout(t);
  }, [state?.phase, state?.round, state?.winner?.uid, me?.id]);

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

      <section className="flex flex-col items-center gap-1 rounded-card border border-ticket/40 bg-[radial-gradient(120%_100%_at_50%_0%,#3a2a0a,#1c1727_70%)] px-4 py-5 text-center">
        <div className="eyebrow">В банке</div>
        <Tickets n={state?.total ?? 0} className="font-display text-[34px] leading-tight" />
        <div className="text-sm font-bold" role="status" aria-live="polite">
          {!state
            ? 'Загружаем…'
            : showWinner
              ? state.winner!.uid === me?.id
                ? `Вы забрали ${formatTickets(state.winner!.prize)}!`
                : `${state.winner!.name} забирает ${formatTickets(state.winner!.prize)}`
              : state.phase === 'drawing'
                ? 'Выбираем победителя…'
                : state.phase === 'running'
                  ? `Розыгрыш через ${Math.ceil(left / 1000)} с`
                  : state.entries.length === 1
                    ? 'Ждём второго игрока'
                    : 'Банк пуст — вложите первым'}
        </div>
        {state?.phase === 'running' && (
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-line">
            <div className="h-full rounded-full bg-ticket transition-[width] duration-200" style={{ width: `${(left / RUN_MS) * 100}%` }} />
          </div>
        )}
      </section>

      {state && state.entries.length > 0 && <PotBar state={state} myId={me?.id} />}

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
