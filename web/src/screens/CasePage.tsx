// One case: its prizes with chances, and the opening — a strip of prizes that
// runs past the marker and stops on what the server rolled.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { CaseCard, CaseItemView, CaseOpenResponse } from '@lootgifts/shared/api';
import { fmtChance } from '@lootgifts/shared/cases';
import { formatTickets } from '@lootgifts/shared/pricing';
import { api, ApiError, newKey } from '../api';
import { play } from '../sound';
import { credit } from '../Topup';
import { getState, setState, useStore } from '../store';
import { caseTitleClass, rarity, themeOf } from '../caseStyle';
import { haptic } from '../tg';
import { CircleNotchIcon, CubeIcon, I, UserIcon } from '../icons';
import { Pill, Rules, TicketIcon, Tickets } from '../ui';
import { GiftSpill } from './Cases';

const TILE = 92; // px including the gap
const COUNT = 48;
const WIN_AT = 40;
const SPIN_MS = 5200;

function Prize({ it, big = false }: { it: CaseItemView; big?: boolean }) {
  const s = big ? 'size-24' : 'size-14';
  return it.kind === 'gift' && it.image ? (
    <img src={it.image} alt="" className={`${s} object-contain drop-shadow-[0_4px_8px_#0008]`} />
  ) : (
    <span className={`${s} flex items-center justify-center text-ticket`}>
      <TicketIcon className={big ? 'size-16' : 'size-10'} />
    </span>
  );
}

/** Pick `COUNT` prizes for the strip by their chances (looks only), with the real one at WIN_AT. */
function buildStrip(items: CaseItemView[], winner: number): number[] {
  const total = items.reduce((a, b) => a + b.chance, 0);
  const pick = () => {
    let r = Math.random() * total;
    for (let i = 0; i < items.length; i++) if ((r -= items[i].chance) < 0) return i;
    return items.length - 1;
  };
  // Rare prizes appear a little more often on the strip than their chance, so near-misses are visible.
  return Array.from({ length: COUNT }, (_, i) => (i === WIN_AT ? winner : Math.random() < 0.18 ? items.length - 1 - (i % Math.min(3, items.length)) : pick()));
}

function Strip({ c, result, won, onDone }: { c: CaseCard; result: CaseOpenResponse | null; won: boolean; onDone: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  const [x, setX] = useState(0);
  const [moving, setMoving] = useState(false);
  const order = useMemo(() => (result ? buildStrip(c.items, result.index) : buildStrip(c.items, 0)), [c, result]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!result) {
      setMoving(false);
      setX(-(3 * TILE) + width / 2 - TILE / 2);
      return;
    }
    // Start from the left, then run to the winner with a little random offset inside its tile.
    setMoving(false);
    setX(width / 2 - TILE / 2);
    const jitter = (Math.random() - 0.5) * (TILE - 28);
    const t1 = setTimeout(() => {
      setMoving(true);
      setX(-(WIN_AT * TILE) + width / 2 - TILE / 2 + jitter);
      play('whoosh');
    }, 40);
    // A click for every prize that passes the marker.
    let raf = 0;
    let last = -1;
    const t0 = performance.now();
    const tick = () => {
      if (inner.current) {
        const m = new DOMMatrixReadOnly(getComputedStyle(inner.current).transform);
        const tile = Math.floor((width / 2 - m.m41) / TILE);
        if (tile !== last) {
          if (last !== -1) haptic.soft();
          last = tile;
        }
      }
      if (performance.now() - t0 < SPIN_MS + 100) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const t2 = setTimeout(() => {
      haptic.heavy();
      onDone();
    }, SPIN_MS + 150);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      cancelAnimationFrame(raf);
    };
  }, [result, width]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={box} className="relative h-[124px] overflow-hidden rounded-[22px] border border-line bg-[linear-gradient(180deg,#1f1830,#151020)]">
      <div
        ref={inner}
        className="absolute inset-y-3 left-0 flex gap-2"
        style={{
          transform: `translateX(${x}px)`,
          transition: moving ? `transform ${SPIN_MS}ms cubic-bezier(.08,.6,.1,1)` : 'none',
        }}
      >
        {order.map((idx, i) => {
          const it = c.items[idx];
          return (
            <div
              key={i}
              className={`flex w-[84px] shrink-0 flex-col items-center justify-center rounded-2xl border transition-transform duration-300 ${won && i === WIN_AT ? 'pop scale-110' : ''}`}
              style={{
                borderColor: `${rarity(it).color}55`,
                background: `radial-gradient(circle at 50% 40%, ${rarity(it).color}40, ${rarity(it).deep}66 55%, #1c1727 100%)`,
                boxShadow: won && i === WIN_AT ? `0 0 26px ${rarity(it).color}` : `inset 0 -3px 0 ${rarity(it).color}`,
              }}
            >
              <Prize it={it} />
            </div>
          );
        })}
      </div>
      <div className="pointer-events-none absolute inset-y-0 left-1/2 w-[3px] -translate-x-1/2 bg-ticket shadow-[0_0_16px_#ffc547]" />
      <div className="pointer-events-none absolute left-1/2 top-0 -translate-x-1/2 border-x-[9px] border-t-[11px] border-x-transparent border-t-ticket" />
      <div className="pointer-events-none absolute bottom-0 left-1/2 -translate-x-1/2 border-x-[9px] border-b-[11px] border-x-transparent border-b-ticket" />
      <div className="pointer-events-none absolute inset-y-0 left-0 w-14 bg-gradient-to-r from-[#151020] to-transparent" />
      <div className="pointer-events-none absolute inset-y-0 right-0 w-14 bg-gradient-to-l from-[#151020] to-transparent" />
    </div>
  );
}

