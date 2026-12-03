import { useEffect, type ReactNode } from 'react';
import { formatTickets } from '@lootgifts/shared/pricing';
import { bindBackButton, haptic } from './tg';
import { setState, useStore, type Tab } from './store';

/** Small ticket glyph used next to every ticket amount. */
export function TicketIcon({ className = 'size-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        d="M3 8a2 2 0 0 0 2-2h14a2 2 0 0 0 2 2v8a2 2 0 0 0-2 2H5a2 2 0 0 0-2-2z"
        fill="currentColor"
      />
      <path d="M15 6.5v11" stroke="var(--color-ink)" strokeWidth="1.4" strokeDasharray="1.6 1.6" />
    </svg>
  );
}

export function Tickets({ n, className = '' }: { n: number; className?: string }) {
  return (
    <span className={`num inline-flex items-center gap-1 font-bold ${className}`}>
      <TicketIcon className="size-[1.05em] text-ticket" />
      {formatTickets(n)}
    </span>
  );
}

/** The balance, printed on a ticket stub. Shown at the top of every screen. */
export function BalanceStub() {
  const balance = useStore((s) => s.balance);
  const status = useStore((s) => s.status);
  const credit = useStore((s) => s.lastCredit);
  return (
    <div className="ticket relative flex items-stretch shadow-[0_10px_30px_-12px_#ffc54766]">
      <div className="flex min-w-0 flex-1 flex-col justify-center px-6 py-4">
        <div className="text-[11px] font-extrabold tracking-[0.14em] uppercase opacity-70">Мои билеты</div>
        <div className="num font-display text-[34px] leading-none font-bold">
          {status === 'booting' ? '···' : balance.toLocaleString('ru-RU')}
        </div>
      </div>
      <div className="perforation w-[2px] my-3" />
      <button
        type="button"
        onClick={() => setState({ topupOpen: true })}
        disabled={status !== 'ready'}
        aria-label="Пополнить билеты"
        className="press flex w-[88px] flex-col items-center justify-center gap-0.5 pr-3 disabled:opacity-60"
      >
        <span className="flex size-9 items-center justify-center rounded-full bg-ticket-ink text-xl font-extrabold text-ticket">+</span>
        <span className="text-[10px] font-extrabold tracking-[0.12em] uppercase opacity-80">Пополнить</span>
      </button>
      {credit && (
        <div
          key={credit.at}
          className="num font-display absolute -top-2 right-24 rounded-full bg-win px-2.5 py-0.5 text-sm font-bold text-ink"
          style={{ animation: 'credit 1.8s ease forwards' }}
        >
          +{credit.amount}
        </div>
      )}
    </div>
  );
}

export function Screen({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) {
  return (
    <div
      className="mx-auto flex max-w-[520px] flex-col gap-5 px-4 pb-32"
      style={{ paddingTop: 'calc(var(--safe-top) + 16px)' }}
    >
      <div className="flex items-end justify-between gap-3">
        <h1 className="text-[22px] font-bold">{title}</h1>
        {right}
      </div>
      {children}
    </div>
  );
}

const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  {
    id: 'earn',
    label: 'Билеты',
    icon: <TicketIcon className="size-6" />,
  },
  {
    id: 'games',
    label: 'Игры',
    icon: (
      <svg viewBox="0 0 24 24" className="size-6" aria-hidden="true">
        <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2" />
        <circle cx="12" cy="12" r="3.2" fill="currentColor" />
        <path d="M12 3v4M12 17v4M3 12h4M17 12h4" stroke="currentColor" strokeWidth="2" />
      </svg>
    ),
  },
  {
    id: 'market',
    label: 'Маркет',
    icon: (
      <svg viewBox="0 0 24 24" className="size-6" aria-hidden="true">
        <rect x="3.5" y="9" width="17" height="11.5" rx="2" fill="none" stroke="currentColor" strokeWidth="2" />
        <path d="M2.5 9h19M12 9v11.5" stroke="currentColor" strokeWidth="2" />
        <path d="M12 8.5C9.5 8.5 7 7.6 7 5.6 7 3.2 10.5 3.6 12 8.5Zm0 0c2.5 0 5-.9 5-2.9 0-2.4-3.5-2-5 2.9Z" fill="currentColor" />
      </svg>
    ),
  },
  {
    id: 'profile',
    label: 'Профиль',
    icon: (
      <svg viewBox="0 0 24 24" className="size-6" aria-hidden="true">
        <circle cx="12" cy="8.5" r="4" fill="currentColor" />
        <path d="M4 20.5c.8-4 4-6 8-6s7.2 2 8 6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      </svg>
    ),
  },
];

export function Dock() {
  const tab = useStore((s) => s.tab);
  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-20 px-4"
      style={{ paddingBottom: 'calc(var(--safe-bottom) + 12px)' }}
      aria-label="Разделы"
    >
      <div className="mx-auto grid max-w-[520px] grid-cols-4 rounded-[22px] border border-line bg-panel/90 p-1.5 shadow-[0_12px_40px_-10px_#000c] backdrop-blur-md">
        {TABS.map((t) => {
          const active = t.id === tab;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                if (!active) haptic.select();
                setState({ tab: t.id });
                window.scrollTo({ top: 0 });
              }}
              aria-current={active ? 'page' : undefined}
              className={`press flex flex-col items-center gap-0.5 rounded-2xl py-2 text-[11px] font-bold transition-colors ${
                active ? 'bg-panel-2 text-ticket' : 'text-muted'
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          );
        })}
      </div>
    </nav>
  );
}

/** Bottom sheet with Telegram's native back button. */
export function Sheet({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  useEffect(() => bindBackButton(open, onClose), [open, onClose]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-30 flex items-end justify-center" role="dialog" aria-modal="true">
      <button
        type="button"
        aria-label="Закрыть"
        className="absolute inset-0 bg-black/60"
        style={{ animation: 'fade 160ms ease' }}
        onClick={onClose}
      />
      <div
        className="relative max-h-[88vh] w-full max-w-[520px] overflow-y-auto rounded-t-[26px] border-t border-line bg-panel px-5 pt-3"
        style={{ animation: 'rise 220ms cubic-bezier(.2,.8,.2,1)', paddingBottom: 'calc(var(--safe-bottom) + 20px)' }}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-line" />
        {children}
      </div>
    </div>
  );
}

export function Pill({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'hot' | 'win' | 'ticket' }) {
  const tones = {
    muted: 'bg-panel-2 text-muted',
    hot: 'bg-hot/15 text-hot',
    win: 'bg-win/15 text-win',
    ticket: 'bg-ticket/15 text-ticket',
  };
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-bold ${tones[tone]}`}>
      {children}
    </span>
  );
}
