// Earn tab: the daily streak and the friends program. The numbers and why
// they are safe live in shared/src/rewards.ts.

import { useCallback, useEffect, useState } from 'react';
import { formatTickets } from '@lootgifts/shared/pricing';
import {
  DAILY_REWARDS,
  REF_ACTIVATE_ADS,
  REF_FRIEND_BONUS,
  REF_INVITER_BONUS,
  REF_TIERS,
  type DailyStatus,
  type RefStatus,
  type RewardsResponse,
} from '@lootgifts/shared/rewards';
import { api, ApiError } from '../api';
import { credit } from '../Topup';
import { useStore } from '../store';
import { haptic, tg } from '../tg';
import { TicketIcon } from '../ui';

const WEEK = DAILY_REWARDS.reduce((a, b) => a + b, 0);
const pct = (bps: number) => `${bps / 100}%`;

function clock(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** Seconds left of a server countdown, ticking locally. */
function useCountdown(sec: number | undefined, onZero: () => void) {
  const [left, setLeft] = useState(sec ?? 0);
  useEffect(() => {
    if (sec === undefined) return;
    const end = Date.now() + sec * 1000;
    setLeft(sec);
    const t = window.setInterval(() => {
      const l = (end - Date.now()) / 1000;
      setLeft(l);
      if (l <= 0) {
        clearInterval(t);
        onZero();
      }
    }, 1000);
    return () => clearInterval(t);
  }, [sec, onZero]);
  return left;
}

// --- Daily streak -------------------------------------------------------------

function Streak({ daily, onClaimed, reload }: { daily: DailyStatus; onClaimed: (d: DailyStatus) => void; reload: () => void }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [burst, setBurst] = useState<number | null>(null);
  const left = useCountdown(daily.resetsIn, reload);

  // Which tile of the week is "now": the one the next claim pays for, or, once
  // today's is taken, the one just claimed (so day 7 shows a full week).
  const last = daily.claimedToday ? daily.day - 1 : daily.day;
  const pos = (Math.max(1, last) - 1) % 7;
  const done = (i: number) => i < pos || (daily.claimedToday && i === pos);
  // Days claimed in a row so far (the next claim is day `day`).
  const streak = daily.day - 1;

  const locked = !daily.claimedToday && !daily.unlocked;

  async function claim() {
    if (locked) {
      // The ad card sits at the top of this tab.
      haptic.select();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (busy || daily.claimedToday) return;
    setBusy(true);
    setNote(null);
    try {
      const r = await api.dailyClaim();
      haptic.success();
      credit(r.balance);
      setBurst(r.reward);
      setTimeout(() => setBurst(null), 1600);
      onClaimed(r.daily);
    } catch (e) {
      haptic.error();
      setNote(e instanceof ApiError ? e.message : 'Не получилось. Попробуйте ещё раз.');
      reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="relative flex flex-col gap-4 overflow-hidden rounded-card border border-ticket/25 p-4"
      style={{ background: 'radial-gradient(120% 140% at 100% 0%, #4a3307 0%, #1c1727 58%)' }}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="eyebrow !text-ticket/80">Ежедневный бонус</div>
          <h2 className="mt-1 text-lg font-bold">
            {streak > 0 ? (
              <>
                Серия: <span className="num">{streak}</span> {plural(streak, 'день', 'дня', 'дней')}
              </>
            ) : (
              'Начните серию'
            )}
          </h2>
        </div>
        <span className="num rounded-full bg-black/30 px-2.5 py-1 text-[11px] font-bold text-fg/70">
          {formatTickets(WEEK)} за неделю
        </span>
      </div>

      <ol className="grid grid-cols-7 gap-1.5">
        {DAILY_REWARDS.map((r, i) => {
          const isDone = done(i);
          const isNow = !daily.claimedToday && i === pos;
          const isNext = daily.claimedToday && i === (pos + 1) % 7 && pos < 6;
          const big = i === 6;
          return (
            <li
              key={i}
              className={`relative flex flex-col items-center gap-1 rounded-xl border py-2 ${
                isNow
                  ? 'glow border-ticket bg-ticket text-ticket-ink'
                  : isDone
                    ? 'border-ticket/30 bg-ticket/15 text-ticket'
                    : isNext
                      ? 'border-dashed border-ticket/50 bg-black/25 text-fg'
                      : 'border-line bg-black/25 text-muted'
              }`}
              aria-label={`День ${i + 1}: ${r} билетов${isDone ? ', получено' : ''}`}
            >
              <span className={`num text-[10px] font-extrabold ${isNow ? 'text-ticket-ink/70' : 'opacity-60'}`}>{i + 1}</span>
              {isDone ? (
                <svg viewBox="0 0 20 20" className="size-5" aria-hidden="true">
                  <path d="M4.5 10.5l3.5 3.5 7.5-8" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              ) : (
                <TicketIcon className={big ? 'size-6' : 'size-5'} />
              )}
              <span className={`num font-extrabold ${big ? 'text-[15px]' : 'text-[13px]'}`}>{r}</span>
            </li>
          );
        })}
      </ol>

      <button
        type="button"
        onClick={claim}
        disabled={busy || daily.claimedToday}
        className={`press font-display relative flex h-13 items-center justify-center gap-2 rounded-2xl text-[15px] font-bold disabled:bg-panel-2 disabled:text-muted disabled:shadow-none ${
          locked ? 'border border-dashed border-ticket/60 bg-black/30 text-ticket' : 'bg-ticket text-ticket-ink shadow-[0_8px_22px_-10px_#ffc547]'
        }`}
      >
        {locked ? (
          <>
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
              <rect x="5" y="11" width="14" height="9" rx="2" />
              <path d="M8 11V8a4 4 0 0 1 8 0v3" />
            </svg>
            Посмотрите 1 ролик — и +{daily.next} ваши
          </>
        ) : daily.claimedToday ? (
          <>
            Следующий через <span className="num">{clock(left)}</span>
          </>
        ) : busy ? (
          'Начисляем…'
        ) : (
          <>
            Забрать
            <span className="num inline-flex items-center gap-1 rounded-full bg-black/15 px-2 py-0.5 text-sm">
              +{daily.next} <TicketIcon className="size-4" />
            </span>
          </>
        )}
        {burst !== null && (
          <span className="pop num pointer-events-none absolute -top-3 right-4 rounded-full bg-win px-2.5 py-0.5 text-[13px] font-extrabold text-ink">
            +{burst}
          </span>
        )}
      </button>
      <p className="-mt-1 text-[12px] leading-relaxed text-fg/55">
        {daily.claimedToday
          ? `Завтра — +${daily.next}. Пропустите день — серия начнётся заново.`
          : `Заходите каждый день и смотрите хотя бы один ролик: награда растёт до ${DAILY_REWARDS[DAILY_REWARDS.length - 1]} на седьмой день. Пропуск — серия с начала.`}
      </p>
      {note && (
        <p className="text-[13px] text-fg" role="status">
          {note}
        </p>
      )}
    </section>
  );
}

function plural(n: number, one: string, few: string, many: string) {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

// --- Friends ------------------------------------------------------------------

function TierLadder({ active, bps }: { active: number; bps: number }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-4 gap-1.5">
        {REF_TIERS.map((t, i) => {
          const on = t.bps === bps;
          const reached = active >= t.min;
          const nextMin = REF_TIERS[i + 1]?.min;
          // Fill of this step: how far the player is from its threshold to the next one.
          const fill = nextMin === undefined ? (reached ? 1 : 0) : reached ? Math.min(1, (active - t.min) / (nextMin - t.min)) : 0;
          return (
            <div
              key={t.min}
              className={`relative overflow-hidden rounded-xl border px-2 py-2 text-center ${
                on ? 'border-hot bg-hot/15' : reached ? 'border-hot/30 bg-hot/5' : 'border-line bg-black/20'
              }`}
            >
              <div className={`num font-display text-[17px] font-extrabold ${on ? 'text-hot' : reached ? 'text-fg' : 'text-muted'}`}>{pct(t.bps)}</div>
              <div className="num text-[10px] font-bold text-fg/50">{t.min === 0 ? 'старт' : `от ${t.min}`}</div>
              <div className="absolute inset-x-0 bottom-0 h-[3px] bg-line/60">
                <div className="h-full bg-hot transition-[width] duration-700" style={{ width: `${fill * 100}%` }} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Friends({ st: r, onChange }: { st: RefStatus; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const shareText = `Смотри рекламу, играй и забирай настоящие подарки Telegram. По моей ссылке — +${REF_FRIEND_BONUS} билетов в подарок 🎁`;

  function share() {
    const url = `https://t.me/share/url?url=${encodeURIComponent(r.link)}&text=${encodeURIComponent(shareText)}`;
    if (tg) tg.openTelegramLink(url);
    else window.open(url, '_blank');
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(r.link);
      haptic.select();
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setNote(r.link);
    }
  }

  async function claim() {
    if (busy || r.pending < 1) return;
    setBusy(true);
    setNote(null);
    try {
      const x = await api.refClaim();
      haptic.success();
      credit(x.balance);
      onChange();
    } catch (e) {
      haptic.error();
      setNote(e instanceof ApiError ? e.message : 'Не получилось. Попробуйте ещё раз.');
    } finally {
      setBusy(false);
    }
  }

  const toNext = r.next ? r.next.min - r.active : 0;
  const friends = showAll ? r.friends : r.friends.slice(0, 5);

  return (
    <section
      className="relative flex flex-col gap-4 overflow-hidden rounded-card border border-hot/25 p-4"
      style={{ background: 'radial-gradient(120% 140% at 100% 0%, #4a1630 0%, #1c1727 58%)' }}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="eyebrow !text-hot/80">Друзья</div>
          <h2 className="mt-1 text-lg font-bold">
            <span className="num text-hot">{pct(r.bps)}</span> с каждого их ролика
          </h2>
        </div>
        <span className="num rounded-full bg-black/30 px-2.5 py-1 text-[11px] font-bold text-fg/70">навсегда</span>
      </div>

      {/* How it works, in three beats. */}
      <ol className="grid grid-cols-3 gap-1.5 text-center">
        {[
          ['Друг заходит', 'по вашей ссылке'],
          [`+${REF_INVITER_BONUS} и +${REF_FRIEND_BONUS}`, `вам и другу после ${REF_ACTIVATE_ADS} роликов`],
          [`${pct(r.bps)} вам`, 'с его роликов и заданий'],
        ].map(([a, b], i) => (
          <li key={i} className="flex flex-col items-center gap-1 rounded-xl bg-black/25 px-1.5 py-2.5">
            <span className="num flex size-5 items-center justify-center rounded-full bg-hot text-[11px] font-extrabold text-white">{i + 1}</span>
            <span className="text-[12px] font-bold leading-tight">{a}</span>
            <span className="text-[10.5px] leading-tight text-fg/50">{b}</span>
          </li>
        ))}
      </ol>

      <div className="flex gap-2">
        <button
          type="button"
          onClick={share}
          className="press font-display flex h-13 flex-1 items-center justify-center gap-2 rounded-2xl bg-hot text-[15px] font-bold text-white shadow-[0_8px_22px_-10px_#ff5c7a]"
        >
          Пригласить друга
        </button>
        <button
          type="button"
          onClick={copy}
          aria-label="Скопировать ссылку"
          className="press flex h-13 w-14 items-center justify-center rounded-2xl border border-line bg-black/30 text-fg"
        >
          {copied ? (
            <svg viewBox="0 0 20 20" className="size-5 text-win" aria-hidden="true">
              <path d="M4.5 10.5l3.5 3.5 7.5-8" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <rect x="8" y="8" width="12" height="12" rx="2.5" />
              <path d="M16 8V6.5A2.5 2.5 0 0 0 13.5 4h-7A2.5 2.5 0 0 0 4 6.5v7A2.5 2.5 0 0 0 6.5 16H8" />
            </svg>
          )}
        </button>
      </div>

      <div className="grid grid-cols-3 gap-1.5">
        {(
          [
            ['Пришли', r.invited],
            ['Активные', r.active],
            ['Принесли', r.earned],
          ] as const
        ).map(([k, v], i) => (
          <div key={k} className="rounded-xl bg-black/25 px-2 py-2 text-center">
            <div className="num font-display flex items-center justify-center gap-1 text-[18px] font-extrabold">
              {i === 2 && <TicketIcon className="size-4 text-ticket" />}
              {formatTickets(v)}
            </div>
            <div className="text-[10.5px] font-bold uppercase tracking-wide text-fg/45">{k}</div>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-2">
          <span className="eyebrow">Ваша доля растёт</span>
          <span className="text-[12px] font-bold text-fg/65">
            {r.next ? (
              <>
                ещё <span className="num text-hot">{toNext}</span> {plural(toNext, 'активный', 'активных', 'активных')} — {pct(r.next.bps)}
              </>
            ) : (
              'максимальная доля'
            )}
          </span>
        </div>
        <TierLadder active={r.active} bps={r.bps} />
      </div>

      <div className="flex items-center gap-3 rounded-2xl border border-ticket/25 bg-black/30 p-3">
        <div className="min-w-0 flex-1">
          <div className="eyebrow">Накопилось</div>
          <div className="num font-display mt-0.5 flex items-center gap-1.5 text-[22px] font-extrabold text-ticket">
            <TicketIcon className="size-5" />
            {formatTickets(r.pending)}
          </div>
        </div>
        <button
          type="button"
          onClick={claim}
          disabled={busy || r.pending < 1}
          className="press rounded-xl bg-ticket px-4 py-2.5 text-[14px] font-bold text-ticket-ink disabled:bg-panel-2 disabled:text-muted"
        >
          {busy ? '…' : 'Забрать'}
        </button>
      </div>

      {r.friends.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <div className="eyebrow">Ваши друзья</div>
          {friends.map((f, i) => (
            <div key={i} className="flex items-center gap-3 rounded-xl bg-black/20 px-3 py-2">
              <span
                className={`flex size-8 shrink-0 items-center justify-center rounded-full text-[13px] font-extrabold ${
                  f.active ? 'bg-hot/20 text-hot' : 'bg-panel-2 text-muted'
                }`}
              >
                {f.name.slice(0, 1).toUpperCase()}
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13.5px] font-bold">{f.name}</div>
                {f.active ? (
                  <div className="text-[11px] text-win">активен</div>
                ) : (
                  <div className="flex items-center gap-2">
                    <div className="flex flex-1 gap-0.5" aria-hidden="true">
                      {Array.from({ length: REF_ACTIVATE_ADS }, (_, j) => (
                        <span key={j} className={`h-1 flex-1 rounded-full ${j < f.ads ? 'bg-hot' : 'bg-line'}`} />
                      ))}
                    </div>
                    <span className="num shrink-0 text-[11px] text-fg/50">
                      {Math.min(f.ads, REF_ACTIVATE_ADS)}/{REF_ACTIVATE_ADS} роликов
                    </span>
                  </div>
                )}
              </div>
              <span className="num inline-flex shrink-0 items-center gap-1 text-[13px] font-bold text-ticket">
                +{formatTickets(f.earned)} <TicketIcon className="size-3.5" />
              </span>
            </div>
          ))}
          {r.friends.length > 5 && !showAll && (
            <button type="button" onClick={() => setShowAll(true)} className="py-1 text-[12.5px] font-bold text-fg/60">
              Показать всех
            </button>
          )}
        </div>
      )}

      <p className="text-[11.5px] leading-relaxed text-fg/45">
        Друг становится активным после {REF_ACTIVATE_ADS} просмотренных роликов. Доля начисляется с билетов за его рекламу и задания —
        его собственные билеты не уменьшаются. Доля растёт с числом активных друзей: {REF_TIERS.map((t) => `${t.min}+ — ${pct(t.bps)}`).join(', ')}.
      </p>
      {note && (
        <p className="break-all text-[13px] text-fg" role="status">
          {note}
        </p>
      )}
    </section>
  );
}

// --- Both ---------------------------------------------------------------------

export function Rewards() {
  const status = useStore((s) => s.status);
  const tab = useStore((s) => s.tab);
  const adsToday = useStore((s) => s.adsToday);
  const tasksToday = useStore((s) => s.tasksToday);
  const [data, setData] = useState<RewardsResponse | null>(null);

  const load = useCallback(() => {
    api
      .rewards()
      .then(setData)
      .catch(() => {});
  }, []);

  // On the tab, after each own ad or task (activation pays the friend bonus),
  // and every 30 s while in front for friends' shares.
  useEffect(() => {
    if (status !== 'ready' || tab !== 'earn') return;
    load();
    const t = window.setInterval(() => !document.hidden && load(), 30_000);
    return () => clearInterval(t);
  }, [status, tab, adsToday, tasksToday, load]);

  if (status !== 'ready') return null;
  if (!data)
    return (
      <div className="flex flex-col gap-5" aria-hidden="true">
        <div className="h-[260px] animate-pulse rounded-card bg-panel" />
        <div className="h-[420px] animate-pulse rounded-card bg-panel" />
      </div>
    );
  return (
    <>
      <Streak daily={data.daily} onClaimed={(daily) => setData((d) => d && { ...d, daily })} reload={load} />
      <Friends st={data.ref} onChange={load} />
    </>
  );
}
