import { lazy, Suspense, useEffect, useState } from 'react';
import type { TopupOptions } from '@lootgifts/shared/topup';
import { formatTickets } from '@lootgifts/shared/pricing';
import { api, ApiError } from './api';
import { getState, setState, useStore } from './store';
import { haptic, tg } from './tg';
import { Pill, Sheet, StarMark, Tickets } from './ui';

// TON Connect is heavy; it loads only when someone opens the GRAM tab.
const GramPanel = lazy(() => import('./GramPanel'));

async function waitForBalance(before: number, tries = 10): Promise<number | null> {
  for (let i = 0; i < tries; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const me = await api.me();
    if (me.balance > before) return me.balance;
  }
  return null;
}

export function credit(balance: number) {
  const before = getState().balance;
  setState({ balance, lastCredit: balance > before ? { amount: balance - before, at: Date.now() } : null });
}

function StarsPanel({ options }: { options: TopupOptions | null }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function buy(packId: string) {
    if (busy || !tg?.openInvoice) return;
    setBusy(packId);
    setNote(null);
    try {
      const { link } = await api.starsInvoice(packId);
      const before = getState().balance;
      tg.openInvoice(link, async (status) => {
        if (status === 'paid') {
          setNote('Оплачено, начисляем билеты…');
          const b = await waitForBalance(before);
          if (b !== null) {
            credit(b);
            haptic.success();
            setNote('Билеты зачислены.');
          } else setNote('Оплата прошла, билеты появятся в течение минуты.');
        } else if (status === 'failed') setNote('Оплата не прошла. Попробуйте ещё раз.');
        setBusy(null);
      });
    } catch (e) {
      setNote(e instanceof ApiError ? e.message : 'Не удалось открыть оплату.');
      setBusy(null);
    }
  }

  if (!options) return <div className="h-40 animate-pulse rounded-2xl bg-panel-2" />;
  return (
    <div className="flex flex-col gap-2">
      {options.stars.map((p) => (
        <button
          key={p.id}
          type="button"
          disabled={!!busy || !tg?.openInvoice}
          onClick={() => buy(p.id)}
          className="press flex items-center justify-between gap-3 rounded-2xl bg-panel-2 px-4 py-3 text-left disabled:opacity-60"
        >
          <div className="flex min-w-0 items-center gap-2">
            <Tickets n={p.tickets} className="text-lg" />
            {p.bonusPct > 0 && <Pill tone="win">+{p.bonusPct}%</Pill>}
          </div>
          <span className="num shrink-0 rounded-xl bg-ticket px-3 py-1.5 text-sm font-extrabold text-ticket-ink">
            {busy === p.id ? '…' : (
              <span className="inline-flex items-center gap-1">
                {p.stars} <StarMark className="size-4 text-ticket-ink" />
              </span>
            )}
          </span>
        </button>
      ))}
      {!tg?.openInvoice && <p className="text-[13px] text-muted">Оплата звёздами работает внутри Telegram.</p>}
      {note && (
        <p className="text-[13px] text-fg" role="status">
          {note}
        </p>
      )}
    </div>
  );
}

export function TopupSheet() {
  const open = useStore((s) => s.topupOpen);
  const [tab, setTab] = useState<'stars' | 'gram'>('stars');
  const [options, setOptions] = useState<TopupOptions | null>(null);
  useEffect(() => {
    if (open && !options) api.topupOptions().then(setOptions).catch(() => {});
  }, [open, options]);
  const close = () => setState({ topupOpen: false });

  return (
    <Sheet open={open} onClose={close}>
      <div className="flex flex-col gap-4">
        <div>
          <h2 className="text-xl font-bold">Пополнить билеты</h2>
          <p className="text-[13px] text-muted">Билеты идут на игры и подарки в маркете.</p>
        </div>
        <div className="grid grid-cols-2 gap-1 rounded-2xl bg-panel-2 p-1" role="tablist">
          {(
            [
              ['stars', 'Звёзды'],
              ['gram', 'GRAM'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`press rounded-xl py-2.5 text-sm font-bold ${tab === id ? 'bg-panel text-fg' : 'text-muted'}`}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === 'stars' ? (
          <StarsPanel options={options} />
        ) : options && !options.gram ? (
          <p className="rounded-2xl bg-panel-2 p-4 text-sm text-muted">Пополнение GRAM временно недоступно.</p>
        ) : (
          <Suspense fallback={<div className="h-40 animate-pulse rounded-2xl bg-panel-2" />}>
            <GramPanel ticketsPerGram={options?.gram?.ticketsPerGram ?? 0} minGram={options?.gram?.minGram ?? 0.5} />
          </Suspense>
        )}
        {options && tab === 'stars' && (
          <p className="num t-label text-muted">
            1 <StarMark className="size-3.5 align-[-2px] text-[#ffd34d]" /> = {options.stars[0] ? formatTickets(options.stars[0].tickets / options.stars[0].stars) : '—'}{' '}
            билетов
          </p>
        )}
      </div>
    </Sheet>
  );
}