const CONFETTI = ['#ffc547', '#ff5c9a', '#4be3a0', '#6aa8ff', '#b07bff', '#fff'];

/** The prize, big, over slow rays; confetti when it is worth more than the case. */
function Reveal({ result }: { result: CaseOpenResponse }) {
  const r = rarity(result.item);
  const big = result.item.kind === 'gift' || result.item.value >= result.price;
  const bits = useMemo(
    () =>
      big
        ? Array.from({ length: 36 }, (_, i) => {
            const a = (i / 36) * Math.PI * 2 + Math.random() * 0.3;
            const d = 90 + Math.random() * 110;
            return { dx: `${Math.cos(a) * d}px`, dy: `${Math.sin(a) * d - 30}px`, rot: `${Math.random() * 720 - 360}deg`, color: CONFETTI[i % CONFETTI.length], delay: Math.random() * 120 };
          })
        : [],
    [big],
  );
  return (
    <div
      className="relative flex flex-col items-center overflow-hidden rounded-[22px] border px-4 pb-4 pt-5 text-center"
      style={{ borderColor: `${r.color}66`, background: `radial-gradient(90% 80% at 50% 30%, ${r.deep}, #1c1727 75%)`, animation: 'fade 200ms ease' }}
    >
      <div className="rays pointer-events-none absolute left-1/2 top-[70px] size-[340px] -translate-x-1/2 -translate-y-1/2" style={{ ['--ray' as string]: r.color }} />
      {bits.map((b, i) => (
        <span
          key={i}
          className="confetti"
          style={{ ['--dx' as string]: b.dx, ['--dy' as string]: b.dy, ['--rot' as string]: b.rot, background: b.color, animationDelay: `${b.delay}ms` }}
        />
      ))}
      <div className="pop relative" style={{ filter: `drop-shadow(0 10px 24px ${r.color}88)` }}>
        <Prize it={result.item} big />
      </div>
      <div className="relative mt-2 text-[12px] font-extrabold uppercase tracking-[0.14em]" style={{ color: r.color }}>
        {r.label}
      </div>
      <div className={`font-display relative mt-0.5 text-[20px] font-bold ${big ? 'text-win' : 'text-fg'}`}>
        {result.item.kind === 'gift' ? result.item.name : `+${formatTickets(result.item.value)} билетов`}
      </div>
      <div className="relative mt-1 text-[13px] text-fg/65">
        {result.item.kind === 'gift' ? 'Покупаем подарок на Portals — придёт вам в Telegram, статус в профиле.' : 'Уже на балансе.'}
      </div>
    </div>
  );
}

