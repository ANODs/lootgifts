// Animated gift, as in the original app (Fragment's Lottie for gift #1 of a
// collection), but cheap enough for a long grid:
//  - a 4 KB static thumbnail is shown at once and stays as the fallback;
//  - the player (≈55 KB gz) loads only when the first gift scrolls into view;
//  - one shared IntersectionObserver; an animation exists only while its
//    card is on screen and is destroyed when it leaves (the parsed JSON stays
//    cached as text, so coming back is instant);
//  - at most MAX_PLAYING animations run at once (the rest wait their turn
//    as posters), and none while the app is hidden, on Telegram's LOW performance class or with reduced motion.

import { useEffect, useRef, useState } from 'react';
import type { AnimationItem } from 'lottie-web';
import { GiftIcon, I } from './icons';

const MAX_PLAYING = 12;

type LottiePlayer = typeof import('lottie-web/build/player/lottie_light_canvas').default;

let playerPromise: Promise<LottiePlayer> | null = null;
function loadPlayer(): Promise<LottiePlayer> {
  playerPromise ??= import('lottie-web/build/player/lottie_light_canvas').then((m) => m.default);
  return playerPromise;
}

const jsonCache = new Map<string, Promise<string>>();
function loadJson(url: string): Promise<string> {
  let p = jsonCache.get(url);
  if (!p) {
    p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(String(r.status));
      return r.text();
    });
    p.catch(() => jsonCache.delete(url));
    jsonCache.set(url, p);
  }
  return p;
}

/** Telegram Android reports its device class in the user agent: "…; LOW)". */
function animationsAllowed(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false;
  if (/Telegram-Android\/.*\bLOW\)?$/i.test(navigator.userAgent)) return false;
  return true;
}
const ALLOWED = animationsAllowed();

// One observer for every gift on the page.
type Handler = (visible: boolean) => void;
const handlers = new WeakMap<Element, Handler>();
let observer: IntersectionObserver | null = null;
function observe(el: Element, h: Handler) {
  observer ??= new IntersectionObserver(
    (entries) => entries.forEach((e) => handlers.get(e.target)?.(e.isIntersecting)),
    { rootMargin: '80px 0px', threshold: 0.2 },
  );
  handlers.set(el, h);
  observer.observe(el);
  return () => {
    handlers.delete(el);
    observer?.unobserve(el);
  };
}

let playing = 0;
/** Visible gifts that found no free slot: the next one starts when a slot frees up. */
const waiting = new Set<() => void>();

export function lottieUrl(slug: string, num = 1): string {
  return `https://nft.fragment.com/gift/${encodeURIComponent(slug)}-${num}.lottie.json`;
}

export function thumbUrl(slug: string): string {
  return `https://fragment.com/file/gifts/${encodeURIComponent(slug)}/thumb.webp`;
}

/** Fragment's collectible Lottie draws the gift over a backdrop, a pattern and an icon; keep the gift. */
function stripBackdrop(data: { layers?: { nm?: string }[] }) {
  if (Array.isArray(data.layers)) {
    const kept = data.layers.filter((l) => !/^(background|pattern|color icon)$/i.test(l.nm ?? ''));
    if (kept.length) data.layers = kept;
  }
  return data;
}

/**
 * Which collectible of a collection to animate where any will do (cases): the
 * numbers the slots picked for their colourful models, otherwise the first.
 */
const GIFT_NUM: Record<string, number> = { lolpop: 2, jellybunny: 7, lovepotion: 4, diamondring: 9, durovscap: 2, plushpepe: 6, santahat: 12, icecream: 12 };
export function giftNum(slug: string | null | undefined): number {
  return (slug && GIFT_NUM[slug]) || 1;
}

const frames = new Map<string, Promise<string | null>>();

/**
 * A still of the gift exactly as its animation draws it (first frame, no
 * backdrop), as a data URL. Slots use it so a symbol looks the same at rest
 * and when it comes alive. Null when animations are off or loading fails.
 */
export function giftFrame(slug: string, num = 1, size = 160): Promise<string | null> {
  const key = `${slug}-${num}`;
  let p = frames.get(key);
  if (!p) {
    p = (async () => {
      if (!ALLOWED) return null;
      const [player, text] = await Promise.all([loadPlayer(), loadJson(lottieUrl(slug, num))]);
      const host = document.createElement('div');
      host.style.cssText = `position:fixed;left:-10000px;top:0;width:${size}px;height:${size}px;pointer-events:none`;
      document.body.appendChild(host);
      try {
        const anim = player.loadAnimation({
          container: host,
          renderer: 'canvas',
          loop: false,
          autoplay: false,
          animationData: stripBackdrop(JSON.parse(text)),
          rendererSettings: { clearCanvas: true, preserveAspectRatio: 'xMidYMid meet' },
        });
        await new Promise<void>((resolve) => {
          anim.addEventListener('DOMLoaded', () => resolve());
          setTimeout(resolve, 1500);
        });
        anim.goToAndStop(0, true);
        const canvas = host.querySelector('canvas');
        const url = canvas ? canvas.toDataURL('image/png') : null;
        anim.destroy();
        return url;
      } finally {
        host.remove();
      }
    })().catch(() => null);
    frames.set(key, p);
  }
  return p;
}

