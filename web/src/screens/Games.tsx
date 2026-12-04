import type { Icon as PhIcon } from '@phosphor-icons/react';
import { BombIcon, ChartLineUpIcon, CherriesIcon, I, JarIcon, PokerChipIcon, RocketIcon, ShieldCheckIcon, SpadeIcon, StackIcon, TriangleIcon } from '../icons';
import { setState, type Game } from '../store';
import { InfoButton, Screen } from '../ui';

interface Mode {
  id: Game;
  name: string;
  /** Four words at most (DESIGN.md §6). */
  pitch: string;
  /** Return to player, or the house fee for PvP. */
  stat: string;
  kind: 'Соло' | 'Стол' | 'PvP';
  icon: PhIcon;
  /** Card felt and the icon's accent. */
  felt: [string, string];
  accent: string;
  /** Spans the whole row: the featured mode. */
  wide?: boolean;
}

const MODES: Mode[] = [
  { id: 'pile', name: 'Пелимида', pitch: 'Кидай подарки, бери роялти', stat: 'Роялти 40%', kind: 'PvP', icon: StackIcon, felt: ['#5b2a86', '#2f1650'], accent: '#c99bff', wide: true },
  { id: 'roulette', name: 'Рулетка', pitch: 'Общий стол, до ×14', stat: 'RTP 93,3%', kind: 'Стол', icon: PokerChipIcon, felt: ['#0f5a3c', '#0a3a28'], accent: '#5cf2b0' },
  { id: 'honeypot', name: 'Honeypot', pitch: 'Банк забирает один', stat: 'Комиссия 5%', kind: 'PvP', icon: JarIcon, felt: ['#6a4a0a', '#3b2806'], accent: '#ffc547' },
  { id: 'poker', name: 'Видеопокер', pitch: 'Jacks or Better', stat: 'RTP 97,3%', kind: 'Соло', icon: SpadeIcon, felt: ['#1c3f8a', '#132a5c'], accent: '#8fb4ff' },
  { id: 'crash', name: 'Краш', pitch: 'Забери до падения', stat: 'RTP 96%', kind: 'Стол', icon: RocketIcon, felt: ['#6b1328', '#460c1a'], accent: '#ff7a95' },
  { id: 'chart', name: 'Курс', pitch: 'Угадай путь графика', stat: 'RTP 94%', kind: 'Стол', icon: ChartLineUpIcon, felt: ['#0d4a6b', '#082c40'], accent: '#6fd3ff' },
  { id: 'mines', name: 'Мины', pitch: 'Обходи мины', stat: 'RTP 96%', kind: 'Соло', icon: BombIcon, felt: ['#5a1f4a', '#3b1431'], accent: '#ff8ae0' },
  { id: 'slots', name: 'Слоты', pitch: '5 линий, до ×150', stat: 'RTP 94%', kind: 'Соло', icon: CherriesIcon, felt: ['#4a1f6b', '#2e1345'], accent: '#d49bff' },
  { id: 'plinko', name: 'Плинко', pitch: 'Шарик и множители', stat: 'RTP 96%', kind: 'Соло', icon: TriangleIcon, felt: ['#6a3a0e', '#452607'], accent: '#ffb066' },
];

export function Games() {
  return (
    <Screen>
      <div className="-mb-1 flex items-center justify-between">
        <span className="t-label inline-flex items-center gap-1.5 text-win">
          <I icon={ShieldCheckIcon} size={18} weight="fill" /> Честная игра
        </span>
        <InfoButton title="Честная игра">
          <p>Исход каждого раунда считает сервер из сида, хэш которого публикуется до ставки.</p>
          <p>После раунда сид раскрывается — результат можно пересчитать самому в профиле.</p>
        </InfoButton>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => setState({ game: m.id })}
            className={`press group relative flex flex-col justify-between overflow-hidden rounded-card border border-white/10 p-3.5 text-left ${m.wide ? 'col-span-2 h-[136px]' : 'h-[164px]'}`}
            style={{ background: `radial-gradient(120% 90% at 100% 0%, ${m.felt[0]}, ${m.felt[1]} 70%)` }}
          >
            {/* The game's icon, big and faint in the corner, and crisp at the top. */}
            <span aria-hidden="true" className="pointer-events-none absolute -right-5 -top-5 opacity-[0.12]" style={{ color: m.accent }}>
              <I icon={m.icon} size={112} weight="fill" />
            </span>
            <span className="flex items-start justify-between">
              <span className="flex size-11 items-center justify-center rounded-xl bg-black/25" style={{ color: m.accent }}>
                <I icon={m.icon} size={26} className="transition-transform duration-300 group-active:scale-90" />
              </span>
              <span className="t-micro rounded-full bg-black/30 px-2 py-1 text-fg/80">{m.kind}</span>
            </span>
            <span className="flex flex-col gap-0.5">
              <span className="text-[17px] font-bold leading-[22px]">{m.name}</span>
              <span className="t-label truncate text-fg/70">{m.pitch}</span>
              <span className="num t-micro mt-1 text-fg/50">{m.stat}</span>
            </span>
          </button>
        ))}
      </div>
    </Screen>
  );
}
