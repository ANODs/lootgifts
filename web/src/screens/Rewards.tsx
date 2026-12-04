// Earn tab: the daily streak and the friends program. The numbers and why
// they are safe live in shared/src/rewards.ts.

import { useCallback, useEffect, useState } from 'react';
import { formatTickets } from '@lootgifts/shared/pricing';
import {
  DAILY_REWARDS,
  REF_ACTIVATE_ADS,
  REF_TIERS,
  type DailyStatus,
  type RefStatus,
  type RewardsResponse,
} from '@lootgifts/shared/rewards';
import { FREE_CASE_ID, FREE_REF_FRIEND_OPENS, FREE_REF_INVITER_OPENS, type FreeCaseStatus } from '@lootgifts/shared/freecase';
import { api, ApiError } from '../api';
import { credit } from '../Topup';
import { setState, useStore } from '../store';
import { haptic, tg } from '../tg';
import {
  CalendarCheckIcon,
  CaretRightIcon,
  CheckCircleIcon,
  CheckIcon,
  CircleNotchIcon,
  ClockCountdownIcon,
  CopyIcon,
  CrownIcon,
  CubeIcon,
  HandCoinsIcon,
  I,
  IconBadge,
  LockSimpleIcon,
  ShareFatIcon,
  UsersThreeIcon,
} from '../icons';
import { Block, BlockHeader, InfoButton, Stat, TicketIcon } from '../ui';

const WEEK = DAILY_REWARDS.reduce((a, b) => a + b, 0);
const pct = (bps: number) => `${bps / 100}%`;

