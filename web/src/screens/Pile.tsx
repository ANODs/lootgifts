// Пелимида (ported from lootpile): throw gifts into the round, earn royalties
// from every gift thrown after yours, and the top 100 share the pot when the
// clock runs out. Rules and numbers: shared/src/pile.ts.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MarketItem } from '@lootgifts/shared/api';
import type { PileEntry, PileState, PileThrowView, StockItem } from '@lootgifts/shared/pile';
import { splitThrow } from '@lootgifts/shared/pile';
import { formatTickets } from '@lootgifts/shared/pricing';
import { api, ApiError, newKey, pileWsUrl } from '../api';
import { type Backdrop, GiftAnimation, giftBackdrop, giftNum, thumbUrl } from '../GiftAnimation';
import {
  CrownIcon,
  GiftIcon,
  HandCoinsIcon,
  I,
  PackageIcon,
  PaperPlaneTiltIcon,
  StackIcon,
  TimerIcon,
  TrophyIcon,
  UserIcon,
} from '../icons';
import { StockCard, StockSheet } from '../Stock';
import { credit } from '../Topup';
import { setState, useStore } from '../store';
import { haptic, tg } from '../tg';
import { Block, BlockHeader, Cost, Pill, Rules, Sheet, Stat, Tickets } from '../ui';

// --- Live state ------------------------------------------------------------------

/** The pile's state, refetched whenever the server says something changed. */
function usePile() {
  const status = useStore((s) => s.status);
  const [state, setPile] = useState<PileState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const skew = useRef(0);
  const timer = useRef(0);

  const load = useCallback(async () => {
    try {
      const s = await api.pile();
      skew.current = s.now * 1000 - Date.now();
      setPile(s);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось загрузить');
    }
  }, []);

  /** Coalesces bursts of updates (several throws in a second) into one fetch. */
  const soon = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(load, 350);
  }, [load]);

  // The session adds the player's own numbers: load again once logged in.
  useEffect(() => void load(), [load, status]);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let stop = false;
    let retry = 0;
    let reconnect = 0;
    let ping = 0;
    const connect = () => {
      ws = new WebSocket(pileWsUrl());
      ws.onopen = () => {
        retry = 0;
        ping = window.setInterval(() => ws?.readyState === 1 && ws.send('ping'), 25_000);
      };
      ws.onmessage = (e) => e.data !== 'pong' && soon();
      ws.onclose = () => {
        clearInterval(ping);
        if (stop) return;
        reconnect = window.setTimeout(connect, Math.min(10_000, 500 * 2 ** retry++));
      };
    };
    connect();
    // Telegram suspends hidden apps: catch up as soon as the player is back.
    const onVisible = () => {
      if (document.hidden) return;
      soon();
      if (ws && ws.readyState > 1) {
        clearTimeout(reconnect);
        connect();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    // A slow safety net in case a socket message is lost.
    const poll = window.setInterval(() => !document.hidden && load(), 30_000);
    return () => {
      stop = true;
      clearTimeout(reconnect);
      clearTimeout(timer.current);
      clearInterval(ping);
      clearInterval(poll);
      document.removeEventListener('visibilitychange', onVisible);
      ws?.close();
    };
  }, [load, soon]);

  const serverNow = useCallback(() => Date.now() + skew.current, []);
  return { state, setPile, error, load, serverNow };
}

function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return [h, m, s % 60].map((x) => String(x).padStart(2, '0')).join(':');
}

