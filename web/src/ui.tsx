import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { formatTickets } from '@lootgifts/shared/pricing';
import { useBack } from './back';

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

/** Content column of a tab or game page. The title lives in the top bar. */
export function Screen({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-[520px] flex-col gap-5 px-4">
      {right && <div className="-mb-2 flex justify-end">{right}</div>}
      {children}
    </div>
  );
}

/**
 * Bottom sheet. Rendered into <body> (the tab canvas is transformed, which would
 * trap fixed children), closed by Telegram's Back button, Escape or a tap outside.
 */
export function Sheet({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  useBack(open, onClose);
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center" role="dialog" aria-modal="true">
      <button
        type="button"
        aria-label="Закрыть"
        className="absolute inset-0 bg-black/55 backdrop-blur-[2px]"
        style={{ animation: 'fade 160ms ease' }}
        onClick={onClose}
      />
      <div
        className="glass-sheet relative max-h-[88vh] w-full max-w-[520px] overflow-y-auto overscroll-contain rounded-t-[28px] px-5 pt-3"
        style={{ animation: 'rise 260ms cubic-bezier(.2,.8,.2,1)', paddingBottom: 'calc(var(--safe-bottom) + 20px)' }}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20" />
        {children}
      </div>
    </div>,
    document.body,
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
