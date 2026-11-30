import { useEffect, useState } from 'react';
import type { LedgerEntry, LedgerKind } from '@lootgifts/shared/api';
import { api } from '../api';
import { useStore } from '../store';
import { BalanceStub, Screen } from '../ui';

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
  admin: 'Корректировка',
};

const time = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function Profile() {
  const user = useStore((s) => s.user);
  const status = useStore((s) => s.status);
  const [entries, setEntries] = useState<LedgerEntry[] | null>(null);

  useEffect(() => {
    if (status !== 'ready') return;
    api
      .ledger()
      .then((r) => setEntries(r.entries))
      .catch(() => setEntries([]));
  }, [status]);

  return (
    <Screen title="Профиль">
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

      <BalanceStub />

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
                  <div className="num text-[12px] text-muted">
                    {KIND_LABEL[e.kind]} · {time.format(e.ts * 1000)}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className={`num text-sm font-bold ${e.delta > 0 ? 'text-win' : 'text-fg'}`}>
                    {e.delta > 0 ? '+' : '−'}
                    {Math.abs(e.delta).toLocaleString('ru-RU')}
                  </div>
                  <div className="num text-[11px] text-muted">{e.balanceAfter.toLocaleString('ru-RU')}</div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </Screen>
  );
}
