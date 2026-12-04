// Gifts the house already holds (the pile's stock): shown in the market and in
// Пелимида, bought for tickets and sent at once, with no Portals purchase.

import { useEffect, useRef, useState } from 'react';
import type { StockItem } from '@lootgifts/shared/pile';
import { formatTickets } from '@lootgifts/shared/pricing';
import { api, ApiError, newKey } from './api';
import { GiftAnimation, thumbUrl } from './GiftAnimation';
import { I, LightningIcon, LockSimpleIcon } from './icons';
import { setState, useStore } from './store';
import { haptic } from './tg';
import { Pill, Sheet, Tickets } from './ui';

function lockLeft(unlockAt: number): string | null {
  const left = unlockAt - Date.now() / 1000;
  if (left <= 0) return null;
  const h = Math.floor(left / 3600);
  return h >= 1 ? `${h} ч` : `${Math.max(1, Math.ceil(left / 60))} мин`;
}

/** A gift of the stock: its own collectible (the number's model), not the collection's preview. */
export function StockCard({ item, onOpen, compact = false }: { item: StockItem; onOpen: () => void; compact?: boolean }) {
  const lock = lockLeft(item.unlockAt);
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`press flex shrink-0 flex-col gap-1.5 rounded-card border border-line bg-panel p-2 text-left ${compact ? 'w-[124px]' : ''}`}
    >
      <div className="relative aspect-square w-full overflow-hidden rounded-[12px] bg-panel-2">
        <GiftAnimation slug={item.slug} num={item.number ?? 1} poster={thumbUrl(item.slug)} className="size-full" />
        <span className="absolute left-1 top-1">
          {lock ? (
            <Pill>
              <I icon={LockSimpleIcon} size={12} weight="fill" /> {lock}
            </Pill>
          ) : (
            <Pill tone="win">
              <I icon={LightningIcon} size={12} weight="fill" /> Сразу
            </Pill>
          )}
        </span>
      </div>
      <div className="min-w-0 px-0.5">
        <div className="truncate text-[13px] font-bold">
          {item.name}
          {item.number ? <span className="num text-muted"> #{item.number}</span> : null}
        </div>
        <Tickets n={item.priceTickets} className="text-[14px]" />
      </div>
    </button>
  );
}

export function StockSheet({ item, onClose, onBought }: { item: StockItem | null; onClose: () => void; onBought?: () => void }) {
  const balance = useStore((s) => s.balance);
  const status = useStore((s) => s.status);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newKey());

  useEffect(() => {
    setConfirm(false);
    setDone(false);
    setError(null);
    key.current = newKey();
  }, [item?.id]);

  if (!item) return null;
  const lock = lockLeft(item.unlockAt);
  const short = balance < item.priceTickets;

  async function buy() {
    if (!item) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.stockBuy(item.id, key.current);
      setState({ balance: r.balance });
      setDone(true);
      haptic.success();
      onBought?.();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Связь прервалась. Проверьте заказы в профиле, прежде чем повторять.');
      haptic.error();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open onClose={onClose}>
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-4">
          <div className="size-24 shrink-0 overflow-hidden rounded-2xl bg-panel-2">
            <GiftAnimation slug={item.slug} num={item.number ?? 1} poster={thumbUrl(item.slug)} className="size-full" />
          </div>
          <div className="min-w-0">
            <h2 className="text-xl font-bold">
              {item.name}
              {item.number ? <span className="num text-muted"> #{item.number}</span> : null}
            </h2>
            <Tickets n={item.priceTickets} className="mt-1 text-lg" />
            <div className="mt-1 flex gap-1">
              {lock ? <Pill>Через {lock}</Pill> : <Pill tone="win">Придёт сразу</Pill>}
            </div>
          </div>
        </div>

        {done ? (
          <div className="flex flex-col gap-3" role="status">
            <div className="rounded-2xl bg-win/15 p-4 text-sm font-bold text-win">Отправляем. Подарок будет у вас в Telegram через минуту.</div>
            <button type="button" onClick={() => setState({ tab: 'profile', game: null })} className="press h-12 rounded-2xl bg-panel-2 text-sm font-bold">
              Мои подарки
            </button>
          </div>
        ) : confirm ? (
          <div className="grid grid-cols-[1fr_2fr] gap-2">
            <button type="button" disabled={busy} onClick={() => setConfirm(false)} className="press h-14 rounded-2xl bg-panel-2 text-sm font-bold">
              Отмена
            </button>
            <button type="button" disabled={busy} onClick={buy} className="press t-body h-14 rounded-2xl bg-ticket font-bold text-ticket-ink">
              {busy ? 'Покупаем…' : `Списать ${formatTickets(item.priceTickets)}`}
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={short || Boolean(lock) || status !== 'ready'}
            onClick={() => setConfirm(true)}
            className="press t-body h-14 rounded-2xl bg-ticket font-bold text-ticket-ink disabled:bg-panel-2 disabled:text-muted"
          >
            {lock ? `Можно забрать через ${lock}` : short ? `Не хватает ${formatTickets(item.priceTickets - balance)} билетов` : `Забрать за ${formatTickets(item.priceTickets)}`}
          </button>
        )}
        {error && <p className="text-sm text-hot">{error}</p>}
        <p className="t-label text-center text-muted">Этот подарок уже у нас: без ожидания покупки на Portals</p>
      </div>
    </Sheet>
  );
}
