import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LuckyResponse, MarketItem, MarketResponse } from '@lootgifts/shared/api';
import { luckyQuote, luckyStakeBounds, LUCKY_DEFAULTS } from '@lootgifts/shared/luckyBuy';
import { formatTickets } from '@lootgifts/shared/pricing';
import { api, ApiError, newKey } from '../api';
import { GiftAnimation } from '../GiftAnimation';
import { setState, useStore } from '../store';
import { haptic } from '../tg';
import { I, LightningIcon, SortAscendingIcon, SortDescendingIcon } from '../icons';
import { Pill, Screen, Sheet, TicketIcon, Tickets } from '../ui';
import type { StockItem } from '@lootgifts/shared/pile';
import { StockCard, StockSheet } from '../Stock';

type Sort = 'cheap' | 'expensive';

function GiftImage({ item, className = '' }: { item: MarketItem; className?: string }) {
  return <GiftAnimation slug={item.slug} poster={item.image} className={className} />;
}

function GiftCard({ item, balance, onOpen }: { item: MarketItem; balance: number; onOpen: () => void }) {
  const progress = Math.min(1, balance / item.priceTickets);
  const soldOut = item.inStock === false;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="press flex flex-col gap-2 rounded-card border border-line bg-panel p-2.5 text-left"
    >
      <div className="relative aspect-square w-full overflow-hidden rounded-[13px] bg-panel-2">
        <GiftImage item={item} className={`size-full ${soldOut ? 'opacity-40 grayscale-[60%]' : ''}`} />
        <span className="absolute left-1.5 top-1.5 flex gap-1">
          {soldOut ? <Pill>Нет в наличии</Pill> : item.isNew && <Pill tone="hot">Новинка</Pill>}
        </span>
      </div>
      <div className="min-w-0 px-0.5">
        <div className="truncate text-[14px] font-bold">{item.name}</div>
        <Tickets n={item.priceTickets} className="text-[15px]" />
      </div>
      <div className="mx-0.5 h-1 overflow-hidden rounded-full bg-line" aria-hidden="true">
        <div className="h-full rounded-full bg-ticket" style={{ width: `${progress * 100}%` }} />
      </div>
    </button>
  );
}

function errorText(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  return 'Связь прервалась. Проверьте историю в профиле, прежде чем повторять.';
}

/**
 * The roll, drawn: the green zone is the chance to win, the needle sweeps a few
 * times and stops at the server's roll. Below the zone's edge means a win.
 */
function RollMeter({ chance, result }: { chance: number; result: LuckyResponse | null }) {
  const [pos, setPos] = useState(0);
  const raf = useRef(0);
  useEffect(() => {
    if (!result) {
      setPos(0);
      return;
    }
    const target = result.roll / result.rollSpace;
    const sweeps = 3; // full there-and-back passes before landing
    const total = sweeps * 2 + target;
    const dur = 2200;
    const t0 = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - t0) / dur);
      const d = total * (1 - Math.pow(1 - t, 3));
      const phase = d % 2;
      setPos(phase <= 1 ? phase : 2 - phase);
      if (t < 1) raf.current = requestAnimationFrame(tick);
      else setPos(target);
    };
    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current);
  }, [result]);

  return (
    <div className="relative h-11 overflow-hidden rounded-2xl bg-panel-2" aria-hidden="true">
      <div className="absolute inset-y-0 left-0 bg-win/25" style={{ width: `${chance * 100}%` }} />
      <div className="absolute inset-y-0 border-r-2 border-dashed border-win" style={{ left: `${chance * 100}%` }} />
      <div
        className="absolute inset-y-1 w-1 -translate-x-1/2 rounded-full bg-fg shadow-[0_0_12px_#fff8]"
        style={{ left: `${pos * 100}%` }}
      />
      <div className="absolute inset-0 flex items-center justify-between px-3 text-[12px] font-bold">
        <span className="text-win">Выигрыш</span>
        <span className="text-muted">Мимо</span>
      </div>
    </div>
  );
}

