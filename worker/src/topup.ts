// Buying tickets: Telegram Stars through a bot invoice, and GRAM sent straight
// to the prize fund on Portals with a deposit id the player puts in the comment.

import { packTickets, STAR_PACKS, type GramTopup, type TopupOptions } from '@lootgifts/shared/topup';
import { toMicros } from '@lootgifts/shared/pricing';
import { SNAPSHOT_KEY, type Snapshot } from './catalog';
import { bank, int, type Env } from './env';
import { portals } from './portals';
import { botCall, notify } from './telegram';

const MIN_GRAM = 0.5;

export function ticketsPerStar(env: Env) {
  return int(env.TICKETS_PER_STAR, 100);
}

async function snapshot(env: Env): Promise<Snapshot | null> {
  const raw = await bank(env).getKv(SNAPSHOT_KEY);
  return raw ? (JSON.parse(raw) as Snapshot) : null;
}

/** Tickets per 1 GRAM at today's rate, minus the house share. */
export async function ticketsPerGram(env: Env): Promise<number> {
  const s = await snapshot(env);
  if (!s) return 0;
  const usd = toMicros(s.gramUsd); // micro-USD per GRAM
  const ticket = int(env.TICKET_USD_MICROS, 100);
  const fee = int(env.TOPUP_FEE_BPS, 500);
  return Math.floor(((usd / ticket) * (10_000 - fee)) / 10_000);
}

export async function topupOptions(env: Env): Promise<TopupOptions> {
  const s = await snapshot(env);
  const tpg = await ticketsPerGram(env);
  return {
    stars: STAR_PACKS.map((p) => ({ ...p, tickets: packTickets(p, ticketsPerStar(env)) })),
    gram: s?.depositWallet && tpg > 0 ? { ticketsPerGram: tpg, minGram: MIN_GRAM } : null,
  };
}

// --- Stars -----------------------------------------------------------------

export async function starsInvoice(env: Env, userId: number, packId: string): Promise<string | null> {
  const pack = STAR_PACKS.find((p) => p.id === packId);
  if (!pack) return null;
  const tickets = packTickets(pack, ticketsPerStar(env));
  return botCall<string>(env, 'createInvoiceLink', {
    title: `${tickets.toLocaleString('ru-RU')} билетов`,
    description: `Билеты Loot Gifts для игр и маркета${pack.bonusPct ? ` (+${pack.bonusPct}% бонус)` : ''}.`,
    payload: `stars:${userId}:${pack.id}`,
    currency: 'XTR',
    prices: [{ label: `${tickets} билетов`, amount: pack.stars }],
  });
}

function parsePayload(payload: string) {
  const [kind, uid, packId] = payload.split(':');
  const pack = STAR_PACKS.find((p) => p.id === packId);
  if (kind !== 'stars' || !pack || !/^\d+$/.test(uid)) return null;
  return { userId: Number(uid), pack };
}

export interface PreCheckout {
  id: string;
  from: { id: number };
  currency: string;
  total_amount: number;
  invoice_payload: string;
}

export async function answerPreCheckout(env: Env, q: PreCheckout): Promise<void> {
  const p = parsePayload(q.invoice_payload);
  const ok = !!p && q.currency === 'XTR' && q.total_amount === p.pack.stars && q.from.id === p.userId;
  await botCall(env, 'answerPreCheckoutQuery', {
    pre_checkout_query_id: q.id,
    ok,
    ...(ok ? {} : { error_message: 'Счёт устарел. Откройте пополнение в приложении ещё раз.' }),
  });
}

export interface SuccessfulPayment {
  currency: string;
  total_amount: number;
  invoice_payload: string;
  telegram_payment_charge_id: string;
}

export async function creditStarsPayment(
  env: Env,
  from: { id: number; first_name: string },
  pay: SuccessfulPayment,
): Promise<void> {
  const p = parsePayload(pay.invoice_payload);
  if (!p || pay.currency !== 'XTR') {
    console.error('unexpected payment', pay.invoice_payload, pay.currency);
    return;
  }
  // Telegram already took the Stars: credit what was actually paid, at the pack's rate.
  const tickets = Math.floor((packTickets(p.pack, ticketsPerStar(env)) * pay.total_amount) / p.pack.stars);
  const r = await bank(env).creditStars(from.id, from.first_name, pay.total_amount, tickets, pay.telegram_payment_charge_id);
  if (r.applied) {
    await notify(env, from.id, `✅ +${tickets.toLocaleString('ru-RU')} билетов. Баланс: ${r.balance.toLocaleString('ru-RU')}.`);
  }
}

// --- GRAM ------------------------------------------------------------------

export async function startGramTopup(env: Env, userId: number): Promise<GramTopup | null> {
  const s = await snapshot(env);
  const tpg = await ticketsPerGram(env);
  if (!s?.depositWallet || tpg <= 0) return null;
  const { id } = await portals.deposit(env);
  await bank(env).createGramTopup(userId, id);
  return { id, address: s.depositWallet, ticketsPerGram: tpg, minGram: MIN_GRAM };
}

