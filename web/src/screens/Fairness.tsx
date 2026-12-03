import { useEffect, useState } from 'react';
import type { FairState } from '@lootgifts/shared/fair';
import { roundRandom, sha256Hex, shuffled } from '@lootgifts/shared/fair';
import { SLOT_REELS } from '@lootgifts/shared/slots';
import { api, ApiError, type Round } from '../api';
import { CheckCircleIcon, I, XCircleIcon } from '../icons';
import { Sheet } from '../ui';

const STORE = 'lg:revealed-seeds';

function loadRevealed(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? '{}');
  } catch {
    return {};
  }
}

function saveRevealed(map: Record<string, string>) {
  try {
    localStorage.setItem(STORE, JSON.stringify(map));
  } catch {
    /* storage blocked: verification still works for this session */
  }
}

/** Recomputes a round from the revealed seed exactly like the server did. */
async function verify(round: Round, serverSeed: string): Promise<boolean> {
  if ((await sha256Hex(serverSeed)) !== round.serverSeedHash) return false;
  const rng = await roundRandom(serverSeed, round.clientSeed, round.nonce);
  if (round.game === 'roulette') return (await rng.int(37)) === round.result.pocket;
  if (round.game === 'case') return (await rng.int(1_000_000)) === round.result.roll;
  if (round.game === 'mines') {
    const layout = (await shuffled(rng, 25, Number(round.result.mines))).sort((a, b) => a - b);
    return JSON.stringify(layout) === JSON.stringify(round.result.layout);
  }
  if (round.game === 'slots') {
    const stops: number[] = [];
    for (const reel of SLOT_REELS) stops.push(await rng.int(reel.length));
    return JSON.stringify(stops) === JSON.stringify(round.result.stops);
  }
  if (round.game === 'plinko') {
    const path: number[] = [];
    for (let i = 0; i < 12; i++) path.push(await rng.int(2));
    return JSON.stringify(path) === JSON.stringify(round.result.path);
  }
  const deck = await shuffled(rng, 52, 10);
  return JSON.stringify(deck) === JSON.stringify(round.result.deck);
}

export function Fairness({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [state, setState] = useState<FairState | null>(null);
  const [rounds, setRounds] = useState<Round[]>([]);
  const [revealed, setRevealed] = useState<Record<string, string>>(loadRevealed);
  const [checks, setChecks] = useState<Record<string, boolean>>({});
  const [clientSeed, setClientSeed] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    api.fair().then(setState).catch(() => {});
    api
      .rounds()
      .then((r) => setRounds(r.rounds))
      .catch(() => {});
  }, [open]);

  useEffect(() => {
    let stop = false;
    (async () => {
      const out: Record<string, boolean> = {};
      for (const r of rounds) {
        const seed = revealed[r.serverSeedHash];
        if (seed) out[`${r.serverSeedHash}:${r.nonce}`] = await verify(r, seed);
      }
      if (!stop) setChecks(out);
    })();
    return () => {
      stop = true;
    };
  }, [rounds, revealed]);

  async function rotate() {
    setError(null);
    try {
      const r = await api.rotateSeed(clientSeed || undefined);
      const next = { ...revealed, [r.revealedServerSeedHash]: r.revealedServerSeed };
      setRevealed(next);
      saveRevealed(next);
      setState(r.next);
      setClientSeed('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Не удалось сменить сид.');
    }
  }

  return (
    <Sheet open={open} onClose={onClose}>
      <div className="flex flex-col gap-4">
        <div>
          <h2 className="text-xl font-bold">Проверка честности</h2>
          <p className="mt-1 text-[13px] leading-relaxed text-muted">
            До ставки вы видите хэш серверного сида. Исход раунда — HMAC-SHA256 от сида, вашего клиентского сида
            и номера раунда. После смены сида старый раскрывается, и каждый прошлый раунд можно пересчитать.
          </p>
        </div>
        {state && (
          <dl className="grid gap-2 rounded-2xl bg-panel-2 p-3 text-[12px]">
            <div>
              <dt className="eyebrow">Хэш серверного сида</dt>
              <dd className="num mt-0.5 break-all font-mono text-fg">{state.serverSeedHash}</dd>
            </div>
            <div className="flex gap-6">
              <div className="min-w-0">
                <dt className="eyebrow">Клиентский сид</dt>
                <dd className="num mt-0.5 break-all font-mono text-fg">{state.clientSeed}</dd>
              </div>
              <div>
                <dt className="eyebrow">Раунд</dt>
                <dd className="num mt-0.5 font-mono text-fg">{state.nonce}</dd>
              </div>
            </div>
          </dl>
        )}
        <div className="flex gap-2">
          <label htmlFor="client-seed" className="sr-only">
            Новый клиентский сид
          </label>
          <input
            id="client-seed"
            value={clientSeed}
            onChange={(e) => setClientSeed(e.target.value)}
            placeholder="Свой клиентский сид (необязательно)"
            className="h-11 min-w-0 flex-1 rounded-2xl border border-line bg-panel px-3 text-sm text-fg placeholder:text-muted focus:outline-none"
          />
          <button type="button" onClick={rotate} className="press h-11 shrink-0 rounded-2xl bg-fg px-3 text-sm font-bold text-ink">
            Сменить сид
          </button>
        </div>
        {error && <p className="text-sm text-hot">{error}</p>}
        {rounds.length > 0 && (
          <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line">
            {rounds.map((r) => {
              const k = `${r.serverSeedHash}:${r.nonce}`;
              const ok = checks[k];
              return (
                <li key={k} className="flex items-center justify-between gap-2 px-3 py-2 text-[13px]">
                  <span>
                    {r.game === 'roulette'
                      ? `Рулетка · ${r.result.pocket}`
                      : r.game === 'mines'
                        ? `Мины · ${r.payout > 0 ? 'забрал' : 'взрыв'}`
                        : r.game === 'case'
                          ? 'Кейс'
                          : r.game === 'plinko'
                            ? `Плинко · лунка ${String(r.result.bin)}`
                            : r.game === 'slots'
                              ? `Слоты · ×${(Number(r.result.multiplier) / 100).toFixed(2)}`
                          : `Покер · ${String(r.result.rank)}`}
                    <span className="num text-muted"> · раунд {r.nonce}</span>
                  </span>
                  <span className={`num font-bold ${ok === undefined ? 'text-muted' : ok ? 'text-win' : 'text-hot'}`}>
                    {ok === undefined ? (
                      'сид ещё скрыт'
                    ) : (
                      <span className="inline-flex items-center gap-1">
                        <I icon={ok ? CheckCircleIcon : XCircleIcon} size={16} weight="fill" motion="pop" />
                        {ok ? 'сходится' : 'не сходится'}
                      </span>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Sheet>
  );
}