function LuckyBuy({ item, balance }: { item: MarketItem; balance: number }) {
  const { min, max } = luckyStakeBounds(item.priceTickets, LUCKY_DEFAULTS);
  const [stake, setStake] = useState(() => Math.max(min, Math.round(item.priceTickets * 0.25)));
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<LuckyResponse | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const status = useStore((s) => s.status);
  const q = luckyQuote(item.priceTickets, Math.min(Math.max(stake, min), max));
  const fill = ((stake - min) / Math.max(1, max - min)) * 100;
  const presets = [0.1, 0.25, 0.5, 0.9];
  const short = balance < stake;
  const soldOut = item.inStock === false;

  async function roll() {
    if (busy || short || soldOut) return;
    setBusy(true);
    setError(null);
    setResult(null);
    setRevealed(false);
    try {
      const r = await api.lucky(item.id, stake, newKey());
      setState({ balance: r.balance });
      setResult(r);
      setTimeout(() => {
        setRevealed(true);
        if (r.won) haptic.success();
        else haptic.error();
      }, 2300);
    } catch (e) {
      setError(errorText(e));
      haptic.error();
    } finally {
      setTimeout(() => setBusy(false), 2300);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-2xl bg-panel-2 p-3">
          <div className="eyebrow">Ставка</div>
          <Tickets n={stake} className="mt-1 text-xl" />
          <div className="num t-label text-muted">{Math.round((stake / item.priceTickets) * 100)}% цены</div>
        </div>
        <div className="rounded-2xl bg-panel-2 p-3">
          <div className="eyebrow">Шанс</div>
          <div className="num font-display mt-1 text-xl font-bold text-win">
            {q ? (q.chance * 100).toFixed(q.chance < 0.1 ? 2 : 1) : '—'}%
          </div>
          <div className="num t-label text-muted">максимум {Math.round(LUCKY_DEFAULTS.maxChance * 100)}%</div>
        </div>
      </div>

      <RollMeter chance={q?.chance ?? 0} result={result} />

      <label htmlFor="lucky-stake" className="sr-only">
        Ставка в билетах
      </label>
      <input
        id="lucky-stake"
        type="range"
        min={min}
        max={max}
        step={Math.max(1, Math.round((max - min) / 200))}
        value={stake}
        disabled={busy}
        onChange={(e) => {
          setStake(Number(e.target.value));
          setResult(null);
          setRevealed(false);
          haptic.select();
        }}
        style={{ ['--fill' as string]: `${fill}%` }}
      />
      <div className="grid grid-cols-4 gap-2">
        {presets.map((p) => {
          const v = Math.min(max, Math.max(min, Math.round(item.priceTickets * p)));
          return (
            <button
              key={p}
              type="button"
              disabled={busy}
              onClick={() => {
                setStake(v);
                setResult(null);
                setRevealed(false);
              }}
              className={`press num rounded-xl py-2 text-[13px] font-bold ${v === stake ? 'bg-fg text-ink' : 'bg-panel-2 text-fg'}`}
            >
              {Math.round(p * 100)}%
            </button>
          );
        })}
      </div>

      {revealed && result && (
        <div
          role="status"
          className={`rounded-2xl p-3 text-sm font-bold ${result.won ? 'bg-win/15 text-win' : 'bg-panel-2 text-fg'}`}
        >
          {result.won
            ? `Выигрыш! ${item.name} уже покупается и придёт вам в Telegram.`
            : `Мимо: выпало ${((result.roll / result.rollSpace) * 100).toFixed(1)}, нужно было меньше ${((result.chanceRoll / result.rollSpace) * 100).toFixed(1)}.`}
        </div>
      )}
      {error && <p className="text-sm text-hot">{error}</p>}

      <button
        type="button"
        onClick={roll}
        disabled={busy || short || soldOut || status !== 'ready'}
        className="press t-body h-14 rounded-2xl bg-hot font-bold text-white disabled:bg-panel-2 disabled:text-muted"
      >
        {busy
          ? 'Бросаем…'
          : soldOut
            ? 'Нет в наличии'
            : short
              ? `Не хватает ${formatTickets(stake - balance)} билетов`
              : `Испытать удачу за ${formatTickets(stake)}`}
      </button>
      <p className="t-label text-center text-muted">Не повезло — ставка сгорает</p>
    </div>
  );
}

function BuyNow({ item, balance, onDone }: { item: MarketItem; balance: number; onDone: () => void }) {
  const status = useStore((s) => s.status);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newKey());
  const short = balance < item.priceTickets;
  const soldOut = item.inStock === false;

  async function buy() {
    setBusy(true);
    setError(null);
    try {
      // The same key on a retry returns the same order instead of charging again.
      const r = await api.buy(item.id, key.current);
      setState({ balance: r.balance });
      setDone(true);
      haptic.success();
      onDone();
    } catch (e) {
      setError(errorText(e));
      haptic.error();
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="flex flex-col gap-3" role="status">
        <div className="rounded-2xl bg-win/15 p-4 text-sm font-bold text-win">
          Заказ принят. {item.name} придёт вам в Telegram в течение пары минут — статус в профиле.
        </div>
        <button
          type="button"
          onClick={() => setState({ tab: 'profile' })}
          className="press h-12 rounded-2xl bg-panel-2 text-sm font-bold"
        >
          Мои подарки
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between rounded-2xl bg-panel-2 p-3 text-sm">
        <span className="text-muted">Ваш баланс</span>
        <Tickets n={balance} />
      </div>
      {confirm ? (
        <div className="grid grid-cols-[1fr_2fr] gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => setConfirm(false)}
            className="press h-14 rounded-2xl bg-panel-2 text-sm font-bold"
          >
            Отмена
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={buy}
            className="press t-body h-14 rounded-2xl bg-ticket font-bold text-ticket-ink"
          >
            {busy ? 'Покупаем…' : `Списать ${formatTickets(item.priceTickets)}`}
          </button>
        </div>
      ) : (
        <button
          type="button"
          disabled={short || soldOut || status !== 'ready'}
          onClick={() => {
            setConfirm(true);
          }}
          className="press t-body h-14 rounded-2xl bg-ticket font-bold text-ticket-ink disabled:bg-panel-2 disabled:text-muted"
        >
          {soldOut
            ? 'Нет в наличии'
            : short
              ? `Не хватает ${formatTickets(item.priceTickets - balance)} билетов`
              : `Купить за ${formatTickets(item.priceTickets)}`}
        </button>
      )}
      {error && <p className="text-sm text-hot">{error}</p>}
      <p className="t-label text-center text-muted">Придёт в Telegram. Не выйдет — билеты вернутся</p>
    </div>
  );
}

function GiftSheet({ item, onClose, onOrdered }: { item: MarketItem | null; onClose: () => void; onOrdered: () => void }) {
  const balance = useStore((s) => s.balance);
  const [mode, setMode] = useState<'buy' | 'lucky'>('buy');
  useEffect(() => setMode('buy'), [item?.id]);
  return (
    <Sheet open={item !== null} onClose={onClose}>
      {item && (
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-4">
            <div className="size-24 shrink-0 overflow-hidden rounded-2xl bg-panel-2">
              <GiftImage item={item} className="size-full" />
            </div>
            <div className="min-w-0">
              <h2 className="text-xl font-bold">{item.name}</h2>
              <Tickets n={item.priceTickets} className="mt-1 text-lg" />
              <div className="num mt-1 t-label text-muted">
                на Portals от <span className="font-bold text-gram">{item.floorGram} GRAM</span> · выпуск{' '}
                {item.supply.toLocaleString('ru-RU')}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1 rounded-2xl bg-panel-2 p-1" role="tablist">
            {(
              [
                ['buy', 'Купить'],
                ['lucky', 'Лаки-бай'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={mode === id}
                onClick={() => setMode(id)}
                className={`press rounded-xl py-2.5 text-sm font-bold ${mode === id ? 'bg-panel text-fg' : 'text-muted'}`}
              >
                {label}
              </button>
            ))}
          </div>

          {mode === 'buy' ? (
            <BuyNow key={item.id} item={item} balance={balance} onDone={onOrdered} />
          ) : (
            <LuckyBuy key={item.id} item={item} balance={balance} />
          )}
        </div>
      )}
    </Sheet>
  );
}

export function Market() {
  const balance = useStore((s) => s.balance);
  const [data, setData] = useState<MarketResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sort, setSort] = useState<Sort>('cheap');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<MarketItem | null>(null);
  const [openStock, setOpenStock] = useState<StockItem | null>(null);
  const close = useCallback(() => setOpen(null), []);
  const load = useCallback(() => {
    api
      .market()
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : 'Маркет не загрузился'));
  }, []);

  useEffect(load, [load]);

  const stock = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.stock ?? []).filter((i) => !q || i.name.toLowerCase().includes(q));
  }, [data, query]);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (data?.items ?? []).filter((i) => !q || i.name.toLowerCase().includes(q));
    // Gifts the fund can pay for come first.
    const sorted = sort === 'cheap' ? list : [...list].reverse();
    return [...sorted.filter((i) => i.inStock !== false), ...sorted.filter((i) => i.inStock === false)];
  }, [data, sort, query]);

  return (
    <Screen
      right={
        data && data.updatedAt > 0 ? (
          <span className="num pb-1 t-label text-muted">1 GRAM ≈ ${Number(data.gramUsd).toFixed(2)}</span>
        ) : undefined
      }
    >
      <div className="flex gap-2">
        <label htmlFor="market-search" className="sr-only">
          Поиск подарка
        </label>
        <input
          id="market-search"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Поиск подарка"
          className="h-11 min-w-0 flex-1 rounded-2xl border border-line bg-panel px-4 text-sm text-fg placeholder:text-muted focus:outline-none"
        />
        <button
          type="button"
          onClick={() => setSort((s) => (s === 'cheap' ? 'expensive' : 'cheap'))}
          aria-label={sort === 'cheap' ? 'Сначала дешёвые' : 'Сначала дорогие'}
          className="press flex size-11 shrink-0 items-center justify-center rounded-2xl border border-line bg-panel text-fg"
        >
          <I key={sort} icon={sort === 'cheap' ? SortAscendingIcon : SortDescendingIcon} size={22} motion="pop" />
        </button>
      </div>

      {stock.length > 0 && (
        <section className="flex flex-col gap-2">
          <div className="flex items-center gap-1.5">
            <I icon={LightningIcon} size={18} weight="fill" className="text-win" />
            <h2 className="t-title" style={{ fontFamily: 'var(--font-body)' }}>
              У нас в наличии
            </h2>
            <span className="t-label ml-auto text-muted">придут сразу</span>
          </div>
          <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4">
            {stock.map((s) => (
              <StockCard key={s.id} item={s} compact onOpen={() => setOpenStock(s)} />
            ))}
          </div>
        </section>
      )}

      {error && <p className="text-sm text-hot">{error}</p>}
      {!data && !error && (
        <div className="grid grid-cols-2 gap-3" aria-hidden="true">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="h-[230px] animate-pulse rounded-card bg-panel" />
          ))}
        </div>
      )}
      {data && items.length === 0 && (
        <p className="rounded-card bg-panel p-4 text-sm text-muted">
          {data.updatedAt === 0 ? 'Цены загружаются с Portals — загляните через пару минут.' : 'Ничего не нашлось.'}
        </p>
      )}
      <div className="grid grid-cols-2 gap-3">
        {items.map((item) => (
          <GiftCard
            key={item.id}
            item={item}
            balance={balance}
            onOpen={() => {
              setOpen(item);
            }}
          />
        ))}
      </div>
      <GiftSheet item={open} onClose={close} onOrdered={load} />
      <StockSheet item={openStock} onClose={() => setOpenStock(null)} onBought={load} />
    </Screen>
  );
}
