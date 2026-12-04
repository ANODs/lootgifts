// Tiny global store on top of React's useSyncExternalStore.

import { useSyncExternalStore } from 'react';
import type { ApiUser, PublicConfig } from '@lootgifts/shared/api';

export type Tab = 'earn' | 'games' | 'cases' | 'market' | 'profile';
export type Game = 'pile' | 'roulette' | 'honeypot' | 'crash' | 'chart' | 'mines' | 'plinko' | 'slots' | 'poker';

export interface State {
  tab: Tab;
  /** A game page open over the tabs. */
  game: Game | null;
  /** A case page open over the tabs, with its name for the top bar. */
  openCase: { id: string; name: string } | null;
  /** The case builder page is open. */
  builder: boolean;
  status: 'booting' | 'ready' | 'guest' | 'error';
  error: string | null;
  user: ApiUser | null;
  balance: number;
  adsToday: number;
  tasksToday: number;
  /** Bumped after each credit so the balance can play its animation. */
  lastCredit: { amount: number; at: number } | null;
  config: PublicConfig | null;
  /** The ticket top-up sheet is open. */
  topupOpen: boolean;
}

let state: State = {
  tab: 'earn',
  game: null,
  openCase: null,
  builder: false,
  status: 'booting',
  error: null,
  user: null,
  balance: 0,
  adsToday: 0,
  tasksToday: 0,
  lastCredit: null,
  config: null,
  topupOpen: false,
};

const listeners = new Set<() => void>();

export function setState(patch: Partial<State> | ((s: State) => Partial<State>)) {
  const next = typeof patch === 'function' ? patch(state) : patch;
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

export function getState() {
  return state;
}

export function useStore<T>(select: (s: State) => T): T {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => select(state),
  );
}
