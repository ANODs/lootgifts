// The app frame: a glass top bar with the balance, the tabs laid side by side on
// one canvas, a glass dock with a sliding "jelly" indicator, and game pages that
// slide over everything with Telegram's Back button.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { formatTickets } from '@lootgifts/shared/pricing';
import { useBack } from './back';
import { motion } from './motion';
import { setState, useStore, type Game, type Tab } from './store';
import { haptic } from './tg';
import { TicketIcon } from './ui';

export const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: 'earn', label: 'Билеты', icon: <TicketIcon className="size-[26px]" /> },
  {
    id: 'games',
    label: 'Игры',
    icon: (
      <svg viewBox="0 0 24 24" className="size-[26px]" aria-hidden="true">
        <rect x="3" y="6" width="18" height="12" rx="6" fill="none" stroke="currentColor" strokeWidth="2" />
        <path d="M8 10v4M6 12h4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        <circle cx="15.5" cy="11" r="1.3" fill="currentColor" />
        <circle cx="17.5" cy="13.5" r="1.3" fill="currentColor" />
      </svg>
    ),
  },
  {
    id: 'cases',
    label: 'Кейсы',
    icon: (
      <svg viewBox="0 0 24 24" className="size-[26px]" aria-hidden="true">
        <path d="M3.5 8.5 12 4l8.5 4.5v7L12 20l-8.5-4.5z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
        <path d="M3.5 8.5 12 13l8.5-4.5M12 13v7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      </svg>
    ),
  },
  {
    id: 'market',
    label: 'Маркет',
    icon: (
      <svg viewBox="0 0 24 24" className="size-[26px]" aria-hidden="true">
        <rect x="3.5" y="9" width="17" height="11.5" rx="2.5" fill="none" stroke="currentColor" strokeWidth="2" />
        <path d="M2.5 9h19M12 9v11.5" stroke="currentColor" strokeWidth="2" />
        <path d="M12 8.5C9.5 8.5 7 7.6 7 5.6 7 3.2 10.5 3.6 12 8.5Zm0 0c2.5 0 5-.9 5-2.9 0-2.4-3.5-2-5 2.9Z" fill="currentColor" />
      </svg>
    ),
  },
  {
    id: 'profile',
    label: 'Профиль',
    icon: (
      <svg viewBox="0 0 24 24" className="size-[26px]" aria-hidden="true">
        <circle cx="12" cy="8.5" r="4" fill="currentColor" />
        <path d="M4 20.5c.8-4 4-6 8-6s7.2 2 8 6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      </svg>
    ),
  },
];

export const GAME_TITLES: Record<Game, string> = {
  roulette: 'Рулетка',
  honeypot: 'Honeypot',
  crash: 'Краш',
  chart: 'Курс',
  mines: 'Мины',
  plinko: 'Плинко',
  poker: 'Видеопокер',
};

// --- Top bar -------------------------------------------------------------------

/** The balance as a small ticket; tap to top up. Credits float up from it. */
function BalancePill() {
  const balance = useStore((s) => s.balance);
  const status = useStore((s) => s.status);
  const credit = useStore((s) => s.lastCredit);
  return (
    <button
      type="button"
      onClick={() => setState({ topupOpen: true })}
      disabled={status !== 'ready'}
      aria-label={`Баланс ${balance} билетов. Пополнить`}
      className="press ticket-sm relative flex h-9 items-center gap-1.5 pl-3.5 pr-1 disabled:opacity-80"
    >
      <TicketIcon className="size-4" />
      <span className="num font-display text-[15px] font-bold">{status === 'booting' ? '···' : formatTickets(balance)}</span>
      <span className="ml-1 flex size-7 items-center justify-center rounded-full bg-ticket-ink text-[17px] font-extrabold leading-none text-ticket">
        +
      </span>
      {credit && (
        <span
          key={credit.at}
          className="num font-display pointer-events-none absolute -bottom-6 right-1 rounded-full bg-win px-2 py-0.5 text-[12px] font-bold text-ink"
          style={{ animation: 'credit 1.8s ease forwards' }}
        >
          +{formatTickets(credit.amount)}
        </span>
      )}
    </button>
  );
}