export function CasePage({ id }: { id: string }) {
  const me = useStore((s) => s.user);
  const balance = useStore((s) => s.balance);
  const status = useStore((s) => s.status);
  const [c, setC] = useState<CaseCard | null>(null);
  const [result, setResult] = useState<CaseOpenResponse | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getCase(id)
      .then(setC)
      .catch(() => setError('Кейс не загрузился.'));
  }, [id]);

  async function open() {
    if (!c || busy) return;
    if (c.price > getState().balance) return setError('Не хватает билетов.');
    setBusy(true);
    setError(null);
    setRevealed(false);
    try {
      const r = await api.openCase(c.id, newKey());
      setState({ balance: r.balance - (r.item.kind === 'tickets' ? r.item.value : 0) }); // the win shows when the strip stops
      setResult(r);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Связь прервалась. Проверьте историю в профиле.');
      setBusy(false);
    }
  }

  function done() {
    if (!result) return;
    setRevealed(true);
    setBusy(false);
    if (result.item.kind === 'tickets') {
      credit(result.balance);
      if (result.item.value >= result.price) haptic.success();
      else play('coin');
    } else {
      haptic.success();
      play('bigwin');
    }
  }

  async function hide() {
    if (!c) return;
    await api.hideCase(c.id).catch(() => {});
    setState({ openCase: null });
  }

  if (!c) return <div className="h-64 animate-pulse rounded-card bg-panel">{error && <p className="p-4 text-sm text-hot">{error}</p>}</div>;
  const theme = themeOf(c);
  const sorted = [...c.items].map((it, i) => ({ it, i })).sort((a, b) => a.it.chance - b.it.chance);
  const mine = c.author?.id === me?.id;

  return (
    <div className="flex flex-col gap-4">
      <section
        className="shine relative h-[190px] overflow-hidden rounded-[24px] border"
        style={{
          background: `radial-gradient(130% 150% at 100% 0%, ${theme.from} 0%, ${theme.to} 62%), #160f22`,
          borderColor: `${theme.accent}40`,
          boxShadow: `0 18px 40px -20px ${theme.accent}`,
        }}
      >
        <GiftSpill c={c} height={190} />
        {/* The text keeps to the left 56%; the gifts spill on the right. */}
        <div className="relative z-[1] flex h-full w-[56%] flex-col justify-between p-5 [text-shadow:0_2px_12px_#0009]">
          <div className="min-w-0">
            {c.author && (
              <div className="t-micro inline-flex max-w-full items-center gap-1 truncate" style={{ color: theme.accent }}>
                <I icon={UserIcon} size={14} weight="fill" /> {c.author.name}
              </div>
            )}
            <div className={`font-display mt-1 line-clamp-2 break-words font-bold ${caseTitleClass(c.name)}`}>
              {c.name}
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <Tickets n={c.price} className="font-display text-[24px]" />
            <div className="num t-micro flex items-center gap-2 text-fg/60">
              <span>RTP {(c.rtp / 100).toFixed(0)}%</span>
              <span className="inline-flex items-center gap-1">
                <I icon={CubeIcon} size={14} /> {c.opens.toLocaleString('ru-RU')}
              </span>
            </div>
          </div>
        </div>
      </section>

      <Strip c={c} result={result} won={revealed} onDone={done} />

      <div className="min-h-[64px]" role="status" aria-live="polite">
        {revealed && result && <Reveal result={result} />}
      </div>

      {error && <p className="text-sm text-hot">{error}</p>}
      <button
        type="button"
        disabled={busy || !c.inStock || status !== 'ready' || c.price > balance}
        onClick={open}
        className="press t-body flex h-14 items-center justify-center gap-2 rounded-2xl bg-ticket font-bold text-ticket-ink disabled:bg-panel-2 disabled:text-muted"
      >
        {busy ? (
          <>
            <I icon={CircleNotchIcon} size={20} weight="bold" motion="spin" /> Открываем…
          </>
        ) : !c.inStock ? (
          'Нет в наличии'
        ) : c.price > balance ? (
          'Не хватает билетов'
        ) : (
          <>
            Открыть
            <span className="num inline-flex items-center gap-1 rounded-full bg-black/12 px-2.5 py-0.5">
              <TicketIcon className="size-4" /> {formatTickets(c.price)}
            </span>
          </>
        )}
      </button>

      <section className="flex flex-col gap-2">
        <div className="eyebrow px-1">Что внутри</div>
        <ul className="grid grid-cols-2 gap-2">
          {sorted.map(({ it, i }) => (
            <li
              key={i}
              className="relative flex flex-col items-center gap-1 overflow-hidden rounded-2xl border p-2.5 pt-3 text-center"
              style={{ borderColor: `${rarity(it).color}40`, background: `radial-gradient(120% 90% at 50% 0%, ${rarity(it).deep}cc, #1c1727 75%)` }}
            >
              <span className="num absolute right-2 top-2 rounded-full bg-black/40 px-1.5 py-0.5 text-[12px] font-extrabold" style={{ color: rarity(it).color }}>
                {fmtChance(it.chance)}
              </span>
              <span className="flex size-16 items-center justify-center" style={{ filter: `drop-shadow(0 6px 14px ${rarity(it).color}55)` }}>
                <Prize it={it} />
              </span>
              <div className="w-full truncate text-[13px] font-bold">{it.kind === 'gift' ? it.name : `${formatTickets(it.value)} билетов`}</div>
              <div className="flex items-center gap-1.5 text-[12px]">
                <span className="font-bold" style={{ color: rarity(it).color }}>
                  {rarity(it).label}
                </span>
                {it.kind === 'gift' && <Tickets n={it.value} className="text-fg/55" />}
              </div>
            </li>
          ))}
        </ul>
      </section>

      {c.author && (
        <Rules>
          <p>
          Автор кейса получает {c.author ? '3%' : ''} цены с каждого открытия. Цена пересчитывается по ценам Portals каждые 10 минут.
          </p>
        </Rules>
      )}
      {mine && (
        <div className="flex items-center justify-between gap-2">
          <Pill tone="ticket">Ваш кейс</Pill>
          <button type="button" onClick={hide} className="press text-[13px] font-bold text-muted underline">
            Скрыть из списка
          </button>
        </div>
      )}
    </div>
  );
}
