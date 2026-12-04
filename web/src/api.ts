import type { ChartBetView } from '@lootgifts/shared/chart';
import type {
  ApiUser,
  AuthResponse,
  BuyResponse,
  LedgerResponse,
  LuckyResponse,
  MarketResponse,
  OrdersResponse,
  CaseCard,
  CaseOpenManyResponse,
  CaseOpenResponse,
  CasesResponse,
  MinesView,
  PlinkoResponse,
  SlotsResponse,
  PokerResponse,
  PublicConfig,
  RouletteSpinResponse,
} from '@lootgifts/shared/api';
import type { FairRotation, FairState } from '@lootgifts/shared/fair';
import type { RouletteBet } from '@lootgifts/shared/roulette';
import type { CaseItemDef } from '@lootgifts/shared/cases';
import type { GramTopup, TopupOptions, TopupStatus } from '@lootgifts/shared/topup';
import type { DailyStatus, RewardsResponse } from '@lootgifts/shared/rewards';
import type { FreeCaseResponse, FreeOpenResponse } from '@lootgifts/shared/freecase';
import type { PileState, PileThrowResponse } from '@lootgifts/shared/pile';
import type { StockBuyResponse } from '@lootgifts/shared/api';
import { tg } from './tg';

const BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ?? '';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public data: unknown = null,
  ) {
    super(message);
  }
}

let token: string | null = null;

/** WebSocket address of a live table. */
export function liveUrl(game: 'roulette' | 'honeypot' | 'crash' | 'chart'): string {
  const http = BASE || location.origin;
  return `${http.replace(/^http/, 'ws')}/api/live/${game}/ws`;
}

/** WebSocket that tells the pile's viewers something changed. */
export function pileWsUrl(): string {
  const http = BASE || location.origin;
  return `${http.replace(/^http/, 'ws')}/api/pile/ws`;
}

