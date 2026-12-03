import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api';
import { loadSdk, showRewarded } from '../ads';
import { credit } from '../Topup';
import { getState, setState, useStore } from '../store';
import { haptic, tg } from '../tg';
import { CheckIcon, CircleNotchIcon, ClockCountdownIcon, I, ListChecksIcon, MonitorPlayIcon, PlayIcon } from '../icons';
import { Block, BlockHeader, Pill, Screen, TicketIcon } from '../ui';
import { Rewards } from './Rewards';

type AdPhase = 'idle' | 'starting' | 'watching' | 'crediting';

/** AdsGram calls our reward URL from its own server, sometimes after a while: poll the balance for up to ~45 s. */
async function waitForCredit(before: number): Promise<number | null> {
  const end = Date.now() + 45_000;
  for (let i = 0; Date.now() < end; i++) {
    await new Promise((r) => setTimeout(r, i === 0 ? 900 : i < 10 ? 1500 : 3000));
    const me = await api.me().catch(() => null);
    if (me && me.balance > before) return me.balance;
  }
  return null;
}

/**
 * AdsGram's partner tasks: subscribe to a channel or open a mini app, then
 * claim. One task at a time; after a reward the next one loads.
 */
function PartnerTasks() {
  const config = useStore((s) => s.config);
  const status = useStore((s) => s.status);
  const today = useStore((s) => s.tasksToday);
  const blockId = config?.adsgram.taskBlockId ?? '';
  const perTask = config?.ticketsPerTask ?? 50;
  const cap = config?.tasksDailyCap ?? 10;
  const [ready, setReady] = useState(false);
  const [empty, setEmpty] = useState(false);
  const [gen, setGen] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const el = useRef<HTMLElement>(null);
  const capped = today >= cap;

  useEffect(() => {
    if (!blockId) return;
    let on = true;
    loadSdk()
      .then(() => customElements.whenDefined('adsgram-task'))
      .then(() => on && setReady(true))
      .catch(() => on && setEmpty(true));
    return () => {
      on = false;
    };
  }, [blockId]);

  useEffect(() => {
    const node = el.current;
    if (!node) return;
    const onReward = async () => {
      const before = getState().balance;
      let balance: number | null = null;
      try {
        const r = await api.taskClaim();
        if (r.credited) balance = r.balance;
        setState({ tasksToday: r.today });
        if (!r.credited && r.reason === 'cap') setNote('На сегодня задания закончились. Возвращайтесь завтра.');
      } catch (e) {
        // 403 "disabled": AdsGram pays through our reward URL; wait for it.
        if (e instanceof ApiError && e.status === 403) {
          balance = await waitForCredit(before);
          if (balance !== null) setState((s) => ({ tasksToday: s.tasksToday + 1 }));
        } else setNote('Не получилось начислить. Проверьте историю в профиле.');
      }
      if (balance !== null) {
        haptic.success();
        credit(balance);
      }
      // A moment to see "done", then the next task.
      setTimeout(() => setGen((g) => g + 1), 2500);
    };
    const onEmpty = () => setEmpty(true);
    const onLong = () => setNote('Перезапустите приложение, чтобы получить новые задания.');
    node.addEventListener('reward', onReward);
    node.addEventListener('onBannerNotFound', onEmpty);
    node.addEventListener('onError', onEmpty);
    node.addEventListener('onTooLongSession', onLong);
    return () => {
      node.removeEventListener('reward', onReward);
      node.removeEventListener('onBannerNotFound', onEmpty);
      node.removeEventListener('onError', onEmpty);
      node.removeEventListener('onTooLongSession', onLong);
    };
  }, [ready, gen]);

  if (!blockId || !tg) return null;

  return (
    <Block>
      <BlockHeader
        icon={ListChecksIcon}
        tone="gram"
        title="Задания"
        sub={<span className="num">+{perTask} за каждое</span>}
        right={
          <Pill tone={capped ? 'hot' : 'muted'}>
            <span className="num">
              {Math.min(today, cap)}/{cap}
            </span>
          </Pill>
        }
      />
      {capped ? (
        <p className="t-label text-muted">На сегодня всё. Завтра будут новые.</p>
      ) : empty ? (
        <p className="t-label text-muted">Новых заданий пока нет.</p>
      ) : !ready || status !== 'ready' ? (
        <div className="h-[66px] animate-pulse rounded-2xl bg-panel-2" />
      ) : (
        <adsgram-task key={gen} ref={el} data-block-id={blockId} className="adsgram-task">
          <span slot="reward" className="num mt-1 inline-flex items-center gap-1 text-[13px] font-bold text-ticket">
            +{perTask} <TicketIcon className="size-4" />
          </span>
          <div slot="button" className="t-label ml-2 rounded-xl bg-hot px-3.5 py-2 text-center font-bold text-white">
            Начать
          </div>
          <div slot="claim" className="t-label ml-2 rounded-xl bg-ticket px-3.5 py-2 text-center font-bold text-ticket-ink">
            Забрать
          </div>
          <div slot="done" className="t-label ml-2 inline-flex items-center gap-1 rounded-xl bg-win/15 px-3.5 py-2 font-bold text-win">
            <I icon={CheckIcon} size={16} weight="bold" motion="draw" /> Готово
          </div>
        </adsgram-task>
      )}
      {note && (
        <p className="t-label text-fg" role="status">
          {note}
        </p>
      )}
    </Block>
  );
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
    setPhase('starting');
    try {
      const start = await api.adStart();
      if (!start.ok) {
        if (start.reason === 'cooldown') {
          setCooldown(start.retryAfterSec ?? 10);
          setNote(null);
        } else if (start.reason === 'cap') {
          setState({ adsToday: start.viewsToday });
          setNote('На сегодня всё. Завтра — новые ролики.');
        }
        return;
      }
      setPhase('watching');
      const before = getState().balance;
      const done = await showRewarded(blockId);
      if (!done) {
        setNote('Досмотрите до конца — тогда билеты ваши.');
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
        setNote('Ждём подтверждения от AdsGram — билеты придут сами.');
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
          ? 'Ждём подтверждения…'
          : cooldown > 0
            ? `Через ${cooldown} с`
            : capped
              ? 'Лимит на сегодня'
              : 'Смотреть';

  const adsReady = Boolean(blockId);

  return (
    <Screen>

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

      <Block glow="#4a1630">
        <BlockHeader
          icon={MonitorPlayIcon}
          tone="hot"
          motion={!busy && !capped && cooldown <= 0 && adsReady ? 'bob' : undefined}
          title="Реклама"
          sub={<span className="num">+{perAd} за ролик</span>}
          right={
            <Pill tone={capped ? 'hot' : 'muted'}>
              <span className="num">
                {Math.min(adsToday, cap)}/{cap}
              </span>
            </Pill>
          }
        />
        <div className="flex gap-[3px]" aria-hidden="true">
          {Array.from({ length: Math.min(cap, 30) }, (_, i) => (
            <div key={i} className={`h-1.5 flex-1 rounded-full transition-colors ${i < adsToday ? 'bg-hot' : 'bg-line'}`} />
          ))}
        </div>
        <button
          type="button"
          onClick={watch}
          disabled={!tg || !adsReady || busy || capped || cooldown > 0 || status !== 'ready'}
          className="press t-body flex h-14 items-center justify-center gap-2 rounded-2xl bg-hot font-bold text-white shadow-[0_10px_24px_-12px_#ff5c7a] disabled:bg-panel-2 disabled:text-muted disabled:shadow-none"
        >
          {busy ? <I icon={CircleNotchIcon} size={20} weight="bold" motion="spin" /> : cooldown > 0 ? <I icon={ClockCountdownIcon} size={20} /> : <I icon={PlayIcon} size={20} weight="fill" />}
          {label}
          {!busy && !capped && cooldown <= 0 && (
            <span className="num inline-flex items-center gap-1 rounded-full bg-black/20 px-2 py-0.5">
              +{perAd} <TicketIcon className="size-4" />
            </span>
          )}
        </button>
        {!adsReady && status !== 'booting' && <p className="t-label text-muted">Реклама скоро заработает.</p>}
        {note && (
          <p className="t-label text-fg" role="status">
            {note}
          </p>
        )}
      </Block>

      <Rewards />

      <PartnerTasks />

    </Screen>
  );
}
