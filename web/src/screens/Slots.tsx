// Slots: 3 reels, 3 rows, 5 lines, real Telegram gifts as symbols. The server
// picks where the reels stop; here they spin, stop one after another (the last
// one drags on when two in a line are already there), the winning gifts come
// alive, the lines draw themselves and big wins get the whole screen.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { GiftAnimation, giftFrame, preloadGift, thumbUrl } from '../GiftAnimation';
import { ArrowsClockwiseIcon, I, StopIcon } from '../icons';
import { play } from '../sound';
import { getState, setState, useStore } from '../store';
import { haptic } from '../tg';
import { BetChips, Cost, FairButton, Rules } from '../ui';
import { Fairness } from './Fairness';

/** Hundredths as "×150", "×2,4". */
const fmtX = (h: number) => `×${(h / 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 })}`;

const CELL = 80; // px, one row
const AUTO = [10, 25, 50, 100];

/**
 * Each symbol is a real gift; the rarer the symbol, the pricier the gift.
 * `num` picks the collectible whose model is the most colourful, so the six
 * read apart at a glance.
 */
const GIFT: Record<SlotSymbol, { slug: string; num: number; name: string; color: string }> = {
  ticket: { slug: 'lolpop', num: 2, name: 'Lol Pop', color: '#ff8ad8' },
  clover: { slug: 'jellybunny', num: 7, name: 'Jelly Bunny', color: '#b07bff' },
  star: { slug: 'lovepotion', num: 4, name: 'Love Potion', color: '#ff5c7a' },
  diamond: { slug: 'diamondring', num: 9, name: 'Diamond Ring', color: '#4be3c0' },
  crown: { slug: 'durovscap', num: 2, name: "Durov's Cap", color: '#6aa8ff' },
  gift: { slug: 'plushpepe', num: 6, name: 'Plush Pepe', color: '#ffc547' },
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Stills from the animations, once rendered; the collection thumbnail until then. */
const stills: Partial<Record<SlotSymbol, string>> = {};
const still = (s: SlotSymbol) => stills[s] ?? thumbUrl(GIFT[s].slug);

type Look = 'still' | 'live' | 'lit' | 'dim' | 'blur';

function Cell({ s, look }: { s: SlotSymbol; look: Look }) {
  const g = GIFT[s];
  const lit = look === 'lit';
  return (
    <div className="flex shrink-0 items-center justify-center p-1" style={{ height: CELL }}>
      <div
        className={`relative flex size-full items-center justify-center rounded-2xl transition-[opacity,box-shadow,background] duration-300 ${lit ? 'pop' : ''}`}
        style={{
          background: lit
            ? `radial-gradient(circle at 50% 45%, ${g.color}66, ${g.color}18 72%)`
            : `radial-gradient(circle at 50% 45%, ${g.color}2a, transparent 72%)`,
          boxShadow: lit ? `0 0 0 2px ${g.color}, 0 0 26px ${g.color}aa` : 'none',
          opacity: look === 'dim' ? 0.3 : 1,
        }}
      >
        {look === 'live' || lit ? (
          <GiftAnimation bare slug={g.slug} num={g.num} poster={still(s)} className="size-[70px]" />
        ) : (
          <img src={still(s)} alt="" draggable={false} decoding="async" className="size-[70px] object-contain" />
        )}
      </div>
    </div>
  );
}

/** A number that runs up to its value. */
function CountUp({ to, ms = 700 }: { to: number; ms?: number }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    let raf = 0;
    const t0 = performance.now();
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / ms);
      setN(Math.round(to * (1 - (1 - k) ** 3)));
      if (k < 1) {
        if (Math.random() < 0.35) play('tick');
        raf = requestAnimationFrame(step);
      }
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [to, ms]);
  return <>{formatTickets(n)}</>;
}

const CONFETTI = ['#ffc547', '#ff5c7a', '#4be3a0', '#6aa8ff', '#b07bff', '#fff'];

