import { play } from './sound';
// Thin, typed wrapper over window.Telegram.WebApp. Every call is optional so
// the app also renders in a plain browser (market and games stay browsable).

interface TgWebApp {
  initData: string;
  initDataUnsafe: { start_param?: string; user?: { id: number; first_name: string } };
  version: string;
  platform: string;
  ready(): void;
  expand(): void;
  isVersionAtLeast(v: string): boolean;
  setHeaderColor?(c: string): void;
  setBackgroundColor?(c: string): void;
  setBottomBarColor?(c: string): void;
  disableVerticalSwipes?(): void;
  openTelegramLink(url: string): void;
  requestWriteAccess?(cb?: (allowed: boolean) => void): void;
  openInvoice?(url: string, cb?: (status: 'paid' | 'cancelled' | 'failed' | 'pending') => void): void;
  openLink?(url: string): void;
  HapticFeedback?: {
    impactOccurred(style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft'): void;
    notificationOccurred(type: 'error' | 'success' | 'warning'): void;
    selectionChanged(): void;
  };
  BackButton?: { show(): void; hide(): void; onClick(cb: () => void): void; offClick(cb: () => void): void };
}

declare global {
  interface Window {
    Telegram?: { WebApp?: TgWebApp };
  }
}

export const tg: TgWebApp | undefined =
  typeof window !== 'undefined' && window.Telegram?.WebApp?.initData ? window.Telegram.WebApp : undefined;

export function initTelegram() {
  if (!tg) return;
  tg.ready();
  tg.expand();
  const ink = '#120f1a';
  try {
    tg.setHeaderColor?.(ink);
    tg.setBackgroundColor?.(ink);
    tg.setBottomBarColor?.(ink);
    if (tg.isVersionAtLeast('7.7')) tg.disableVerticalSwipes?.();
  } catch {
    /* older clients */
  }
}

/**
 * Telegram's native "allow the bot to message you" prompt. Shown once per
 * device; resolves true when the player allowed it.
 */
export function askWriteAccess(): Promise<boolean> {
  return new Promise((resolve) => {
    if (!tg?.requestWriteAccess || !tg.isVersionAtLeast('6.9')) return resolve(false);
    try {
      if (localStorage.getItem('lg:write-asked')) return resolve(false);
      localStorage.setItem('lg:write-asked', '1');
    } catch {
      /* storage blocked: ask anyway */
    }
    try {
      tg.requestWriteAccess((allowed) => resolve(Boolean(allowed)));
    } catch {
      resolve(false);
    }
  });
}

type Impact = 'light' | 'medium' | 'heavy' | 'rigid' | 'soft';
const VIBRATE: Record<Impact, number> = { light: 10, medium: 20, heavy: 40, rigid: 20, soft: 8 };

function vibrate(p: number | number[]) {
  try {
    navigator.vibrate?.(p);
  } catch {
    /* not allowed here */
  }
}

/**
 * Tactile feedback. Uses Telegram's HapticFeedback; where it is missing (some
 * Android clients, a plain browser) falls back to navigator.vibrate.
 */
export const haptic = {
  /** Raw vibration, no sound. The named helpers below also play a matching sound. */
  impact(style: Impact = 'light') {
    const h = tg?.HapticFeedback;
    if (h) h.impactOccurred(style);
    else vibrate(VIBRATE[style]);
  },
  tap: () => {
    haptic.impact('light');
    play('tap');
  },
  soft: () => {
    haptic.impact('soft');
    play('tick');
  },
  heavy: () => {
    haptic.impact('heavy');
    play('thud');
  },
  select() {
    const h = tg?.HapticFeedback;
    if (h) h.selectionChanged();
    else vibrate(8);
  },
  success() {
    const h = tg?.HapticFeedback;
    if (h) h.notificationOccurred('success');
    else vibrate([40, 40]);
    play('win');
  },
  error() {
    const h = tg?.HapticFeedback;
    if (h) h.notificationOccurred('error');
    else vibrate([50, 80, 50]);
    play('lose');
  },
  warning() {
    const h = tg?.HapticFeedback;
    if (h) h.notificationOccurred('warning');
    else vibrate([40, 80]);
  },
};

/** Every enabled button gives a light tap, like the old app; marked ones opt out. */
export function installTapHaptics() {
  document.addEventListener(
    'click',
    (e) => {
      const el = (e.target as Element | null)?.closest('button, [role="tab"], a');
      if (!el || (el as HTMLButtonElement).disabled || el.closest('[data-haptic="off"]')) return;
      haptic.tap();
    },
    { capture: true },
  );
}

