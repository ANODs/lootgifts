// Market cache: one JSON blob in the Bank's kv table, refreshed by cron.
// Prices in tickets are computed on read, so changing the pricing vars
// takes effect without waiting for the next sync.

import type { MarketItem, MarketResponse } from '@lootgifts/shared/api';
import { priceInTickets, toMicros } from '@lootgifts/shared/pricing';
import { bank, int, type Env } from './env';
import { giftThumb, portals } from './portals';

interface Snapshot {
  updatedAt: number;
  gramUsd: string;
  items: { id: string; slug: string; name: string; floor: string; supply: number; isNew: boolean }[];
}

const KEY = 'market:v1';

export async function syncMarket(env: Env): Promise<{ items: number }> {
  const config = await portals.config(env);
  // Free plan allows one request per second.
  await new Promise((r) => setTimeout(r, 1100));
  const collections = await portals.collections(env);
  const items = collections
    .filter((c) => !c.is_premarket && Number(c.floor_price) > 0)
    .map((c) => ({
      id: c.id,
      slug: c.short_name,
      name: c.name,
      floor: String(Number(c.floor_price)),
      supply: Number(c.supply) || 0,
      isNew: Boolean(c.is_new),
    }))
    .sort((a, b) => Number(a.floor) - Number(b.floor));
  const snapshot: Snapshot = {
    updatedAt: Math.floor(Date.now() / 1000),
    gramUsd: config.usd_course,
    items,
  };
  await bank(env).setKv(KEY, JSON.stringify(snapshot));
  return { items: items.length };
}

export async function readMarket(env: Env): Promise<MarketResponse> {
  const raw = await bank(env).getKv(KEY);
  if (!raw) return { updatedAt: 0, gramUsd: '0', items: [] };
  const s = JSON.parse(raw) as Snapshot;
  const params = {
    ticketUsdMicros: int(env.TICKET_USD_MICROS, 100),
    bufferBps: int(env.PRICE_BUFFER_BPS, 1500),
  };
  const gramUsdMicros = toMicros(s.gramUsd);
  const items: MarketItem[] = s.items.map((i) => ({
    id: i.id,
    slug: i.slug,
    name: i.name,
    image: giftThumb(i.slug),
    floorGram: i.floor,
    priceTickets: priceInTickets(toMicros(i.floor), gramUsdMicros, params),
    supply: i.supply,
    isNew: i.isNew,
  }));
  return { updatedAt: s.updatedAt, gramUsd: s.gramUsd, items: items.filter((i) => i.priceTickets > 0) };
}