const stillNow = new Map<string, string>();

/**
 * The gift's still (first frame of its animation) once it is ready, null until
 * then: callers show the thumbnail meanwhile. Cached for the session.
 */
export function useGiftStill(slug: string | null | undefined, num = 1): string | null {
  const key = slug ? `${slug}-${num}` : '';
  const [url, setUrl] = useState<string | null>(() => stillNow.get(key) ?? null);
  useEffect(() => {
    if (!slug) return;
    const have = stillNow.get(key);
    if (have) return setUrl(have);
    let on = true;
    setUrl(null);
    giftFrame(slug, num).then((u) => {
      if (u) stillNow.set(key, u);
      if (on && u) setUrl(u);
    });
    return () => {
      on = false;
    };
  }, [slug, num, key]);
  return url;
}

/** Fetch the player and a gift's animation ahead of time (slots warm up their symbols). */
export function preloadGift(slug: string, num = 1): void {
  if (!ALLOWED) return;
  loadPlayer().catch(() => {});
  loadJson(lottieUrl(slug, num)).catch(() => {});
}

export function GiftAnimation({
  slug,
  poster,
  className = '',
  play = true,
  bare = false,
  num = 1,
  stageClassName = '',
}: {
  slug: string;
  /** Which collectible's animation (models differ between numbers). */
  num?: number;
  /** Static image shown before and instead of the animation. */
  poster?: string;
  className?: string;
  /** False keeps the poster only (and stops a running animation). */
  play?: boolean;
  /** Only the gift itself: drop the collectible's backdrop, pattern and icon layers. */
  bare?: boolean;
  /** For the animation only, not the poster: e.g. a scale, when the poster is a thumbnail that fills its frame. */
  stageClassName?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState(false);
  const [posterBroken, setPosterBroken] = useState(false);

  useEffect(() => {
    const el = box.current;
    if (!el || !ALLOWED || !play) return;
    let anim: AnimationItem | null = null;
    let counted = false;
    let wanted = false;
    let generation = 0;

    const stop = () => {
      generation++;
      if (anim) {
        anim.destroy();
        anim = null;
      }
      waiting.delete(start);
      if (counted) {
        playing--;
        counted = false;
        const next = waiting.values().next().value;
        if (next) {
          waiting.delete(next);
          next();
        }
      }
      setLive(false);
    };

    const start = async () => {
      if (anim || counted || document.hidden) return;
      if (playing >= MAX_PLAYING) {
        waiting.add(start);
        return;
      }
      counted = true;
      playing++;
      const gen = ++generation;
      try {
        const [player, text] = await Promise.all([loadPlayer(), loadJson(lottieUrl(slug, num))]);
        if (gen !== generation || !stage.current || !wanted) return;
        anim = player.loadAnimation({
          container: stage.current,
          renderer: 'canvas',
          loop: true,
          autoplay: true,
          animationData: bare ? stripBackdrop(JSON.parse(text)) : JSON.parse(text),
          rendererSettings: { clearCanvas: true, preserveAspectRatio: 'xMidYMid meet' },
        });
        anim.addEventListener('DOMLoaded', () => gen === generation && setLive(true));
      } catch {
        // Network or parse error: the poster simply stays.
        if (gen === generation) stop();
      }
    };

    const onVisibility = () => {
      if (document.hidden) anim?.pause();
      else if (wanted) anim ? anim.play() : start();
    };
    document.addEventListener('visibilitychange', onVisibility);

    const unobserve = observe(el, (visible) => {
      wanted = visible;
      if (visible) start();
      else stop();
    });

    return () => {
      wanted = false;
      unobserve();
      document.removeEventListener('visibilitychange', onVisibility);
      stop();
    };
  }, [slug, play, bare, num]);

  return (
    <div ref={box} className={`relative ${className}`}>
      {poster && !posterBroken ? (
        <img
          src={poster}
          alt=""
          decoding="async"
          loading="lazy"
          onError={() => setPosterBroken(true)}
          className={`absolute inset-0 size-full object-contain transition-opacity duration-300 ${live ? 'opacity-0' : 'opacity-100'}`}
        />
      ) : (
        !live && (
          <div className="absolute inset-0 flex items-center justify-center text-muted" aria-hidden="true">
            <I icon={GiftIcon} size="45%" />
          </div>
        )
      )}
      <div
        ref={stage}
        aria-hidden="true"
        className={`absolute inset-0 transition-opacity duration-300 ${stageClassName} ${live ? 'opacity-100' : 'opacity-0'}`}
      />
    </div>
  );
}
