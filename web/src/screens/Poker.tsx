import { useEffect, useState } from 'react';
import type { PokerHandView } from '@lootgifts/shared/api';
import { HAND_NAMES, PAYTABLE, RANKS, SUITS, rankOf, suitOf, type HandRank } from '@lootgifts/shared/poker';
import { formatTickets } from '@lootgifts/shared/pricing';
import { api, ApiError } from '../api';
import { credit } from '../Topup';
import { setState, useStore } from '../store';
import { haptic } from '../tg';
import { Tickets } from '../ui';
import { Fairness } from './Fairness';

const BETS = [10, 50, 100, 500, 1000];
const ORDER: HandRank[] = [
  'royal_flush',
  'straight_flush',
  'four_kind',
  'full_house',
  'flush',
  'straight',
  'three_kind',
  'two_pair',
  'jacks_or_better',
];

function Card({ card, held, faceDown, onClick, disabled }: { card: number; held: boolean; faceDown: boolean; onClick: () => void; disabled: boolean }) {
  const red = suitOf(card) === 1 || suitOf(card) === 2;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={held}
      aria-label={faceDown ? 'Карта' : `${RANKS[rankOf(card)]}${SUITS[suitOf(card)]}${held ? ', оставлена' : ''}`}
      className="press relative flex aspect-[5/7] flex-col"
    >
      <span
        className={`absolute -top-5 left-0 right-0 text-center text-[10px] font-extrabold tracking-[0.12em] text-ticket transition-opacity ${
          held ? 'opacity-100' : 'opacity-0'
        }`}
      >
        ОСТАВИТЬ
      </span>
      {faceDown ? (
        <span className="size-full rounded-xl border-2 border-ticket/40 bg-[repeating-linear-gradient(45deg,#2c2140_0_6px,#221a33_6px_12px)]" />
      ) : (
        <span
          className={`flex size-full flex-col justify-between rounded-xl bg-[#f7f3ea] p-1.5 shadow-[0_6px_16px_-6px_#000c] transition-transform ${
            held ? '-translate-y-1.5 ring-2 ring-ticket' : ''
          } ${red ? 'text-[#c8283c]' : 'text-[#16121e]'}`}
        >
          <span className="text-left text-[15px] font-extrabold leading-none">{RANKS[rankOf(card)]}</span>
          <span className="text-center text-[26px] leading-none">{SUITS[suitOf(card)]}</span>
          <span className="rotate-180 text-left text-[15px] font-extrabold leading-none">{RANKS[rankOf(card)]}</span>
        </span>
      )}
    </button>
  );
}

export function Poker() {
  const balance = useStore((s) => s.balance);
  const status = useStore((s) => s.status);
  const maxBet = useStore((s) => s.config?.games.maxBet) ?? 1000;
  const [bet, setBet] = useState(BETS[1]);
  const [hand, setHand] = useState<PokerHandView | null>(null);
  const [hold, setHold] = useState([false, false, false, false, false]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fair, setFair] = useState(false);

  // Pick up a hand left open, e.g. after the app was closed mid-deal.
  useEffect(() => {
    if (status !== 'ready') return;
    api
      .poker()
      .then((r) => r.hand && setHand(r.hand))
      .catch(() => {});
  }, [status]);

  const open = hand !== null && hand.rank === null;
  const done = hand !== null && hand.rank !== null;

  async function deal() {
    if (busy) return;
    if (bet > balance) return setError('Не хватает билетов.');
    setBusy(true);
    setError(null);
    haptic.tap();
    try {
      const r = await api.deal(bet);
      setHand(r.hand);
      setHold([false, false, false, false, false]);
      setState({ balance: r.balance });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Связь прервалась.');
    } finally {
      setBusy(false);
    }
  }

  async function draw() {
    if (busy || !hand) return;
    setBusy(true);
    setError(null);
    haptic.tap();
    try {
      const r = await api.draw(hand.id, hold);
      setHand(r.hand);
      if ((r.hand?.payout ?? 0) > 0) {
        credit(r.balance);
        haptic.success();
      } else {
        setState({ balance: r.balance });
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Связь прервалась.');
    } finally {
      setBusy(false);
    }
  }

  const shownBet = hand?.bet ?? bet;
  const cards = hand?.cards ?? [0, 0, 0, 0, 0];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <span className="num text-[12px] text-muted">Jacks or Better 8/5 · RTP 97,3%</span>
        <button type="button" onClick={() => setFair(true)} className="press text-[12px] font-bold text-ticket">
          Честность ✓
        </button>
      </div>
      <Fairness open={fair} onClose={() => setFair(false)} />

      <div className="overflow-hidden rounded-card border border-line bg-[#13302a]">
        {ORDER.map((r) => {
          const hit = done && hand?.rank === r;
          return (
            <div
              key={r}
              className={`flex items-center justify-between px-3 py-1 text-[12.5px] ${hit ? 'bg-ticket font-extrabold text-ticket-ink' : 'text-fg/85'}`}
            >
              <span>{HAND_NAMES[r]}</span>
              <span className="num font-bold">{formatTickets(PAYTABLE[r] * shownBet)}</span>
            </div>
          );
        })}
      </div>

      <div className="grid grid-cols-5 gap-2 pt-5">
        {cards.map((c, i) => (
          <Card
            key={i}
            card={c}
            faceDown={!hand}
            held={open && hold[i]}
            disabled={!open || busy}
            onClick={() => {
              setHold((h) => h.map((x, j) => (j === i ? !x : x)));
              haptic.select();
            }}
          />
        ))}
      </div>

      <div className="flex min-h-7 items-center justify-center" role="status" aria-live="polite">
        {done ? (
          hand!.payout! > 0 ? (
            <span className="font-display text-lg font-bold text-win">
              {HAND_NAMES[hand!.rank!]} · +{formatTickets(hand!.payout!)}
            </span>
          ) : (
            <span className="text-sm text-muted">Без комбинации</span>
          )
        ) : open ? (
          <span className="text-sm text-muted">Нажмите на карты, которые оставить, и замените остальные</span>
        ) : (
          <span className="text-sm text-muted">Выберите ставку и раздайте</span>
        )}
      </div>

      {!open && (
        <div className="grid grid-cols-5 gap-2">
          {BETS.filter((b) => b <= maxBet).map((b) => (
            <button
              key={b}
              type="button"
              onClick={() => setBet(b)}
              className={`press num rounded-xl py-2.5 text-[13px] font-bold ${b === bet ? 'bg-fg text-ink' : 'bg-panel-2 text-fg'}`}
            >
              {formatTickets(b)}
            </button>
          ))}
        </div>
      )}

      {error && <p className="text-sm text-hot">{error}</p>}

      <button
        type="button"
        disabled={busy || status !== 'ready'}
        onClick={open ? draw : deal}
        className="press font-display flex h-14 items-center justify-center gap-2 rounded-2xl bg-hot text-[15px] font-bold text-white disabled:bg-panel-2 disabled:text-muted"
      >
        {busy ? '…' : open ? 'Заменить' : <>{done ? 'Ещё раз' : 'Раздать'} · <Tickets n={bet} /></>}
      </button>
    </div>
  );
}
