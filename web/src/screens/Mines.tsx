// Mines: 5×5 tiles, some hide mines. Open safe tiles to raise the multiplier;
// cash out any time before hitting a mine.

import { useEffect, useState } from 'react';
import type { MinesView } from '@lootgifts/shared/api';
import { fmtX, MINES_TILES, minesMultiplier } from '@lootgifts/shared/modes';
import { formatTickets } from '@lootgifts/shared/pricing';
import { api, ApiError } from '../api';
import { credit } from '../Topup';
import { setState, useStore } from '../store';
import { haptic } from '../tg';
import { play } from '../sound';
import { BombIcon, DiamondIcon, I } from '../icons';
import { BetChips, Cost, FairButton, Rules, Tickets } from '../ui';
import { Fairness } from './Fairness';

const MINE_COUNTS = [1, 3, 5, 10, 24];

export function Mines() {
  const balance = useStore((s) => s.balance);
  const status = useStore((s) => s.status);
  const maxBet = useStore((s) => s.config?.games.maxBet) ?? 1000;
  const [bet, setBet] = useState(50);
  const [mines, setMines] = useState(3);
  const [game, setGame] = useState<MinesView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hit, setHit] = useState<number | null>(null);
  const [fair, setFair] = useState(false);

  useEffect(() => {
    if (status !== 'ready') return;
    api
      .mines()
      .then((r) => r.game && setGame(r.game))
      .catch(() => {});
  }, [status]);

  const active = game?.status === 'active';
  const over = game !== null && !active;

  async function run<T extends { game: MinesView; balance: number }>(p: Promise<T>) {
    setBusy(true);
    setError(null);
    try {
      return await p;
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Связь прервалась.');
      haptic.error();
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function start() {
    if (bet > balance) return setError('Не хватает билетов.');
    const r = await run(api.minesStart(bet, mines));
    if (!r) return;
    setGame(r.game);
    setHit(null);
    setState({ balance: r.balance });
  }

  async function reveal(tile: number) {
    if (!game || !active || busy || game.revealed.includes(tile)) return;
    const r = await run(api.minesReveal(game.id, tile));
    if (!r) return;
    setGame(r.game);
    if (r.game.status === 'lost') {
      setHit(r.game.hit ?? tile);
      haptic.impact('heavy');
      haptic.error();
      play('boom');
    } else if (r.game.status === 'active') {
      haptic.impact('medium');
      play('coin');
    } else if (r.game.status === 'cashed') {
      credit(r.balance);
      haptic.success();
    }
  }

  async function cashout() {
    if (!game || !active || busy) return;
    const r = await run(api.minesCashout(game.id));
    if (!r) return;
    setGame(r.game);
    credit(r.balance);
    haptic.success();
  }

  const shownMines = game?.mines ?? mines;
  const safeLeft = MINES_TILES - shownMines - (game?.revealed.length ?? 0);
  const current = game?.multiplier ?? 100;
  const next = active ? game!.next : minesMultiplier(mines, 1);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-end">
        <FairButton onClick={() => setFair(true)} />
      </div>
      <Fairness open={fair} onClose={() => setFair(false)} />
      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-2xl bg-panel p-2.5">
          <div className="eyebrow">Сейчас</div>
          <div className="num font-display mt-0.5 text-lg font-bold">{fmtX(current)}</div>
        </div>
        <div className="rounded-2xl bg-panel p-2.5">
          <div className="eyebrow">Следующая</div>
          <div className="num font-display mt-0.5 text-lg font-bold text-win">{next ? fmtX(next) : '—'}</div>
        </div>
        <div className="rounded-2xl bg-panel p-2.5">
          <div className="eyebrow">Чистых</div>
          <div className="num font-display mt-0.5 text-lg font-bold">{safeLeft}</div>
        </div>
      </div>

      <div className="grid grid-cols-5 gap-2" role="grid" aria-label="Поле">
        {Array.from({ length: MINES_TILES }, (_, i) => {
          const safe = game?.revealed.includes(i);
          const mine = over && game?.layout?.includes(i);
          const boom = hit === i;
          return (
            <button
              key={i}
              type="button"
              disabled={!active || busy || safe}
              onClick={() => reveal(i)}
              aria-label={safe ? 'Чисто' : mine ? 'Мина' : 'Закрытая клетка'}
              className={`press flex aspect-square items-center justify-center rounded-xl text-2xl transition-all duration-200 ${
                boom
                  ? 'bg-hot shadow-[0_0_18px_#ff5c7a]'
                  : safe
                    ? 'bg-win/20 ring-1 ring-win/60'
                    : mine
                      ? 'bg-hot/20'
                      : active
                        ? 'glass hover:brightness-125'
                        : 'bg-panel'
              }`}
            >
              {safe ? (
                <I icon={DiamondIcon} size={26} weight="fill" motion="pop" className="text-win" />
              ) : mine ? (
                <I icon={BombIcon} size={26} weight="fill" motion="pop" className="text-hot" />
              ) : null}
            </button>
          );
        })}
      </div>

      <div className="min-h-6 text-center text-sm font-bold" role="status" aria-live="polite">
        {game?.status === 'lost' && <span className="text-hot">Мина! Ставка сгорела.</span>}
        {game?.status === 'cashed' && (
          <span className="text-win">
            Забрали {fmtX(game.multiplier)} · +{formatTickets(game.payout ?? 0)}
          </span>
        )}
      </div>

      {error && <p className="text-sm text-hot">{error}</p>}

      {active ? (
        <button
          type="button"
          disabled={busy || game!.revealed.length === 0}
          onClick={cashout}
          className="press t-body flex h-14 items-center justify-center gap-2 rounded-2xl bg-win font-bold text-ink disabled:bg-panel-2 disabled:text-muted"
        >
          {game!.revealed.length === 0 ? 'Откройте клетку' : <>Забрать <Cost n={Math.floor((game!.bet * game!.multiplier) / 100)} /></>}
        </button>
      ) : (
        <>
          <div className="flex flex-col gap-2">
            <div className="eyebrow px-1">Мин на поле</div>
            <div className="grid grid-cols-5 gap-2">
              {MINE_COUNTS.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMines(m)}
                  className={`press num rounded-xl py-2.5 text-sm font-bold ${m === mines ? 'bg-fg text-ink' : 'bg-panel-2 text-fg'}`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
          <BetChips value={bet} onChange={setBet} max={maxBet} />
          <button
            type="button"
            disabled={busy || status !== 'ready'}
            onClick={start}
            className="press t-body flex h-14 items-center justify-center gap-2 rounded-2xl bg-hot font-bold text-white disabled:bg-panel-2 disabled:text-muted"
          >
            {over ? 'Ещё раз' : 'Играть'} <Cost n={bet} />
          </button>
        </>
      )}
      <Rules>
        <p>
        Мины расставляются до первого хода из вашего сида — после его смены раунд можно пересчитать в «Честности».
        Отдача — 96% от честного множителя.
        </p>
      </Rules>
    </div>
  );
}
