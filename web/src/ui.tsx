import { useEffect, useState, type ReactNode } from 'react';
import type { Icon as PhIcon } from '@phosphor-icons/react';
import { createPortal } from 'react-dom';
import { formatTickets } from '@lootgifts/shared/pricing';
import { useBack } from './back';
import { I, IconBadge, InfoIcon, PhTicketIcon, ShieldCheckIcon, StarIcon, type Motion, type Tone } from './icons';

/** The currency mark next to every ticket amount: Phosphor's ticket, filled. */
export function TicketIcon({ className = 'size-4' }: { className?: string }) {
  return <PhTicketIcon weight="fill" aria-hidden="true" className={`ic ${className}`} />;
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
    <span className={`t-micro inline-flex items-center gap-1 rounded-full px-2.5 py-1 ${tones[tone]}`}>
      {children}
    </span>
  );
}

/** Stake picker shared by the games: chip presets within the table limits. */
export function BetChips({
  value,
  onChange,
  max = 1000,
  disabled = false,
  chips = [10, 50, 100, 500, 1000],
}: {
  value: number;
  onChange: (v: number) => void;
  max?: number;
  disabled?: boolean;
  chips?: number[];
}) {
  const list = chips.filter((c) => c <= max);
  return (
    <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${list.length}, minmax(0, 1fr))` }}>
      {list.map((c) => (
        <button
          key={c}
          type="button"
          disabled={disabled}
          onClick={() => onChange(c)}
          className={`press num flex h-11 items-center justify-center rounded-full border-2 border-dashed text-[13px] font-extrabold disabled:opacity-50 ${
            value === c ? 'border-ticket-ink bg-ticket text-ticket-ink' : 'border-line bg-panel text-fg'
          }`}
        >
          {c >= 1000 ? `${c / 1000}K` : c}
        </button>
      ))}
    </div>
  );
}

// --- Blocks (DESIGN.md §7) -----------------------------------------------------

/** A block's header: icon on its accent tile, a short title, an optional line and a right slot. */
export function BlockHeader({
  icon,
  tone = 'ticket',
  motion,
  title,
  sub,
  right,
}: {
  icon: PhIcon;
  tone?: Tone;
  motion?: Motion;
  title: ReactNode;
  sub?: ReactNode;
  right?: ReactNode;
}) {
  return (
    <div className="flex items-center gap-3">
      <IconBadge icon={icon} tone={tone} motion={motion} />
      <div className="min-w-0 flex-1">
        <h2 className="t-title truncate font-[inherit]" style={{ fontFamily: 'var(--font-body)' }}>
          {title}
        </h2>
        {sub && <div className="t-label truncate text-muted">{sub}</div>}
      </div>
      {right}
    </div>
  );
}

/** A raised block; `glow` tints its corner with an accent. */
export function Block({ children, glow, className = '' }: { children: ReactNode; glow?: string; className?: string }) {
  return (
    <section
      className={`relative flex flex-col gap-4 overflow-hidden rounded-card border border-line/70 bg-panel p-4 ${className}`}
      style={glow ? { background: `radial-gradient(120% 120% at 100% 0%, ${glow} 0%, var(--color-panel) 55%)` } : undefined}
    >
      {children}
    </section>
  );
}

/** (i) that opens a sheet with the rules: where explanations live instead of inline text. */
export function InfoButton({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label={`Как это работает: ${title}`}
        onClick={() => setOpen(true)}
        className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted transition-colors active:text-fg"
      >
        <I icon={InfoIcon} size={22} motion="tap" />
      </button>
      <Sheet open={open} onClose={() => setOpen(false)}>
        <h3 className="t-display mb-3">{title}</h3>
        <div className="t-body flex flex-col gap-3 text-fg/80">{children}</div>
      </Sheet>
    </>
  );
}

/** A number over its label. */
export function Stat({ value, label, tone }: { value: ReactNode; label: string; tone?: 'ticket' | 'hot' | 'win' }) {
  const color = tone === 'ticket' ? 'text-ticket' : tone === 'hot' ? 'text-hot' : tone === 'win' ? 'text-win' : 'text-fg';
  return (
    <div className="flex flex-col items-center gap-0.5 rounded-2xl bg-black/25 px-2 py-2.5 text-center">
      <div className={`num flex items-center gap-1 text-[20px] font-extrabold leading-6 ${color}`}>{value}</div>
      <div className="t-micro text-muted">{label}</div>
    </div>
  );
}

/** The "provably fair" link every solo game has in its corner. */
export function FairButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="press t-label inline-flex items-center gap-1 font-bold text-win">
      <I icon={ShieldCheckIcon} size={18} weight="fill" /> Честно
    </button>
  );
}

/** A Telegram Star, inline with text. */
export function StarMark({ className = 'size-4 text-[#ffd34d]' }: { className?: string }) {
  return <StarIcon weight="fill" aria-label="звёзд" className={`inline-block ${className}`} />;
}

/** The quiet "Rules" link at the foot of a screen; the text lives in a sheet. */
export function Rules({ title = 'Правила', children }: { title?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="press t-label mx-auto inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 font-bold text-muted active:text-fg"
      >
        <I icon={InfoIcon} size={18} /> {title}
      </button>
      <Sheet open={open} onClose={() => setOpen(false)}>
        <h3 className="t-display mb-3">{title}</h3>
        <div className="t-body flex flex-col gap-3 text-fg/80">{children}</div>
      </Sheet>
    </>
  );
}

/** The ticket price inside a coloured button: a chip in the button's own text colour. */
export function Cost({ n }: { n: number }) {
  return (
    <span className="num inline-flex items-center gap-1 rounded-full bg-black/15 px-2.5 py-0.5">
      <TicketIcon className="size-4" />
      {formatTickets(n)}
    </span>
  );
}
