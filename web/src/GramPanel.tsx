import { useEffect, useRef, useState } from 'react';
import {
  THEME,
  TonConnectUIProvider,
  useIsConnectionRestored,
  useTonAddress,
  useTonConnectUI,
  useTonWallet,
} from '@tonconnect/ui-react';
import type { GramTopup } from '@lootgifts/shared/topup';
import { api, ApiError } from './api';
import { credit } from './Topup';
import { haptic } from './tg';
import { commentPayload, toNano } from './ton';
import { Tickets } from './ui';

const MANIFEST = `${location.origin}/tonconnect-manifest.json`;

// The wallet picker in the app's own palette (see styles.css tokens).
const MODAL_COLORS = {
  connectButton: { background: '#6aa8ff', foreground: '#120f1a' },
  accent: '#ffc547',
  telegramButton: '#6aa8ff',
  background: { primary: '#1c1727', secondary: '#251f33', segment: '#120f1a', tint: '#342b47', qr: '#f5f0ff' },
  text: { primary: '#f5f0ff', secondary: '#9d93b5' },
  icon: { primary: '#f5f0ff', secondary: '#9d93b5', tertiary: '#342b47', success: '#4be3a0', error: '#ff5c7a' },
};

function TonIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path d="M5.2 4h13.6c1.3 0 2 1.4 1.4 2.5l-7 12.1a1.4 1.4 0 0 1-2.4 0l-7-12.1C3.2 5.4 4 4 5.2 4Z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <path d="M12 4v15" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/** Our own connect control: the stock TON Connect button does not match the app. */
function WalletButton() {
  const [ui] = useTonConnectUI();
  const restored = useIsConnectionRestored();
  const wallet = useTonWallet();
  const address = useTonAddress();
  const [copied, setCopied] = useState(false);

  if (!restored) return <div className="h-[68px] animate-pulse rounded-2xl bg-panel-2" aria-hidden="true" />;

  if (!wallet || !address) {
    return (
      <button
        type="button"
        onClick={() => {
          haptic.tap();
          ui.openModal();
        }}
        className="press flex h-[68px] items-center gap-3 rounded-2xl border-2 border-dashed border-gram/60 bg-gram/10 px-4 text-left"
      >
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-gram text-ink">
          <TonIcon />
        </span>
        <span className="min-w-0">
          <span className="block font-bold text-fg">Подключить кошелёк</span>
          <span className="block truncate text-[12px] text-muted">Gram Wallet, Walt, Keeper и другие</span>
        </span>
      </button>
    );
  }

  const info = wallet as { name?: string; imageUrl?: string };
  return (
    <div className="flex h-[68px] items-center gap-3 rounded-2xl border border-gram/40 bg-panel-2 px-3">
      {info.imageUrl ? (
        <img src={info.imageUrl} alt="" className="size-10 shrink-0 rounded-xl bg-panel object-cover" />
      ) : (
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-gram text-ink">
          <TonIcon />
        </span>
      )}
      <button
        type="button"
        onClick={() => {
          navigator.clipboard?.writeText(address).then(
            () => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            },
            () => {},
          );
        }}
        className="min-w-0 flex-1 text-left"
        aria-label="Скопировать адрес кошелька"
      >
        <span className="flex items-center gap-1.5 font-bold text-fg">
          <span className="size-2 rounded-full bg-win" aria-hidden="true" />
          {info.name ?? 'Кошелёк'}
        </span>
        <span className="num block truncate font-mono text-[12px] text-muted">{copied ? 'Адрес скопирован' : short(address)}</span>
      </button>
      <button
        type="button"
        onClick={() => ui.disconnect()}
        className="press shrink-0 rounded-xl bg-panel px-3 py-2 text-[12px] font-bold text-muted"
      >
        Отключить
      </button>
    </div>
  );
}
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
      <WalletButton />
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
      uiPreferences={{ theme: THEME.DARK, borderRadius: 'm', colorsSet: { [THEME.DARK]: MODAL_COLORS } }}
      actionsConfiguration={{ twaReturnUrl: 'https://t.me/loot_gifts_bot/app' }}
    >
      <Panel {...props} />
    </TonConnectUIProvider>
  );
}
