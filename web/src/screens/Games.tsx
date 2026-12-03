import { useState } from 'react';
import { haptic } from '../tg';
import { BalanceStub, Pill, Screen } from '../ui';
import { Fairness } from './Fairness';
import { Honeypot } from './Honeypot';
import { Poker } from './Poker';
import { Roulette } from './Roulette';

type Playable = 'roulette' | 'honeypot' | 'poker';

const TITLES: Record<Playable, string> = { roulette: 'Рулетка', honeypot: 'Honeypot', poker: 'Видеопокер' };

interface Mode {
  id?: Playable;
  name: string;
  pitch: string;
  /** Return to player, as shown to players. */
  rtp: string;
  kind: 'Соло' | 'Живой стол' | 'PvP';
  /** Two-colour felt for the card art. */
  felt: [string, string];
  glyph: string;
}

const MODES: Mode[] = [
  { id: 'roulette', name: 'Рулетка', pitch: 'Общий стол: красное ×2, чёрное ×2, зелёное ×14.', rtp: '93,3%', kind: 'Живой стол', felt: ['#0f5a3c', '#0a3a28'], glyph: '◉' },
  { id: 'honeypot', name: 'Honeypot', pitch: 'Все вкладывают в один банк. Чем больше вклад, тем выше шанс забрать всё.', rtp: 'комиссия 5%', kind: 'PvP', felt: ['#6a4a0a', '#3b2806'], glyph: '⬢' },
  { id: 'poker', name: 'Видеопокер', pitch: 'Jacks or Better. Пять карт, один обмен.', rtp: '97,3%', kind: 'Соло', felt: ['#1c3f8a', '#132a5c'], glyph: '♠' },
  { name: 'Мины', pitch: 'Открывай клетки, забирай множитель до взрыва.', rtp: '96%', kind: 'Соло', felt: ['#5a1f4a', '#3b1431'], glyph: '✦' },
  { name: 'Плинко', pitch: 'Шарик падает по пинам в лунку с множителем.', rtp: '96%', kind: 'Соло', felt: ['#6a3a0e', '#452607'], glyph: '●' },
  { name: 'Краш', pitch: 'Общий раунд: множитель растёт, успей выйти.', rtp: '95%', kind: 'Живой стол', felt: ['#6b1328', '#460c1a'], glyph: '↗' },
  { name: 'Покер', pitch: 'Холдем за одним столом с другими игроками.', rtp: 'рейк 5%', kind: 'PvP', felt: ['#11433f', '#0b2c2a'], glyph: '♥' },
];

export function Games() {
  const [game, setGame] = useState<Playable | null>(null);
  const [fair, setFair] = useState(false);
  const fairButton = (
    <button type="button" onClick={() => setFair(true)} className="press pb-1 text-[12px] font-bold text-ticket">
      Честность ✓
    </button>
  );

  if (game) {
    return (
      <Screen title={TITLES[game]} right={game === 'poker' ? fairButton : undefined}>
        <BalanceStub />
        {game === 'roulette' ? (
          <Roulette onBack={() => setGame(null)} />
        ) : game === 'honeypot' ? (
          <Honeypot onBack={() => setGame(null)} />
        ) : (
          <Poker onBack={() => setGame(null)} />
        )}
        <Fairness open={fair} onClose={() => setFair(false)} />
      </Screen>
    );
  }

  return (
    <Screen title="Игры" right={fairButton}>
      <BalanceStub />
      <p className="text-[13px] text-muted">
        Исход каждой игры считает сервер и публикует хэш сида до ставки — результат можно проверить.
      </p>
      <div className="grid grid-cols-2 gap-3">
        {MODES.map((m) => (
          <button
            key={m.name}
            type="button"
            disabled={!m.id}
            onClick={() => {
              if (!m.id) return;
              haptic.tap();
              setGame(m.id);
              window.scrollTo({ top: 0 });
            }}
            className={`press relative flex min-h-[176px] flex-col justify-between overflow-hidden rounded-card border p-3.5 text-left ${
              m.id ? 'border-ticket/50' : 'border-line'
            }`}
            style={{ background: `radial-gradient(120% 90% at 100% 0%, ${m.felt[0]}, ${m.felt[1]} 70%)` }}
          >
            <span aria-hidden="true" className="pointer-events-none absolute -right-3 -top-6 text-[96px] leading-none opacity-15 select-none">
              {m.glyph}
            </span>
            <div className="flex flex-wrap gap-1">
              <Pill>{m.kind}</Pill>
            </div>
            <div className="flex flex-col gap-1">
              <h2 className="text-[17px] font-bold">{m.name}</h2>
              <p className="text-[12.5px] leading-snug text-fg/75">{m.pitch}</p>
              <div className="mt-1 flex items-center justify-between">
                <span className="num text-[11px] font-bold text-fg/60">RTP {m.rtp}</span>
                <span className={`text-[11px] font-bold ${m.id ? 'text-win' : 'text-ticket'}`}>{m.id ? 'Играть →' : 'Скоро'}</span>
              </div>
            </div>
          </button>
        ))}
      </div>
      <Fairness open={fair} onClose={() => setFair(false)} />
    </Screen>
  );
}
