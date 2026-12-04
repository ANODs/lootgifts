// One case: its prizes with chances, and the opening — a strip of prizes that
// runs past the marker and stops on what the server rolled.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CASE_OPEN_MAX,
  type CaseCard,
  type CaseItemView,
} from "@lootgifts/shared/api";
import { fmtChance, pickItem } from "@lootgifts/shared/cases";
import {
  FREE_CASE_ID,
  FREE_REF_FRIEND_OPENS,
  FREE_REF_INVITER_OPENS,
  type FreeCaseStatus,
} from "@lootgifts/shared/freecase";
import { REF_ACTIVATE_ADS } from "@lootgifts/shared/rewards";
import { formatTickets } from "@lootgifts/shared/pricing";
import { api, ApiError, newKey } from "../api";
import { play } from "../sound";
import { credit } from "../Topup";
import { getState, setState, useStore } from "../store";
import { caseTitleClass, rarity, themeOf } from "../caseStyle";
import { haptic } from "../tg";
import { GiftAnimation, giftNum, useGiftStill } from "../GiftAnimation";
import { clock, useCountdown } from "./Rewards";
import {
  CircleNotchIcon,
  ClockCountdownIcon,
  CubeIcon,
  FlaskIcon,
  GiftIcon,
  I,
  MinusIcon,
  MonitorPlayIcon,
  PlusIcon,
  UserIcon,
} from "../icons";
import { Pill, Rules, TicketIcon, Tickets } from "../ui";
import { GiftSpill } from "./Cases";

const TILE_BIG = 92; // px including the gap
const COUNT = 48;
const WIN_AT = 40;
const SPIN_MS = 5200;
/** In the free case a prize from this many tickets up is shown as a big win. */
const FREE_BIG = 75;

