import { useEffect, useState } from 'react';
import type { ApiOrder, LedgerEntry, LedgerKind, OrderStatus } from '@lootgifts/shared/api';
import { api } from '../api';
import { setSound, soundOn } from '../sound';
import { useStore } from '../store';
import { Pill, Screen, Tickets } from '../ui';
import { setState as setApp } from '../store';

const ORDER_STATUS: Record<OrderStatus, { label: string; tone: 'muted' | 'hot' | 'win' | 'ticket' }> = {
  queued: { label: 'Покупаем', tone: 'ticket' },
  bought: { label: 'Куплен', tone: 'ticket' },
  sending: { label: 'Отправляем', tone: 'ticket' },
  delivered: { label: 'В Telegram', tone: 'win' },
  refunded: { label: 'Билеты возвращены', tone: 'muted' },
  attention: { label: 'Решаем вручную', tone: 'hot' },
  stocked: { label: 'В куче', tone: 'muted' },
};
const ACTIVE: OrderStatus[] = ['queued', 'bought', 'sending'];

function Orders() {
  const status = useStore((s) => s.status);
  const [orders, setOrders] = useState<ApiOrder[] | null>(null);

  useEffect(() => {
    if (status !== 'ready') return;
    let stop = false;
    let timer = 0;
    const load = async () => {
      try {
        const r = await api.orders();
        if (stop) return;
        setOrders(r.orders);
        // Follow a gift on its way; stop polling once nothing is moving.
        if (r.orders.some((o) => ACTIVE.includes(o.status))) timer = window.setTimeout(load, 4000);
      } catch {
        if (!stop) setOrders((o) => o ?? []);
      }
    };
    load();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [status]);

  if (!orders || orders.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <div className="eyebrow px-1">Мои подарки</div>
      <ul className="flex flex-col gap-2">
        {orders.map((o) => {
          const s = ORDER_STATUS[o.status];
          return (
            <li key={o.id} className="flex items-center gap-3 rounded-card border border-line bg-panel p-2.5">
              <img src={o.image} alt="" className="size-14 shrink-0 rounded-xl bg-panel-2 object-contain" />
              <div className="min-w-0 flex-1">
                <div className="truncate font-bold">
                  {o.name}
                  {o.giftNumber ? <span className="num text-muted"> #{o.giftNumber}</span> : null}
                </div>
                <div className="num t-label text-muted">
                  {o.kind === 'lucky' ? 'Выигрыш в лаки-бай' : o.kind === 'case' ? 'Из кейса' : 'Покупка'} · {time.format(o.createdAt * 1000)}
                </div>
              </div>
              <Pill tone={s.tone}>{s.label}</Pill>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const KIND_LABEL: Record<LedgerKind, string> = {
  welcome: 'Бонус',
  ad: 'Реклама',
  task: 'Задание',
  daily: 'Ежедневно',
  game_bet: 'Ставка',
  game_win: 'Выигрыш',
  market_buy: 'Маркет',
  lucky_buy: 'Лаки-бай',
  refund: 'Возврат',
  topup: 'Пополнение',
  author: 'Автору кейса',
  referral: 'Друзья',
  pile_throw: 'Пелимида',
  pile_royalty: 'Роялти',
  pile_prize: 'Приз Пелимиды',
  admin: 'Корректировка',
};

function SoundSwitch() {
  const [on, setOn] = useState(soundOn);
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => {
        setSound(!on);
        setOn(!on);
      }}
      className="press flex items-center justify-between rounded-card border border-line bg-panel px-4 py-3"
    >
      <span className="font-bold">Звуки в играх</span>
      <span className={`relative h-7 w-12 rounded-full transition-colors ${on ? 'bg-win' : 'bg-line'}`}>
        <span className={`absolute top-1 size-5 rounded-full bg-fg transition-all ${on ? 'left-6' : 'left-1'}`} />
      </span>
    </button>
  );
}

const time = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function Profile() {
  const user = useStore((s) => s.user);
  const status = useStore((s) => s.status);
  const balance = useStore((s) => s.balance);
  const [entries, setEntries] = useState<LedgerEntry[] | null>(null);

  useEffect(() => {
    if (status !== 'ready') return;
    api
      .ledger()
      .then((r) => setEntries(r.entries))
      .catch(() => setEntries([]));
  }, [status]);

  return (
    <Screen>
      <div className="flex items-center gap-3">
        {user?.photoUrl ? (
          <img src={user.photoUrl} alt="" className="size-14 rounded-full bg-panel object-cover" />
        ) : (
          <div className="font-display flex size-14 items-center justify-center rounded-full bg-panel text-xl font-bold text-ticket">
            {(user?.firstName ?? '?').slice(0, 1)}
          </div>
        )}
        <div className="min-w-0">
          <div className="truncate text-lg font-bold">{user?.firstName ?? 'Гость'}</div>
          <div className="num truncate text-[13px] text-muted">
            {user ? (user.username ? `@${user.username} · ` : '') + `ID ${user.id}` : 'Откройте приложение в Telegram'}
          </div>
        </div>
      </div>

      <section className="flex items-center justify-between gap-3 rounded-card border border-line bg-panel p-4">
        <div>
          <div className="eyebrow">Баланс</div>
          <Tickets n={balance} className="font-display mt-1 text-2xl" />
        </div>
        <button
          type="button"
          disabled={status !== 'ready'}
          onClick={() => setApp({ topupOpen: true })}
          className="press rounded-2xl bg-ticket px-4 py-3 text-sm font-extrabold text-ticket-ink disabled:opacity-50"
        >
          Пополнить
        </button>
      </section>

      <Orders />

      <SoundSwitch />

      <section className="flex flex-col gap-2">
        <div className="eyebrow px-1">История билетов</div>
        {status === 'ready' && entries === null && <div className="h-24 animate-pulse rounded-card bg-panel" />}
        {entries?.length === 0 && (
          <p className="rounded-card bg-panel p-4 text-sm text-muted">
            Здесь появится каждое начисление и списание билетов.
          </p>
        )}
        {entries && entries.length > 0 && (
          <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-panel">
            {entries.map((e) => (
              <li key={e.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold">{e.note ?? KIND_LABEL[e.kind]}</div>
                  <div className="num t-label text-muted">
                    {KIND_LABEL[e.kind]} · {time.format(e.ts * 1000)}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className={`num text-sm font-bold ${e.delta > 0 ? 'text-win' : 'text-fg'}`}>
                    {e.delta > 0 ? '+' : '−'}
                    {Math.abs(e.delta).toLocaleString('ru-RU')}
                  </div>
                  <div className="num t-label text-muted">{e.balanceAfter.toLocaleString('ru-RU')}</div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </Screen>
  );
}
