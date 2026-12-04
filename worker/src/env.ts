import type { Bank } from './bank';
import type { ChartTable } from './chart';
import type { CrashTable, Honeypot, RouletteTable } from './live';

export interface Env {
  BANK: DurableObjectNamespace<Bank>;
  ROULETTE: DurableObjectNamespace<RouletteTable>;
  HONEYPOT: DurableObjectNamespace<Honeypot>;
  CRASH: DurableObjectNamespace<CrashTable>;
  CHART: DurableObjectNamespace<ChartTable>;

  BOT_USERNAME: string;
  WEB_URL: string;
  PORTALS_BASE: string;
  TICKET_USD_MICROS: string;
  PRICE_BUFFER_BPS: string;
  TICKETS_PER_AD: string;
  TICKETS_PER_TASK?: string;
  TASKS_DAILY_CAP?: string;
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
  /** Smallest and largest stake per game round, tickets. */
  GAME_MIN_BET?: string;
  GAME_MAX_BET?: string;
  /** Tickets credited per Telegram Star. */
  TICKETS_PER_STAR?: string;
  /** House share kept on GRAM top-ups, basis points. */
  TOPUP_FEE_BPS?: string;
  /** Optional toncenter.com API key; without it requests are limited to 1 per second. */
  TONCENTER_KEY?: string;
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
  /** Shared with the userbot daemon (userbot/): it reports gifts and takes delivery jobs with it. */
  USERBOT_SECRET?: string;
}

export function int(value: string | null | undefined, fallback: number): number {
  if (value === null || value === undefined || value.trim() === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

export function roulette(env: Env) {
  return env.ROULETTE.get(env.ROULETTE.idFromName('main'));
}

export function crash(env: Env) {
  return env.CRASH.get(env.CRASH.idFromName('main'));
}

export function chart(env: Env) {
  return env.CHART.get(env.CHART.idFromName('main'));
}

export function honeypot(env: Env) {
  return env.HONEYPOT.get(env.HONEYPOT.idFromName('main'));
}

export function bank(env: Env) {
  return env.BANK.get(env.BANK.idFromName('main'));
}
