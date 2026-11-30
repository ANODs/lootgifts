import { BalanceStub, Pill, Screen } from '../ui';

interface Mode {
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
  { name: 'Рулетка', pitch: 'Европейская, одно зеро. Цвет, дюжина или число.', rtp: '97,3%', kind: 'Соло', felt: ['#0f5a3c', '#0a3a28'], glyph: '◉' },
  { name: 'Видеопокер', pitch: 'Jacks or Better. Пять карт, один обмен.', rtp: '97,3%', kind: 'Соло', felt: ['#1c3f8a', '#132a5c'], glyph: '♠' },
  { name: 'Мины', pitch: 'Открывай клетки, забирай множитель до взрыва.', rtp: '96%', kind: 'Соло', felt: ['#5a1f4a', '#3b1431'], glyph: '✦' },
  { name: 'Плинко', pitch: 'Шарик падает по пинам в лунку с множителем.', rtp: '96%', kind: 'Соло', felt: ['#6a3a0e', '#452607'], glyph: '●' },
  { name: 'Краш', pitch: 'Общий раунд: множитель растёт, успей выйти.', rtp: '95%', kind: 'Живой стол', felt: ['#6b1328', '#460c1a'], glyph: '↗' },
  { name: 'Покер', pitch: 'Холдем за одним столом с другими игроками.', rtp: 'рейк 5%', kind: 'PvP', felt: ['#11433f', '#0b2c2a'], glyph: '♥' },
];

export function Games() {
  return (
    <Screen title="Игры">
      <BalanceStub />
      <p className="text-[13px] text-muted">
        Исход каждой игры считает сервер и публикует хэш сида до ставки — результат можно проверить.
      </p>
      <div className="grid grid-cols-2 gap-3">
        {MODES.map((m) => (
          <article
            key={m.name}
            className="relative flex min-h-[176px] flex-col justify-between overflow-hidden rounded-card border border-line p-3.5"
            style={{ background: `radial-gradient(120% 90% at 100% 0%, ${m.felt[0]}, ${m.felt[1]} 70%)` }}
          >
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -right-3 -top-6 text-[96px] leading-none opacity-15 select-none"
            >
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
                <span className="text-[11px] font-bold text-ticket">Скоро</span>
              </div>
            </div>
          </article>
        ))}
      </div>
    </Screen>
  );
}
