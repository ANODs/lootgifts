// Slots: 3 reels, 3 rows, 5 lines. The server picks where the reels stop;
// here they spin, stop one after another, and the winning cells light up.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Icon as PhIcon } from '@phosphor-icons/react';
import type { SlotsResponse } from '@lootgifts/shared/api';
import { formatTickets } from '@lootgifts/shared/pricing';
import {
  SLOT_LINES,
  SLOT_PAY2_TICKET,
  SLOT_PAY3,
  SLOT_REELS,
  SLOT_ROWS,
  SLOT_SYMBOLS,
  slotGrid,
  type SlotSymbol,
} from '@lootgifts/shared/slots';
import { api, ApiError } from '../api';
import { CloverIcon, CrownIcon, DiamondIcon, GiftIcon, I, PhTicketIcon, StarIcon } from '../icons';
import { play } from '../sound';
import { getState, setState, useStore } from '../store';
import { haptic } from '../tg';
import { BetChips, Cost, FairButton, Rules } from '../ui';
import { Fairness } from './Fairness';

/** Hundredths as "×150", "×2,4". */
const fmtX = (h: number) => `×${(h / 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 })}`;

const CELL = 76; // px, one row
const STOP_MS = [900, 1250, 1600]; // each reel stops a little later
const FILL = [14, 20, 26]; // symbols that fly past before the stop

const LOOK: Record<SlotSymbol, { icon: PhIcon; color: string; name: string }> = {
  ticket: { icon: PhTicketIcon, color: '#ffc547', name: 'Билет' },
  clover: { icon: CloverIcon, color: '#4be3a0', name: 'Клевер' },
  star: { icon: StarIcon, color: '#6aa8ff', name: 'Звезда' },
  diamond: { icon: DiamondIcon, color: '#5ce1ff', name: 'Алмаз' },
  crown: { icon: CrownIcon, color: '#ff9f5a', name: 'Корона' },
  gift: { icon: GiftIcon, color: '#ff5c7a', name: 'Подарок' },
};

function Symbol({ s, lit = false, dim = false }: { s: SlotSymbol; lit?: boolean; dim?: boolean }) {
  const l = LOOK[s];
  return (
    <div className="flex shrink-0 items-center justify-center p-1.5" style={{ height: CELL }}>
      <div
        className={`flex size-full items-center justify-center rounded-2xl transition-all duration-300 ${lit ? 'pop' : ''}`}
        style={{
          color: l.color,
          background: lit ? `radial-gradient(circle at 50% 40%, ${l.color}55, ${l.color}14 70%)` : `radial-gradient(circle at 50% 40%, ${l.color}22, transparent 70%)`,
          boxShadow: lit ? `0 0 0 2px ${l.color}, 0 0 22px ${l.color}88` : 'none',
          opacity: dim ? 0.35 : 1,
        }}
      >
        <I icon={l.icon} size={40} weight={lit ? 'fill' : 'duotone'} />
      </div>
    </div>
  );
}

interface Reel {
  /** Symbols top to bottom; the window shows three of them. */
  items: SlotSymbol[];
  /** Rows scrolled past; the window shows items[offset..offset+2]. */
  offset: number;
  moving: boolean;
}

const randomSymbol = (r: number) => SLOT_REELS[r][Math.floor(Math.random() * SLOT_REELS[r].length)];

function startGrid(): SlotSymbol[][] {
  return slotGrid(SLOT_REELS.map((reel) => Math.floor(Math.random() * reel.length)));
}

