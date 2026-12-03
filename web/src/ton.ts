// GRAM transfers through TON Connect. The comment that tells Portals whose deposit
// it is travels as a single-cell payload (op 0 + UTF-8 text), serialized as a BOC.

/** Base64 BOC of a text-comment cell. Comments up to 123 bytes fit in one cell. */
export function commentPayload(text: string): string {
  const body = new TextEncoder().encode(text);
  if (body.length > 123) throw new Error('comment too long');
  const data = new Uint8Array(4 + body.length); // 32-bit zero opcode, then the text
  data.set(body, 4);
  const d1 = 0; // no refs, ordinary cell, level 0
  const d2 = data.length * 2; // whole bytes: ceil(bits/8) + floor(bits/8)
  const cell = new Uint8Array([d1, d2, ...data]);
  const boc = new Uint8Array([
    0xb5, 0xee, 0x9c, 0x72, // serialized_boc magic
    0x01, //                   no index, no crc, size_bytes = 1
    0x01, //                   off_bytes = 1
    0x01, //                   cells
    0x01, //                   roots
    0x00, //                   absent
    cell.length, //            total cells size
    0x00, //                   root index
    ...cell,
  ]);
  let s = '';
  for (const b of boc) s += String.fromCharCode(b);
  return btoa(s);
}

export function toNano(gram: number): string {
  return String(Math.round(gram * 1e9));
}
