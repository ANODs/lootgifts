// AdsGram rewarded video: https://docs.adsgram.ai/publisher/getting-started

interface ShowResult {
  done: boolean;
  description: string;
  state: 'load' | 'render' | 'playing' | 'destroy';
  error: boolean;
}

interface AdController {
  show(): Promise<ShowResult>;
}

declare global {
  interface Window {
    Adsgram?: { init(opts: { blockId: string; debug?: boolean }): AdController };
  }
}

let loading: Promise<void> | null = null;

export function loadSdk(): Promise<void> {
  if (window.Adsgram) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://sad.adsgram.ai/js/sad.min.js';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      loading = null;
      reject(new Error('Не удалось загрузить рекламу. Проверьте интернет.'));
    };
    document.head.appendChild(s);
  });
  return loading;
}

const controllers = new Map<string, AdController>();

/** Resolves true when the viewer watched to the end, false when they closed it early. */
export async function showRewarded(blockId: string): Promise<boolean> {
  await loadSdk();
  let c = controllers.get(blockId);
  if (!c) {
    c = window.Adsgram!.init({ blockId });
    controllers.set(blockId, c);
  }
  try {
    const r = await c.show();
    return r.done;
  } catch (e) {
    const r = e as Partial<ShowResult>;
    if (r && r.error === false) return false; // skipped
    // The SDK's own text is English and meant for the developer; log it, show players plain Russian.
    console.warn('AdsGram:', r?.description);
    const text = (r?.description ?? '').toLowerCase();
    if (text.includes('not active') || text.includes('moderation')) {
      throw new Error('Реклама подключается и заработает в течение дня.');
    }
    if (text.includes('no ad') || text.includes('not found') || text.includes('banner')) {
      throw new Error('Сейчас нет подходящей рекламы. Попробуйте через пару минут.');
    }
    throw new Error('Реклама сейчас недоступна. Попробуйте позже.');
  }
}
