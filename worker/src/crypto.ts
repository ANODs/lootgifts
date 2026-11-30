// Telegram initData validation and signed session tokens (WebCrypto only).

const enc = new TextEncoder();

async function hmac(key: ArrayBuffer | Uint8Array, data: string): Promise<ArrayBuffer> {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  return crypto.subtle.sign('HMAC', k, enc.encode(data));
}

function hex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Length-independent comparison of two strings. */
export function safeEqual(a: string, b: string): boolean {
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  let diff = ab.length ^ bb.length;
  const n = Math.max(ab.length, bb.length);
  for (let i = 0; i < n; i++) diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  return diff === 0;
}

export interface TelegramUser {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  language_code?: string;
}

export interface InitData {
  user: TelegramUser;
  authDate: number;
  startParam: string | null;
}

/**
 * Validates Telegram.WebApp.initData as described in
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 * Returns null when the signature is wrong or the data is older than maxAgeSec.
 */
export async function verifyInitData(
  initData: string,
  botToken: string,
  maxAgeSec = 86_400,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<InitData | null> {
  if (!initData || !botToken) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');

  const checkString = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');

  const secret = await hmac(enc.encode('WebAppData'), botToken);
  const expected = hex(await hmac(secret, checkString));
  if (!safeEqual(expected, hash)) return null;

  const authDate = Number(params.get('auth_date'));
  if (!Number.isFinite(authDate) || nowSec - authDate > maxAgeSec) return null;

  let user: TelegramUser;
  try {
    user = JSON.parse(params.get('user') ?? '');
  } catch {
    return null;
  }
  if (!user || typeof user.id !== 'number') return null;

  return { user, authDate, startParam: params.get('start_param') };
}

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(s: string): Uint8Array {
  const pad = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  return Uint8Array.from(atob(pad), (c) => c.charCodeAt(0));
}

export interface Session {
  uid: number;
  exp: number;
}

export async function signSession(
  uid: number,
  secret: string,
  ttlSec = 7 * 86_400,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify({ uid, exp: nowSec + ttlSec })));
  const sig = b64url(new Uint8Array(await hmac(enc.encode(secret), body)));
  return `${body}.${sig}`;
}

export async function readSession(
  token: string,
  secret: string,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<Session | null> {
  const [body, sig] = token.split('.');
  if (!body || !sig || !secret) return null;
  const expected = b64url(new Uint8Array(await hmac(enc.encode(secret), body)));
  if (!safeEqual(expected, sig)) return null;
  try {
    const s = JSON.parse(new TextDecoder().decode(fromB64url(body))) as Session;
    if (typeof s.uid !== 'number' || typeof s.exp !== 'number' || s.exp < nowSec) return null;
    return s;
  } catch {
    return null;
  }
}

/** Random URL-safe id. */
export function randomId(bytes = 12): string {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}
