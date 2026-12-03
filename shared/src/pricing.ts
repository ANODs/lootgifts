// Ticket pricing. Everything is integer maths on micro-units so the server
// and the client always agree on a price.

export interface PricingParams {
  /** Value of one ticket in millionths of a US dollar. */
  ticketUsdMicros: number;
  /** Safety buffer on top of the marketplace price, in basis points. */
  bufferBps: number;
}

/** Converts a decimal string such as "5.49" to integer micro-units (5_490_000). */
export function toMicros(decimal: string | number): number {
  const s = String(decimal).trim();
  if (!/^\d+(\.\d+)?$/.test(s)) return NaN;
  const [whole, frac = ''] = s.split('.');
  return Number(whole) * 1_000_000 + Number((frac + '000000').slice(0, 6));
}

/**
 * Price of a gift in tickets: (floor + sending fee) plus the buffer. The buffer
 * covers the fee too, so a ticket spent on any gift, cheap or dear, costs the
 * house at most (1 + slippage) / (1 + buffer) of its face value.
 * @param floorGramMicros gift price on the marketplace, micro-GRAM
 * @param gramUsdMicros   USD per 1 GRAM, micro-USD
 * @param feeGramMicros   what Portals charges to send the gift, micro-GRAM
 */
export function priceInTickets(
  floorGramMicros: number,
  gramUsdMicros: number,
  p: PricingParams,
  feeGramMicros = 0,
): number {
  if (!(floorGramMicros > 0) || !(gramUsdMicros > 0) || !(p.ticketUsdMicros > 0)) return 0;
  // micro-GRAM * micro-USD/GRAM = 1e-12 USD; BigInt keeps the product exact.
  const usdPico = BigInt(floorGramMicros + Math.max(0, feeGramMicros)) * BigInt(gramUsdMicros);
  const withBuffer = usdPico * BigInt(10_000 + p.bufferBps);
  const denom = BigInt(p.ticketUsdMicros) * 1_000_000n * 10_000n;
  return Number((withBuffer + denom - 1n) / denom); // ceil
}

/** 110538 -> "110.5K", 1250000 -> "1.25M". Trailing zeros are dropped. */
export function formatTickets(n: number): string {
  const abs = Math.abs(n);
  const trim = (v: number, digits: number) => String(Number(v.toFixed(digits)));
  if (abs >= 1_000_000) return trim(n / 1_000_000, 2) + 'M';
  if (abs >= 10_000) return trim(n / 1_000, 1) + 'K';
  return n.toLocaleString('ru-RU');
}
