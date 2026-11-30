// Wire types shared by the Worker (worker/) and the mini app (web/).

import type { LuckyParams } from './luckyBuy';

export interface ApiUser {
  id: number;
  firstName: string;
  username: string | null;
  photoUrl: string | null;
}

export interface PublicConfig {
  botUsername: string;
  ticketsPerAd: number;
  adsDailyCap: number;
  welcomeTickets: number;
  lucky: LuckyParams;
  /** AdsGram block ids; empty string until the platform is approved. */
  adsgram: { rewardBlockId: string; taskBlockId: string };
}

export interface AuthResponse {
  token: string;
  user: ApiUser;
  balance: number;
  isNew: boolean;
}

export interface MeResponse {
  user: ApiUser;
  balance: number;
}

export type LedgerKind =
  | 'welcome'
  | 'ad'
  | 'task'
  | 'daily'
  | 'game_bet'
  | 'game_win'
  | 'market_buy'
  | 'lucky_buy'
  | 'refund'
  | 'admin';

export interface LedgerEntry {
  id: number;
  delta: number;
  balanceAfter: number;
  kind: LedgerKind;
  /** Short human-readable note, e.g. the gift or game name. */
  note: string | null;
  /** Unix time, seconds. */
  ts: number;
}

export interface LedgerResponse {
  entries: LedgerEntry[];
}

export interface MarketItem {
  /** Portals collection id (UUID). */
  id: string;
  /** Collection short name, e.g. "lolpop". */
  slug: string;
  /** Display name, e.g. "Lol Pop". */
  name: string;
  /** Preview image URL. */
  image: string;
  /** Cheapest listing on the marketplace, GRAM, decimal string. */
  floorGram: string;
  /** Full price in tickets. */
  priceTickets: number;
  /** Total supply of the collection. */
  supply: number;
  isNew: boolean;
}

export interface MarketResponse {
  /** Unix time, seconds, of the last successful marketplace sync. */
  updatedAt: number;
  /** USD per 1 GRAM, decimal string. */
  gramUsd: string;
  items: MarketItem[];
}

export interface ApiError {
  error: string;
  message?: string;
}
