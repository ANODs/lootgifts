// How cases look: prize rarity by chance, and a colour theme per case.

import type { CaseCard, CaseItemView } from '@lootgifts/shared/api';

export interface Rarity {
  label: string;
  color: string;
  /** Deeper shade for gradients. */
  deep: string;
}

export const RARITY = {
  legend: { label: 'Легенда', color: '#ffc547', deep: '#7a4b00' },
  epic: { label: 'Эпик', color: '#ff5c9a', deep: '#6b0f3a' },
  rare: { label: 'Редкий', color: '#b07bff', deep: '#3d1a7a' },
  uncommon: { label: 'Необычный', color: '#5fa8ff', deep: '#123a73' },
  common: { label: 'Обычный', color: '#8f86a8', deep: '#2a2438' },
} satisfies Record<string, Rarity>;

/** A prize's rarity from its chance (parts per million). */
export function rarity(it: Pick<CaseItemView, 'chance'>): Rarity {
  if (it.chance <= 2_000) return RARITY.legend; // ≤ 0.2%
  if (it.chance <= 10_000) return RARITY.epic; // ≤ 1%
  if (it.chance <= 50_000) return RARITY.rare; // ≤ 5%
  if (it.chance <= 200_000) return RARITY.uncommon; // ≤ 20%
  return RARITY.common;
}

export interface Theme {
  /** Two stops for the card's ground. */
  from: string;
  to: string;
  /** Glow and accents. */
  accent: string;
}

/** The case's colours, from its rarest prize. */
export function themeOf(c: CaseCard): Theme {
  const top = c.items.reduce((a, b) => (b.chance < a.chance ? b : a), c.items[0]);
  const r = rarity(top);
  return { from: r.deep, to: '#160f22', accent: r.color };
}

/** The most valuable prize. */
export function topPrize(c: CaseCard): CaseItemView {
  return c.items.reduce((a, b) => (b.value > a.value ? b : a), c.items[0]);
}

/**
 * Unbounded is wide: a case title gets 22 px only when it is short and has no
 * long word, otherwise 18 px (about 10 letters a line), two lines at most.
 */
export function caseTitleClass(name: string, compact = false): string {
  const longest = Math.max(0, ...name.split(/\s+/).map((w) => [...w].length));
  return !compact && name.length <= 10 && longest <= 7 ? 'text-[22px] leading-[28px]' : 'text-[18px] leading-[23px]';
}
