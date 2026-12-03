// Provably fair randomness, shared by the server (which rolls) and the mini app
// (which lets players re-check any round).
//
// The server keeps a secret seed per player and shows only its SHA-256 before
// any bet. Every round uses HMAC-SHA256(serverSeed, `${clientSeed}:${nonce}:${block}`)
// as a stream of random bytes. After the player rotates the seed, the old one is
// revealed and every past round can be recomputed.

const enc = new TextEncoder();

export function toHex(buf: ArrayBuffer | Uint8Array): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(text: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}

/**
 * Uniform integers for one round. Rejection sampling over 32-bit words keeps
 * every outcome exactly equally likely.
 */
export async function roundRandom(serverSeed: string, clientSeed: string, nonce: number) {
  const key = await crypto.subtle.importKey('raw', enc.encode(serverSeed), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  let block = 0;
  let words: Uint32Array = new Uint32Array(0);
  let i = 0;
  const nextWord = async (): Promise<number> => {
    if (i >= words.length) {
      const sig = await crypto.subtle.sign('HMAC', key, enc.encode(`${clientSeed}:${nonce}:${block++}`));
      const view = new DataView(sig);
      words = new Uint32Array(8);
      for (let k = 0; k < 8; k++) words[k] = view.getUint32(k * 4);
      i = 0;
    }
    return words[i++];
  };
  return {
    /** Uniform integer in [0, n). */
    async int(n: number): Promise<number> {
      if (!Number.isInteger(n) || n <= 0 || n > 2 ** 32) throw new Error('bad range');
      const limit = Math.floor(2 ** 32 / n) * n;
      for (;;) {
        const w = await nextWord();
        if (w < limit) return w % n;
      }
    },
  };
}

/** Fisher–Yates over 0..n-1 driven by the round's stream; returns the first `take` items. */
export async function shuffled(rng: { int(n: number): Promise<number> }, n: number, take = n): Promise<number[]> {
  const a = Array.from({ length: n }, (_, k) => k);
  for (let k = 0; k < take; k++) {
    const j = k + (await rng.int(n - k));
    [a[k], a[j]] = [a[j], a[k]];
  }
  return a.slice(0, take);
}

export interface FairState {
  serverSeedHash: string;
  clientSeed: string;
  /** Nonce the next round will use. */
  nonce: number;
}

export interface FairRotation {
  /** The seed that was in use until now, revealed so past rounds can be checked. */
  revealedServerSeed: string;
  revealedServerSeedHash: string;
  next: FairState;
}
