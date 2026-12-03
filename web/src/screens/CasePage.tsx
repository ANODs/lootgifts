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
import { haptic } from '../tg';
import { Pill, TicketIcon, Tickets } from '../ui';
import { CaseArt } from './Cases';

const TILE = 92; // px including the gap
const COUNT = 48;
const WIN_AT = 40;
const SPIN_MS = 5200;

function rarity(it: CaseItemView) {
  if (it.chance <= 10_000) return '#ff5c7a'; // ≤1%
  if (it.chance <= 50_000) return '#c48bff'; // ≤5%
  if (it.chance <= 200_000) return '#6aa8ff'; // ≤20%
  return '#5b5172';
}

function Prize({ it, big = false }: { it: CaseItemView; big?: boolean }) {
  const s = big ? 'size-20' : 'size-14';
  return it.kind === 'gift' && it.image ? (
    <img src={it.image} alt="" className={`${s} object-contain drop-shadow-[0_4px_8px_#0008]`} />
  ) : (
    <span className={`${s} flex items-center justify-center text-ticket`}>
      <TicketIcon className={big ? 'size-14' : 'size-10'} />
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

function Strip({ c, result, onDone }: { c: CaseCard; result: CaseOpenResponse | null; onDone: () => void }) {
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
    <div ref={box} className="relative h-[120px] overflow-hidden rounded-card border border-line bg-panel">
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
              className="flex w-[84px] shrink-0 flex-col items-center justify-center rounded-2xl bg-panel-2"
              style={{ boxShadow: `inset 0 -3px 0 ${rarity(it)}` }}
            >
              <Prize it={it} />
            </div>
          );
        })}
      </div>
      <div className="pointer-events-none absolute inset-y-0 left-1/2 w-[3px] -translate-x-1/2 bg-ticket shadow-[0_0_14px_#ffc547]" />
      <div className="pointer-events-none absolute inset-y-0 left-0 w-10 bg-gradient-to-r from-panel to-transparent" />
      <div className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-panel to-transparent" />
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
  const sorted = [...c.items].map((it, i) => ({ it, i })).sort((a, b) => a.it.chance - b.it.chance);
  const mine = c.author?.id === me?.id;

  return (
    <div className="flex flex-col gap-4">
      <section className="flex items-center gap-4 rounded-card border border-line bg-[radial-gradient(120%_100%_at_0%_0%,#3a2a0a,#1c1727_70%)] p-4">
        <CaseArt c={c} size={84} />
        <div className="min-w-0">
          <div className="text-[13px] text-muted">{c.author ? `Кейс игрока ${c.author.name}` : 'Кейс Loot Gifts'}</div>
          <Tickets n={c.price} className="font-display mt-1 text-2xl" />
          <div className="num text-[12px] text-muted">
            Отдача {(c.rtp / 100).toFixed(0)}% · открыт {c.opens.toLocaleString('ru-RU')} раз
          </div>
        </div>
      </section>

      <Strip c={c} result={result} onDone={done} />

      <div className="min-h-[64px]" role="status" aria-live="polite">
        {revealed && result && (
          <div
            className={`flex items-center gap-3 rounded-2xl p-3 ${result.item.value >= result.price ? 'bg-win/12' : 'bg-panel'}`}
            style={{ animation: 'fade 200ms ease' }}
          >
            <Prize it={result.item} />
            <div className="min-w-0">
              <div className={`font-bold ${result.item.value >= result.price ? 'text-win' : 'text-fg'}`}>{result.item.kind === 'gift' ? `${result.item.name}!` : `+${formatTickets(result.item.value)} билетов`}</div>
              <div className="text-[12.5px] text-muted">
                {result.item.kind === 'gift' ? 'Покупаем подарок на Portals — придёт вам в Telegram, статус в профиле.' : 'Уже на балансе.'}
              </div>
            </div>
          </div>
        )}
      </div>

      {error && <p className="text-sm text-hot">{error}</p>}
      <button
        type="button"
        disabled={busy || !c.inStock || status !== 'ready' || c.price > balance}
        onClick={open}
        className="press font-display flex h-14 items-center justify-center gap-2 rounded-2xl bg-ticket text-[15px] font-bold text-ticket-ink disabled:bg-panel-2 disabled:text-muted"
      >
        {busy ? 'Открываем…' : !c.inStock ? 'Нет в наличии' : c.price > balance ? 'Не хватает билетов' : <>Открыть · <Tickets n={c.price} /></>}
      </button>

      <section className="flex flex-col gap-2">
        <div className="eyebrow px-1">Что внутри</div>
        <ul className="grid grid-cols-2 gap-2">
          {sorted.map(({ it, i }) => (
            <li key={i} className="flex items-center gap-2 rounded-2xl bg-panel p-2" style={{ boxShadow: `inset 3px 0 0 ${rarity(it)}` }}>
              <Prize it={it} />
              <div className="min-w-0">
                <div className="truncate text-[13px] font-bold">{it.name}</div>
                <div className="num text-[12px] text-muted">{fmtChance(it.chance)}</div>
                {it.kind === 'gift' && <Tickets n={it.value} className="text-[12px] text-muted" />}
              </div>
            </li>
          ))}
        </ul>
      </section>

      {c.author && (
        <p className="text-[12px] leading-relaxed text-muted">
          Автор кейса получает {c.author ? '3%' : ''} цены с каждого открытия. Цена пересчитывается по ценам Portals каждые 10 минут.
        </p>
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