/** Local development only: initData signed with the local test bot token. Never in a production build. */
export function devInitData(): string {
  return import.meta.env.DEV ? ((import.meta.env.VITE_DEV_INIT_DATA as string | undefined) ?? '') : '';
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(BASE + path, {
    ...init,
    headers: {
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init.headers,
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const code = (data as { error?: string }).error ?? 'http_' + res.status;
    const message = (data as { message?: string }).message ?? 'Сервер не ответил. Попробуйте ещё раз.';
    throw new ApiError(res.status, code, message, data);
  }
  return data as T;
}

export interface Me {
  user: ApiUser;
  balance: number;
  ads: { viewsToday: number; lastAt: number };
  tasksToday: number;
  /** The bot may message this player (they pressed Start or allowed it). */
  writeOk: boolean;
}

export interface Round {
  game: 'roulette' | 'poker' | 'mines' | 'plinko' | 'slots' | 'case';
  nonce: number;
  clientSeed: string;
  serverSeedHash: string;
  bet: number;
  payout: number;
  result: Record<string, unknown>;
  ts: number;
}

export interface AdStart {
  ok: boolean;
  reason?: 'cap' | 'cooldown' | 'no_user';
  viewsToday: number;
  retryAfterSec?: number;
}

export const api = {
  hasSession: () => token !== null,
  async login(): Promise<AuthResponse | null> {
    const initData = tg?.initData || devInitData();
    if (!initData) return null;
    const r = await request<AuthResponse>('/api/auth', {
      method: 'POST',
      body: JSON.stringify({ initData }),
    });
    token = r.token;
    return r;
  },
  config: () => request<PublicConfig>('/api/config'),
  market: () => request<MarketResponse>('/api/market'),
  me: () => request<Me>('/api/me'),
  ledger: () => request<LedgerResponse>('/api/ledger?limit=50'),
  adStart: async (): Promise<AdStart> => {
    try {
      return await request<AdStart>('/api/ads/start', { method: 'POST' });
    } catch (e) {
      // A refused start (daily cap, cooldown) comes back as 429 with the reason in the body.
      if (e instanceof ApiError && e.status === 429) return e.data as AdStart;
      throw e;
    }
  },
  taskClaim: () => request<{ credited: boolean; balance: number; today: number; reason?: string }>('/api/tasks/claim', { method: 'POST' }),
  rewards: () => request<RewardsResponse>('/api/rewards'),
  dailyClaim: () => request<{ balance: number; reward: number; daily: DailyStatus }>('/api/daily/claim', { method: 'POST' }),
  refClaim: () => request<{ balance: number; amount: number }>('/api/ref/claim', { method: 'POST' }),
  adClaim: () => request<{ credited: boolean; balance: number }>('/api/ads/claim', { method: 'POST' }),
  orders: () => request<OrdersResponse>('/api/orders'),
  writeAccess: () => request<{ ok: boolean }>('/api/me/write-access', { method: 'POST' }),
  fair: () => request<FairState>('/api/fair'),
  rotateSeed: (clientSeed?: string) =>
    request<FairRotation>('/api/fair/rotate', { method: 'POST', body: JSON.stringify({ clientSeed }) }),
  rounds: () => request<{ rounds: Round[] }>('/api/rounds'),
  spin: (bets: RouletteBet[]) =>
    request<RouletteSpinResponse>('/api/roulette/spin', { method: 'POST', body: JSON.stringify({ bets }) }),
  poker: () => request<PokerResponse>('/api/poker'),
  deal: (bet: number) => request<PokerResponse>('/api/poker/deal', { method: 'POST', body: JSON.stringify({ bet }) }),
  draw: (handId: string, hold: boolean[]) =>
    request<PokerResponse>('/api/poker/draw', { method: 'POST', body: JSON.stringify({ handId, hold }) }),
  crashBet: (amount: number, auto: number | null) =>
    request<{ balance: number }>('/api/live/crash/bet', { method: 'POST', body: JSON.stringify({ amount, auto }) }),
  chartBet: (col: number, row: number, amount: number) =>
    request<{ balance: number; bet: ChartBetView }>('/api/live/chart/bet', { method: 'POST', body: JSON.stringify({ col, row, amount }) }),
  crashCashout: () => request<{ balance: number; at: number }>('/api/live/crash/cashout', { method: 'POST' }),
  mines: () => request<{ game: MinesView | null; balance: number }>('/api/mines'),
  minesStart: (bet: number, mines: number) =>
    request<{ game: MinesView; balance: number }>('/api/mines/start', { method: 'POST', body: JSON.stringify({ bet, mines }) }),
  minesReveal: (gameId: string, tile: number) =>
    request<{ game: MinesView; balance: number }>('/api/mines/reveal', { method: 'POST', body: JSON.stringify({ gameId, tile }) }),
  minesCashout: (gameId: string) =>
    request<{ game: MinesView; balance: number }>('/api/mines/cashout', { method: 'POST', body: JSON.stringify({ gameId }) }),
  slots: (bet: number) => request<SlotsResponse>('/api/slots/spin', { method: 'POST', body: JSON.stringify({ bet }) }),
  plinko: (bet: number, risk: string) =>
    request<PlinkoResponse>('/api/plinko/drop', { method: 'POST', body: JSON.stringify({ bet, risk }) }),
  liveBet: (game: 'roulette' | 'honeypot', amount: number, color?: string) =>
    request<{ balance: number }>(`/api/live/${game}/bet`, { method: 'POST', body: JSON.stringify({ amount, color }) }),
  cases: () => request<CasesResponse>('/api/cases'),
  getCase: (id: string) => request<CaseCard>(`/api/cases/${encodeURIComponent(id)}`),
  createCase: (name: string, items: CaseItemDef[]) =>
    request<CaseCard>('/api/cases', { method: 'POST', body: JSON.stringify({ name, items }) }),
  openCase: (id: string, key: string) =>
    request<CaseOpenResponse>(`/api/cases/${encodeURIComponent(id)}/open`, { method: 'POST', body: JSON.stringify({ key }) }),
  openCases: (id: string, key: string, count: number) =>
    request<CaseOpenManyResponse>(`/api/cases/${encodeURIComponent(id)}/open`, { method: 'POST', body: JSON.stringify({ key, count }) }),
  free: () => request<FreeCaseResponse>('/api/free'),
  openFree: (key: string) => request<FreeOpenResponse>('/api/free/open', { method: 'POST', body: JSON.stringify({ key }) }),
  hideCase: (id: string) => request<{ ok: boolean }>(`/api/cases/${encodeURIComponent(id)}/hide`, { method: 'POST' }),
  topupOptions: () => request<TopupOptions>('/api/topup/options'),
  starsInvoice: (packId: string) =>
    request<{ link: string }>('/api/topup/stars', { method: 'POST', body: JSON.stringify({ packId }) }),
  gramTopup: () => request<GramTopup>('/api/topup/gram', { method: 'POST' }),
  gramStatus: (id: string) => request<TopupStatus>(`/api/topup/gram/${encodeURIComponent(id)}`),
  buy: (collectionId: string, key: string) =>
    request<BuyResponse>('/api/market/buy', { method: 'POST', body: JSON.stringify({ collectionId, key }) }),
  pile: () => request<PileState>('/api/pile'),
  pileThrow: (collectionId: string, key: string) =>
    request<PileThrowResponse>('/api/pile/throw', { method: 'POST', body: JSON.stringify({ collectionId, key }) }),
  pileClaim: () => request<{ balance: number; amount: number }>('/api/pile/claim', { method: 'POST' }),
  stockBuy: (stockId: string, key: string) =>
    request<StockBuyResponse>('/api/market/stock', { method: 'POST', body: JSON.stringify({ stockId, key }) }),
  lucky: (collectionId: string, stake: number, key: string) =>
    request<LuckyResponse>('/api/market/lucky', { method: 'POST', body: JSON.stringify({ collectionId, stake, key }) }),
};

/** Idempotency key: a retried tap with the same key never pays twice. */
export function newKey(): string {
  const b = crypto.getRandomValues(new Uint8Array(12));
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}
