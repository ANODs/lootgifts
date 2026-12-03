// Crash: one multiplier for everyone, rising until it crashes. Bet during the
// countdown, then cash out before the crash — by hand or at an auto target.

import { useEffect, useMemo, useRef, useState } from 'react';
import { crashAt, fmtX } from '@lootgifts/shared/modes';
import { formatTickets } from '@lootgifts/shared/pricing';
import { api, ApiError } from '../api';
import { credit } from '../Topup';
import { setState, useStore } from '../store';
import { haptic } from '../tg';
import { play } from '../sound';
import { useCountdown, useLive } from '../useLive';
import { BetChips, Tickets } from '../ui';

const AUTOS = [null, 150, 200, 300, 1000];
const BET_MS = 8_000;

/** The curve from x1.00 to the current multiplier, scaled to fit. */
function Curve({ x100, elapsed, crashed }: { x100: number; elapsed: number; crashed: boolean }) {
  const W = 320;
  const H = 170;
  const tMax = Math.max(8, elapsed / 1000);
  const yMax = Math.max(2, (x100 / 100) * 1.15);
  const pts = useMemo(() => {
    const out: string[] = [];
    const n = 48;
    for (let i = 0; i <= n; i++) {
      const t = (elapsed / 1000) * (i / n);
      const y = crashAt(t * 1000) / 100;
      out.push(`${(t / tMax) * W},${H - ((y - 1) / (yMax - 1)) * (H - 10)}`);
    }
    return out.join(' ');
  }, [elapsed, tMax, yMax]);
  const color = crashed ? '#ff5c7a' : '#4be3a0';
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 size-full" preserveAspectRatio="none" aria-hidden="true">
      {[2, 5, 10].filter((g) => g < yMax).map((g) => {
        const y = H - ((g - 1) / (yMax - 1)) * (H - 10);
        return <line key={g} x1={0} x2={W} y1={y} y2={y} stroke="#ffffff" strokeOpacity={0.06} strokeDasharray="4 6" />;
      })}
      {elapsed > 0 && (
        <>
          <polyline points={`0,${H} ${pts} ${(elapsed / 1000 / tMax) * W},${H}`} fill={color} fillOpacity={0.1} stroke="none" />
          <polyline points={pts} fill="none" stroke={color} strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" />
        </>
      )}
    </svg>
  );
}

