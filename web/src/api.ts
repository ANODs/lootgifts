import type {
  ApiUser,
  AuthResponse,
  BuyResponse,
  LedgerResponse,
  LuckyResponse,
  MarketResponse,
  OrdersResponse,
  PublicConfig,
} from '@lootgifts/shared/api';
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
  /** The bot may message this player (they pressed Start or allowed it). */
  writeOk: boolean;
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
    if (!tg?.initData) return null;
    const r = await request<AuthResponse>('/api/auth', {
      method: 'POST',
      body: JSON.stringify({ initData: tg.initData }),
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
  adClaim: () => request<{ credited: boolean; balance: number }>('/api/ads/claim', { method: 'POST' }),
  orders: () => request<OrdersResponse>('/api/orders'),
  writeAccess: () => request<{ ok: boolean }>('/api/me/write-access', { method: 'POST' }),
  buy: (collectionId: string, key: string) =>
    request<BuyResponse>('/api/market/buy', { method: 'POST', body: JSON.stringify({ collectionId, key }) }),
  lucky: (collectionId: string, stake: number, key: string) =>
    request<LuckyResponse>('/api/market/lucky', { method: 'POST', body: JSON.stringify({ collectionId, stake, key }) }),
};

/** Idempotency key: a retried tap with the same key never pays twice. */
export function newKey(): string {
  const b = crypto.getRandomValues(new Uint8Array(12));
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}