function Burst({ n, seed }: { n: number; seed: number }) {
  const bits = useMemo(
    () =>
      Array.from({ length: n }, (_, i) => {
        const a = (i / n) * Math.PI * 2 + Math.random() * 0.4;
        const d = 80 + Math.random() * 150;
        return { dx: `${Math.cos(a) * d}px`, dy: `${Math.sin(a) * d - 40}px`, rot: `${Math.random() * 720 - 360}deg`, color: CONFETTI[i % CONFETTI.length], delay: Math.random() * 150 };
      }),
    [n, seed], // eslint-disable-line react-hooks/exhaustive-deps
  );
  return (
    <>
      {bits.map((b, i) => (
        <span
          key={`${seed}-${i}`}
          className="confetti"
          style={{ ['--dx' as string]: b.dx, ['--dy' as string]: b.dy, ['--rot' as string]: b.rot, background: b.color, animationDelay: `${b.delay}ms` }}
        />
      ))}
    </>
  );
}

/** ×10 and up take the whole screen for a moment. */
function BigWin({ win, onClose }: { win: { mult: number; payout: number; symbol: SlotSymbol; seed: number }; onClose: () => void }) {
  const g = GIFT[win.symbol];
  const title = win.mult >= 15_000 ? 'Джекпот' : win.mult >= 4000 ? 'Мега-выигрыш' : 'Большой выигрыш';
  useEffect(() => {
    const t = setTimeout(onClose, 2600);
    return () => clearTimeout(t);
  }, [onClose]);
  return (
    <button
      type="button"
      onClick={onClose}
      className="fixed inset-0 z-[60] flex flex-col items-center justify-center overflow-hidden bg-[#0b0812e6] backdrop-blur-sm"
      style={{ animation: 'fade 200ms ease' }}
    >
      <div className="rays pointer-events-none absolute left-1/2 top-[42%] size-[560px] -translate-x-1/2 -translate-y-1/2" style={{ ['--ray' as string]: g.color }} />
      <Burst n={48} seed={win.seed} />
      <div className="pop relative" style={{ filter: `drop-shadow(0 14px 34px ${g.color}aa)` }}>
        <GiftAnimation bare slug={g.slug} num={g.num} poster={still(win.symbol)} className="size-40" />
      </div>
      <div className="font-display relative mt-2 text-[26px] font-bold uppercase" style={{ color: g.color }}>
        {title}
      </div>
      <div className="num font-display relative mt-1 text-[40px] font-bold text-win">
        +<CountUp to={win.payout} ms={1400} />
      </div>
      <div className="num t-title relative text-fg/70">{fmtX(win.mult)}</div>
    </button>
  );
}

interface Reel {
  /** Symbols top to bottom; the window shows three of them. */
  items: SlotSymbol[];
  /** Rows scrolled past; the window shows items[offset..offset+2]. */
  offset: number;
  /** Spin time in ms while moving, 0 at rest. */
  moving: number;
}

const randomSymbol = (r: number) => SLOT_REELS[r][Math.floor(Math.random() * SLOT_REELS[r].length)];