function plural(n: number, one: string, few: string, many: string) {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

/**
 * A prize picture. A gift is drawn from its own animation: a still of the
 * first frame at rest, the animation itself when `live`.
 */
function Prize({
  it,
  size = "md",
  live = false,
}: {
  it: CaseItemView;
  size?: "sm" | "md" | "lg";
  live?: boolean;
}) {
  const gift = it.kind === "gift" && !!it.image;
  const s =
    size === "lg"
      ? gift
        ? "size-32"
        : "size-24"
      : size === "sm"
        ? "size-10"
        : "size-14";
  const num = giftNum(it.slug);
  const still = useGiftStill(it.kind === "gift" ? it.slug : null, num);
  if (it.kind === "gift" && it.image) {
    const poster = still ?? it.image;
    // The animation draws the gift in the middle half of its frame: bring it up to the thumbnail's size.
    const zoom = still ? "scale-150" : "";
    return live && it.slug ? (
      <GiftAnimation
        slug={it.slug}
        num={num}
        bare
        poster={poster}
        className={`${s} ${zoom} drop-shadow-[0_4px_8px_#0008]`}
      />
    ) : (
      <img
        src={poster}
        alt=""
        className={`${s} ${zoom} object-contain drop-shadow-[0_4px_8px_#0008]`}
      />
    );
  }
  return (
    <span className={`${s} flex items-center justify-center text-ticket`}>
      <TicketIcon
        className={
          size === "lg" ? "size-16" : size === "sm" ? "size-7" : "size-10"
        }
      />
    </span>
  );
}

/** What one run (real or demo) rolled, in order. */
interface Run {
  id: number;
  demo: boolean;
  picks: { index: number; item: CaseItemView }[];
  /** Balance after the run (real runs only). */
  balance: number | null;
}

/** A demo roll by the case's real chances; nothing is charged or paid. */
function demoPick(items: CaseItemView[]): number {
  const total = items.reduce((a, b) => a + b.chance, 0);
  const r = (crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32) * total;
  return pickItem(items, r);
}

/** Pick `COUNT` prizes for the strip by their chances (looks only), with the real one at WIN_AT. */
function buildStrip(items: CaseItemView[], winner: number): number[] {
  const total = items.reduce((a, b) => a + b.chance, 0);
  const pick = () => {
    let r = Math.random() * total;
    for (let i = 0; i < items.length; i++)
      if ((r -= items[i].chance) < 0) return i;
    return items.length - 1;
  };
  // Rare prizes appear a little more often on the strip than their chance, so near-misses are visible.
  return Array.from({ length: COUNT }, (_, i) =>
    i === WIN_AT
      ? winner
      : Math.random() < 0.18
        ? items.length - 1 - (i % Math.min(3, items.length))
        : pick(),
  );
}

function Strip({
  c,
  winner,
  runId,
  won,
  onDone,
  compact = false,
}: {
  c: CaseCard;
  winner: number | null;
  runId: number;
  won: boolean;
  /** Only the first strip reports the stop and makes the sounds. */
  onDone?: () => void;
  compact?: boolean;
}) {
  const TILE = compact ? 68 : TILE_BIG;
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  const [x, setX] = useState(0);
  const [moving, setMoving] = useState(false);
  const order = useMemo(
    () => buildStrip(c.items, winner ?? 0),
    [c, winner, runId],
  ); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (winner === null) {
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
      if (onDone) play("whoosh");
    }, 40);
    // A click for every prize that passes the marker.
    let raf = 0;
    let last = -1;
    const t0 = performance.now();
    const tick = () => {
      if (inner.current) {
        const m = new DOMMatrixReadOnly(
          getComputedStyle(inner.current).transform,
        );
        const tile = Math.floor((width / 2 - m.m41) / TILE);
        if (tile !== last) {
          if (last !== -1 && onDone) haptic.soft();
          last = tile;
        }
      }
      if (performance.now() - t0 < SPIN_MS + 100)
        raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const t2 = setTimeout(() => {
      if (!onDone) return;
      haptic.heavy();
      onDone();
    }, SPIN_MS + 150);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      cancelAnimationFrame(raf);
    };
  }, [runId, winner, width, TILE]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div
      ref={box}
      className={`relative overflow-hidden border border-line bg-[linear-gradient(180deg,#1f1830,#151020)] ${compact ? "h-[80px] rounded-2xl" : "h-[124px] rounded-[22px]"}`}
    >
      <div
        ref={inner}
        className={`absolute left-0 flex gap-2 ${compact ? "inset-y-2" : "inset-y-3"}`}
        style={{
          transform: `translateX(${x}px)`,
          transition: moving
            ? `transform ${SPIN_MS}ms cubic-bezier(.08,.6,.1,1)`
            : "none",
        }}
      >
        {order.map((idx, i) => {
          const it = c.items[idx];
          return (
            <div
              key={i}
              className={`flex shrink-0 flex-col items-center justify-center border transition-transform duration-300 ${compact ? "rounded-xl" : "rounded-2xl"} ${won && i === WIN_AT ? "pop scale-110" : ""}`}
              style={{
                width: TILE - 8,
                borderColor: `${rarity(it).color}55`,
                background: `radial-gradient(circle at 50% 40%, ${rarity(it).color}40, ${rarity(it).deep}66 55%, #1c1727 100%)`,
                boxShadow:
                  won && i === WIN_AT
                    ? `0 0 26px ${rarity(it).color}`
                    : `inset 0 -3px 0 ${rarity(it).color}`,
              }}
            >
              <Prize
                it={it}
                size={compact ? "sm" : "md"}
                live={won && i === WIN_AT}
              />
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

const CONFETTI = [
  "#ffc547",
  "#ff5c9a",
  "#4be3a0",
  "#6aa8ff",
  "#b07bff",
  "#fff",
];

/** The prize, big, over slow rays; confetti when it is worth more than the case. */
function Reveal({
  item,
  price,
  demo,
}: {
  item: CaseItemView;
  price: number;
  demo: boolean;
}) {
  const r = rarity(item);
  const big = item.kind === "gift" || item.value >= price;
  const bits = useMemo(
    () =>
      big
        ? Array.from({ length: 36 }, (_, i) => {
            const a = (i / 36) * Math.PI * 2 + Math.random() * 0.3;
            const d = 90 + Math.random() * 110;
            return {
              dx: `${Math.cos(a) * d}px`,
              dy: `${Math.sin(a) * d - 30}px`,
              rot: `${Math.random() * 720 - 360}deg`,
              color: CONFETTI[i % CONFETTI.length],
              delay: Math.random() * 120,
            };
          })
        : [],
    [big],
  );
  return (
    <div
      className="relative flex flex-col items-center overflow-hidden rounded-[22px] border px-4 pb-4 pt-5 text-center"
      style={{
        borderColor: `${r.color}66`,
        background: `radial-gradient(90% 80% at 50% 30%, ${r.deep}, #1c1727 75%)`,
        animation: "fade 200ms ease",
      }}
    >
      <div
        className="rays pointer-events-none absolute left-1/2 top-[70px] size-[340px] -translate-x-1/2 -translate-y-1/2"
        style={{ ["--ray" as string]: r.color }}
      />
      {bits.map((b, i) => (
        <span
          key={i}
          className="confetti"
          style={{
            ["--dx" as string]: b.dx,
            ["--dy" as string]: b.dy,
            ["--rot" as string]: b.rot,
            background: b.color,
            animationDelay: `${b.delay}ms`,
          }}
        />
      ))}
      <div
        className="pop relative"
        style={{ filter: `drop-shadow(0 10px 24px ${r.color}88)` }}
      >
        <Prize it={item} size="lg" live />
      </div>
      <div className="eyebrow relative mt-2" style={{ color: r.color }}>
        {r.label}
      </div>
      <div
        className={`font-display relative mt-0.5 text-[20px] font-bold ${big ? "text-win" : "text-fg"}`}
      >
        {item.kind === "gift"
          ? item.name
          : `+${formatTickets(item.value)} билетов`}
      </div>
      <div className="t-label relative mt-1 text-fg/65">
        {demo
          ? "Демо — приз не начислен"
          : item.kind === "gift"
            ? "Придёт в Telegram, статус в профиле"
            : "Уже на балансе"}
      </div>
    </div>
  );
}

/** Several prizes: the total over a grid of what fell out. */
function Summary({ run, price }: { run: Run; price: number }) {
  const total = run.picks.reduce((a, p) => a + p.item.value, 0);
  const gifts = run.picks.filter((p) => p.item.kind === "gift").length;
  const up = total >= price * run.picks.length;
  return (
    <div
      className="flex flex-col gap-3 rounded-[22px] border border-line bg-panel p-4"
      style={{ animation: "fade 200ms ease" }}
    >
      <div className="flex items-end justify-between gap-3">
        <div>
          <div className="eyebrow">
            {run.demo ? "Демо · могли бы выиграть" : "Выигрыш"}
          </div>
          <Tickets
            n={total}
            className={`font-display mt-1 text-[24px] ${up ? "text-win" : ""}`}
          />
        </div>
        {gifts > 0 && (
          <Pill tone="win">
            <span className="inline-flex items-center gap-1">
              <I icon={GiftIcon} size={14} weight="fill" /> {gifts}
            </span>
          </Pill>
        )}
      </div>
      <ul className="grid grid-cols-5 gap-1.5">
        {run.picks.map((p, i) => (
          <li
            key={i}
            className="pop flex aspect-square flex-col items-center justify-center gap-0.5 rounded-xl border"
            style={{
              animationDelay: `${i * 50}ms`,
              borderColor: `${rarity(p.item).color}66`,
              background: `radial-gradient(circle at 50% 40%, ${rarity(p.item).color}40, #1c1727 75%)`,
            }}
            title={
              p.item.kind === "gift"
                ? p.item.name
                : `${formatTickets(p.item.value)} билетов`
            }
          >
            <span className="flex size-8 items-center justify-center [&_img]:size-8 [&_span]:size-8">
              <Prize it={p.item} size="sm" />
            </span>
            <span className="num t-micro text-fg/80">
              {formatTickets(p.item.value)}
            </span>
          </li>
        ))}
      </ul>
      <p className="t-label text-muted">
        {run.demo
          ? "Билеты не списаны"
          : gifts > 0
            ? "Подарки придут в Telegram, билеты уже на балансе"
            : "Уже на балансе"}
      </p>
    </div>
  );
}

export function CasePage({ id }: { id: string }) {
  const me = useStore((s) => s.user);
  const balance = useStore((s) => s.balance);
  const status = useStore((s) => s.status);
  const [c, setC] = useState<CaseCard | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [count, setCount] = useState(1);
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The free case: no price, opened with openings (today's or ones in hand).
  const free = id === FREE_CASE_ID;
  const [fs, setFs] = useState<FreeCaseStatus | null>(null);

  const loadFree = useCallback(() => {
    api
      .free()
      .then((r) => {
        setC(r.card);
        setFs(r.status);
      })
      .catch(() => setError("Кейс не загрузился."));
  }, []);

  useEffect(() => {
    if (!free) {
      api
        .getCase(id)
        .then(setC)
        .catch(() => setError("Кейс не загрузился."));
      return;
    }
    if (status === "ready") loadFree();
    else if (status === "guest") setError("Откройте приложение в Telegram.");
  }, [id, free, status, loadFree]);

  const left = useCountdown(free ? fs?.resetsIn : undefined, loadFree);

  async function open(demo = false) {
    if (!c || busy) return;
    if (!demo && !free && c.price * count > getState().balance)
      return setError("Не хватает билетов.");
    setBusy(true);
    setError(null);
    setRevealed(false);
    if (demo) {
      const picks = Array.from({ length: count }, () => {
        const index = demoPick(c.items);
        return { index, item: c.items[index] };
      });
      setRun({ id: Date.now(), demo: true, picks, balance: null });
      return;
    }
    if (free) {
      try {
        const r = await api.openFree(newKey());
        const won = r.item.kind === "tickets" ? r.item.value : 0;
        setState({ balance: r.balance - won }); // the win shows when the strip stops
        // The gift follows the market, so the case may have moved since it loaded: show what was rolled.
        const items = [...c.items];
        items[r.index] = r.item;
        setC({ ...c, items });
        setFs(r.status);
        setRun({
          id: Date.now(),
          demo: false,
          picks: [{ index: r.index, item: r.item }],
          balance: r.balance,
        });
      } catch (e) {
        setError(
          e instanceof ApiError
            ? e.message
            : "Связь прервалась. Проверьте историю в профиле.",
        );
        setBusy(false);
        loadFree();
      }
      return;
    }
    try {
      const r = await api.openCases(c.id, newKey(), count);
      const won = r.opens.reduce(
        (a, o) => a + (o.item.kind === "tickets" ? o.item.value : 0),
        0,
      );
      setState({ balance: r.balance - won }); // the wins show when the strips stop
      setRun({
        id: Date.now(),
        demo: false,
        picks: r.opens.map((o) => ({ index: o.index, item: o.item })),
        balance: r.balance,
      });
      if (r.opens.length < count)
        setError(`Открыто ${r.opens.length} из ${count}.`);
    } catch (e) {
      setError(
        e instanceof ApiError
          ? e.message
          : "Связь прервалась. Проверьте историю в профиле.",
      );
      setBusy(false);
    }
  }

  function done() {
    if (!run || !c) return;
    setRevealed(true);
    setBusy(false);
    const gift = run.picks.some((p) => p.item.kind === "gift");
    const total = run.picks.reduce((a, p) => a + p.item.value, 0);
    if (!run.demo && run.balance !== null) credit(run.balance);
    if (gift) {
      haptic.success();
      play("bigwin");
    } else if (total >= (free ? FREE_BIG : c.price) * run.picks.length) {
      haptic.success();
      if (free) play("coin");
    } else play("coin");
  }

  async function hide() {
    if (!c) return;
    await api.hideCase(c.id).catch(() => {});
    setState({ openCase: null });
  }

  if (!c)
    return (
      <div className="h-64 animate-pulse rounded-card bg-panel">
        {error && <p className="p-4 text-sm text-hot">{error}</p>}
      </div>
    );
  const theme = themeOf(c);
  const sorted = [...c.items]
    .map((it, i) => ({ it, i }))
    .sort((a, b) => a.it.chance - b.it.chance);
  const mine = c.author?.id === me?.id;
  /** Strips to show: the free case opens one at a time. */
  const n = free ? 1 : count;
  // The free case: today's opening needs a few ads first; openings in hand need nothing.
  const adsLeft = fs ? Math.max(0, fs.adsNeed - fs.adsToday) : 0;
  const dailyReady = !!fs && !fs.dailyUsed && adsLeft === 0;
  const opensNow = fs ? fs.keys + (dailyReady ? 1 : 0) : 0;
  const giftItem = c.items.find((it) => it.kind === "gift");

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
              <div
                className="t-micro inline-flex max-w-full items-center gap-1 truncate"
                style={{ color: theme.accent }}
              >
                <I icon={UserIcon} size={14} weight="fill" /> {c.author.name}
              </div>
            )}
            <div
              className={`font-display mt-1 line-clamp-2 break-words font-bold ${caseTitleClass(c.name)}`}
            >
              {free ? "Бесплатный кейс" : c.name}
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <Tickets n={c.price} className="font-display text-[24px]" />
            <div className="num t-micro flex items-center gap-2 text-fg/60">
              <span>{free ? "1 в день" : `RTP ${(c.rtp / 100).toFixed(0)}%`}</span>
              <span className="inline-flex items-center gap-1">
                <I icon={CubeIcon} size={14} />{" "}
                {c.opens.toLocaleString("ru-RU")}
              </span>
            </div>
          </div>
        </div>
      </section>

      <div className="flex flex-col gap-1.5">
        {Array.from({ length: run ? run.picks.length : n }, (_, i) => (
          <Strip
            key={i}
            c={c}
            winner={run ? run.picks[i].index : null}
            runId={run?.id ?? 0}
            won={revealed}
            onDone={i === 0 ? done : undefined}
            compact={(run ? run.picks.length : n) > 1}
          />
        ))}
      </div>

      <div role="status" aria-live="polite">
        {revealed &&
          run &&
          (run.picks.length === 1 ? (
            <Reveal
              item={run.picks[0].item}
              price={free ? FREE_BIG : c.price}
              demo={run.demo}
            />
          ) : (
            <Summary run={run} price={c.price} />
          ))}
      </div>

      {/* How many at once: a stepper, and the most you can afford. */}
      {!free && (
        <div className="flex items-center gap-2">
          <div className="flex items-center rounded-2xl bg-panel-2 p-1">
            <button
              type="button"
              aria-label="Меньше"
              disabled={busy || count <= 1}
              onClick={() => (
                setCount((n) => n - 1),
                setRun(null),
                setRevealed(false)
              )}
              className="press flex size-10 items-center justify-center rounded-xl text-fg disabled:text-muted/50"
            >
              <I icon={MinusIcon} size={18} weight="bold" motion="tap" />
            </button>
            <span className="num t-title w-12 text-center">×{count}</span>
            <button
              type="button"
              aria-label="Больше"
              disabled={busy || count >= CASE_OPEN_MAX}
              onClick={() => (
                setCount((n) => n + 1),
                setRun(null),
                setRevealed(false)
              )}
              className="press flex size-10 items-center justify-center rounded-xl text-fg disabled:text-muted/50"
            >
              <I icon={PlusIcon} size={18} weight="bold" motion="tap" />
            </button>
          </div>
          {[3, 5, 10].map((n) => (
            <button
              key={n}
              type="button"
              disabled={busy}
              onClick={() => (setCount(n), setRun(null), setRevealed(false))}
              className={`press num t-label h-12 flex-1 rounded-2xl font-bold ${count === n ? "bg-fg text-ink" : "bg-panel-2 text-fg"}`}
            >
              ×{n}
            </button>
          ))}
        </div>
      )}

      {error && <p className="text-sm text-hot">{error}</p>}
      {free && fs && (
        <div className="grid grid-cols-2 gap-2">
          <div className="flex flex-col gap-1.5 rounded-2xl border border-line bg-panel p-3">
            <div className="t-micro text-muted">Сегодня</div>
            {fs.dailyUsed ? (
              <div className="num t-label inline-flex items-center gap-1.5 font-bold text-fg">
                <I icon={ClockCountdownIcon} size={16} /> {clock(left)}
              </div>
            ) : dailyReady ? (
              <div className="t-label font-bold text-win">Готов</div>
            ) : (
              <div className="flex items-center gap-2">
                <div className="flex flex-1 gap-1" aria-hidden="true">
                  {Array.from({ length: fs.adsNeed }, (_, j) => (
                    <span
                      key={j}
                      className={`h-1.5 flex-1 rounded-full ${j < fs.adsToday ? "bg-ticket" : "bg-line"}`}
                    />
                  ))}
                </div>
                <span className="num t-micro shrink-0 text-muted">
                  {Math.min(fs.adsToday, fs.adsNeed)}/{fs.adsNeed}
                </span>
              </div>
            )}
          </div>
          <div className="flex flex-col gap-1.5 rounded-2xl border border-line bg-panel p-3">
            <div className="t-micro text-muted">В запасе</div>
            <div
              className={`num t-label inline-flex items-center gap-1.5 font-bold ${fs.keys > 0 ? "text-ticket" : "text-fg"}`}
            >
              <I icon={CubeIcon} size={16} weight="fill" /> {fs.keys}
            </div>
          </div>
        </div>
      )}

      <div className="flex gap-2">
        {free ? (
          opensNow > 0 || busy ? (
            <button
              type="button"
              disabled={busy || status !== "ready"}
              onClick={() => open(false)}
              className="press t-body flex h-14 flex-1 items-center justify-center gap-2 rounded-2xl bg-ticket font-bold text-ticket-ink disabled:bg-panel-2 disabled:text-muted"
            >
              {busy ? (
                <>
                  <I
                    icon={CircleNotchIcon}
                    size={20}
                    weight="bold"
                    motion="spin"
                  />{" "}
                  Открываем…
                </>
              ) : (
                <>
                  Открыть бесплатно
                  {opensNow > 1 && (
                    <span className="num rounded-full bg-black/12 px-2.5 py-0.5">
                      ×{opensNow}
                    </span>
                  )}
                </>
              )}
            </button>
          ) : fs && !fs.dailyUsed ? (
            <button
              type="button"
              onClick={() => setState({ openCase: null, tab: "earn" })}
              className="press t-body flex h-14 flex-1 items-center justify-center gap-2 rounded-2xl bg-ticket font-bold text-ticket-ink"
            >
              <I icon={MonitorPlayIcon} size={20} weight="fill" />
              Ещё {adsLeft} {plural(adsLeft, "ролик", "ролика", "роликов")}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setState({ openCase: null, tab: "earn" })}
              className="press t-body flex h-14 flex-1 items-center justify-center gap-2 rounded-2xl border border-dashed border-hot/60 bg-black/30 font-bold text-hot"
            >
              Позвать друга
              <span className="num inline-flex items-center gap-1 rounded-full bg-hot/15 px-2.5 py-0.5">
                +{FREE_REF_INVITER_OPENS}{" "}
                <I icon={CubeIcon} size={16} weight="fill" />
              </span>
            </button>
          )
        ) : (
          <button
            type="button"
            disabled={
              busy ||
              !c.inStock ||
              status !== "ready" ||
              c.price * count > balance
            }
            onClick={() => open(false)}
            className="press t-body flex h-14 flex-1 items-center justify-center gap-2 rounded-2xl bg-ticket font-bold text-ticket-ink disabled:bg-panel-2 disabled:text-muted"
          >
            {busy ? (
              <>
                <I icon={CircleNotchIcon} size={20} weight="bold" motion="spin" />{" "}
                Открываем…
              </>
            ) : !c.inStock ? (
              "Нет в наличии"
            ) : c.price * count > balance ? (
              "Не хватает билетов"
            ) : (
              <>
                Открыть
                <span className="num inline-flex items-center gap-1 rounded-full bg-black/12 px-2.5 py-0.5">
                  <TicketIcon className="size-4" />{" "}
                  {formatTickets(c.price * count)}
                </span>
              </>
            )}
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => open(true)}
          className="press t-body flex h-14 items-center justify-center gap-1.5 rounded-2xl bg-panel-2 px-4 font-bold text-fg disabled:text-muted"
        >
          <I icon={FlaskIcon} size={20} /> Демо
        </button>
      </div>

      <section className="flex flex-col gap-2">
        <div className="eyebrow px-1">Что внутри</div>
        <ul className="grid grid-cols-2 gap-2">
          {sorted.map(({ it, i }) => (
            <li
              key={i}
              className="relative flex flex-col items-center gap-1 overflow-hidden rounded-2xl border p-2.5 pt-3 text-center"
              style={{
                borderColor: `${rarity(it).color}40`,
                background: `radial-gradient(120% 90% at 50% 0%, ${rarity(it).deep}cc, #1c1727 75%)`,
              }}
            >
              <span
                className="num absolute right-2 top-2 rounded-full bg-black/40 px-1.5 py-0.5 text-[12px] font-extrabold"
                style={{ color: rarity(it).color }}
              >
                {fmtChance(it.chance)}
              </span>
              <span
                className="flex size-16 items-center justify-center"
                style={{
                  filter: `drop-shadow(0 6px 14px ${rarity(it).color}55)`,
                }}
              >
                <Prize it={it} live />
              </span>
              <div className="w-full truncate text-[13px] font-bold">
                {it.kind === "gift"
                  ? it.name
                  : `${formatTickets(it.value)} билетов`}
              </div>
              <div className="flex items-center gap-1.5 text-[12px]">
                <span className="font-bold" style={{ color: rarity(it).color }}>
                  {rarity(it).label}
                </span>
                {it.kind === "gift" && (
                  <Tickets n={it.value} className="text-fg/55" />
                )}
              </div>
            </li>
          ))}
        </ul>
      </section>

      {free && (
        <Rules>
          <p>
            Один кейс в день — после {fs?.adsNeed ?? 3} роликов за сегодня.
            День считается по UTC.
          </p>
          <p>
            Друг посмотрел {REF_ACTIVATE_ADS} роликов — вам{" "}
            {FREE_REF_INVITER_OPENS} кейса, ему {FREE_REF_FRIEND_OPENS}. Они
            лежат в запасе и не сгорают.
          </p>
          <p>
            Внутри всегда билеты.
            {giftItem
              ? ` Шанс на подарок «${giftItem.name}» — ${fmtChance(giftItem.chance)}: он придёт в Telegram.`
              : ""}
          </p>
        </Rules>
      )}
      {c.author && (
        <Rules>
          <p>
            Автор кейса получает {c.author ? "3%" : ""} цены с каждого открытия.
            Цена пересчитывается по ценам Portals каждые 10 минут.
          </p>
        </Rules>
      )}
      {mine && (
        <div className="flex items-center justify-between gap-2">
          <Pill tone="ticket">Ваш кейс</Pill>
          <button
            type="button"
            onClick={hide}
            className="press text-[13px] font-bold text-muted underline"
          >
            Скрыть из списка
          </button>
        </div>
      )}
    </div>
  );
}
