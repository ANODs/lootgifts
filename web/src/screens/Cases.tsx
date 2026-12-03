// Cases tab: the house's cases, players' popular cases, your own, and a way to build one.

import { useCallback, useEffect, useState } from 'react';
import type { CaseCard, CasesResponse } from '@lootgifts/shared/api';
import { api } from '../api';
import { setState, useStore } from '../store';
import { Pill, Screen, Tickets } from '../ui';

/** The prizes of a case, fanned out like cards in a hand. */
export function CaseArt({ c, size = 92 }: { c: CaseCard; size?: number }) {
  const gifts = c.items.filter((i) => i.kind === 'gift' && i.image).sort((a, b) => b.value - a.value).slice(0, 3);
  return (
    <div className="relative mx-auto" style={{ width: size, height: size }} aria-hidden="true">
      <div className="absolute inset-0 rounded-[22px] bg-[radial-gradient(80%_80%_at_50%_30%,#ffc54733,transparent_70%)]" />
      {gifts.map((g, i) => {
        const rot = (i - (gifts.length - 1) / 2) * 16;
        return (
          <img
            key={g.collectionId}
            src={g.image!}
            alt=""
            loading="lazy"
            className="absolute inset-0 m-auto object-contain drop-shadow-[0_6px_10px_#0009]"
            style={{ width: size * 0.72, height: size * 0.72, transform: `rotate(${rot}deg) translateY(${Math.abs(rot) / 3}px)`, zIndex: i === 1 ? 2 : 1 }}
          />
        );
      })}
    </div>
  );
}

function CaseTile({ c }: { c: CaseCard }) {
  return (
    <button
      type="button"
      onClick={() => setState({ openCase: { id: c.id, name: c.name } })}
      className={`press flex flex-col gap-2 rounded-card border border-line bg-panel p-3 text-left ${c.inStock ? '' : 'opacity-60'}`}
    >
      <CaseArt c={c} />
      <div className="min-w-0">
        <div className="truncate font-bold">{c.name}</div>
        <div className="truncate text-[12px] text-muted">{c.author ? `от ${c.author.name}` : 'Loot Gifts'}</div>
      </div>
      <div className="flex items-center justify-between gap-1">
        {c.price > 0 ? <Tickets n={c.price} className="text-[15px]" /> : <span className="text-[13px] text-muted">—</span>}
        {c.inStock ? <span className="num text-[11px] text-muted">{c.opens.toLocaleString('ru-RU')} откр.</span> : <Pill>Нет в наличии</Pill>}
      </div>
    </button>
  );
}

function Section({ title, cases, empty }: { title: string; cases: CaseCard[]; empty?: string }) {
  if (!cases.length && !empty) return null;
  return (
    <section className="flex flex-col gap-2">
      <div className="eyebrow px-1">{title}</div>
      {cases.length ? (
        <div className="grid grid-cols-2 gap-3">
          {cases.map((c) => (
            <CaseTile key={c.id} c={c} />
          ))}
        </div>
      ) : (
        <p className="rounded-card bg-panel/60 p-4 text-sm text-muted">{empty}</p>
      )}
    </section>
  );
}

export function Cases() {
  const status = useStore((s) => s.status);
  const page = useStore((s) => s.openCase !== null || s.builder);
  const [data, setData] = useState<CasesResponse | null>(null);
  const load = useCallback(() => {
    api
      .cases()
      .then(setData)
      .catch(() => {});
  }, []);

  // Refresh when coming back from a case or the builder: prices and opens move.
  useEffect(() => {
    if (status === 'ready' && !page) load();
  }, [status, page, load]);

  return (
    <Screen>
      <button
        type="button"
        onClick={() => setState({ builder: true })}
        disabled={status !== 'ready'}
        className="press flex items-center gap-3 rounded-card border-2 border-dashed border-ticket/50 bg-ticket/5 p-4 text-left disabled:opacity-50"
      >
        <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-ticket text-2xl font-extrabold text-ticket-ink">+</span>
        <span>
          <span className="block font-bold">Собрать свой кейс</span>
          <span className="block text-[12.5px] text-muted">Подарки с Portals и билеты. С каждого открытия вы получаете 3% цены.</span>
        </span>
      </button>

      {!data && (
        <div className="grid grid-cols-2 gap-3" aria-hidden="true">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="h-[200px] animate-pulse rounded-card bg-panel" />
          ))}
        </div>
      )}
      {data && (
        <>
          <Section title="Кейсы Loot Gifts" cases={data.ours} />
          <Section title="Популярные у игроков" cases={data.popular} empty="Пока никто не собрал кейс — станьте первым." />
          <Section title="Мои кейсы" cases={data.mine} />
        </>
      )}
      <p className="text-[12px] leading-relaxed text-muted">
        Цена кейса не задаётся вручную: это стоимость призов по текущим ценам Portals с учётом шансов. Подарки дорожают —
        кейс дорожает, и наоборот.
      </p>
    </Screen>
  );
}
