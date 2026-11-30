import type { Bank } from './bank';

export interface Env {
  BANK: DurableObjectNamespace<Bank>;

  BOT_USERNAME: string;
  WEB_URL: string;
  PORTALS_BASE: string;
  TICKET_USD_MICROS: string;
  PRICE_BUFFER_BPS: string;
  TICKETS_PER_AD: string;
  ADS_DAILY_CAP: string;
  ADS_COOLDOWN_SEC: string;
  WELCOME_TICKETS: string;
  ADSGRAM_REWARD_BLOCK: string;
  ADSGRAM_TASK_BLOCK: string;
  /** "1" lets the client confirm an ad itself when AdsGram's reward URL is unavailable. */
  ADS_CLIENT_CLAIM?: string;
  /** "1" opens buying and Lucky Buy; anything else shows every gift as out of stock. */
  ORDERS_ENABLED?: string;
  /** ISO time from which orders open on their own, even with ORDERS_ENABLED off. */
  ORDERS_OPEN_AT?: string;
  /** Most GRAM all orders together may spend in one UTC day. */
  MAX_GRAM_PER_DAY?: string;
  /** How far above the quoted floor an order may still buy, basis points. */
  MAX_SLIPPAGE_BPS?: string;
  /** Telegram id that gets a message when a bought gift could not be delivered. */
  OWNER_ID?: string;

  // Secrets
  BOT_TOKEN: string;
  SESSION_SECRET: string;
  WEBHOOK_SECRET: string;
  ADSGRAM_SECRET: string;
  PORTALS_API_KEY: string;
}

export function int(value: string | null | undefined, fallback: number): number {
  if (value === null || value === undefined || value.trim() === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

export function bank(env: Env) {
  return env.BANK.get(env.BANK.idFromName('main'));
}
