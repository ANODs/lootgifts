import { useMemo, useRef, useState } from 'react';
import { betLabel, colorOf, WHEEL, type RouletteBet, type RouletteBetType } from '@lootgifts/shared/roulette';
import { formatTickets } from '@lootgifts/shared/pricing';
import { api, ApiError } from '../api';
import { credit } from '../Topup';
import { setState, useStore } from '../store';
import { haptic } from '../tg';
import { Tickets } from '../ui';

const CHIPS = [10, 50, 100, 500];
const POCKET_FILL = { green: '#1f8a5a', red: '#d63a4f', black: '#1b1726' } as const;

type Key = string; // `${type}:${value ?? ''}`
const keyOf = (b: Pick<RouletteBet, 'type' | 'value'>) => `${b.type}:${b.value ?? ''}`;

/** The wheel, drawn once; spinning only changes the rotation. */
function Wheel({ rotation, spinning }: { rotation: number; spinning: boolean }) {
  const n = WHEEL.length;
  const r = 100;
  const slices = useMemo(
    () =>
      WHEEL.map((pocket, i) => {
        const a0 = ((i - 0.5) / n) * 2 * Math.PI - Math.PI / 2;
        const a1 = ((i + 0.5) / n) * 2 * Math.PI - Math.PI / 2;
        const p = (a: number, rr: number) => `${r + rr * Math.cos(a)},${r + rr * Math.sin(a)}`;
        const mid = (i / n) * 360;
        return (
          <g key={pocket}>
            <path
              d={`M${p(a0, 96)} A96,96 0 0,1 ${p(a1, 96)} L${p(a1, 62)} A62,62 0 0,0 ${p(a0, 62)} Z`}
              fill={POCKET_FILL[colorOf(pocket)]}
              stroke="#0006"
              strokeWidth="0.6"
            />
            <text
              x={r}
              y={r - 80}
              transform={`rotate(${mid} ${r} ${r})`}
              textAnchor="middle"
              dominantBaseline="middle"
              fontSize="9"
              fontWeight="800"
              fill="#fff"
              fontFamily="Manrope Variable, system-ui, sans-serif"
            >
              {pocket}
            </text>
          </g>
        );
      }),
    [n],
  );
  return (
    <div className="relative mx-auto aspect-square w-full max-w-[300px]">
      {/* The square SVG grows past its box while rotated; the wheel is round, so clip to the circle. */}
      <div className="size-full overflow-hidden rounded-full">
      <svg
        viewBox="0 0 200 200"
        className="size-full"
        style={{
          transform: `rotate(${rotation}deg)`,
          transition: spinning ? 'transform 4.2s cubic-bezier(.12,.62,.14,1)' : 'none',
        }}
        aria-hidden="true"
      >
        <circle cx="100" cy="100" r="99" fill="#2a1d12" stroke="#ffc547" strokeWidth="1.5" />
        {slices}
        <circle cx="100" cy="100" r="62" fill="#1c1727" stroke="#342b47" />
        <circle cx="100" cy="100" r="22" fill="#ffc547" />
        <circle cx="100" cy="100" r="8" fill="#3a2400" />
      </svg>
      </div>
      {/* Pointer at the top. */}
      <div
        className="absolute left-1/2 top-0 h-0 w-0 -translate-x-1/2 -translate-y-1"
        style={{ borderLeft: '9px solid transparent', borderRight: '9px solid transparent', borderTop: '16px solid #f5f0ff' }}
      />
    </div>
  );
}

