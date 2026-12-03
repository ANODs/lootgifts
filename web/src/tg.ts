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

export const haptic = {
  tap: () => tg?.HapticFeedback?.impactOccurred('light'),
  select: () => tg?.HapticFeedback?.selectionChanged(),
  success: () => tg?.HapticFeedback?.notificationOccurred('success'),
  error: () => tg?.HapticFeedback?.notificationOccurred('error'),
};

/** Shows Telegram's native back button while `active`; calls onBack when pressed. */
export function bindBackButton(active: boolean, onBack: () => void): () => void {
  const bb = tg?.BackButton;
  if (!bb) return () => {};
  if (!active) {
    bb.hide();
    return () => {};
  }
  bb.show();
  bb.onClick(onBack);
  return () => {
    bb.offClick(onBack);
    bb.hide();
  };
}
