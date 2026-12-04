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
  ticketsPerTask: number;
  tasksDailyCap: number;
  welcomeTickets: number;
  lucky: LuckyParams;
  /** AdsGram block ids; empty string until the platform is approved. */
  adsgram: { rewardBlockId: string; taskBlockId: string };
  games: GameLimits;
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
  | 'topup'
  | 'author'
  | 'referral'
  | 'pile_throw'
  | 'pile_royalty'
  | 'pile_prize'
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
  | 'attention' //  bought but not delivered; needs a human
  | 'stocked'; //    house order: bought into the pile's stock, not sent to anyone

export interface ApiOrder {
  id: string;
  kind: 'buy' | 'lucky' | 'case';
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
  /** Gifts the house holds (the pile's): bought for tickets, they arrive at once. */
  stock?: import('./pile').StockItem[];
}

export interface StockBuyResponse {
  order: ApiOrder;
  balance: number;
}

export interface ApiError {
  error: string;
  message?: string;
}

// --- Games -------------------------------------------------------------

/** Enough to recompute a round once the server seed is revealed. */
export interface RoundProof {
  nonce: number;
  clientSeed: string;
  serverSeedHash: string;
}

export interface RouletteSpinResponse {
  pocket: number;
  staked: number;
  /** Total returned, winning stakes included. */
  payout: number;
  balance: number;
  proof: RoundProof;
}

export interface PokerHandView {
  id: string;
  bet: number;
  /** Five cards 0–51 currently on the table. */
  cards: number[];
  /** Set once drawn. */
  rank: import('./poker').HandRank | null;
  payout: number | null;
  proof: RoundProof;
}

export interface PokerResponse {
  hand: PokerHandView | null;
  balance: number;
}

export interface GameLimits {
  minBet: number;
  maxBet: number;
}

export interface MinesView {
  id: string;
  bet: number;
  mines: number;
  /** Safe tiles opened so far (0–24). */
  revealed: number[];
  status: 'active' | 'lost' | 'cashed';
  /** Current multiplier, hundredths. */
  multiplier: number;
  /** Multiplier after one more safe tile, hundredths; null when none are left. */
  next: number | null;
  payout: number | null;
  /** Mine tiles, shown once the game is over. */
  layout: number[] | null;
  /** The tile that blew up, on the reveal that lost. */
  hit?: number | null;
  proof: RoundProof;
}

export interface PlinkoResponse {
  /** 0 = left, 1 = right, one per row. */
  path: number[];
  bin: number;
  /** Hundredths. */
  multiplier: number;
  payout: number;
  bet: number;
  balance: number;
  proof: RoundProof;
}

export interface SlotsResponse {
  /** Where each reel stopped: the index of its top row on the strip. */
  stops: number[];
  wins: { line: number; symbol: string; count: number; pay: number }[];
  /** Hundredths of the bet over all lines. */
  multiplier: number;
  payout: number;
  bet: number;
  balance: number;
  proof: RoundProof;
}

// --- Cases ---------------------------------------------------------------

export interface CaseItemView {
  kind: 'gift' | 'tickets';
  /** Parts per million. */
  chance: number;
  /** What the prize is worth in tickets today. */
  value: number;
  name: string;
  image: string | null;
  slug: string | null;
  collectionId: string | null;
  amount: number | null;
}

export interface CaseCard {
  id: string;
  name: string;
  /** null for the house's own cases. */
  author: { id: number; name: string } | null;
  /** Today's price in tickets; follows the gift prices. */
  price: number;
  /** Return to player, basis points. */
  rtp: number;
  opens: number;
  /** Every gift in it can be bought right now. */
  inStock: boolean;
  items: CaseItemView[];
}

/** Someone just opened a case and got this. */
export interface CaseDrop {
  id: number;
  player: string;
  caseId: string;
  caseName: string;
  item: CaseItemView;
  ts: number;
}

export interface CasesResponse {
  ours: CaseCard[];
  popular: CaseCard[];
  mine: CaseCard[];
  drops: CaseDrop[];
}

/** Most cases one request may open. */
export const CASE_OPEN_MAX = 10;

/** Several opens at once, in order; `balance` is after all of them. */
export interface CaseOpenManyResponse {
  opens: CaseOpenResponse[];
  balance: number;
}

export interface CaseOpenResponse {
  index: number;
  /** Uniform in [0, 1 000 000); the prize is where it falls on the cumulative chances. */
  roll: number;
  item: CaseItemView;
  price: number;
  balance: number;
  order: ApiOrder | null;
  proof: RoundProof;
}
