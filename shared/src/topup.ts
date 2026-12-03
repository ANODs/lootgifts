// Ticket packs sold for Telegram Stars. Bigger packs carry a bonus.
//
// A Star nets the house $0.01009 in the worst case (shared/src/economy.ts:
// $0.013 payout, −3% withdrawal, −20% Telegram affiliate commission), i.e.
// 100.9 tickets of face value; a ticket spent on a gift costs at most 0.913 of
// face. The base rate is 85 tickets a Star, so even the biggest pack (+15%,
// 97.75 a Star) keeps 11.5% and the smallest 23%. Without an affiliate the
// same packs keep 29–38%.

export interface StarPack {
  id: string;
  stars: number;
  /** Extra tickets on top of the base rate, percent. */
  bonusPct: number;
}

export const STAR_PACKS: StarPack[] = [
  { id: 's50', stars: 50, bonusPct: 0 },
  { id: 's100', stars: 100, bonusPct: 3 },
  { id: 's250', stars: 250, bonusPct: 6 },
  { id: 's500', stars: 500, bonusPct: 10 },
  { id: 's1000', stars: 1000, bonusPct: 15 },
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
