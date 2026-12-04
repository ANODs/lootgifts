// Cases: a set of prizes with chances. Prizes are Portals gifts (bought and sent
// when they drop) or plain tickets. Nobody sets a case's price by hand: it is
// the expected value of its prizes at today's gift prices, divided by the
// return-to-player, so it moves with the market and no design can beat it.
//
// Anyone can build a case. On every opening of a player's case, its author
// earns a share of the price.

/** Chances are parts per million; a case's chances sum to exactly 1 000 000. */
export const PPM = 1_000_000;

/** Return to player, basis points. Players' cases return less: part goes to the author. */
export const CASE_RTP_OURS_BPS = 9200;
export const CASE_RTP_USER_BPS = 9000;
/** Author's share of each opening of their case, basis points of the price. */
export const CASE_AUTHOR_BPS = 300;

export const CASE_MIN_ITEMS = 2;
export const CASE_MAX_ITEMS = 12;
/** Smallest chance one prize may have: 0.01%. */
export const CASE_MIN_CHANCE = 100;
export const CASE_MAX_TICKETS_ITEM = 1_000_000;
export const CASE_NAME_MAX = 32;

export type CaseItemDef =
  | { kind: 'gift'; collectionId: string; chance: number }
  | { kind: 'tickets'; amount: number; chance: number };

/** Validates a case design; returns an error in Russian or null. */
export function validateCase(name: string, items: CaseItemDef[]): string | null {
  const n = name.trim();
  if (n.length < 2 || n.length > CASE_NAME_MAX) return `Название — от 2 до ${CASE_NAME_MAX} символов.`;
  if (!Array.isArray(items) || items.length < CASE_MIN_ITEMS || items.length > CASE_MAX_ITEMS) {
    return `В кейсе от ${CASE_MIN_ITEMS} до ${CASE_MAX_ITEMS} призов.`;
  }
  if (!items.some((i) => i.kind === 'gift')) return 'Добавьте хотя бы один подарок.';
  let sum = 0;
  const gifts = new Set<string>();
  for (const i of items) {
    if (!Number.isInteger(i.chance) || i.chance < CASE_MIN_CHANCE) return 'Шанс каждого приза — не меньше 0,01%.';
    sum += i.chance;
    if (i.kind === 'gift') {
      if (typeof i.collectionId !== 'string' || !i.collectionId) return 'Неизвестный подарок.';
      if (gifts.has(i.collectionId)) return 'Один подарок добавлен дважды.';
      gifts.add(i.collectionId);
    } else if (i.kind === 'tickets') {
      if (!Number.isInteger(i.amount) || i.amount < 1 || i.amount > CASE_MAX_TICKETS_ITEM) return 'Билетный приз — от 1 до 1 000 000.';
    } else return 'Неизвестный тип приза.';
  }
  if (sum !== PPM) return 'Сумма шансов должна быть ровно 100%.';
  return null;
}

/**
 * Price in tickets for the given prize values (tickets each, same order as items).
 * Rounded up, so the return never exceeds the RTP.
 */
export function casePrice(items: { chance: number }[], values: number[], rtpBps: number): number {
  let ev = 0; // tickets × ppm
  items.forEach((it, i) => (ev += it.chance * values[i]));
  return Math.max(1, Math.ceil((ev * 10_000) / (PPM * rtpBps)));
}

/** Index of the prize for a roll in [0, PPM). */
export function pickItem(items: { chance: number }[], roll: number): number {
  let acc = 0;
  for (let i = 0; i < items.length; i++) {
    acc += items[i].chance;
    if (roll < acc) return i;
  }
  return items.length - 1;
}

export function authorShare(price: number): number {
  return Math.floor((price * CASE_AUTHOR_BPS) / 10_000);
}

/** "12.5%" from parts per million. */
export function fmtChance(ppm: number): string {
  const p = ppm / 10_000;
  if (p > 0 && p < 0.01) return `${p.toFixed(3)}%`;
  return `${p >= 10 ? p.toFixed(1).replace(/\.0$/, '') : p >= 1 ? p.toFixed(2).replace(/0$/, '').replace(/\.0$/, '') : p.toFixed(2)}%`;
}
