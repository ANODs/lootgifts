// Case builder: pick gifts from the market and ticket prizes, set chances, see
// the price the case will sell at today, and publish it.

import { useEffect, useMemo, useState } from 'react';
import type { MarketItem } from '@lootgifts/shared/api';
import {
  authorShare,
  casePrice,
  CASE_MAX_ITEMS,
  CASE_NAME_MAX,
  CASE_RTP_USER_BPS,
  PPM,
  validateCase,
  type CaseItemDef,
} from '@lootgifts/shared/cases';
import { formatTickets } from '@lootgifts/shared/pricing';
import { api, ApiError } from '../api';
import { setState } from '../store';
import { haptic } from '../tg';
import { Sheet, TicketIcon, Tickets } from '../ui';

interface Row {
  key: number;
  kind: 'gift' | 'tickets';
  gift?: MarketItem;
  amount: number;
  /** Chance as the player typed it, in percent. */
  pct: string;
}

const toPpm = (pct: string) => Math.round(Number(pct.replace(',', '.')) * 10_000);

let rowSeq = 0;

export function CaseBuilder() {
  const [market, setMarket] = useState<MarketItem[]>([]);
  const [name, setName] = useState('');
  const [rows, setRows] = useState<Row[]>(() => [
    { key: ++rowSeq, kind: 'tickets', amount: 50, pct: '60' },
    { key: ++rowSeq, kind: 'tickets', amount: 300, pct: '39' },
  ]);
  const [picker, setPicker] = useState(false);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .market()
      .then((m) => setMarket(m.items))
      .catch(() => {});
  }, []);

  const defs: CaseItemDef[] = rows.map((r) =>
    r.kind === 'gift' ? { kind: 'gift', collectionId: r.gift!.id, chance: toPpm(r.pct) } : { kind: 'tickets', amount: r.amount, chance: toPpm(r.pct) },
  );
  const sum = defs.reduce((a, d) => a + (Number.isFinite(d.chance) ? d.chance : 0), 0);
  const values = rows.map((r) => (r.kind === 'gift' ? r.gift!.priceTickets : r.amount));
  const problem = validateCase(name, defs);
  const price = sum === PPM ? casePrice(defs, values, CASE_RTP_USER_BPS) : 0;

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    return market.filter((m) => !q || m.name.toLowerCase().includes(q)).slice(0, 60);
  }, [market, query]);

  function update(key: number, patch: Partial<Row>) {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }

  /** Puts whatever is missing to 100% (or over it) on the most likely prize. */
  function balance() {
    const top = rows.reduce((best, r) => (toPpm(r.pct) > toPpm(best.pct) ? r : best), rows[0]);
    const rest = PPM - (sum - toPpm(top.pct));
    if (rest < 100) return setError('Шансы остальных призов уже больше 100%.');
    update(top.key, { pct: String(rest / 10_000) });
    haptic.select();
  }

  async function publish() {
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      const c = await api.createCase(name.trim(), defs);
      haptic.success();
      setState({ builder: false, openCase: { id: c.id, name: c.name } });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Связь прервалась.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <label className="flex flex-col gap-1.5">
        <span className="eyebrow px-1">Название</span>
        <input
          id="case-name"
          value={name}
          maxLength={CASE_NAME_MAX}
          onChange={(e) => setName(e.target.value)}
          placeholder="Например, «Сладкий»"
          className="h-12 rounded-2xl border border-line bg-panel px-4 text-fg placeholder:text-muted focus:outline-none"
        />
      </label>

      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between px-1">
          <span className="eyebrow">Призы</span>
          <span className={`num text-[12px] font-bold ${sum === PPM ? 'text-win' : 'text-hot'}`}>Сумма шансов {(sum / 10_000).toFixed(2)}%</span>
        </div>
        <ul className="flex flex-col gap-2">
          {rows.map((r) => (
            <li key={r.key} className="flex items-center gap-2 rounded-2xl bg-panel p-2">
              <span className="flex size-12 shrink-0 items-center justify-center">
                {r.kind === 'gift' ? <img src={r.gift!.image} alt="" className="size-12 object-contain" /> : <TicketIcon className="size-8 text-ticket" />}
              </span>
              <div className="min-w-0 flex-1">
                {r.kind === 'gift' ? (
                  <>
                    <div className="truncate text-[13px] font-bold">{r.gift!.name}</div>
                    <Tickets n={r.gift!.priceTickets} className="text-[12px] text-muted" />
                  </>
                ) : (
                  <label className="flex items-center gap-1 text-[13px]">
                    <input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      value={r.amount}
                      onChange={(e) => update(r.key, { amount: Math.max(1, Math.floor(Number(e.target.value) || 0)) })}
                      aria-label="Билетов в призе"
                      className="num h-9 w-24 rounded-xl border border-line bg-panel-2 px-2 font-bold text-fg focus:outline-none"
                    />
                    <span className="text-muted">билетов</span>
                  </label>
                )}
              </div>
              <label className="flex items-center gap-1">
                <input
                  inputMode="decimal"
                  value={r.pct}
                  onChange={(e) => update(r.key, { pct: e.target.value.replace(/[^\d.,]/g, '') })}
                  aria-label="Шанс, %"
                  className="num h-9 w-16 rounded-xl border border-line bg-panel-2 px-2 text-right font-bold text-fg focus:outline-none"
                />
                <span className="text-[12px] text-muted">%</span>
              </label>
              <button
                type="button"
                onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                aria-label="Убрать приз"
                className="press px-1 text-lg text-muted"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            disabled={rows.length >= CASE_MAX_ITEMS}
            onClick={() => setPicker(true)}
            className="press rounded-xl bg-panel-2 py-2.5 text-[13px] font-bold disabled:opacity-50"
          >
            + Подарок
          </button>
          <button
            type="button"
            disabled={rows.length >= CASE_MAX_ITEMS}
            onClick={() => setRows((rs) => [...rs, { key: ++rowSeq, kind: 'tickets', amount: 100, pct: '0' }])}
            className="press rounded-xl bg-panel-2 py-2.5 text-[13px] font-bold disabled:opacity-50"
          >
            + Билеты
          </button>
          <button type="button" onClick={balance} className="press rounded-xl bg-panel-2 py-2.5 text-[13px] font-bold">
            До 100%
          </button>
        </div>
      </section>

      <section className="flex items-center justify-between rounded-card border border-ticket/40 bg-panel p-4">
        <div>
          <div className="eyebrow">Цена сегодня</div>
          {price ? <Tickets n={price} className="font-display mt-1 text-2xl" /> : <div className="mt-1 text-sm text-muted">Сделайте сумму шансов 100%</div>}
        </div>
        {price > 0 && (
          <div className="text-right text-[12px] text-muted">
            Вам с открытия
            <Tickets n={authorShare(price)} className="block text-[15px] text-ticket" />
          </div>
        )}
      </section>

      {error && <p className="text-sm text-hot">{error}</p>}
      <button
        type="button"
        disabled={busy || !!problem}
        onClick={publish}
        className="press font-display h-14 rounded-2xl bg-ticket text-[15px] font-bold text-ticket-ink disabled:bg-panel-2 disabled:text-muted"
      >
        {busy ? 'Публикуем…' : problem ?? 'Опубликовать кейс'}
      </button>
      <p className="text-[12px] leading-relaxed text-muted">
        Цена считается сама: стоимость призов по текущим ценам Portals с учётом шансов, игрокам возвращается 90%. С каждого
        открытия вашего кейса вам начисляется 3% цены. Можно держать до 5 кейсов.
      </p>

      <Sheet open={picker} onClose={() => setPicker(false)}>
        <div className="flex flex-col gap-3">
          <h2 className="text-lg font-bold">Подарок в кейс</h2>
          <input
            id="case-gift-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск"
            className="h-11 rounded-2xl border border-line bg-panel px-4 text-sm text-fg placeholder:text-muted focus:outline-none"
          />
          <ul className="flex flex-col gap-1.5">
            {results.map((m) => {
              const used = rows.some((r) => r.gift?.id === m.id);
              return (
                <li key={m.id}>
                  <button
                    type="button"
                    disabled={used}
                    onClick={() => {
                      setRows((rs) => [...rs, { key: ++rowSeq, kind: 'gift', gift: m, amount: 0, pct: '1' }]);
                      setPicker(false);
                      setQuery('');
                    }}
                    className="press flex w-full items-center gap-3 rounded-2xl bg-panel-2 p-2 text-left disabled:opacity-40"
                  >
                    <img src={m.image} alt="" loading="lazy" className="size-11 object-contain" />
                    <span className="min-w-0 flex-1 truncate font-bold">{m.name}</span>
                    <Tickets n={m.priceTickets} className="text-[13px]" />
                  </button>
                </li>
              );
            })}
          </ul>
          {!market.length && <p className="text-sm text-muted">Загружаем подарки…</p>}
          <p className="num text-[12px] text-muted">Цены — на сегодня, {formatTickets(market[0]?.priceTickets ?? 0)}+ билетов.</p>
        </div>
      </Sheet>
    </div>
  );
}