export function TopBar() {
  const tab = useStore((s) => s.tab);
  const game = useStore((s) => s.game);
  const openCase = useStore((s) => s.openCase);
  const builder = useStore((s) => s.builder);
  const title = builder
    ? 'Новый кейс'
    : openCase
      ? openCase.name
      : game
        ? GAME_TITLES[game]
        : TABS.find((t) => t.id === tab)!.label;
  return (
    <header className="glass-bar fixed inset-x-0 top-0 z-40" style={{ paddingTop: 'var(--safe-top)' }}>
      <div className="mx-auto flex h-14 max-w-[520px] items-center justify-between gap-3 px-4">
        <div className="flex min-w-0 items-center gap-2">
          <h1 key={title} className="font-display truncate text-[20px] font-bold" style={{ animation: 'fade 220ms ease' }}>
            {title}
          </h1>
        </div>
        <BalancePill />
      </div>
    </header>
  );
}

// --- Canvas of tabs ------------------------------------------------------------

/** All tabs side by side; the strip moves with `motion`. Each tab keeps its own scroll. */
export function Canvas({ panels }: { panels: Record<Tab, ReactNode> }) {
  const tab = useStore((s) => s.tab);
  const strip = useRef<HTMLDivElement>(null);
  const index = TABS.findIndex((t) => t.id === tab);
  const first = useRef(true);

  useEffect(() => {
    motion.goTo(index, first.current);
    first.current = false;
  }, [index]);

  useEffect(
    () =>
      motion.subscribe((p) => {
        const clamped = Math.max(0, Math.min(TABS.length - 1, p));
        if (strip.current) strip.current.style.transform = `translate3d(${-clamped * 100}%,0,0)`;
      }),
    [],
  );

  return (
    <div className="fixed inset-0 overflow-hidden">
      <div ref={strip} className="flex h-full will-change-transform">
        {TABS.map((t) => (
          <section
            key={t.id}
            aria-hidden={t.id !== tab}
            inert={t.id !== tab}
            className="h-full w-full shrink-0 overflow-y-auto overscroll-contain"
            style={{
              paddingTop: 'calc(var(--safe-top) + 56px + 12px)',
              paddingBottom: 'calc(var(--safe-bottom) + 112px)',
            }}
          >
            {panels[t.id]}
          </section>
        ))}
      </div>
    </div>
  );
}

// --- Dock ------------------------------------------------------------------------

const SLOT = 58; // px per tab button
const PAD = 6; // px inside the glass
const IND_W = 52;
const IND_H = 46;