export function Roulette({ onBack }: { onBack: () => void }) {
  const balance = useStore((s) => s.balance);
  const status = useStore((s) => s.status);
  const limits = useStore((s) => s.config?.games) ?? { minBet: 10, maxBet: 1000 };
  const [chip, setChip] = useState(CHIPS[0]);
  const [bets, setBets] = useState<Map<Key, RouletteBet>>(new Map());
  const [rotation, setRotation] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [result, setResult] = useState<{ pocket: number; payout: number; staked: number } | null>(null);
  const [history, setHistory] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  const lastBets = useRef<Map<Key, RouletteBet> | null>(null);
  const total = [...bets.values()].reduce((s, b) => s + b.amount, 0);

  function place(type: RouletteBetType, value?: number) {
    if (spinning) return;
    const k = keyOf({ type, value });
    // Functional update: two quick taps in a row must both count.
    setBets((prev) => {
      const sum = [...prev.values()].reduce((acc, b) => acc + b.amount, 0);
      if (sum + chip > limits.maxBet) {
        setError(`За спин не больше ${formatTickets(limits.maxBet)} билетов.`);
        return prev;
      }
      const next = new Map(prev);
      next.set(k, { type, value, amount: (prev.get(k)?.amount ?? 0) + chip });
      setError(null);
      return next;
    });
    setResult(null);
    haptic.select();
  }

  async function spin() {
    if (spinning || total === 0) return;
    if (total < limits.minBet) return setError(`Минимальная ставка за спин — ${limits.minBet} билетов.`);
    if (total > balance) return setError('Не хватает билетов.');
    setError(null);
    setSpinning(true);
    haptic.tap();
    const list = [...bets.values()];
    try {
      const r = await api.spin(list);
      setState({ balance: balance - total }); // show the stake leaving while the wheel turns
      const idx = WHEEL.indexOf(r.pocket);
      const target = -(idx / WHEEL.length) * 360;
      setRotation((prev) => {
        const base = prev - (((prev % 360) + 360) % 360);
        return base - 360 * 6 + target;
      });
      setTimeout(() => {
        setSpinning(false);
        setResult({ pocket: r.pocket, payout: r.payout, staked: r.staked });
        setHistory((h) => [r.pocket, ...h].slice(0, 12));
        if (r.payout > 0) {
          credit(r.balance);
          haptic.success();
        } else {
          setState({ balance: r.balance });
          haptic.error();
        }
        lastBets.current = bets;
        setBets(new Map());
      }, 4300);
    } catch (e) {
      setSpinning(false);
      setError(e instanceof ApiError ? e.message : 'Связь прервалась. Проверьте историю в профиле.');
    }
  }

  const amountOn = (type: RouletteBetType, value?: number) => bets.get(keyOf({ type, value }))?.amount;
  const Cell = ({ type, value, label, cls }: { type: RouletteBetType; value?: number; label: string; cls: string }) => {
    const a = amountOn(type, value);
    return (
      <button
        type="button"
        disabled={spinning || status !== 'ready'}
        onClick={() => place(type, value)}
        className={`press relative flex h-10 items-center justify-center rounded-lg text-[13px] font-extrabold text-white ${cls}`}
      >
        {label}
        {a ? (
          <span className="num absolute -right-1 -top-1.5 rounded-full bg-ticket px-1.5 text-[10px] font-extrabold text-ticket-ink">
            {formatTickets(a)}
          </span>
        ) : null}
      </button>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <button type="button" onClick={onBack} className="press text-sm font-bold text-muted">
          ← Игры
        </button>
        <span className="num text-[12px] text-muted">Европейская · 1 зеро · RTP 97,3%</span>
      </div>

      <Wheel rotation={rotation} spinning={spinning} />

      <div className="flex min-h-12 items-center justify-center" role="status" aria-live="polite">
        {result ? (
          <div className="flex items-center gap-3">
            <span
              className="num font-display flex size-12 items-center justify-center rounded-full text-xl font-bold text-white"
              style={{ background: POCKET_FILL[colorOf(result.pocket)] }}
            >
              {result.pocket}
            </span>
            {result.payout > result.staked ? (
              <span className="font-display text-lg font-bold text-win">+{formatTickets(result.payout - result.staked)}</span>
            ) : result.payout > 0 ? (
              <span className="text-sm text-muted">
                {result.payout === result.staked ? 'При своих' : `Вернулось ${formatTickets(result.payout)}`}
              </span>
            ) : (
              <span className="text-sm text-muted">Мимо</span>
            )}
          </div>
        ) : spinning ? (
          <span className="text-sm text-muted">Крутим…</span>
        ) : history.length ? (
          <div className="flex gap-1 overflow-hidden">
            {history.map((p, i) => (
              <span
                key={i}
                className="num flex size-7 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white"
                style={{ background: POCKET_FILL[colorOf(p)] }}
              >
                {p}
              </span>
            ))}
          </div>
        ) : (
          <span className="text-sm text-muted">Выберите фишку и поставьте на поле</span>
        )}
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

      <div className="grid grid-cols-3 gap-1.5">
        <Cell type="red" label="Красное" cls="bg-[#d63a4f]" />
        <Cell type="black" label="Чёрное" cls="bg-[#1b1726] border border-line" />
        <Cell type="number" value={0} label="0" cls="bg-[#1f8a5a]" />
        <Cell type="even" label="Чёт" cls="bg-panel-2" />
        <Cell type="odd" label="Нечет" cls="bg-panel-2" />
        <Cell type="low" label="1–18" cls="bg-panel-2" />
        <Cell type="high" label="19–36" cls="bg-panel-2" />
        <Cell type="dozen" value={1} label="1–12" cls="bg-panel-2" />
        <Cell type="dozen" value={2} label="13–24" cls="bg-panel-2" />
        <Cell type="dozen" value={3} label="25–36" cls="bg-panel-2" />
        <Cell type="column" value={1} label="Кол. 1" cls="bg-panel-2" />
        <Cell type="column" value={2} label="Кол. 2" cls="bg-panel-2" />
      </div>
      <div className="grid grid-cols-6 gap-1.5">
        {Array.from({ length: 36 }, (_, i) => i + 1).map((n) => (
          <Cell
            key={n}
            type="number"
            value={n}
            label={String(n)}
            cls={colorOf(n) === 'red' ? 'bg-[#d63a4f]/85' : 'bg-[#1b1726] border border-line'}
          />
        ))}
      </div>

      <div className="flex flex-wrap gap-1 text-[12px] text-muted">
        {[...bets.values()].map((b) => (
          <span key={keyOf(b)} className="rounded-full bg-panel px-2 py-0.5">
            {betLabel(b)}: <span className="num font-bold text-fg">{formatTickets(b.amount)}</span>
          </span>
        ))}
      </div>

      {error && <p className="text-sm text-hot">{error}</p>}

      <div className="grid grid-cols-[1fr_1fr_2fr] gap-2">
        <button
          type="button"
          disabled={spinning || bets.size === 0}
          onClick={() => setBets(new Map())}
          className="press h-14 rounded-2xl bg-panel-2 text-sm font-bold disabled:text-muted"
        >
          Сброс
        </button>
        <button
          type="button"
          disabled={spinning || !lastBets.current}
          onClick={() => lastBets.current && setBets(new Map(lastBets.current))}
          className="press h-14 rounded-2xl bg-panel-2 text-sm font-bold disabled:text-muted"
        >
          Повтор
        </button>
        <button
          type="button"
          disabled={spinning || total === 0 || status !== 'ready'}
          onClick={spin}
          className="press font-display flex h-14 items-center justify-center gap-2 rounded-2xl bg-hot text-[15px] font-bold text-white disabled:bg-panel-2 disabled:text-muted"
        >
          {spinning ? 'Крутим…' : total ? <>Крутить · <Tickets n={total} /></> : 'Сделайте ставку'}
        </button>
      </div>
    </div>
  );
}