/** The round clock: cranks down from the full length on first show, buzzes through the last ten seconds. */
function useRoundClock(endsAt: number | null, roundSec: number, serverNow: () => number, onEnd: () => void) {
  const [left, setLeft] = useState(roundSec * 1000);
  const intro = useRef(true);
  const lastBuzz = useRef(-1);
  const ended = useRef<number | null>(null);
  useEffect(() => {
    if (endsAt === null) {
      setLeft(roundSec * 1000);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const target = Math.max(0, endsAt * 1000 - serverNow());
      if (intro.current) {
        const k = Math.min(1, (now - t0) / 900);
        const e = 1 - Math.pow(1 - k, 3);
        setLeft(roundSec * 1000 - (roundSec * 1000 - target) * e);
        if (k >= 1) intro.current = false;
      } else {
        setLeft(target);
        const sec = Math.ceil(target / 1000);
        if (target > 0 && sec <= 10 && sec !== lastBuzz.current) {
          lastBuzz.current = sec;
          haptic.impact('heavy');
        }
        if (target <= 0 && ended.current !== endsAt) {
          ended.current = endsAt;
          // The server settles the round on its alarm; look again a moment later.
          setTimeout(onEnd, 1500);
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [endsAt, roundSec, serverNow, onEnd]);
  return left;
}

// --- Pieces ------------------------------------------------------------------------

function Avatar({ name, photo, size = 32 }: { name: string; photo: string | null; size?: number }) {
  const [broken, setBroken] = useState(false);
  return photo && !broken ? (
    <img src={photo} alt="" onError={() => setBroken(true)} className="shrink-0 rounded-full object-cover" style={{ width: size, height: size }} />
  ) : (
    <span
      aria-hidden="true"
      className="flex shrink-0 items-center justify-center rounded-full bg-panel-2 font-bold text-muted"
      style={{ width: size, height: size, fontSize: size * 0.42 }}
    >
      {(name.trim()[0] ?? '?').toUpperCase()}
    </span>
  );
}

function rankTone(rank: number) {
  return rank === 1 ? 'text-ticket' : rank === 2 ? 'text-[#d7dcef]' : rank === 3 ? 'text-[#ff9f5a]' : 'text-muted';
}

function Row({ e, mine }: { e: PileEntry; mine: boolean }) {
  return (
    <li className={`flex items-center gap-3 rounded-2xl px-3 py-2.5 ${mine ? 'bg-ticket/12 ring-1 ring-ticket/40' : 'bg-panel-2'}`}>
      <span className={`num w-7 shrink-0 text-center text-[15px] font-extrabold ${rankTone(e.rank)}`}>
        {e.rank <= 3 ? <I icon={CrownIcon} size={18} weight="fill" /> : e.rank}
      </span>
      <Avatar name={e.name} photo={e.photo} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14px] font-bold">{mine ? 'Вы' : e.name}</div>
        <div className="num t-label text-muted">бросил {formatTickets(e.sent)}</div>
      </div>
      <Tickets n={e.prize} className="text-[14px] text-win" />
    </li>
  );
}

const CONFETTI = ['#ffc547', '#ff5c7a', '#4be3a0', '#6aa8ff', '#c99bff'];

function Confetti() {
  const bits = useMemo(
    () =>
      Array.from({ length: 32 }, (_, i) => {
        const a = (i / 32) * Math.PI * 2 + Math.random() * 0.3;
        const d = 80 + Math.random() * 100;
        return { dx: `${Math.cos(a) * d}px`, dy: `${Math.sin(a) * d - 30}px`, rot: `${Math.random() * 720 - 360}deg`, color: CONFETTI[i % CONFETTI.length], delay: Math.random() * 120 };
      }),
    [],
  );
  return (
    <>
      {bits.map((b, i) => (
        <span
          key={i}
          className="confetti"
          style={{ ['--dx' as string]: b.dx, ['--dy' as string]: b.dy, ['--rot' as string]: b.rot, background: b.color, animationDelay: `${b.delay}ms` }}
        />
      ))}
    </>
  );
}

// --- Hero: round, clock, pot -----------------------------------------------------------

/** Before the first throw of a round: the mode's own purple. */
const NO_BACKDROP: Backdrop = { center: '#6b34a8', edge: '#241838' };

/** A gift on the card: the throw and its backdrop colours, read before it is shown. */
interface Landing {
  throw: PileThrowView;
  colors: Backdrop;
  /** False for what was already there when the screen opened: it appears without a drop. */
  fresh: boolean;
}

/**
 * The last throw as it lands: the gift's animation and colours load first,
 * then it drops onto the card over the previous one, which fades out.
 */
function useLandings(last: PileThrowView | null) {
  const [layers, setLayers] = useState<Landing[]>([]);
  const first = useRef(true);
  useEffect(() => {
    // What is on the card when the screen opens appears quietly; anything after lands.
    const fresh = !first.current;
    first.current = false;
    if (!last) return;
    let on = true;
    const num = last.number ?? giftNum(last.slug);
    const ready = Promise.race([giftBackdrop(last.slug, num), new Promise<null>((r) => setTimeout(() => r(null), 1500))]);
    let drop = 0;
    ready.then((colors) => {
      if (!on) return;
      setLayers((ls) => [...ls.filter((l) => l.throw.id !== last.id).slice(-1), { throw: last, colors: colors ?? NO_BACKDROP, fresh }]);
      drop = window.setTimeout(() => on && setLayers((ls) => ls.slice(-1)), 900);
    });
    return () => {
      on = false;
      clearTimeout(drop);
    };
  }, [last?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return layers;
}

/** A number that runs up to its new value instead of jumping. */
function useCountUp(target: number, ms = 900): number {
  const [shown, setShown] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    const start = from.current;
    if (start === target) return;
    const t0 = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / ms);
      const v = Math.round(start + (target - start) * (1 - Math.pow(1 - k, 3)));
      from.current = v;
      setShown(v);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return shown;
}

/** The page behind the card glows in the backdrop's colours of the gift on it. */
function PageGlow({ layers }: { layers: Landing[] }) {
  const shown = layers.length ? layers : [{ throw: null, colors: NO_BACKDROP, fresh: false }];
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-[820px] overflow-hidden" style={{ zIndex: -1 }}>
      {shown.map((l, i) => (
        <div
          key={l.throw?.id ?? 'none'}
          className={`absolute inset-0 ${l.fresh && i === shown.length - 1 ? 'pile-bloom' : ''}`}
          style={{ transformOrigin: '50% 190px' }}
        >
          <div
            className="pile-breathe absolute inset-0"
            style={{
              transformOrigin: '50% 190px',
              background: `radial-gradient(70% 300px at 50% 190px, ${l.colors.center}d9 0%, ${l.colors.edge}88 45%, transparent 100%), radial-gradient(120% 560px at 50% 120px, ${l.colors.edge}77 0%, transparent 100%)`,
            }}
          />
        </div>
      ))}
    </div>
  );
}

function Hero({ state, serverNow, onEnd, burst }: { state: PileState; serverNow: () => number; onEnd: () => void; burst: number }) {
  const { round, rules, recent } = state;
  const left = useRoundClock(round.endsAt, rules.roundSec, serverNow, onEnd);
  const critical = round.endsAt !== null && left > 0 && left <= 10_000;
  // The last gift thrown this round is the card's background, its own backdrop included (as in lootpile).
  const layers = useLandings(recent[0] ?? null);
  const top = layers[layers.length - 1] ?? null;
  const colors = top?.colors ?? NO_BACKDROP;
  const pot = useCountUp(round.pot);
  const card = useRef<HTMLElement>(null);
  const potRef = useRef<HTMLDivElement>(null);

  // Anyone's new throw: the card takes the hit, confetti and a ring fly out, the pot jumps.
  const [landed, setLanded] = useState(0);
  const seen = useRef<number | null>(null);
  useEffect(() => {
    if (!top) return;
    if (top.fresh && seen.current !== top.throw.id) {
      setLanded((n) => n + 1);
      haptic.impact('medium');
      card.current?.animate(
        [{ transform: 'none' }, { transform: 'scale(0.975) translateY(4px)', offset: 0.35 }, { transform: 'scale(1.012)', offset: 0.7 }, { transform: 'none' }],
        { duration: 520, delay: 260, easing: 'ease-out' },
      );
    }
    seen.current = top.throw.id;
  }, [top?.throw.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const lastPot = useRef(round.pot);
  useEffect(() => {
    if (round.pot > lastPot.current)
      potRef.current?.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.14)', offset: 0.3 }, { transform: 'scale(1)' }], {
        duration: 700,
        easing: 'cubic-bezier(.3,1.6,.5,1)',
      });
    lastPot.current = round.pot;
  }, [round.pot]);

  return (
    <>
      <PageGlow layers={layers} />
      <section
        ref={card}
        className="relative flex min-h-[270px] flex-col items-center gap-1 overflow-hidden rounded-card border px-4 pb-5 pt-4 text-center"
        style={{
          background: `radial-gradient(90% 90% at 50% 50%, ${colors.center} 0%, ${colors.edge} 100%)`,
          borderColor: `${colors.center}66`,
          boxShadow: `0 0 0 1px ${colors.center}22, 0 20px 70px -20px ${colors.center}, 0 0 120px -40px ${colors.center}`,
          transition: 'border-color 700ms ease, box-shadow 700ms ease, background 700ms ease',
        }}
      >
        {layers.map((l, i) => {
          const leaving = i < layers.length - 1;
          return (
            <div
              key={l.throw.id}
              aria-hidden="true"
              className={`pointer-events-none absolute inset-0 ${leaving ? 'pile-leave' : l.fresh ? 'pile-land' : ''}`}
              style={!leaving && !l.fresh ? { animation: 'fade 500ms ease' } : undefined}
            >
              <GiftAnimation
                slug={l.throw.slug}
                num={l.throw.number ?? giftNum(l.throw.slug)}
                quiet
                className="absolute left-1/2 top-1/2 aspect-square w-[108%] -translate-x-1/2 -translate-y-1/2"
              />
            </div>
          );
        })}
        {/* Keeps the clock and the pot readable over any backdrop. */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/50 via-black/5 to-black/60" />
        {landed > 0 && <span key={`w${landed}`} aria-hidden="true" className="pile-wave" style={{ color: colors.center }} />}
        {(burst > 0 || landed > 0) && <Confetti key={`${burst}-${landed}`} />}
        <div className="relative flex w-full items-center justify-between drop-shadow-[0_2px_6px_rgba(0,0,0,0.6)]">
          <span className="eyebrow text-fg/80">Раунд {round.id}</span>
          <span className="num t-label inline-flex items-center gap-1 text-fg/80">
            <I icon={UserIcon} size={16} /> {round.players}
          </span>
        </div>
        <div
          className={`num font-display relative mt-1 text-[40px] font-bold leading-[44px] tracking-[-0.02em] drop-shadow-[0_4px_16px_rgba(0,0,0,0.8)] ${critical ? 'text-hot' : round.endsAt === null ? 'text-fg/70' : 'text-fg'}`}
        >
          {clock(left)}
        </div>
        <div className="t-label relative rounded-full bg-black/35 px-2.5 py-0.5 text-fg/85 backdrop-blur-sm">
          {round.endsAt === null ? 'Часы пойдут с первым подарком' : left <= 0 ? 'Подводим итоги…' : 'Подарок в последний час: +1 мин'}
        </div>
        <div className="relative mt-auto flex flex-col items-center pt-3 drop-shadow-[0_4px_14px_rgba(0,0,0,0.8)]">
          <span className="eyebrow text-fg" style={{ textShadow: '0 1px 2px rgba(0,0,0,0.9), 0 0 8px rgba(0,0,0,0.7)' }}>
            Банк раунда
          </span>
          <div ref={potRef}>
            <Tickets n={pot} className="t-hero text-ticket" />
          </div>
          {top && (
            <span key={top.throw.id} className={`t-label mt-1 rounded-full bg-black/40 px-2.5 py-0.5 text-fg/90 backdrop-blur-sm ${top.fresh ? 'drop-in' : ''}`}>
              {top.throw.name} бросил {top.throw.giftName}
              {top.throw.number ? ` #${top.throw.number}` : ''}
            </span>
          )}
        </div>
      </section>
    </>
  );
}

// --- Throwing ----------------------------------------------------------------------------

function ThrowConfirm({
  item,
  state,
  onBack,
  onThrown,
}: {
  item: MarketItem;
  state: PileState;
  onBack: () => void;
  onThrown: (s: PileState) => void;
}) {
  const balance = useStore((s) => s.balance);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newKey());
  const others = state.round.volume - (state.me?.sent ?? 0) > 0;
  const split = splitThrow(item.priceTickets, others, false);
  const short = balance < item.priceTickets;

  async function go() {
    setBusy(true);
    setError(null);
    try {
      const r = await api.pileThrow(item.id, key.current);
      setState({ balance: r.balance });
      onThrown(r.state);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Связь прервалась. Проверьте историю в профиле, прежде чем повторять.');
      haptic.error();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-4">
        <div className="size-24 shrink-0 overflow-hidden rounded-2xl bg-panel-2">
          <GiftAnimation slug={item.slug} poster={item.image} className="size-full" />
        </div>
        <div className="min-w-0">
          <h2 className="text-xl font-bold">{item.name}</h2>
          <Tickets n={item.priceTickets} className="mt-1 text-lg" />
          <div className="num t-label mt-1 text-muted">Portals от {item.floorGram} GRAM</div>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Stat value={<Tickets n={Math.floor(split.potMilli / 1000)} />} label="в банк" tone="ticket" />
        <Stat value={<Tickets n={Math.floor(split.royaltyMilli / 1000)} />} label="роялти тем, кто раньше" />
      </div>
      <div className="grid grid-cols-[1fr_2fr] gap-2">
        <button type="button" disabled={busy} onClick={onBack} className="press h-14 rounded-2xl bg-panel-2 text-sm font-bold">
          Назад
        </button>
        <button
          type="button"
          disabled={busy || short}
          onClick={go}
          className="press t-body flex h-14 items-center justify-center gap-2 rounded-2xl bg-hot font-bold text-white disabled:bg-panel-2 disabled:text-muted"
        >
          {busy ? 'Бросаем…' : short ? `Не хватает ${formatTickets(item.priceTickets - balance)}` : (
            <>
              Бросить <Cost n={item.priceTickets} />
            </>
          )}
        </button>
      </div>
      {error && <p className="text-sm text-hot">{error}</p>}
      <p className="t-label text-center text-muted">Подарок ляжет в кучу и уйдёт в маркет</p>
    </div>
  );
}

function OwnGift({ userbot }: { userbot: string | null }) {
  if (!userbot) {
    return <p className="rounded-2xl bg-panel-2 p-4 text-sm text-muted">Приём своих подарков скоро откроется.</p>;
  }
  const open = () => {
    const url = `https://t.me/${userbot}`;
    if (tg) tg.openTelegramLink(url);
    else window.open(url, '_blank');
  };
  const steps = [`Откройте @${userbot}`, 'Передайте ему улучшенный подарок', 'Он засчитается по цене Portals'];
  return (
    <div className="flex flex-col gap-3">
      <ol className="flex flex-col gap-2">
        {steps.map((s, i) => (
          <li key={s} className="flex items-center gap-3 rounded-2xl bg-panel-2 p-3 text-sm font-bold">
            <span className="num flex size-7 shrink-0 items-center justify-center rounded-full bg-hot/15 text-hot">{i + 1}</span>
            {s}
          </li>
        ))}
      </ol>
      <button type="button" onClick={open} className="press t-body flex h-14 items-center justify-center gap-2 rounded-2xl bg-hot font-bold text-white">
        <I icon={PaperPlaneTiltIcon} size={20} weight="fill" /> Открыть @{userbot}
      </button>
      <p className="t-label text-center text-muted">Цена без наценки маркета. Подарок попадёт в кучу</p>
    </div>
  );
}

function ThrowSheet({ open, state, onClose, onThrown }: { open: boolean; state: PileState; onClose: () => void; onThrown: (s: PileState) => void }) {
  const balance = useStore((s) => s.balance);
  const [mode, setMode] = useState<'tickets' | 'own'>('tickets');
  const [items, setItems] = useState<MarketItem[] | null>(null);
  const [query, setQuery] = useState('');
  const [pick, setPick] = useState<MarketItem | null>(null);

  useEffect(() => {
    if (!open) return;
    setPick(null);
    api
      .market()
      .then((m) => setItems(m.items))
      .catch(() => setItems([]));
  }, [open]);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    // Affordable first, cheapest first: the market already sorts by price.
    const all = (items ?? []).filter((i) => !q || i.name.toLowerCase().includes(q));
    return [...all.filter((i) => i.priceTickets <= balance), ...all.filter((i) => i.priceTickets > balance)];
  }, [items, query, balance]);

  return (
    <Sheet open={open} onClose={onClose}>
      {pick ? (
        <ThrowConfirm item={pick} state={state} onBack={() => setPick(null)} onThrown={onThrown} />
      ) : (
        <div className="flex flex-col gap-4">
          <h3 className="t-display">Бросить подарок</h3>
          <div className="grid grid-cols-2 gap-1 rounded-2xl bg-panel-2 p-1" role="tablist">
            {(
              [
                ['tickets', 'За билеты'],
                ['own', 'Свой подарок'],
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
          {mode === 'own' ? (
            <OwnGift userbot={state.userbot} />
          ) : (
            <>
              <label htmlFor="pile-search" className="sr-only">
                Поиск подарка
              </label>
              <input
                id="pile-search"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Поиск подарка"
                className="h-11 rounded-2xl border border-line bg-panel px-4 text-sm text-fg placeholder:text-muted focus:outline-none"
              />
              {items === null && <div className="h-40 animate-pulse rounded-2xl bg-panel-2" />}
              {items !== null && list.length === 0 && <p className="text-sm text-muted">Ничего не нашлось.</p>}
              <ul className="flex flex-col gap-2">
                {list.slice(0, 60).map((i) => (
                  <li key={i.id}>
                    <button
                      type="button"
                      onClick={() => setPick(i)}
                      className={`press flex w-full items-center gap-3 rounded-2xl bg-panel-2 p-2 pr-3 text-left ${i.priceTickets > balance ? 'opacity-55' : ''}`}
                    >
                      <img src={i.image} alt="" loading="lazy" className="size-12 shrink-0 rounded-xl bg-panel object-contain" />
                      <span className="min-w-0 flex-1 truncate text-[15px] font-bold">{i.name}</span>
                      <Tickets n={i.priceTickets} className="text-[15px]" />
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </Sheet>
  );
}

// --- The last round's result ------------------------------------------------------------

const SEEN_KEY = 'lg:pile-seen';

function ResultSheet({ state }: { state: PileState }) {
  const last = state.last;
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!last?.mine) return;
    let seen = 0;
    try {
      seen = Number(localStorage.getItem(SEEN_KEY) ?? 0);
    } catch {
      /* storage blocked */
    }
    if (last.roundId > seen) {
      setOpen(true);
      if (last.mine.prize > 0) haptic.success();
    }
  }, [last?.roundId, last?.mine]);
  if (!last?.mine) return null;
  const close = () => {
    setOpen(false);
    try {
      localStorage.setItem(SEEN_KEY, String(last.roundId));
    } catch {
      /* storage blocked */
    }
  };
  const won = last.mine.prize > 0;
  return (
    <Sheet open={open} onClose={close}>
      <div className="relative flex flex-col items-center gap-3 overflow-hidden pb-1 text-center">
        {won && <Confetti />}
        <span className="eyebrow">Раунд {last.roundId} завершён</span>
        <span className={`flex size-16 items-center justify-center rounded-2xl ${won ? 'bg-ticket/15 text-ticket' : 'bg-panel-2 text-muted'}`}>
          <I icon={TrophyIcon} size={36} weight="fill" motion="pop" />
        </span>
        <div className="t-display">{last.mine.rank <= 100 ? `${last.mine.rank} место` : 'Вне топ-100'}</div>
        {won ? <Tickets n={last.mine.prize} className="t-hero text-win" /> : <p className="t-label text-muted">Банк делят только первые 100</p>}
        <div className="grid w-full grid-cols-2 gap-2">
          <Stat value={<Tickets n={last.mine.sent} />} label="вы бросили" />
          <Stat value={<Tickets n={last.pot} />} label="был банк" tone="ticket" />
        </div>
        <button type="button" onClick={close} className="press t-body mt-1 h-14 w-full rounded-2xl bg-ticket font-bold text-ticket-ink">
          {won ? 'Уже на балансе' : 'В новый раунд'}
        </button>
      </div>
    </Sheet>
  );
}

// --- Screen ---------------------------------------------------------------------------------

export function Pile() {
  const { state, setPile, error, load, serverNow } = usePile();
  const status = useStore((s) => s.status);
  const user = useStore((s) => s.user);
  const [throwing, setThrowing] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [burst, setBurst] = useState(0);
  const [stock, setStock] = useState<StockItem[] | null>(null);
  const [openStock, setOpenStock] = useState<StockItem | null>(null);

  const loadStock = useCallback(() => {
    api
      .market()
      .then((m) => setStock(m.stock ?? []))
      .catch(() => setStock([]));
  }, []);
  // The pile's gifts change with throws (restocks) and purchases.
  useEffect(loadStock, [loadStock, state?.round.throws]);

  const onEnd = useCallback(() => void load(), [load]);

  if (!state) {
    return error ? (
      <p className="rounded-card bg-panel p-4 text-sm text-hot">{error}</p>
    ) : (
      <div className="flex flex-col gap-4" aria-hidden="true">
        <div className="h-[230px] animate-pulse rounded-card bg-panel" />
        <div className="h-14 animate-pulse rounded-2xl bg-panel" />
        <div className="h-48 animate-pulse rounded-card bg-panel" />
      </div>
    );
  }

  const me = state.me;
  const topShown = showAll ? state.top : state.top.slice(0, 10);
  const meOutside = me?.rank && !topShown.some((e) => e.userId === user?.id);

  async function claim() {
    setClaiming(true);
    try {
      const r = await api.pileClaim();
      credit(r.balance);
      haptic.success();
      await load();
    } catch {
      haptic.error();
      await load();
    } finally {
      setClaiming(false);
    }
  }

  return (
    <>
      <Hero state={state} serverNow={serverNow} onEnd={onEnd} burst={burst} />

      <button
        type="button"
        onClick={() => setThrowing(true)}
        disabled={status !== 'ready'}
        className="press t-body flex h-14 items-center justify-center gap-2 rounded-2xl bg-hot font-bold text-white shadow-[0_10px_30px_-12px_#ff5c7a] disabled:bg-panel-2 disabled:text-muted"
      >
        <I icon={GiftIcon} size={22} weight="fill" /> Бросить подарок
      </button>

      {me && (
        <div className="grid grid-cols-3 gap-2">
          <Stat value={<Tickets n={me.sent} />} label="бросили" />
          <Stat value={me.rank ? `#${me.rank}` : '—'} label="место" tone={me.rank && me.rank <= 3 ? 'ticket' : undefined} />
          <Stat value={<Tickets n={me.prize} />} label="приз сейчас" tone="win" />
        </div>
      )}

      {me && (me.royalty > 0 || me.royaltyTotal > 0 || me.sent > 0) && (
        <Block glow={me.royalty > 0 ? '#ffc54726' : undefined}>
          <BlockHeader
            icon={HandCoinsIcon}
            tone="ticket"
            motion={me.royalty > 0 ? 'wiggle' : undefined}
            title="Роялти"
            sub={`за раунд ${formatTickets(me.royaltyRound)} · всего ${formatTickets(me.royaltyTotal)}`}
            right={
              <button
                type="button"
                disabled={me.royalty < 1 || claiming}
                onClick={claim}
                className={`press num h-10 rounded-full px-4 text-[14px] font-extrabold disabled:bg-panel-2 disabled:text-muted ${me.royalty >= 1 ? 'glow bg-ticket text-ticket-ink' : ''}`}
              >
                {claiming ? '…' : `Забрать +${formatTickets(me.royalty)}`}
              </button>
            }
          />
        </Block>
      )}

      <Block>
        <BlockHeader icon={TrophyIcon} tone="ticket" title="Топ-100" sub="Призы, если раунд кончится сейчас" />
        {state.top.length === 0 ? (
          <p className="t-label text-muted">Пока никого. Первый подарок запустит раунд.</p>
        ) : (
          <ol className="flex flex-col gap-1.5">
            {topShown.map((e) => (
              <Row key={e.userId} e={e} mine={e.userId === user?.id} />
            ))}
            {meOutside && me?.rank && (
              <Row e={{ rank: me.rank, userId: user!.id, name: 'Вы', photo: user!.photoUrl, sent: me.sent, prize: me.prize }} mine />
            )}
          </ol>
        )}
        {state.top.length > 10 && (
          <button type="button" onClick={() => setShowAll((v) => !v)} className="press t-label mx-auto font-bold text-muted">
            {showAll ? 'Свернуть' : `Показать всех (${state.top.length})`}
          </button>
        )}
      </Block>

      <Block>
        <BlockHeader
          icon={PackageIcon}
          tone="win"
          title="Куча"
          sub="Подарки раунда: забирайте за билеты, придут сразу"
          right={
            <button type="button" onClick={() => setState({ game: null, tab: 'market' })} className="press t-label font-bold text-muted">
              Маркет
            </button>
          }
        />
        {stock === null ? (
          <div className="h-[170px] animate-pulse rounded-2xl bg-panel-2" />
        ) : stock.length === 0 ? (
          <p className="t-label text-muted">Куча пуста: брошенные подарки появятся здесь.</p>
        ) : (
          <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4">
            {stock.map((s) => (
              <StockCard key={s.id} item={s} compact onOpen={() => setOpenStock(s)} />
            ))}
          </div>
        )}
      </Block>

      {state.recent.length > 0 && (
        <Block>
          <BlockHeader icon={StackIcon} tone="hot" title="Последние броски" />
          <ul className="flex flex-col gap-1.5">
            {state.recent.slice(0, 8).map((t) => (
              <li key={t.id} className="drop-in flex items-center gap-3 rounded-2xl bg-panel-2 px-3 py-2">
                <img src={thumbUrl(t.slug)} alt="" loading="lazy" className="size-9 shrink-0 rounded-lg object-contain" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14px] font-bold">
                    {t.name} · {t.giftName}
                    {t.number ? <span className="num text-muted"> #{t.number}</span> : null}
                  </div>
                  <div className="t-label flex items-center gap-1 text-muted">
                    {t.source === 'gift' ? <Pill tone="win">свой</Pill> : <I icon={TimerIcon} size={14} />}
                    {new Date(t.ts * 1000).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}
                  </div>
                </div>
                <Tickets n={t.value} className="text-[14px]" />
              </li>
            ))}
          </ul>
        </Block>
      )}

      {state.last && (
        <p className="t-label text-center text-muted">
          Раунд {state.last.roundId}: банк {formatTickets(state.last.pot)}
          {state.last.top[0] ? `, первым стал ${state.last.top[0].name}` : ''}
        </p>
      )}

      <Rules title="Как играть">
        <p>Бросьте подарок: купите его за билеты по цене маркета или передайте свой @{state.userbot ?? 'юзерботу'} — он засчитается по цене Portals.</p>
        <p>
          {state.rules.royaltyBps / 100}% цены каждого подарка делится между теми, кто бросал раньше в этом раунде, пропорционально их броскам. Это роялти: забирайте когда угодно.
        </p>
        <p>{state.rules.potBps / 100}% уходит в банк раунда, {state.rules.refBps / 100}% — тому, кто вас пригласил (без пригласившего — тоже в банк).</p>
        <p>
          Часы на {state.rules.roundSec / 3600} ч стартуют с первым подарком. Подарок в последний час добавляет {state.rules.extendSec} секунд.
        </p>
        <p>Когда время выйдет, банк делят 100 лучших по сумме бросков: 30%, 15%, 10%, места 4–10 по 2%, 11–50 по 0,6%, 51–100 по 0,14%. Незанятые места переходят в банк следующего раунда.</p>
        <p>Брошенные подарки лежат в куче: их можно забрать за билеты в маркете, и они придут сразу.</p>
      </Rules>

      <ThrowSheet
        open={throwing}
        state={state}
        onClose={() => setThrowing(false)}
        onThrown={(s) => {
          setThrowing(false);
          setPile(s);
          setBurst((b) => b + 1);
          haptic.success();
        }}
      />
      <StockSheet item={openStock} onClose={() => setOpenStock(null)} onBought={loadStock} />
      <ResultSheet state={state} />
    </>
  );
}
