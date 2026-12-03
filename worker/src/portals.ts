// Portals Partners API client: https://docs.portals.tg/developers/api/
// Free plan: 1 request per second per key, so callers space their calls.

import type { Env } from './env';

export interface PortalsCollection {
  id: string;
  name: string;
  short_name: string;
  floor_price: string;
  supply: string;
  day_volume: string;
  is_new: boolean;
  is_premarket: boolean;
}

export interface PortalsConfig {
  commission: string;
  withdrawal_fee: string;
  usd_course: string;
  deposit_wallet: string;
}

export interface PortalsNft {
  id: string;
  name: string;
  external_collection_number: number;
  price?: string;
  status: 'listed' | 'unlisted' | 'withdrawn' | 'auction' | 'deleted';
  unlocks_at?: string;
  tg_id?: string;
}

export interface BuyResult {
  total_purchased: number;
  total_spent?: string;
  purchase_results?: { id: string; status?: string; price?: string; reason?: string; error_message?: string }[];
  invalid_nfts?: { id: string; reason: string }[];
  updated_nfts?: { id: string; current_price: string; old_price: string }[];
}

export type WithdrawalStatus = 'pending' | 'completed' | 'errored' | 'recovered' | 'unknown';

export class PortalsError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export const PORTALS_GAP_MS = 1100;
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function call<T>(env: Env, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(env.PORTALS_BASE + path, {
    ...init,
    headers: {
      Authorization: `partners ${env.PORTALS_API_KEY}`,
      Accept: 'application/json',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
  });
  const text = await res.text();
  if (!res.ok) {
    let code = `HTTP_${res.status}`;
    try {
      code = (JSON.parse(text) as { code?: string }).code ?? code;
    } catch {
      /* not JSON */
    }
    throw new PortalsError(res.status, code, `Portals ${path} -> ${res.status} ${code}: ${text.slice(0, 200)}`);
  }
  return JSON.parse(text) as T;
}

export const portals = {
  config: (env: Env) => call<PortalsConfig>(env, '/market/config'),
  wallet: (env: Env) => call<{ balance: string; frozen_funds: string }>(env, '/users/wallets/'),
  collections: async (env: Env) =>
    (await call<{ collections: PortalsCollection[] }>(env, '/collections/preview')).collections,

  /** Cheapest listings of a collection up to maxPrice (GRAM, decimal string). */
  cheapest: async (env: Env, collectionId: string, maxPrice: string, limit = 10) => {
    const q = new URLSearchParams({
      collection_id: collectionId,
      status: 'listed',
      sort_by: 'price asc',
      max_price: maxPrice,
      limit: String(limit),
    });
    return (await call<{ results: PortalsNft[] }>(env, `/nfts/search?${q}`)).results;
  },

  /** A fresh deposit id: GRAM sent to the deposit wallet with it as the comment lands on our balance. */
  deposit: (env: Env) => call<{ id: string }>(env, '/deposits', { method: 'POST', body: '{}' }),

  buy: (env: Env, id: string, price: string) =>
    call<BuyResult>(env, '/nfts', { method: 'POST', body: JSON.stringify({ nft_details: [{ id, price }] }) }),

  /** Sends a gift we own on Portals to a Telegram account. */
  withdraw: async (env: Env, nftId: string, recipientId: number) =>
    (
      await call<{ withdrawals_ids: number[] }>(env, '/nfts/withdraw', {
        method: 'POST',
        // unsafe_transfer: deliver to Telegram even when the recipient has never opened Portals.
        body: JSON.stringify({ gift_ids: [nftId], recipient_id: recipientId, unsafe_transfer: true }),
      })
    ).withdrawals_ids[0],

  withdrawalStatus: async (env: Env, id: number) => {
    const r = await call<{ statuses: { id: number; status: WithdrawalStatus; details?: string }[] }>(
      env,
      `/nfts/withdrawals/statuses?ids=${id}`,
    );
    return r.statuses.find((s) => s.id === id) ?? { id, status: 'unknown' as WithdrawalStatus };
  },
};

/** Small collection preview hosted by Fragment (≈4 KB WebP). */
export function giftThumb(slug: string): string {
  return `https://fragment.com/file/gifts/${encodeURIComponent(slug)}/thumb.webp`;
}