export function Dock() {
  const tab = useStore((s) => s.tab);
  const game = useStore((s) => s.game !== null || s.openCase !== null || s.builder);
  const indicator = useRef<HTMLDivElement>(null);
  const icons = useRef<(HTMLSpanElement | null)[]>([]);
  const drag = useRef<{ startX: number; startP: number; lastX: number; lastT: number; moved: boolean } | null>(null);
  const active = TABS.findIndex((t) => t.id === tab);

  // Paint the indicator from the shared position: it stretches with speed and squashes a little.
  useEffect(
    () =>
      motion.subscribe((p, v) => {
        const el = indicator.current;
        if (!el) return;
        const speed = Math.min(Math.abs(v) * 70, 24);
        const w = IND_W + speed;
        const h = IND_H - Math.min(speed * 0.35, 8);
        const left = PAD + p * SLOT + (SLOT - IND_W) / 2 - speed / 2;
        el.style.transform = `translate3d(${left}px, ${(IND_H - h) / 2}px, 0)`;
        el.style.width = `${w}px`;
        el.style.height = `${h}px`;
        // Light up the icon under the indicator as it passes.
        icons.current.forEach((ic, i) => {
          if (!ic) return;
          const near = Math.max(0, 1 - Math.abs(p - i));
          ic.style.opacity = String(0.55 + near * 0.45);
          ic.style.transform = `scale(${1 + near * 0.1})`;
          ic.style.color = near > 0.5 ? 'var(--color-ticket)' : 'var(--color-fg)';
        });
      }),
    [],
  );

  function go(i: number) {
    setState({ tab: TABS[i].id });
  }

  const onDown = (e: React.PointerEvent) => {
    drag.current = { startX: e.clientX, startP: motion.get(), lastX: e.clientX, lastT: performance.now(), moved: false };
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || e.buttons !== 1) return;
    if (!d.moved) {
      if (Math.abs(e.clientX - d.startX) < 8) return;
      d.moved = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    const now = performance.now();
    const v = ((e.clientX - d.lastX) / Math.max(1, now - d.lastT)) * (16 / SLOT);
    d.lastX = e.clientX;
    d.lastT = now;
    const p = Math.max(0, Math.min(TABS.length - 1, d.startP + (e.clientX - d.startX) / SLOT));
    if (Math.round(p) !== Math.round(motion.get())) haptic.select(); // a click as each tab passes
    motion.drag(p, v);
  };
  const onUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d?.moved) return;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    const i = Math.round(motion.get());
    motion.release(i);
    haptic.tap();
    go(i);
  };

  return (
    <nav
      aria-label="Разделы"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center transition-transform duration-300 ease-out"
      style={{
        paddingBottom: 'calc(var(--safe-bottom) + 14px)',
        transform: game ? 'translateY(140%)' : 'none',
      }}
    >
      <div
        className="glass pointer-events-auto relative touch-none rounded-[30px]"
        style={{ padding: PAD }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        <div
          ref={indicator}
          aria-hidden="true"
          className="glass-indicator absolute left-0 top-[6px] rounded-[24px]"
          style={{ width: IND_W, height: IND_H }}
        />
        <div className="relative flex">
          {TABS.map((t, i) => (
            <button
              key={t.id}
              type="button"
              aria-label={t.label}
              aria-current={i === active ? 'page' : undefined}
              onClick={() => go(i)}
              className="flex h-[46px] items-center justify-center"
              style={{ width: SLOT }}
            >
              <span ref={(el) => void (icons.current[i] = el)} className="transition-colors duration-150">
                {t.icon}
              </span>
            </button>
          ))}
        </div>
      </div>
    </nav>
  );
}

// --- Pages over the tabs -------------------------------------------------------

/** A page that slides in over the tabs; Back (Telegram's or Escape) slides it out. */
export function Page<T>({ value, onClose, z = 20, render }: { value: T | null; onClose: () => void; z?: number; render: (v: T) => ReactNode }) {
  const [shown, setShown] = useState<T | null>(value);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    if (value !== null) {
      setShown(value);
      setLeaving(false);
    } else if (shown !== null) {
      setLeaving(true);
      const t = setTimeout(() => {
        setShown(null);
        setLeaving(false);
      }, 260);
      return () => clearTimeout(t);
    }
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps

  useBack(value !== null, onClose);

  if (shown === null) return null;
  return (
    <div
      className="fixed inset-0 overflow-y-auto overscroll-contain bg-ink"
      style={{
        zIndex: z,
        paddingTop: 'calc(var(--safe-top) + 56px + 12px)',
        paddingBottom: 'calc(var(--safe-bottom) + 28px)',
        animation: leaving ? 'slide-out 260ms ease-in forwards' : 'slide-in 300ms cubic-bezier(.2,.8,.2,1)',
      }}
    >
      <div className="mx-auto flex max-w-[520px] flex-col gap-4 px-4">{render(shown)}</div>
    </div>
  );
}

export function GamePage({ render }: { render: (game: Game) => ReactNode }) {
  const game = useStore((s) => s.game);
  return <Page value={game} onClose={() => setState({ game: null })} render={render} />;
}
