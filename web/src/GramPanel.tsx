import { useEffect, useRef, useState } from 'react';
import { TonConnectButton, TonConnectUIProvider, useTonAddress, useTonConnectUI } from '@tonconnect/ui-react';
import type { GramTopup } from '@lootgifts/shared/topup';
import { api, ApiError } from './api';
import { credit } from './Topup';
import { haptic } from './tg';
import { commentPayload, toNano } from './ton';
import { Tickets } from './ui';

const MANIFEST = `${location.origin}/tonconnect-manifest.json`;
const PRESETS = [1, 3, 5, 10];

function Panel({ ticketsPerGram, minGram }: { ticketsPerGram: number; minGram: number }) {
  const [ui] = useTonConnectUI();
  const address = useTonAddress();
  const [amount, setAmount] = useState(3);
  const [phase, setPhase] = useState<'idle' | 'signing' | 'waiting' | 'done'>('idle');
  const [note, setNote] = useState<string | null>(null);
  const topup = useRef<GramTopup | null>(null);
  const tickets = Math.floor(amount * ticketsPerGram);

  // Follow the deposit until the server sees it on chain (it also checks every 10 min by itself).
  useEffect(() => {
    if (phase !== 'waiting' || !topup.current) return;
    let stop = false;
    const id = topup.current.id;
    const started = Date.now();
    const poll = async () => {
      if (stop) return;
      try {
        const s = await api.gramStatus(id);
        if (s.status === 'credited') {
          credit(s.balance);
          haptic.success();
          setPhase('done');
          setNote(`Зачислено ${(s.tickets ?? 0).toLocaleString('ru-RU')} билетов.`);
          return;
        }
      } catch {
        /* keep polling */
      }
      if (Date.now() - started > 5 * 60_000) {
        setNote('Перевод ещё идёт. Билеты придут сами — бот напишет, когда зачислит.');
        setPhase('idle');
        return;
      }
      setTimeout(poll, 5000);
    };
    poll();
    return () => {
      stop = true;
    };
  }, [phase]);

  async function pay() {
    if (amount < minGram) return setNote(`Минимум ${minGram} GRAM.`);
    setNote(null);
    setPhase('signing');
    haptic.tap();
    try {
      // A fresh deposit id per payment: it is what ties the transfer to this player.
      const t = await api.gramTopup();
      topup.current = t;
      await ui.sendTransaction({
        validUntil: Math.floor(Date.now() / 1000) + 600,
        messages: [{ address: t.address, amount: toNano(amount), payload: commentPayload(t.id) }],
      });
      setPhase('waiting');
      setNote('Перевод отправлен, ждём подтверждения сети (обычно до минуты)…');
    } catch (e) {
      setPhase('idle');
      setNote(e instanceof ApiError ? e.message : 'Перевод не подписан.');
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex justify-center">
        <TonConnectButton />
      </div>
      <div className="grid grid-cols-4 gap-2">
        {PRESETS.map((g) => (
          <button
            key={g}
            type="button"
            onClick={() => setAmount(g)}
            className={`press num rounded-xl py-2.5 text-sm font-bold ${g === amount ? 'bg-fg text-ink' : 'bg-panel-2 text-fg'}`}
          >
            {g} GRAM
          </button>
        ))}
      </div>
      <div className="flex items-center justify-between rounded-2xl bg-panel-2 p-3 text-sm">
        <span className="text-muted">Получите</span>
        <Tickets n={tickets} className="text-lg" />
      </div>
      <button
        type="button"
        disabled={!address || phase === 'signing' || phase === 'waiting'}
        onClick={pay}
        className="press font-display h-14 rounded-2xl bg-gram text-[15px] font-bold text-ink disabled:bg-panel-2 disabled:text-muted"
      >
        {!address
          ? 'Сначала подключите кошелёк'
          : phase === 'signing'
            ? 'Подтвердите в кошельке…'
            : phase === 'waiting'
              ? 'Ждём сеть…'
              : `Пополнить на ${amount} GRAM`}
      </button>
      {note && (
        <p className="text-[13px] text-fg" role="status">
          {note}
        </p>
      )}
      <p className="text-[12px] leading-relaxed text-muted">
        GRAM уходят в призовой фонд маркета на Portals — из них покупаются подарки. Курс:{' '}
        <span className="num">1 GRAM = {ticketsPerGram.toLocaleString('ru-RU')}</span> билетов.
      </p>
    </div>
  );
}

export default function GramPanel(props: { ticketsPerGram: number; minGram: number }) {
  return (
    <TonConnectUIProvider
      manifestUrl={MANIFEST}
      language="ru"
      actionsConfiguration={{ twaReturnUrl: 'https://t.me/loot_gifts_bot/app' }}
    >
      <Panel {...props} />
    </TonConnectUIProvider>
  );
}
