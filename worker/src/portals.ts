// Portals Partners API client: https://docs.portals.tg/developers/api/
// Free plan: 1 request per second per key, so calls are kept few and sequential.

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

export class PortalsError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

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
  if (!res.ok) throw new PortalsError(res.status, `Portals ${path} -> ${res.status}: ${text.slice(0, 200)}`);
  return JSON.parse(text) as T;
}

export const portals = {
  config: (env: Env) => call<PortalsConfig>(env, '/market/config'),
  collections: async (env: Env) =>
    (await call<{ collections: PortalsCollection[] }>(env, '/collections/preview')).collections,
};

/** Small collection preview hosted by Fragment (≈4 KB WebP). */
export function giftThumb(slug: string): string {
  return `https://fragment.com/file/gifts/${encodeURIComponent(slug)}/thumb.webp`;
}
