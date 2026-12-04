// Cases tab: the house's cases and players' cases as banners with their best
// gifts spilling over the corner, a live strip of what people just dropped,
// and a way to build your own.

import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import type { CaseCard, CaseDrop, CaseItemView, CasesResponse } from '@lootgifts/shared/api';
import { fmtChance } from '@lootgifts/shared/cases';
import { FREE_CASE_ID, type FreeCaseResponse } from '@lootgifts/shared/freecase';
import { formatTickets } from '@lootgifts/shared/pricing';
import { api } from '../api';
import { caseTitleClass, rarity, themeOf, topPrize } from '../caseStyle';
import { setState, useStore } from '../store';
import { GiftAnimation, giftNum } from '../GiftAnimation';
import { clock, useCountdown } from './Rewards';
import { CaretRightIcon, ClockCountdownIcon, CubeIcon, I, MonitorPlayIcon, PlusIcon, TrendUpIcon, UserIcon } from '../icons';
import { InfoButton, Screen, TicketIcon } from '../ui';

/** A prize picture: the gift, or a ticket for ticket prizes. */
export function PrizeImage({ it, className = 'size-12' }: { it: CaseItemView; className?: string }) {
  return it.kind === 'gift' && it.image ? (
    <img src={it.image} alt="" loading="lazy" className={`${className} object-contain`} />
  ) : (
    <span className={`${className} flex items-center justify-center text-ticket`}>
      <TicketIcon className="size-[70%]" />
    </span>
  );
}

/** The case's gifts, most valuable first. */
function giftsOf(c: CaseCard) {
  return c.items.filter((i) => i.kind === 'gift' && i.image).sort((a, b) => b.value - a.value);
}

/** Four little corner brackets, as on the old room cards. */
function Corners({ color }: { color: string }) {
  const b = { borderColor: color };
  return (
    <span aria-hidden="true" className="pointer-events-none absolute inset-2.5 z-[2]">
      <span className="absolute left-0 top-0 size-3 rounded-tl-md border-l-2 border-t-2" style={b} />
      <span className="absolute right-0 top-0 size-3 rounded-tr-md border-r-2 border-t-2" style={b} />
      <span className="absolute bottom-0 left-0 size-3 rounded-bl-md border-b-2 border-l-2" style={b} />
      <span className="absolute bottom-0 right-0 size-3 rounded-br-md border-b-2 border-r-2" style={b} />
    </span>
  );
}

/**
 * A gift on a banner: its thumbnail, and its animation over it while the
 * banner is on screen. The animation draws the gift in the middle of its
 * frame, so it is scaled up to the thumbnail's size.
 */
function SpillGift({ g, className, style }: { g: CaseItemView; className: string; style: CSSProperties }) {
  return g.slug ? (
    <div className={`absolute ${className}`} style={style}>
      <GiftAnimation slug={g.slug} num={giftNum(g.slug)} bare poster={g.image!} className="size-full" stageClassName="scale-150" />
    </div>
  ) : (
    <img src={g.image!} alt="" loading="lazy" className={`absolute object-contain ${className}`} style={style} />
  );
}

/** Gifts spilling over the banner's right edge: the best one big, two more behind it. They move while on screen. */
export function GiftSpill({ c, height }: { c: CaseCard; height: number }) {
  const gifts = giftsOf(c);
  const theme = themeOf(c);
  const [main, ...rest] = gifts;
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-[58%]">
      <div
        className="absolute -right-10 -top-12 rounded-full blur-2xl"
        style={{ width: height * 1.5, height: height * 1.5, background: `radial-gradient(circle, ${theme.accent}66, transparent 65%)` }}
      />
      {rest.slice(0, 2).map((g, i) => (
        <SpillGift
          key={g.collectionId}
          g={g}
          className="opacity-80 drop-shadow-[0_8px_14px_#000a]"
          style={{
            height: height * 0.46,
            width: height * 0.46,
            right: i === 0 ? height * 0.6 : -height * 0.1,
            bottom: i === 0 ? -height * 0.1 : -height * 0.14,
            transform: `rotate(${i === 0 ? -16 : 18}deg)`,
            filter: 'saturate(1.1) brightness(0.85)',
          }}
        />
      ))}
      {main ? (
        <SpillGift
          g={main}
          className="float drop-shadow-[0_14px_22px_#000c]"
          style={{ height: height * 1.02, width: height * 1.02, right: -height * 0.16, top: -height * 0.14, transform: 'rotate(8deg)' }}
        />
      ) : (
        <TicketIcon className="absolute -right-4 -top-2 size-32 rotate-12 text-ticket/80" />
      )}
    </div>
  );
}

