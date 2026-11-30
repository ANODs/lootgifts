import { useEffect, useState } from 'react';
import { api, ApiError } from '../api';
import { showRewarded } from '../ads';
import { getState, setState, useStore } from '../store';
import { haptic, tg } from '../tg';
import { BalanceStub, Pill, Screen, TicketIcon } from '../ui';

type AdPhase = 'idle' | 'starting' | 'watching' | 'crediting';

async function waitForCredit(before: number): Promise<number | null> {
  // AdsGram calls our reward URL from its side; poll the balance for up to ~12 s.
  for (let i = 0; i < 8; i++) {
    await new Promise((r) => setTimeout(r, i === 0 ? 900 : 1500));
    const me = await api.me();
    if (me.balance > before) return me.balance;
  }
  return null;
}

export function Earn() {
  const config = useStore((s) => s.config);
  const status = useStore((s) => s.status);
  const adsToday = useStore((s) => s.adsToday);
  const [phase, setPhase] = useState<AdPhase>('idle');
  const [note, setNote] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const perAd = config?.ticketsPerAd ?? 10;
  const cap = config?.adsDailyCap ?? 30;
  const blockId = config?.adsgram.rewardBlockId ?? '';
  const capped = adsToday >= cap;
  const busy = phase !== 'idle';

  async function watch() {
    if (busy) return;
    setNote(null);
    haptic.tap();
    setPhase('starting');
    try {
      const start = await api.adStart();
      if (!start.ok) {
        if (start.reason === 'cooldown') {
          setCooldown(start.retryAfterSec ?? 10);
          setNote('Следующая реклама будет доступна чуть позже.');
        } else if (start.reason === 'cap') {
          setState({ adsToday: start.viewsToday });
          setNote('На сегодня реклама закончилась. Возвращайтесь завтра.');
        }
        return;
      }
      setPhase('watching');
      const before = getState().balance;
      const done = await showRewarded(blockId);
      if (!done) {
        setNote('Досмотрите рекламу до конца, чтобы получить билеты.');
        return;
      }
      setPhase('crediting');
      let balance: number | null = null;
      try {
        const claim = await api.adClaim();
        if (claim.credited) balance = claim.balance;
      } catch (e) {
        // 403 "disabled" means the server waits for AdsGram's own callback instead.
        if (!(e instanceof ApiError && e.status === 403)) throw e;
      }
      balance ??= await waitForCredit(before);
      if (balance !== null) {
        haptic.success();
        setState((s) => ({
          balance: balance!,
          adsToday: s.adsToday + 1,
          lastCredit: { amount: balance! - before, at: Date.now() },
        }));
        setCooldown(20);
      } else {
        setNote('Билеты ещё в пути. Они появятся на балансе в течение минуты.');
      }
    } catch (e) {
      haptic.error();
      setNote(e instanceof Error ? e.message : 'Что-то пошло не так. Попробуйте ещё раз.');
    } finally {
      setPhase('idle');
    }
  }

  const label =
    phase === 'starting'
      ? 'Готовим рекламу…'
      : phase === 'watching'
        ? 'Идёт показ…'
        : phase === 'crediting'
          ? 'Начисляем…'
          : cooldown > 0
            ? `Через ${cooldown} с`
            : capped
              ? 'Лимит на сегодня'
              : `Смотреть рекламу`;

  const adsReady = Boolean(blockId);

  return (
    <Screen title="Билеты">
      <BalanceStub />

      {status === 'guest' && (
        <div className="rounded-card border border-line bg-panel p-4 text-sm text-muted">
          Откройте Loot Gifts через бота в Telegram, чтобы получать и тратить билеты.
          {config && (
            <a className="mt-2 block font-bold text-ticket" href={`https://t.me/${config.botUsername}`}>
              @{config.botUsername}
            </a>
          )}
        </div>
      )}

      <section className="flex flex-col gap-3 rounded-card border border-line bg-panel p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="eyebrow">Реклама</div>
            <h2 className="mt-1 text-lg font-bold">Ролик — {perAd} билетов</h2>
          </div>
          <Pill tone={capped ? 'hot' : 'muted'}>
            <span className="num">
              {Math.min(adsToday, cap)} / {cap}
            </span>
          </Pill>
        </div>
        <div className="flex gap-1" aria-hidden="true">
          {Array.from({ length: Math.min(cap, 30) }, (_, i) => (
            <div key={i} className={`h-1.5 flex-1 rounded-full ${i < adsToday ? 'bg-ticket' : 'bg-line'}`} />
          ))}
        </div>
        <button
          type="button"
          onClick={watch}
          disabled={!tg || !adsReady || busy || capped || cooldown > 0 || status !== 'ready'}
          className="press font-display flex h-14 items-center justify-center gap-2 rounded-2xl bg-hot text-[15px] font-bold text-white disabled:bg-panel-2 disabled:text-muted"
        >
          {label}
          {!busy && !capped && cooldown <= 0 && (
            <span className="num inline-flex items-center gap-1 rounded-full bg-black/20 px-2 py-0.5 text-sm">
              +{perAd} <TicketIcon className="size-4" />
            </span>
          )}
        </button>
        {!adsReady && status !== 'booting' && (
          <p className="text-[13px] text-muted">Реклама подключается — кнопка заработает в ближайшее время.</p>
        )}
        {note && (
          <p className="text-[13px] text-fg" role="status">
            {note}
          </p>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <div className="eyebrow px-1">Скоро</div>
        {[
          ['Ежедневный бонус', 'Заходите каждый день — серия растёт', '+5…50'],
          ['Задания партнёров', 'Подписки и запуски мини-аппов', '+20…200'],
          ['Друзья', 'Билеты за каждого приглашённого', '+100'],
        ].map(([title, sub, reward]) => (
          <div key={title} className="flex items-center justify-between gap-3 rounded-card bg-panel/60 px-4 py-3">
            <div className="min-w-0">
              <div className="font-bold">{title}</div>
              <div className="text-[13px] text-muted">{sub}</div>
            </div>
            <span className="num shrink-0 text-sm font-bold text-ticket/70">{reward}</span>
          </div>
        ))}
      </section>
    </Screen>
  );
}
