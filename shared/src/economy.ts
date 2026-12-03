// The house's unit economics, worst case. Tests check every number here
// against the live config (worker/wrangler.toml) and the game tables, so a
// change that would let any way of getting tickets cost more than it brings
// in fails the build.
//
// UNITS. A ticket's face value is $0.0001. What a ticket really costs the
// house is what it takes to honour it at the player's best exit: a gift
// bought on Portals. A gift's ticket price is (floor + Portals' sending fee)
// × (1 + buffer); the house pays at most floor × (1 + slippage) + fee. So a
// ticket spent on a gift costs at most
//     k = (1 + slippage) / (1 + buffer) = 1.05 / 1.15 = 0.913 of face.
// Tickets lost in games cost nothing; games only add to the margin.
//
// INCOME, worst case:
//   - an ad view:  CPM $3 (cautious; ~$7 observed) → $0.003 = 30 tickets of face
//   - a Star:      $0.013 paid out − 3% Fragment/exchange − 20% Telegram
//                  affiliate commission → $0.01009 = 100.9 tickets of face
//   - GRAM:        at the day's rate, minus the 5% top-up fee
//
// Every source must leave the house at least MIN_MARGIN after paying k for
// every ticket it hands out, the friends' share and the daily bonus included.

export const TICKET_USD = 0.0001;

/** What one Star pays the bot owner, USD: Telegram's payout less Fragment and exchange fees. */
export const STAR_PAYOUT_USD = 0.013;
export const STAR_WITHDRAW_LOSS = 0.03;
/** Telegram affiliate commission on Stars spent by referred users; assumed on every Star. */
export const TG_AFFILIATE = 0.2;

/** Ad revenue per 1000 views the margins are planned for. */
export const CPM_CAUTIOUS_USD = 3;

/**
 * Least AdsGram must pay per completed task for TICKETS_PER_TASK to keep
 * MIN_MARGIN (50 tickets + a 25% share, at 0.913). Not published by AdsGram:
 * check the task block's revenue in the AdsGram dashboard.
 */
export const TASK_USD_ASSUMED = 0.0065;

/** The least the house keeps from any source, worst case. */
export const MIN_MARGIN = 0.1;

/** Net USD per Star after every cut. */
export function starNetUsd(): number {
  return STAR_PAYOUT_USD * (1 - STAR_WITHDRAW_LOSS) * (1 - TG_AFFILIATE);
}

/** Worst-case cost of one ticket spent on a gift, as a share of its face value. */
export function giftCostRatio(bufferBps: number, slippageBps: number): number {
  return (10_000 + slippageBps) / (10_000 + bufferBps);
}

/** Share of income the house keeps when `tickets` (face) cost k each against `incomeTickets` (face). */
export function margin(tickets: number, incomeTickets: number, k: number): number {
  return 1 - (tickets * k) / incomeTickets;
}