export function clock(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** Seconds left of a server countdown, ticking locally. */
export function useCountdown(sec: number | undefined, onZero: () => void) {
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
    <Block glow="#4a3307">
      <BlockHeader
        icon={CalendarCheckIcon}
        tone="ticket"
        motion={!daily.claimedToday && !locked ? 'wiggle' : undefined}
        title="Бонус дня"
        sub={
          streak > 0 ? (
            <>
              Серия <span className="num">{streak}</span> {plural(streak, 'день', 'дня', 'дней')}
            </>
          ) : (
            'Начните серию'
          )
        }
        right={
          <InfoButton title="Бонус дня">
            <p>
              Посмотрите хотя бы один ролик и заберите бонус. Каждый день подряд — больше: {DAILY_REWARDS.join(', ')}, всего{' '}
              {formatTickets(WEEK)} за неделю.
            </p>
            <p>Пропустили день — серия начинается заново. День считается по UTC.</p>
          </InfoButton>
        }
      />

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
              <span className={`num text-[12px] font-extrabold ${isNow ? 'text-ticket-ink/70' : 'opacity-60'}`}>{i + 1}</span>
              {isDone ? (
                <I icon={CheckIcon} size={20} weight="bold" />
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
        className={`press t-body relative flex h-13 items-center justify-center gap-2 rounded-2xl font-bold disabled:bg-panel-2 disabled:text-muted disabled:shadow-none ${
          locked ? 'border border-dashed border-ticket/60 bg-black/30 text-ticket' : 'bg-ticket text-ticket-ink shadow-[0_8px_22px_-10px_#ffc547]'
        }`}
      >
        {locked ? (
          <>
            <I icon={LockSimpleIcon} size={18} />
            Сначала 1 ролик
          </>
        ) : daily.claimedToday ? (
          <>
            <I icon={ClockCountdownIcon} size={18} />
            <span className="num">{clock(left)}</span>
          </>
        ) : busy ? (
          <I icon={CircleNotchIcon} size={20} weight="bold" motion="spin" />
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
      {note && (
        <p className="t-label text-fg" role="status">
          {note}
        </p>
      )}
    </Block>
  );
}

function plural(n: number, one: string, few: string, many: string) {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

// --- Free case ----------------------------------------------------------------

/** The free case from the Earn tab: how far today's opening is, and the way to it. */
function FreeCaseRow({ st }: { st: FreeCaseStatus }) {
  const adsLeft = Math.max(0, st.adsNeed - st.adsToday);
  const opens = st.keys + (!st.dailyUsed && adsLeft === 0 ? 1 : 0);
  return (
    <button
      type="button"
      onClick={() => setState({ tab: 'cases', openCase: { id: FREE_CASE_ID, name: 'Бесплатный кейс' } })}
      className="press flex items-center gap-3 rounded-card border border-ticket/30 bg-[radial-gradient(120%_160%_at_0%_0%,#4a3307,#1c1727_65%)] p-4 text-left"
    >
      <IconBadge icon={CubeIcon} tone="ticket" motion={st.canOpen ? 'wiggle' : undefined} />
      <span className="min-w-0 flex-1">
        <span className="t-title block">Бесплатный кейс</span>
        <span className="t-label block text-fg/65">
          {st.canOpen ? (
            'Билеты и шанс на подарок'
          ) : st.dailyUsed ? (
            'Сегодня открыт — завтра снова'
          ) : (
            <>
              Ещё <span className="num">{adsLeft}</span> {plural(adsLeft, 'ролик', 'ролика', 'роликов')} сегодня
            </>
          )}
        </span>
      </span>
      {st.canOpen ? (
        <span className="num t-label inline-flex items-center gap-1 rounded-full bg-ticket px-3 py-1.5 font-bold text-ticket-ink">
          Открыть{opens > 1 ? ` ×${opens}` : ''}
        </span>
      ) : (
        <I icon={CaretRightIcon} size={20} className="text-fg/50" />
      )}
    </button>
  );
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
              <div className={`num text-[18px] font-extrabold leading-6 ${on ? 'text-hot' : reached ? 'text-fg' : 'text-muted'}`}>{pct(t.bps)}</div>
              <div className="num t-micro text-muted">{t.min === 0 ? 'старт' : `${t.min}+`}</div>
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

  const shareText = `Смотри рекламу, играй и забирай настоящие подарки Telegram. По моей ссылке — бесплатный кейс: билеты в каждом и шанс на подарок.`;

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
    <Block glow="#4a1630">
      <BlockHeader
        icon={UsersThreeIcon}
        tone="hot"
        title="Друзья"
        sub={
          <>
            <span className="num font-bold text-hot">{pct(r.bps)}</span> с их роликов, навсегда
          </>
        }
        right={
          <InfoButton title="Друзья">
            <p>
              <b>1.</b> Друг заходит по вашей ссылке.
            </p>
            <p>
              <b>2.</b> Посмотрел {REF_ACTIVATE_ADS} роликов — вам {FREE_REF_INVITER_OPENS} бесплатных кейса, ему {FREE_REF_FRIEND_OPENS}. В кейсе билеты и шанс на подарок.
            </p>
            <p>
              <b>3.</b> Дальше вам {pct(r.bps)} от билетов, которые он получает за рекламу и задания. Его билеты не уменьшаются.
            </p>
            <p className="text-muted">Доля растёт с числом активных друзей: {REF_TIERS.map((t) => `${t.min}+ — ${pct(t.bps)}`).join(', ')}.</p>
          </InfoButton>
        }
      />

      <div className="flex gap-2">
        <button
          type="button"
          onClick={share}
          className="press t-body flex h-13 flex-1 items-center justify-center gap-2 rounded-2xl bg-hot font-bold text-white shadow-[0_10px_24px_-12px_#ff5c7a]"
        >
          <I icon={ShareFatIcon} size={20} weight="fill" />
          Пригласить
          <span className="num inline-flex items-center gap-1 rounded-full bg-black/20 px-2 py-0.5">
            +{FREE_REF_INVITER_OPENS} <I icon={CubeIcon} size={16} weight="fill" />
          </span>
        </button>
        <button
          type="button"
          onClick={copy}
          aria-label="Скопировать ссылку"
          className="press flex h-13 w-14 items-center justify-center rounded-2xl border border-line bg-black/30 text-fg"
        >
          {copied ? (
            <I key="ok" icon={CheckIcon} size={22} weight="bold" motion="pop" className="text-win" />
          ) : (
            <I key="copy" icon={CopyIcon} size={22} motion="tap" />
          )}
        </button>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <Stat value={formatTickets(r.invited)} label="Пришли" />
        <Stat value={formatTickets(r.active)} label="Активные" tone="hot" />
        <Stat
          value={
            <>
              <TicketIcon className="size-4" />
              {formatTickets(r.earned)}
            </>
          }
          label="Принесли"
          tone="ticket"
        />
      </div>

      <div className="flex flex-col gap-2">
        <div className="t-label flex items-center justify-between gap-2 text-muted">
          <span>Ваша доля</span>
          {r.next ? (
            <span className="inline-flex items-center gap-1">
              ещё <span className="num font-bold text-fg">{toNext}</span>
              <I icon={CaretRightIcon} size={14} weight="bold" />
              <span className="num font-bold text-hot">{pct(r.next.bps)}</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-hot">
              <I icon={CrownIcon} size={16} weight="fill" /> максимум
            </span>
          )}
        </div>
        <TierLadder active={r.active} bps={r.bps} />
      </div>

      <div className="flex items-center gap-3 rounded-2xl border border-ticket/25 bg-black/30 p-3">
        <IconBadge icon={HandCoinsIcon} tone="ticket" motion={r.pending >= 1 ? 'wiggle' : undefined} />
        <div className="min-w-0 flex-1">
          <div className="t-micro text-muted">Накопилось</div>
          <div className="num flex items-center gap-1.5 text-[22px] font-extrabold leading-7 text-ticket">{formatTickets(r.pending)}</div>
        </div>
        <button
          type="button"
          onClick={claim}
          disabled={busy || r.pending < 1}
          className="press t-label rounded-xl bg-ticket px-4 py-2.5 font-bold text-ticket-ink disabled:bg-panel-2 disabled:text-muted"
        >
          {busy ? <I icon={CircleNotchIcon} size={18} weight="bold" motion="spin" /> : 'Забрать'}
        </button>
      </div>

      {r.friends.length > 0 && (
        <div className="flex flex-col gap-1.5">
          {friends.map((f, i) => (
            <div key={i} className="flex items-center gap-3 rounded-xl bg-black/20 px-3 py-2">
              <span
                className={`flex size-8 shrink-0 items-center justify-center rounded-full text-[14px] font-extrabold ${
                  f.active ? 'bg-hot/20 text-hot' : 'bg-panel-2 text-muted'
                }`}
              >
                {f.name.slice(0, 1).toUpperCase()}
              </span>
              <div className="min-w-0 flex-1">
                <div className="t-label truncate font-bold text-fg">{f.name}</div>
                {f.active ? (
                  <div className="t-micro inline-flex items-center gap-1 text-win">
                    <I icon={CheckCircleIcon} size={14} weight="fill" /> активен
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <div className="flex flex-1 gap-0.5" aria-hidden="true">
                      {Array.from({ length: REF_ACTIVATE_ADS }, (_, j) => (
                        <span key={j} className={`h-1 flex-1 rounded-full ${j < f.ads ? 'bg-hot' : 'bg-line'}`} />
                      ))}
                    </div>
                    <span className="num t-micro shrink-0 text-muted">
                      {Math.min(f.ads, REF_ACTIVATE_ADS)}/{REF_ACTIVATE_ADS}
                    </span>
                  </div>
                )}
              </div>
              <span className="num inline-flex shrink-0 items-center gap-1 text-[14px] font-bold text-ticket">
                +{formatTickets(f.earned)} <TicketIcon className="size-3.5" />
              </span>
            </div>
          ))}
          {r.friends.length > 5 && !showAll && (
            <button type="button" onClick={() => setShowAll(true)} className="t-label py-1 font-bold text-muted">
              Показать всех
            </button>
          )}
        </div>
      )}

      {note && (
        <p className="t-label break-all text-fg" role="status">
          {note}
        </p>
      )}
    </Block>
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
      <FreeCaseRow st={data.free} />
      <Friends st={data.ref} onChange={load} />
    </>
  );
}
