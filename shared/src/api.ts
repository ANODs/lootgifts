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
  /** The prize fund can pay for this gift right now. */
  inStock?: boolean;
}

export type OrderStatus =
  | 'queued' //      tickets taken, looking for a listing on Portals
  | 'bought' //      gift bought on Portals, about to be sent
  | 'sending' //     sent to Telegram, waiting for confirmation
  | 'delivered' //   arrived in the player's Telegram
  | 'refunded' //    could not buy; tickets returned
  | 'attention'; //  bought but not delivered; needs a human

export interface ApiOrder {
  id: string;
  kind: 'buy' | 'lucky';
  slug: string;
  name: string;
  image: string;
  priceTickets: number;
  status: OrderStatus;
  /** Gift number in its collection, once bought. */
  giftNumber: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface OrdersResponse {
  orders: ApiOrder[];
}

export interface BuyResponse {
  order: ApiOrder;
  balance: number;
}

export interface LuckyResponse {
  won: boolean;
  /** Uniform roll in [0, rollSpace); the player wins when roll < chanceRoll. */
  roll: number;
  chanceRoll: number;
  rollSpace: number;
  stake: number;
  balance: number;
  order: ApiOrder | null;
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
