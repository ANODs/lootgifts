// Market cache: one JSON blob in the Bank's kv table, refreshed by cron along
// with the Portals balance that funds prizes.

import type { MarketResponse } from '@lootgifts/shared/api';
import { SNAPSHOT_KEY, type Snapshot } from './catalog';
import { bank, type Env } from './env';
import { portals, PORTALS_GAP_MS, sleep } from './portals';

export async function syncMarket(env: Env): Promise<{ items: number; fundGram: string }> {
  const config = await portals.config(env);
  await sleep(PORTALS_GAP_MS);
  const collections = await portals.collections(env);
  await sleep(PORTALS_GAP_MS);
  const wallet = await portals.wallet(env);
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
    withdrawalFee: config.withdrawal_fee,
    depositWallet: config.deposit_wallet,
    items,
  };
  const b = bank(env);
  await b.setKv(SNAPSHOT_KEY, JSON.stringify(snapshot));
  await b.setFund(wallet.balance);
  return { items: items.length, fundGram: wallet.balance };
}

export async function readMarket(env: Env): Promise<MarketResponse> {
  return bank(env).market();
}
