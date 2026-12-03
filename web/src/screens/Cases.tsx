// Cases tab: the house's cases and players' cases as banners with their best
// gifts spilling over the corner, a live strip of what people just dropped,
// and a way to build your own.

import { useCallback, useEffect, useState } from 'react';
import type { CaseCard, CaseDrop, CaseItemView, CasesResponse } from '@lootgifts/shared/api';
import { fmtChance } from '@lootgifts/shared/cases';
import { formatTickets } from '@lootgifts/shared/pricing';
import { api } from '../api';
import { rarity, themeOf, topPrize } from '../caseStyle';
import { setState, useStore } from '../store';
import { Screen, TicketIcon } from '../ui';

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

/** Gifts spilling over the banner's right edge: the best one big, two more behind it. */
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
        <img
          key={g.collectionId}
          src={g.image!}
          alt=""
          loading="lazy"
          className="absolute object-contain opacity-80 drop-shadow-[0_8px_14px_#000a]"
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
        <img
          src={main.image!}
          alt=""
          loading="lazy"
          className="float absolute object-contain drop-shadow-[0_14px_22px_#000c]"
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
      <div className="relative z-[1] flex h-full max-w-[60%] flex-col justify-between p-4">
        <div className="min-w-0">
          <div className="font-mono text-[10px] font-bold uppercase tracking-[0.14em]" style={{ color: theme.accent }}>
            {c.author ? `Кейс · ${c.author.name}` : 'Кейс Loot Gifts'}
          </div>
          <div className={`font-display mt-1 truncate font-bold leading-tight ${compact ? 'text-[18px]' : 'text-[22px]'}`}>{c.name}</div>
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
            <span className="whitespace-nowrap rounded-full bg-black/40 px-3 py-1.5 text-[12px] font-bold text-muted">Нет в наличии</span>
          )}
          <span className="num truncate text-[11px] font-bold text-fg/60">
            до {formatTickets(top.value)} · {fmtChance(top.chance)}
          </span>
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
    <section className="flex flex-col gap-2">
      <div className="flex items-center gap-2 px-1">
        <span className="relative flex size-2">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-hot opacity-75" />
          <span className="relative inline-flex size-2 rounded-full bg-hot" />
        </span>
        <span className="eyebrow">Живые дропы</span>
      </div>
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
                <span className="block truncate text-[10.5px] text-fg/55">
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

function Section({ title, cases, compact, empty }: { title: string; cases: CaseCard[]; compact?: boolean; empty?: string }) {
  if (!cases.length && !empty) return null;
  return (
    <section className="flex flex-col gap-3">
      <div className="eyebrow px-1">{title}</div>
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
  const load = useCallback(() => {
    api
      .cases()
      .then(setData)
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
          <Section title="Кейсы Loot Gifts" cases={data.ours} />
          <button
            type="button"
            onClick={() => setState({ builder: true })}
            disabled={status !== 'ready'}
            className="press shine relative flex items-center gap-3 overflow-hidden rounded-[22px] border border-dashed border-ticket/60 bg-[radial-gradient(120%_160%_at_0%_0%,#4a3307,#1c1727_65%)] p-4 text-left disabled:opacity-50"
          >
            <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-ticket text-[26px] font-extrabold text-ticket-ink shadow-[0_6px_18px_-6px_#ffc547]">
              +
            </span>
            <span>
              <span className="font-display block text-[16px] font-bold">Собрать свой кейс</span>
              <span className="block text-[12.5px] text-fg/65">Подарки с Portals и билеты. С каждого открытия — 3% вам.</span>
            </span>
          </button>
          <Section title="Популярные у игроков" cases={data.popular} compact empty="Пока никто не собрал кейс — станьте первым." />
          <Section title="Мои кейсы" cases={data.mine} compact />
        </>
      )}
      <p className="text-[12px] leading-relaxed text-muted">
        Цена кейса — стоимость призов по текущим ценам Portals с учётом шансов. Подарки дорожают — кейс дорожает, и наоборот.
      </p>
    </Screen>
  );
}