export function Slots() {
  const balance = useStore((s) => s.balance);
  const status = useStore((s) => s.status);
  const maxBet = useStore((s) => s.config?.games.maxBet) ?? 1000;
  const [bet, setBet] = useState(50);
  const first = useMemo(startGrid, []);
  const [reels, setReels] = useState<Reel[]>(() => first.map((col) => ({ items: col, offset: 0, moving: false })));
  const [result, setResult] = useState<SlotsResponse | null>(null);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fair, setFair] = useState(false);
  const timers = useRef<number[]>([]);

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  async function spin() {
    if (busy) return;
    if (bet > getState().balance) return setError('Не хватает билетов.');
    setError(null);
    setBusy(true);
    setShown(false);
    let r: SlotsResponse;
    try {
      r = await api.slots(bet);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Связь прервалась.');
      setBusy(false);
      return;
    }
    setState((s) => ({ balance: s.balance - bet })); // the win lands when the reels stop
    setResult(r);
    const grid = slotGrid(r.stops);
    // Each reel: what it shows now, symbols flying past, then the result.
    setReels((prev) =>
      prev.map((reel, i) => {
        const now = reel.items.slice(reel.offset, reel.offset + SLOT_ROWS);
        const fill = Array.from({ length: FILL[i] }, () => randomSymbol(i));
        return { items: [...now, ...fill, ...grid[i]], offset: 0, moving: false };
      }),
    );
    play('whoosh');
    timers.current.push(
      window.setTimeout(() => setReels((prev) => prev.map((reel, i) => ({ ...reel, offset: SLOT_ROWS + FILL[i], moving: true }))), 30),
    );
    STOP_MS.forEach((ms, i) =>
      timers.current.push(
        window.setTimeout(() => {
          haptic.impact('medium');
          play('thud');
          if (i === STOP_MS.length - 1) finish(r);
        }, ms + 40),
      ),
    );
  }

  function finish(r: SlotsResponse) {
    // Keep only the three visible symbols so the next spin starts from them.
    setReels((prev) => prev.map((reel) => ({ items: reel.items.slice(reel.offset, reel.offset + SLOT_ROWS), offset: 0, moving: false })));
    setShown(true);
    setBusy(false);
    if (r.payout > 0) {
      setState((s) => ({ balance: s.balance + r.payout, lastCredit: { amount: r.payout, at: Date.now() } }));
      if (r.multiplier >= 1000) {
        haptic.success();
        play('bigwin');
      } else if (r.multiplier >= 100) {
        haptic.success();
        play('win');
      } else play('coin');
    } else play('lose');
  }

  // Cells on a winning line, as "reel:row".
  const lit = useMemo(() => {
    const set = new Set<string>();
    if (!shown || !result) return set;
    for (const w of result.wins) SLOT_LINES[w.line].slice(0, w.count).forEach((row, reel) => set.add(`${reel}:${row}`));
    return set;
  }, [shown, result]);

  const won = shown && result && result.payout > 0;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-end">
        <FairButton onClick={() => setFair(true)} />
      </div>
      <Fairness open={fair} onClose={() => setFair(false)} />

      {/* The machine */}
      <div className="relative rounded-[26px] border border-[#ffc54733] bg-[radial-gradient(120%_90%_at_50%_0%,#3a2560,#1a1228_70%)] p-3 shadow-[0_18px_40px_-22px_#ffc547]">
        <div className="grid grid-cols-3 gap-2">
          {reels.map((reel, ri) => (
            <div key={ri} className="relative overflow-hidden rounded-2xl bg-black/35" style={{ height: CELL * SLOT_ROWS }}>
              <div
                style={{
                  transform: `translateY(${-reel.offset * CELL}px)`,
                  transition: reel.moving ? `transform ${STOP_MS[ri]}ms cubic-bezier(.2,.75,.25,1.04)` : 'none',
                  filter: reel.moving ? 'blur(0.6px)' : 'none',
                }}
              >
                {reel.items.map((s, k) => {
                  const row = k - reel.offset;
                  const onScreen = !reel.moving && row >= 0 && row < SLOT_ROWS;
                  return <Symbol key={k} s={s} lit={onScreen && lit.has(`${ri}:${row}`)} dim={onScreen && won === true && !lit.has(`${ri}:${row}`)} />;
                })}
              </div>
              <div className="pointer-events-none absolute inset-x-0 top-0 h-6 bg-gradient-to-b from-black/50 to-transparent" />
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-6 bg-gradient-to-t from-black/50 to-transparent" />
            </div>
          ))}
        </div>

        {/* What the spin paid */}
        <div className="mt-3 flex h-10 items-center justify-center" role="status" aria-live="polite">
          {shown && result ? (
            result.payout > 0 ? (
              <span key={result.proof.nonce} className="pop num font-display text-[22px] font-bold text-win">
                {fmtX(result.multiplier)} · +{formatTickets(result.payout)}
              </span>
            ) : (
              <span className="t-label text-muted">Мимо</span>
            )
          ) : (
            <span className="t-label text-muted">{busy ? 'Крутим…' : '5 линий, ставка на все'}</span>
          )}
        </div>
      </div>

      {/* Pay table at a glance: three in a line */}
      <ul className="grid grid-cols-3 gap-1.5" aria-label="Выплаты за три в линию">
        {[...SLOT_SYMBOLS].reverse().map((s) => (
          <li key={s} className="flex items-center justify-between rounded-xl bg-panel px-2.5 py-2">
            <span className="flex -space-x-1.5" style={{ color: LOOK[s].color }}>
              {[0, 1, 2].map((k) => (
                <I key={k} icon={LOOK[s].icon} size={16} weight="fill" />
              ))}
            </span>
            <span className="num t-label font-bold">{fmtX(SLOT_PAY3[s])}</span>
          </li>
        ))}
      </ul>

      <BetChips value={bet} onChange={setBet} max={maxBet} />
      {error && <p className="text-sm text-hot">{error}</p>}
      <button
        type="button"
        disabled={busy || status !== 'ready' || bet > balance}
        onClick={spin}
        className="press t-body flex h-14 items-center justify-center gap-2 rounded-2xl bg-hot font-bold text-white disabled:bg-panel-2 disabled:text-muted"
      >
        Крутить <Cost n={bet} />
      </button>
      <Rules>
        <p>Ставка играет сразу на 5 линиях: три ряда и две диагонали.</p>
        <p>
          Три одинаковых в линию — множитель из таблицы. Два билета слева — {fmtX(SLOT_PAY2_TICKET)}. Выигрыши всех линий
          складываются.
        </p>
        <p>Где остановится каждый барабан, решает сервер из вашего сида. Отдача — 94%.</p>
      </Rules>
    </div>
  );
}
