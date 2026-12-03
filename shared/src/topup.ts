// Ticket packs sold for Telegram Stars. Bigger packs carry a bonus.

export interface StarPack {
  id: string;
  stars: number;
  /** Extra tickets on top of the base rate, percent. */
  bonusPct: number;
}

export const STAR_PACKS: StarPack[] = [
  { id: 's50', stars: 50, bonusPct: 0 },
  { id: 's100', stars: 100, bonusPct: 5 },
  { id: 's250', stars: 250, bonusPct: 10 },
  { id: 's500', stars: 500, bonusPct: 15 },
  { id: 's1000', stars: 1000, bonusPct: 20 },
];

export function packTickets(p: StarPack, ticketsPerStar: number): number {
  return Math.floor((p.stars * ticketsPerStar * (100 + p.bonusPct)) / 100);
}

export interface TopupOptions {
  stars: (StarPack & { tickets: number })[];
  gram: { ticketsPerGram: number; minGram: number } | null;
}

export interface GramTopup {
  id: string;
  /** Where to send GRAM; the id goes in the transfer comment. */
  address: string;
  ticketsPerGram: number;
  minGram: number;
}

export interface TopupStatus {
  status: 'pending' | 'credited' | 'expired';
  tickets: number | null;
  balance: number;
}