function CaseBanner({ c, compact = false }: { c: CaseCard; compact?: boolean }) {
  const theme = themeOf(c);
  const top = topPrize(c);
  const h = compact ? 128 : 156;
  const tiny = [...c.items].sort((a, b) => a.chance - b.chance).slice(0, 5);
  return (
    <button
      type="button"
      onClick={() => setState({ openCase: { id: c.id, name: c.name } })}
      className={`press shine relative w-full overflow-hidden rounded-[22px] border text-left ${c.inStock ? '' : 'grayscale-[0.6]'}`}
      style={{
        height: h,
        background: `radial-gradient(130% 150% at 100% 0%, ${theme.from} 0%, ${theme.to} 62%), #160f22`,
        borderColor: `${theme.accent}40`,
        boxShadow: `0 14px 32px -18px ${theme.accent}aa, inset 0 1px 0 #ffffff14`,
      }}
    >
      <GiftSpill c={c} height={h} />
      <Corners color={`${theme.accent}80`} />
      <div className="relative z-[1] flex h-full w-[56%] flex-col justify-between p-4">
        <div className="min-w-0">
          {c.author && (
            <div className="t-micro inline-flex max-w-full items-center gap-1 truncate" style={{ color: theme.accent }}>
              <I icon={UserIcon} size={14} weight="fill" /> {c.author.name}
            </div>
          )}
          <div className={`font-display mt-1 line-clamp-2 break-words font-bold [text-shadow:0_2px_12px_#0009] ${caseTitleClass(c.name, compact)}`}>
            {c.name}
          </div>
          {!compact && (
            <div className="mt-2 flex -space-x-1.5">
              {tiny.map((it, i) => (
                <span
                  key={i}
                  className="flex size-7 items-center justify-center rounded-full border border-black/30"
                  style={{ background: `radial-gradient(circle at 50% 35%, ${rarity(it).color}55, #120f1a 75%)` }}
                >
                  <PrizeImage it={it} className="size-5" />
                </span>
              ))}
            </div>
          )}
        </div>
        <div className="flex items-center gap-2">
          {c.inStock && c.price > 0 ? (
            <span className="num inline-flex items-center gap-1 rounded-full bg-ticket px-3 py-1.5 text-[13px] font-extrabold text-ticket-ink shadow-[0_4px_14px_-4px_#ffc547]">
              <TicketIcon className="size-4" />
              {formatTickets(c.price)}
            </span>
          ) : (
            <span className="t-micro whitespace-nowrap rounded-full bg-black/40 px-3 py-1.5 text-muted">Нет в наличии</span>
          )}
          <span className="num t-micro inline-flex items-center gap-0.5 whitespace-nowrap text-fg/60" title={`Главный приз, шанс ${fmtChance(top.chance)}`}>
            <I icon={TrendUpIcon} size={14} /> {formatTickets(top.value)}
          </span>
        </div>
      </div>
    </button>
  );
}

/** The free case, first on the tab: what it takes to open it right now. */
function FreeBanner({ f, reload }: { f: FreeCaseResponse; reload: () => void }) {
  const { card: c, status: st } = f;
  const theme = themeOf(c);
  const left = useCountdown(st.resetsIn, reload);
  const adsLeft = Math.max(0, st.adsNeed - st.adsToday);
  const gift = c.items.find((i) => i.kind === 'gift');
  const h = 148;
  return (
    <button
      type="button"
      onClick={() => setState({ openCase: { id: FREE_CASE_ID, name: 'Бесплатный кейс' } })}
      className="press shine relative w-full overflow-hidden rounded-[22px] border text-left"
      style={{
        height: h,
        background: `radial-gradient(130% 150% at 100% 0%, ${theme.from} 0%, ${theme.to} 62%), #160f22`,
        borderColor: `${theme.accent}66`,
        boxShadow: `0 14px 32px -16px ${theme.accent}, inset 0 1px 0 #ffffff14`,
      }}
    >
      <GiftSpill c={c} height={h} />
      <Corners color={`${theme.accent}80`} />
      <div className="relative z-[1] flex h-full w-[60%] flex-col justify-between p-4">
        <div className="min-w-0">
          <div className="t-micro" style={{ color: theme.accent }}>
            Каждый день
          </div>
          <div className="font-display mt-1 text-[18px] font-bold leading-[23px] [text-shadow:0_2px_12px_#0009]">Бесплатный кейс</div>
          <div className="t-micro mt-1 text-fg/65">{gift ? `Билеты и шанс на подарок` : 'Билеты в каждом'}</div>
        </div>
        <div className="flex items-center gap-2">
          {st.canOpen ? (
            <span className="glow num inline-flex items-center gap-1.5 rounded-full bg-ticket px-3 py-1.5 text-[13px] font-extrabold text-ticket-ink">
              Открыть
              {st.keys > 0 && (
                <span className="inline-flex items-center gap-0.5">
                  <I icon={CubeIcon} size={14} weight="fill" />
                  {st.keys + (!st.dailyUsed && adsLeft === 0 ? 1 : 0)}
                </span>
              )}
            </span>
          ) : st.dailyUsed ? (
            <span className="num t-micro inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-black/40 px-3 py-1.5 text-fg/80">
              <I icon={ClockCountdownIcon} size={14} /> {clock(left)}
            </span>
          ) : (
            <span className="num t-micro inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-black/40 px-3 py-1.5 text-ticket">
              <I icon={MonitorPlayIcon} size={14} weight="fill" /> {st.adsToday}/{st.adsNeed} роликов
            </span>
          )}
        </div>
      </div>
    </button>
  );
}

