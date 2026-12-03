import { setState, type Game } from '../store';
import { haptic } from '../tg';
import { Pill, Screen } from '../ui';

interface Mode {
  id?: Game;
  name: string;
  pitch: string;
  /** One line under the pitch: return to player, or the house fee for PvP. */
  stat: string;
  kind: 'Соло' | 'Живой стол' | 'PvP';
  /** Two-colour felt for the card art. */
  felt: [string, string];
  glyph: string;
}

const MODES: Mode[] = [
  { id: 'roulette', name: 'Рулетка', pitch: 'Общий стол: красное ×2, чёрное ×2, зелёное ×14.', stat: 'RTP 93,3%', kind: 'Живой стол', felt: ['#0f5a3c', '#0a3a28'], glyph: '◉' },
  { id: 'honeypot', name: 'Honeypot', pitch: 'Все вкладывают в один банк. Больше вклад — выше шанс забрать всё.', stat: 'Комиссия 5%', kind: 'PvP', felt: ['#6a4a0a', '#3b2806'], glyph: '⬢' },
  { id: 'poker', name: 'Видеопокер', pitch: 'Jacks or Better. Пять карт, один обмен.', stat: 'RTP 97,3%', kind: 'Соло', felt: ['#1c3f8a', '#132a5c'], glyph: '♠' },
  { id: 'crash', name: 'Краш', pitch: 'Общий раунд: множитель растёт, успей забрать до падения.', stat: 'RTP 96%', kind: 'Живой стол', felt: ['#6b1328', '#460c1a'], glyph: '↗' },
  { id: 'chart', name: 'Курс', pitch: 'Общий график: жми клетки, через которые пройдёт курс.', stat: 'RTP 94%', kind: 'Живой стол', felt: ['#0d4a6b', '#082c40'], glyph: '∿' },
  { id: 'mines', name: 'Мины', pitch: 'Открывай клетки, забирай множитель до взрыва.', stat: 'RTP 96%', kind: 'Соло', felt: ['#5a1f4a', '#3b1431'], glyph: '✦' },
  { id: 'plinko', name: 'Плинко', pitch: 'Шарик падает по пинам в лунку с множителем.', stat: 'RTP 96%', kind: 'Соло', felt: ['#6a3a0e', '#452607'], glyph: '●' },
];

export function Games() {
  return (
    <Screen>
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
              setState({ game: m.id });
            }}
            className={`press relative flex min-h-[176px] flex-col justify-between overflow-hidden rounded-card border p-3.5 text-left ${
              m.id ? 'border-white/12' : 'border-line opacity-70'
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
                <span className="num text-[11px] font-bold text-fg/60">{m.stat}</span>
                <span className={`shrink-0 text-[11px] font-bold ${m.id ? 'text-win' : 'text-ticket'}`}>{m.id ? 'Играть →' : 'Скоро'}</span>
              </div>
            </div>
          </button>
        ))}
      </div>
    </Screen>
  );
}
