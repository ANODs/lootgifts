// Live tables shared by everyone online: the rules and the wire format.

// --- Roulette: 15 slots, one green ---------------------------------------
//
// Slot 0 is green, odd slots red, even slots black. Red and black pay x2,
// green pays x14, so every bet returns 14/15 ≈ 93.3% on average.

export type LiveColor = 'red' | 'black' | 'green';
export const ROULETTE_SLOTS = 15;
export const LIVE_PAYS: Record<LiveColor, number> = { red: 2, black: 2, green: 14 };

export function slotColor(slot: number): LiveColor {
  return slot === 0 ? 'green' : slot % 2 === 1 ? 'red' : 'black';
}

/** Total returned on a bet (stake included); 0 when it loses. */
export function livePayout(color: LiveColor, amount: number, slot: number): number {
  return slotColor(slot) === color ? amount * LIVE_PAYS[color] : 0;
}

// --- Honeypot: everyone's tickets in one pot --------------------------------
//
// Each ticket is one chance: the winning ticket number is uniform in [0, pot),
// and whoever's range holds it takes the pot minus the house share.

export const HONEYPOT_FEE_BPS = 500;

export interface PotEntry {
  uid: number;
  amount: number;
}

/** Index of the entry that holds ticket number `ticket` (0-based, < total). */
export function potWinner(entries: PotEntry[], ticket: number): number {
  let acc = 0;
  for (let i = 0; i < entries.length; i++) {
    acc += entries[i].amount;
    if (ticket < acc) return i;
  }
  throw new Error('ticket outside the pot');
}

export function potPrize(total: number): number {
  return total - Math.floor((total * HONEYPOT_FEE_BPS) / 10_000);
}

// --- Wire format --------------------------------------------------------

export interface LivePlayer {
  uid: number;
  name: string;
  photo: string | null;
}

export interface RouletteBetView extends LivePlayer {
  color: LiveColor;
  amount: number;
}

export interface RouletteState {
  game: 'roulette';
  round: number;
  phase: 'betting' | 'spinning';
  /** Server time (ms) when the phase ends. */
  endsAt: number;
  /** Server time (ms) when this message was built, to sync clocks. */
  now: number;
  /** SHA-256 of this round's server seed, published before any bet. */
  hash: string;
  bets: RouletteBetView[];
  /** Set while spinning. */
  slot: number | null;
  history: { round: number; slot: number; hash: string; seed: string }[];
}

export interface PotEntryView extends LivePlayer {
  amount: number;
}

export interface HoneypotState {
  game: 'honeypot';
  round: number;
  /** waiting: fewer than two players; running: timer on; drawing: winner shown. */
  phase: 'waiting' | 'running' | 'drawing';
  endsAt: number;
  now: number;
  hash: string;
  entries: PotEntryView[];
  total: number;
  /** Set while drawing. */
  ticket: number | null;
  winner: (LivePlayer & { prize: number }) | null;
  history: { round: number; winner: string; total: number; prize: number; hash: string; seed: string }[];
}

export type LiveState = RouletteState | HoneypotState;

// --- Crash: one rising multiplier for everyone ------------------------------

export interface CrashBetView extends LivePlayer {
  amount: number;
  /** Auto cash-out target, hundredths. */
  auto: number | null;
  /** Multiplier the player cashed out at, hundredths. */
  cashedAt: number | null;
  payout: number;
}

export interface CrashState {
  game: 'crash';
  round: number;
  phase: 'betting' | 'running' | 'crashed';
  endsAt: number;
  now: number;
  /** Server time (ms) the multiplier started rising; the app draws it from here. */
  startedAt: number | null;
  hash: string;
  bets: CrashBetView[];
  /** Revealed once crashed, hundredths. */
  crash: number | null;
  history: { round: number; crash: number; hash: string; seed: string }[];
}
