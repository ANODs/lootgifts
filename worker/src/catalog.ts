// The market snapshot and the ticket prices derived from it. Pure functions,
// shared by the public /api/market route and by the Bank when it takes an order.

import type { MarketItem } from '@lootgifts/shared/api';
import { priceInTickets, toMicros } from '@lootgifts/shared/pricing';
import { int, type Env } from './env';
import { giftThumb } from './portals';

export const SNAPSHOT_KEY = 'market:v1';

export interface Snapshot {
  updatedAt: number;
  gramUsd: string;
  /** Portals fee for sending one gift to Telegram, GRAM. */
  withdrawalFee: string;
  /** Portals wallet that takes GRAM deposits (the comment says whose). */
  depositWallet?: string;
  items: { id: string; slug: string; name: string; floor: string; supply: number; isNew: boolean }[];
}

export function pricing(env: Env) {
  return {
    ticketUsdMicros: int(env.TICKET_USD_MICROS, 100),
    bufferBps: int(env.PRICE_BUFFER_BPS, 1500),
  };
}

/**
 * Most we agree to pay on Portals for an order, micro-GRAM: the floor seen when
 * the price was quoted plus the allowed slippage. Never above what the ticket
 * price covers, because the buffer is larger than the slippage.
 */
export function maxGramMicros(floor: string, env: Env): number {
  const slippage = int(env.MAX_SLIPPAGE_BPS, 500);
  return Math.floor((toMicros(floor) * (10_000 + slippage)) / 10_000);
}

export function toItem(s: Snapshot, i: Snapshot['items'][number], env: Env): MarketItem {
  return {
    id: i.id,
    slug: i.slug,
    name: i.name,
    image: giftThumb(i.slug),
    floorGram: i.floor,
    priceTickets: priceInTickets(toMicros(i.floor), toMicros(s.gramUsd), pricing(env), toMicros(s.withdrawalFee ?? '0.45')),
    supply: i.supply,
    isNew: i.isNew,
  };
}

export function microsToDecimal(micros: number): string {
  const whole = Math.floor(micros / 1_000_000);
  const frac = String(micros % 1_000_000).padStart(6, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : String(whole);
}