interface TonTx {
  hash: string;
  now: number;
  in_msg?: {
    value?: string;
    bounced?: boolean;
    message_content?: { decoded?: { comment?: string } };
  };
  description?: { aborted?: boolean };
}


/** An incoming transfer, the same whichever API reported it. */
interface Incoming {
  hash: string;
  now: number;
  nano: number;
  comment: string | null;
  ok: boolean;
}

/**
 * Latest incoming transfers to `account`. Cloudflare shares IPs between many
 * sites, so keyless public APIs often answer 429: try toncenter, then tonapi,
 * each with one retry.
 */
async function incomingTransfers(env: Env, account: string): Promise<{ via: string; list: Incoming[]; errors: string[] }> {
  const errors: string[] = [];
  const attempt = async <T>(name: string, url: string, headers: Record<string, string>, parse: (j: T) => Incoming[]) => {
    for (let i = 0; i < 2; i++) {
      const res = await fetch(url, { headers });
      if (res.ok) return parse((await res.json()) as T);
      errors.push(`${name} ${res.status}`);
      if (res.status !== 429 && res.status < 500) return null;
      await new Promise((r) => setTimeout(r, 1200));
    }
    return null;
  };

  const tc = await attempt<{ transactions: TonTx[] }>(
    'toncenter',
    `https://toncenter.com/api/v3/transactions?account=${account}&limit=100&sort=desc`,
    env.TONCENTER_KEY ? { 'X-API-Key': env.TONCENTER_KEY } : {},
    (j) =>
      (j.transactions ?? []).map((t) => ({
        hash: t.hash,
        now: t.now,
        nano: Number(t.in_msg?.value ?? 0),
        comment: t.in_msg?.message_content?.decoded?.comment?.trim() ?? null,
        ok: !t.in_msg?.bounced && !t.description?.aborted,
      })),
  );
  if (tc) return { via: 'toncenter', list: tc, errors };

  interface TonapiTx {
    hash: string;
    utime: number;
    aborted?: boolean;
    in_msg?: { value?: number; bounced?: boolean; decoded_op_name?: string; decoded_body?: { text?: string } };
  }
  const ta = await attempt<{ transactions: TonapiTx[] }>(
    'tonapi',
    `https://tonapi.io/v2/blockchain/accounts/${account}/transactions?limit=100`,
    {},
    (j) =>
      (j.transactions ?? []).map((t) => ({
        hash: t.hash,
        now: t.utime,
        nano: Number(t.in_msg?.value ?? 0),
        comment: t.in_msg?.decoded_op_name === 'text_comment' ? (t.in_msg.decoded_body?.text?.trim() ?? null) : null,
        ok: !t.in_msg?.bounced && !t.aborted,
      })),
  );
  if (ta) return { via: 'tonapi', list: ta, errors };
  return { via: 'none', list: [], errors };
}

/**
 * Looks for pending deposit ids among the latest transfers to the Portals deposit
 * wallet. The wallet receives a few transfers a minute, so the last 100 cover
 * well over the time a player needs to pay.
 */
export async function scanGramTopups(env: Env, force = false): Promise<number> {
  const b = bank(env);
  const pending = await b.pendingGramTopups();
  if (!pending.length) return 0;
  const now = Date.now();
  const last = Number((await b.getKv('gram-scan-at')) ?? 0);
  if (!force && now - last < 5000) return 0;
  await b.setKv('gram-scan-at', String(now));

  const s = await snapshot(env);
  if (!s?.depositWallet) return 0;
  const { list, errors } = await incomingTransfers(env, s.depositWallet);
  if (!list.length && errors.length) console.error('gram scan', errors.join(', '));
  const ids = new Map(pending.map((p) => [p.id, p]));
  const tpg = await ticketsPerGram(env);
  let credited = 0;
  for (const tx of list) {
    const p = tx.comment ? ids.get(tx.comment) : undefined;
    if (!p || !tx.ok || !(tx.nano > 0) || tx.now < p.createdAt - 60) continue;
    const r = await b.creditGram(p.id, tx.nano, tx.hash, tpg);
    if (r?.applied) {
      credited++;
      await notify(
        env,
        p.userId,
        `✅ Пополнение ${(tx.nano / 1e9).toLocaleString('ru-RU')} GRAM зачислено. Баланс: ${r.balance.toLocaleString('ru-RU')} билетов.`,
      );
    }
  }
  return credited;
}

/** Owner's look at the GRAM scan: which API answered and which pending ids it saw. */
export async function scanGramDiagnose(env: Env) {
  const pending = await bank(env).pendingGramTopups();
  const s = await snapshot(env);
  const r = await incomingTransfers(env, s?.depositWallet ?? '');
  const ids = new Set(pending.map((p) => p.id));
  return {
    depositWallet: s?.depositWallet ?? null,
    via: r.via,
    errors: r.errors,
    count: r.list.length,
    newest: r.list[0]?.now ?? null,
    oldest: r.list.at(-1)?.now ?? null,
    pending,
    matches: r.list.filter((t) => t.comment && ids.has(t.comment)),
    withComments: r.list.filter((t) => t.comment).length,
  };
}