export function Crash() {
  const me = useStore((s) => s.user);
  const balance = useStore((s) => s.balance);
  const status = useStore((s) => s.status);
  const maxBet = useStore((s) => s.config?.games.maxBet) ?? 1000;
  const { state, online, serverNow } = useLive('crash');
  const left = useCountdown(state?.endsAt ?? 0, serverNow);
  const [bet, setBet] = useState(50);
  const [auto, setAuto] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const lastWhole = useRef(1);
  const crashedRound = useRef(0);

  const running = state?.phase === 'running' && state.startedAt !== null;
  const crashed = state?.phase === 'crashed';
  const mine = state?.bets.find((b) => b.uid === me?.id);

  // Redraw the multiplier every frame while it rises.
  useEffect(() => {
    if (!running) return;
    let raf = 0;
    const tick = () => {
      setNow(serverNow());
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [running, serverNow]);

  const elapsed = running ? Math.max(0, now - state!.startedAt!) : crashed && state?.crash ? Math.log(state.crash / 100) / 0.07 * 1000 : 0;
  const x100 = crashed ? state!.crash! : running ? crashAt(elapsed) : 100;

  // A tick as each whole multiplier passes; a jolt on the crash.
  useEffect(() => {
    if (!running) {
      lastWhole.current = 1;
      return;
    }
    const whole = Math.floor(x100 / 100);
    if (whole > lastWhole.current) {
      lastWhole.current = whole;
      haptic.impact(whole >= 5 ? 'medium' : 'soft');
      play('tick');
    }
  }, [x100, running]);
  useEffect(() => {
    if (!crashed || !state || crashedRound.current === state.round) return;
    crashedRound.current = state.round;
    haptic.impact('heavy');
    play('boom');
    if (mine && mine.cashedAt === null) haptic.error();
  }, [crashed, state, mine]);

  // Auto cash-outs are paid by the server; pick up the new balance when ours lands.
  const paidRef = useRef<string>('');
  useEffect(() => {
    if (!mine || mine.cashedAt === null || !state) return;
    const key = `${state.round}:${mine.cashedAt}`;
    if (paidRef.current === key) return;
    paidRef.current = key;
    if (mine.cashedAt >= 500) play('bigwin');
    api
      .me()
      .then((m) => credit(m.balance))
      .catch(() => {});
    haptic.success();
  }, [mine, state]);

  async function place() {
    if (bet > balance) return setError('Не хватает билетов.');
    setBusy(true);
    setError(null);
    try {
      const r = await api.crashBet(bet, auto);
      setState({ balance: r.balance });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Связь прервалась.');
      haptic.error();
    } finally {
      setBusy(false);
    }
  }

  async function cashout() {
    setBusy(true);
    setError(null);
    try {
      await api.crashCashout();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Связь прервалась.');
      haptic.error();
    } finally {
      setBusy(false);
    }
  }

  const canBet = state?.phase === 'betting' && !mine && left > 300;
  const canCash = running && mine && mine.cashedAt === null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-end">
        <span className="flex items-center gap-1.5 text-[12px] text-muted">
          <span className={`size-2 rounded-full ${online ? 'bg-win' : 'bg-hot'}`} aria-hidden="true" />
          {online ? `Раунд ${state?.round ?? '…'}` : 'Подключаемся…'}
        </span>
      </div>

      <section className="relative h-[220px] overflow-hidden rounded-card border border-line bg-[radial-gradient(120%_90%_at_0%_100%,#1f3a2f,#151020_65%)]">
        <Curve x100={x100} elapsed={elapsed} crashed={crashed} />
        <div className="relative flex h-full flex-col items-center justify-center text-center" role="status" aria-live="polite">
          {!state ? (
            <span className="text-sm text-muted">Загружаем стол…</span>
          ) : state.phase === 'betting' ? (
            <>
              <span className="eyebrow">Старт через</span>
              <span className="num font-display text-[44px] font-bold">{(left / 1000).toFixed(1)}</span>
              <div className="mt-2 h-1.5 w-40 overflow-hidden rounded-full bg-line">
                <div className="h-full rounded-full bg-ticket" style={{ width: `${Math.min(1, left / BET_MS) * 100}%` }} />
              </div>
            </>
          ) : (
            <>
              <span className={`num font-display text-[52px] font-bold leading-none ${crashed ? 'text-hot' : 'text-fg'}`}>{fmtX(x100)}</span>
              {crashed && <span className="mt-1 text-sm font-bold text-hot">Упал</span>}
            </>
          )}
        </div>
      </section>

      <div className="flex gap-1 overflow-hidden">
        {(state?.history ?? []).map((h) => (
          <span
            key={h.round}
            className={`num shrink-0 rounded-lg px-2 py-1 text-[11px] font-extrabold ${h.crash >= 200 ? 'bg-win/20 text-win' : 'bg-panel text-muted'}`}
          >
            {fmtX(h.crash)}
          </span>
        ))}
      </div>

      {error && <p className="text-sm text-hot">{error}</p>}

      {canCash ? (
        <button
          type="button"
          disabled={busy}
          onClick={cashout}
          className="press font-display flex h-16 flex-col items-center justify-center rounded-2xl bg-win text-ink"
        >
          <span className="text-[16px] font-bold">Забрать {fmtX(x100)}</span>
          <span className="num text-[12px] font-bold opacity-80">{formatTickets(Math.floor((mine!.amount * x100) / 100))} билетов</span>
        </button>
      ) : mine ? (
        <div className="flex h-16 flex-col items-center justify-center rounded-2xl bg-panel text-center">
          {mine.cashedAt !== null ? (
            <span className="font-bold text-win">
              Забрано {fmtX(mine.cashedAt)} · +{formatTickets(mine.payout)}
            </span>
          ) : crashed ? (
            <span className="font-bold text-hot">Не успели — −{formatTickets(mine.amount)}</span>
          ) : (
            <span className="font-bold">
              Ставка {formatTickets(mine.amount)} принята{mine.auto ? ` · авто ${fmtX(mine.auto)}` : ''}
            </span>
          )}
        </div>
      ) : (
        <>
          <BetChips value={bet} onChange={setBet} max={maxBet} disabled={!canBet} />
          <div className="flex flex-col gap-2">
            <div className="eyebrow px-1">Автовывод</div>
            <div className="grid grid-cols-5 gap-2">
              {AUTOS.map((a) => (
                <button
                  key={String(a)}
                  type="button"
                  onClick={() => setAuto(a)}
                  className={`press num rounded-xl py-2.5 text-[13px] font-bold ${a === auto ? 'bg-fg text-ink' : 'bg-panel-2 text-fg'}`}
                >
                  {a === null ? 'Нет' : `×${a / 100}`}
                </button>
              ))}
            </div>
          </div>
          <button
            type="button"
            disabled={!canBet || busy || status !== 'ready'}
            onClick={place}
            className="press font-display flex h-14 items-center justify-center gap-2 rounded-2xl bg-hot text-[15px] font-bold text-white disabled:bg-panel-2 disabled:text-muted"
          >
            {state?.phase === 'betting' ? (
              <>
                Поставить · <Tickets n={bet} />
              </>
            ) : (
              'Ставки на следующий раунд'
            )}
          </button>
        </>
      )}

      {state && state.bets.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {[...state.bets]
            .sort((a, b) => b.amount - a.amount)
            .map((b) => (
              <li key={b.uid} className="flex items-center justify-between gap-2 rounded-xl bg-panel px-3 py-2 text-sm">
                <span className="min-w-0 truncate font-bold">{b.uid === me?.id ? 'Вы' : b.name}</span>
                <span className="flex items-center gap-3">
                  <Tickets n={b.amount} className="text-[13px]" />
                  <span className={`num w-16 text-right text-[12px] font-bold ${b.cashedAt ? 'text-win' : crashed ? 'text-hot' : 'text-muted'}`}>
                    {b.cashedAt ? fmtX(b.cashedAt) : crashed ? '—' : '…'}
                  </span>
                </span>
              </li>
            ))}
        </ul>
      )}

      <p className="text-[12px] leading-relaxed text-muted">
        Точка падения раунда задана заранее: её хэш <span className="num font-mono">{state?.hash.slice(0, 12)}…</span>{' '}
        виден до ставок, сид раскрывается после. Отдача 96% при любой цели вывода.
      </p>
    </div>
  );
}