function ago(ts: number) {
  const s = Math.max(0, Math.floor(Date.now() / 1000) - ts);
  return s < 60 ? 'сейчас' : s < 3600 ? `${Math.floor(s / 60)} мин` : `${Math.floor(s / 3600)} ч`;
}

/** What people just pulled out of cases, newest first. */
function LiveDrops({ drops }: { drops: CaseDrop[] }) {
  if (!drops.length) return null;
  return (
    <section aria-label="Последние дропы">
      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
        {drops.map((d) => {
          const r = rarity(d.item);
          return (
            <button
              key={d.id}
              type="button"
              onClick={() => setState({ openCase: { id: d.caseId, name: d.caseName } })}
              className="press drop-in flex w-[150px] shrink-0 items-center gap-2 rounded-2xl border p-1.5 pr-2.5 text-left"
              style={{ borderColor: `${r.color}55`, background: `linear-gradient(135deg, ${r.deep}aa, #1c1727 70%)` }}
            >
              <span
                className="flex size-11 shrink-0 items-center justify-center rounded-xl"
                style={{ background: `radial-gradient(circle at 50% 35%, ${r.color}66, transparent 70%)` }}
              >
                <PrizeImage it={d.item} className="size-9" />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-[12px] font-bold">{d.item.kind === 'gift' ? d.item.name : `${formatTickets(d.item.value)} билетов`}</span>
                <span className="block truncate text-[12px] text-fg/55">
                  {d.player} · {ago(d.ts)}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function Section({ title, cases, compact, empty, info }: { title: string; cases: CaseCard[]; compact?: boolean; empty?: string; info?: ReactNode }) {
  if (!cases.length && !empty) return null;
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between px-1">
        <span className="eyebrow">{title}</span>
        {info && <InfoButton title="Как считается цена">{info}</InfoButton>}
      </div>
      {cases.length ? (
        cases.map((c) => <CaseBanner key={c.id} c={c} compact={compact} />)
      ) : (
        <p className="rounded-card bg-panel/60 p-4 text-sm text-muted">{empty}</p>
      )}
    </section>
  );
}

export function Cases() {
  const status = useStore((s) => s.status);
  const tab = useStore((s) => s.tab);
  const page = useStore((s) => s.openCase !== null || s.builder);
  const [data, setData] = useState<CasesResponse | null>(null);
  const [free, setFree] = useState<FreeCaseResponse | null>(null);
  const load = useCallback(() => {
    api
      .cases()
      .then(setData)
      .catch(() => {});
    api
      .free()
      .then(setFree)
      .catch(() => {});
  }, []);

  // Refresh when coming back from a case or the builder (prices and opens move),
  // and every 15 s while the tab is in front, for the live drops.
  useEffect(() => {
    if (status !== 'ready' || page || tab !== 'cases') return;
    load();
    const t = window.setInterval(() => !document.hidden && load(), 15_000);
    return () => clearInterval(t);
  }, [status, page, tab, load]);

  return (
    <Screen>
      {data && <LiveDrops drops={data.drops} />}

      {!data && (
        <div className="flex flex-col gap-3" aria-hidden="true">
          {Array.from({ length: 3 }, (_, i) => (
            <div key={i} className="h-[156px] animate-pulse rounded-[22px] bg-panel" />
          ))}
        </div>
      )}
      {data && (
        <>
          {free && <FreeBanner f={free} reload={load} />}
          <Section
            title="Кейсы Loot Gifts"
            cases={data.ours}
            info={
              <>
                <p>Цена кейса — стоимость призов по текущим ценам Portals с учётом шансов.</p>
                <p>Подарки дорожают — кейс дорожает, и наоборот. Рядом с ценой — главный приз.</p>
              </>
            }
          />
          <button
            type="button"
            onClick={() => setState({ builder: true })}
            disabled={status !== 'ready'}
            className="press shine relative flex items-center gap-3 overflow-hidden rounded-[22px] border border-dashed border-ticket/60 bg-[radial-gradient(120%_160%_at_0%_0%,#4a3307,#1c1727_65%)] p-4 text-left disabled:opacity-50"
          >
            <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-ticket text-ticket-ink shadow-[0_6px_18px_-6px_#ffc547]">
              <I icon={PlusIcon} size={26} weight="bold" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="t-title block">Свой кейс</span>
              <span className="t-label block text-fg/65">3% вам с каждого открытия</span>
            </span>
            <I icon={CaretRightIcon} size={20} className="text-fg/50" />
          </button>
          <Section title="Популярные у игроков" cases={data.popular} compact empty="Пока никто не собрал кейс — станьте первым." />
          <Section title="Мои кейсы" cases={data.mine} compact />
        </>
      )}
    </Screen>
  );
}