export function Slots() {
  const balance = useStore((s) => s.balance);
  const status = useStore((s) => s.status);
  const maxBet = useStore((s) => s.config?.games.maxBet) ?? 1000;
  const [bet, setBet] = useState(50);
  const [reels, setReels] = useState<Reel[]>(() =>
    slotGrid(SLOT_REELS.map((reel) => Math.floor(Math.random() * reel.length))).map((col) => ({ items: col, offset: 0, moving: 0 })),
  );
  const [landed, setLanded] = useState([true, true, true]);
  const [result, setResult] = useState<SlotsResponse | null>(null);
  const [phase, setPhase] = useState<'idle' | 'spinning' | 'shown'>('idle');
  const [tense, setTense] = useState(false);
  const [big, setBig] = useState<{ mult: number; payout: number; symbol: SlotSymbol; seed: number } | null>(null);
  const [shake, setShake] = useState(0);
  const [auto, setAuto] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [fair, setFair] = useState(false);
  const autoLeft = useRef(0);
  const alive = useRef(true);
  const betRef = useRef(bet);
  betRef.current = bet;

  const [, setStillsReady] = useState(0);

  useEffect(() => {
    alive.current = true;
    SLOT_SYMBOLS.forEach((s) => {
      preloadGift(GIFT[s].slug, GIFT[s].num);
      if (!stills[s])
        giftFrame(GIFT[s].slug, GIFT[s].num).then((url) => {
          if (url) stills[s] = url;
          if (alive.current) setStillsReady((n) => n + 1);
        });
    });
    return () => {
      alive.current = false;
      autoLeft.current = 0;
    };
  }, []);

  /** One spin, start to finish; resolves with the result once everything has landed. */
  async function spinOnce(): Promise<SlotsResponse | null> {
    const stake = betRef.current;
    if (stake > getState().balance) {
      setError('Не хватает билетов.');
      return null;
    }
    setError(null);
    setPhase('spinning');
    setTense(false);
    let r: SlotsResponse;
    try {
      r = await api.slots(stake);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Связь прервалась.');
      setPhase('idle');
      return null;
    }
    if (!alive.current) return null;
    setState((s) => ({ balance: s.balance - stake })); // the win lands when the reels stop
    setResult(r);
    const grid = slotGrid(r.stops);
    // Two in a line on the first reels: the last one drags on.
    const close = SLOT_LINES.some(([a, b]) => grid[0][a] === grid[1][b]);
    const stopMs = [800, 1150, close ? 2500 : 1500];
    const fill = [12, 18, close ? 44 : 24];

    setLanded([false, false, false]);
    setReels((prev) =>
      prev.map((reel, i) => {
        const now = reel.items.slice(reel.offset, reel.offset + SLOT_ROWS);
        return { items: [...now, ...Array.from({ length: fill[i] }, () => randomSymbol(i)), ...grid[i]], offset: 0, moving: 0 };
      }),
    );
    play('whoosh');
    haptic.impact('light');
    await sleep(30);
    setReels((prev) => prev.map((reel, i) => ({ ...reel, offset: SLOT_ROWS + fill[i], moving: stopMs[i] })));

    // Each reel lands with a thud; the last one may keep everyone waiting.
    const t0 = performance.now();
    for (let i = 0; i < 3; i++) {
      await sleep(Math.max(0, stopMs[i] - (performance.now() - t0)));
      if (!alive.current) return null;
      setLanded((l) => l.map((v, k) => (k === i ? true : v)));
      haptic.impact(i === 2 ? 'heavy' : 'medium');
      play('thud');
      if (i === 1 && close) {
        setTense(true);
        play('tense');
      }
    }
    setTense(false);
    setReels((prev) => prev.map((reel) => ({ items: reel.items.slice(reel.offset, reel.offset + SLOT_ROWS), offset: 0, moving: 0 })));
    setPhase('shown');

    if (r.payout > 0) {
      setState((s) => ({ balance: s.balance + r.payout, lastCredit: { amount: r.payout, at: Date.now() } }));
      const top = [...r.wins].sort((a, b) => b.pay - a.pay)[0];
      if (r.multiplier >= 1000) {
        haptic.success();
        play('bigwin');
        setShake((n) => n + 1);
        setBig({ mult: r.multiplier, payout: r.payout, symbol: top.symbol as SlotSymbol, seed: r.proof.nonce });
      } else if (r.multiplier >= 100) {
        haptic.success();
        play('win');
      } else play('coin');
    } else play('lose');
    return r;
  }

  async function spin() {
    if (phase === 'spinning' || auto) return;
    await spinOnce();
  }

  async function runAuto(n: number) {
    if (phase === 'spinning' || auto) return;
    autoLeft.current = n;
    setAuto(n);
    while (autoLeft.current > 0 && alive.current) {
      const r = await spinOnce();
      if (!r) break;
      autoLeft.current -= 1;
      setAuto(Math.max(0, autoLeft.current));
      if (autoLeft.current <= 0) break;
      await sleep(r.multiplier >= 1000 ? 2900 : r.payout > 0 ? 1000 : 380);
    }
    autoLeft.current = 0;
    if (alive.current) setAuto(0);
  }

  const closeBig = useCallback(() => setBig(null), []);

  function stopAuto() {
    autoLeft.current = 0;
    setAuto(0);
  }

  // Cells on a winning line, as "reel:row".
  const lit = useMemo(() => {
    const set = new Set<string>();
    if (phase !== 'shown' || !result) return set;
    for (const w of result.wins) SLOT_LINES[w.line].slice(0, w.count).forEach((row, reel) => set.add(`${reel}:${row}`));
    return set;
  }, [phase, result]);

  const spinning = phase === 'spinning';
  const won = phase === 'shown' && !!result && result.payout > 0;
  const bulbs = spinning ? 'fast' : won ? 'party' : '';

  function look(ri: number, k: number, reel: Reel): Look {
    if (reel.moving && !landed[ri]) return 'blur';
    const row = k - reel.offset;
    if (row < 0 || row >= SLOT_ROWS) return 'still';
    if (lit.has(`${ri}:${row}`)) return 'lit';
    if (won) return 'dim';
    // At rest before the first spin, the middle row plays.
    return phase === 'idle' && row === 1 ? 'live' : 'still';
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-end">
        <FairButton onClick={() => setFair(true)} />
      </div>
      <Fairness open={fair} onClose={() => setFair(false)} />

      {/* The machine */}
      <div
        key={shake}
        className={`relative overflow-hidden rounded-[28px] border-2 border-[#ffc54755] bg-[radial-gradient(120%_90%_at_50%_0%,#3d2466,#170f25_72%)] px-3 pb-3 pt-2.5 shadow-[0_20px_44px_-22px_#ffc547] ${shake ? 'shake' : ''}`}
      >
        <div className={`bulbs mb-2.5 px-2 ${bulbs}`} aria-hidden="true">
          {Array.from({ length: 13 }, (_, i) => (
            <i key={i} />
          ))}
        </div>

        <div className="relative grid grid-cols-3 gap-2">
          {reels.map((reel, ri) => (
            <div
              key={ri}
              className={`relative overflow-hidden rounded-2xl bg-black/40 ${ri === 2 && tense ? 'tense' : ''}`}
              style={{ height: CELL * SLOT_ROWS }}
            >
              <div
                key={landed[ri] ? 'rest' : 'go'}
                className={landed[ri] && phase === 'shown' ? 'land' : ''}
                style={{
                  transform: `translateY(${-reel.offset * CELL}px)`,
                  transition: reel.moving ? `transform ${reel.moving}ms cubic-bezier(.15,.7,.22,1.06)` : 'none',
                  filter: reel.moving && !landed[ri] ? 'blur(1.4px) saturate(1.3)' : 'none',
                }}
              >
                {reel.items.map((s, k) => (
                  <Cell key={k} s={s} look={look(ri, k, reel)} />
                ))}
              </div>
              <div className="pointer-events-none absolute inset-x-0 top-0 h-7 bg-gradient-to-b from-black/60 to-transparent" />
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-7 bg-gradient-to-t from-black/60 to-transparent" />
            </div>
          ))}

          {/* Win lines draw themselves through the winning cells. */}
          {phase === 'shown' && result && result.wins.length > 0 && (
            <svg viewBox="0 0 3 3" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 size-full" aria-hidden="true">
              {result.wins.map((w, i) => {
                const pts = SLOT_LINES[w.line]
                  .slice(0, w.count)
                  .map((row, reel) => `${reel + 0.5},${row + 0.5}`)
                  .join(' ');
                const c = GIFT[w.symbol as SlotSymbol].color;
                return (
                  <polyline
                    key={`${result.proof.nonce}-${i}`}
                    points={pts}
                    pathLength={1}
                    fill="none"
                    stroke={c}
                    strokeWidth={5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                    className="win-line"
                    style={{ animationDelay: `${i * 160}ms`, filter: `drop-shadow(0 0 6px ${c})` }}
                  />
                );
              })}
            </svg>
          )}
          {won && result.multiplier < 1000 && <Burst n={result.multiplier >= 100 ? 26 : 12} seed={result.proof.nonce} />}
        </div>

        {/* What the spin paid */}
        <div className="mt-2.5 flex h-10 items-center justify-center" role="status" aria-live="polite">
          {phase === 'shown' && result ? (
            result.payout > 0 ? (
              <span key={result.proof.nonce} className="pop num font-display text-[24px] font-bold text-win">
                +<CountUp to={result.payout} /> <span className="t-title text-fg/70">{fmtX(result.multiplier)}</span>
              </span>
            ) : (
              <span className="t-label text-muted">Мимо</span>
            )
          ) : (
            <span className={`t-label ${tense ? 'font-bold text-ticket' : 'text-muted'}`}>{tense ? 'Ну же…' : spinning ? 'Крутим…' : '5 линий, ставка на все'}</span>
          )}
        </div>

        <div className={`bulbs mt-1 px-2 ${bulbs}`} aria-hidden="true">
          {Array.from({ length: 13 }, (_, i) => (
            <i key={i} />
          ))}
        </div>
      </div>

      {/* Pay table at a glance: three in a line */}
      <ul className="grid grid-cols-3 gap-1.5" aria-label="Выплаты за три в линию">
        {[...SLOT_SYMBOLS].reverse().map((s) => (
          <li key={s} className="flex items-center gap-1.5 rounded-xl bg-panel px-2 py-1.5" title={GIFT[s].name}>
            <img src={still(s)} alt={GIFT[s].name} className="size-9 object-contain" />
            <span className="num t-label ml-auto font-bold" style={{ color: GIFT[s].color }}>
              {fmtX(SLOT_PAY3[s])}
            </span>
          </li>
        ))}
      </ul>

      <BetChips value={bet} onChange={setBet} max={maxBet} disabled={spinning || auto > 0} />
      {error && <p className="text-sm text-hot">{error}</p>}

      {auto > 0 ? (
        <button
          type="button"
          onClick={stopAuto}
          className="press t-body flex h-14 items-center justify-center gap-2 rounded-2xl border-2 border-hot bg-hot/15 font-bold text-hot"
        >
          <I icon={StopIcon} size={20} weight="fill" /> Стоп
          <span className="num rounded-full bg-hot/20 px-2.5 py-0.5">ещё {auto}</span>
        </button>
      ) : (
        <button
          type="button"
          disabled={spinning || status !== 'ready' || bet > balance}
          onClick={spin}
          className="press t-body flex h-14 items-center justify-center gap-2 rounded-2xl bg-hot font-bold text-white shadow-[0_10px_24px_-12px_#ff5c7a] disabled:bg-panel-2 disabled:text-muted disabled:shadow-none"
        >
          Крутить <Cost n={bet} />
        </button>
      )}

      {/* Auto: pick how many, it starts at once. */}
      <div className="flex items-center gap-2">
        <span className="t-label inline-flex shrink-0 items-center gap-1 text-muted">
          <I icon={ArrowsClockwiseIcon} size={18} motion={auto ? 'spin' : undefined} /> Авто
        </span>
        <div className="grid flex-1 grid-cols-4 gap-1.5">
          {AUTO.map((n) => (
            <button
              key={n}
              type="button"
              disabled={spinning || auto > 0 || status !== 'ready' || bet > balance}
              onClick={() => runAuto(n)}
              className="press num t-label h-10 rounded-xl bg-panel-2 font-bold text-fg disabled:opacity-50"
            >
              {n}
            </button>
          ))}
        </div>
      </div>

      <Rules>
        <p>Ставка играет сразу на 5 линиях: три ряда и две диагонали.</p>
        <p>
          Три одинаковых подарка в линию — множитель из таблицы, от {GIFT.ticket.name} {fmtX(SLOT_PAY3.ticket)} до {GIFT.gift.name}{' '}
          {fmtX(SLOT_PAY3.gift)}. Два {GIFT.ticket.name} слева — {fmtX(SLOT_PAY2_TICKET)}. Выигрыши линий складываются.
        </p>
        <p>Авто крутит выбранное число раз и останавливается, если билетов не хватает. Остановить можно в любой момент.</p>
        <p>Подарки на барабанах — символы, выигрыш приходит билетами. Где остановится каждый барабан, решает сервер из вашего сида. Отдача — 94%.</p>
      </Rules>

      {big && <BigWin win={big} onClose={closeBig} />}
    </div>
  );
}
