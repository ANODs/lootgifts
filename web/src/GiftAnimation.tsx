// Animated gift, as in the original app (Fragment's Lottie for gift #1 of a
// collection), but cheap enough for a long grid:
//  - a 4 KB static thumbnail is shown at once and stays as the fallback;
//  - the player (≈55 KB gz) loads only when the first gift scrolls into view;
//  - one shared IntersectionObserver; an animation exists only while its
//    card is on screen and is destroyed when it leaves (the parsed JSON stays
//    cached as text, so coming back is instant);
//  - at most MAX_PLAYING animations run at once, and none while the app is
//    hidden, on Telegram's LOW performance class or with reduced motion.

import { useEffect, useRef, useState } from 'react';
import type { AnimationItem } from 'lottie-web';
import { GiftIcon, I } from './icons';

const MAX_PLAYING = 8;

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

export function lottieUrl(slug: string, num = 1): string {
  return `https://nft.fragment.com/gift/${encodeURIComponent(slug)}-${num}.lottie.json`;
}

export function thumbUrl(slug: string): string {
  return `https://fragment.com/file/gifts/${encodeURIComponent(slug)}/thumb.webp`;
}

export function GiftAnimation({
  slug,
  poster,
  className = '',
}: {
  slug: string;
  /** Static image shown before and instead of the animation. */
  poster?: string;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState(false);
  const [posterBroken, setPosterBroken] = useState(false);

  useEffect(() => {
    const el = box.current;
    if (!el || !ALLOWED) return;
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
      if (counted) {
        playing--;
        counted = false;
      }
      setLive(false);
    };

    const start = async () => {
      if (anim || counted || playing >= MAX_PLAYING || document.hidden) return;
      counted = true;
      playing++;
      const gen = ++generation;
      try {
        const [player, text] = await Promise.all([loadPlayer(), loadJson(lottieUrl(slug))]);
        if (gen !== generation || !stage.current || !wanted) return;
        anim = player.loadAnimation({
          container: stage.current,
          renderer: 'canvas',
          loop: true,
          autoplay: true,
          animationData: JSON.parse(text),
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
  }, [slug]);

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
        className={`absolute inset-0 transition-opacity duration-300 ${live ? 'opacity-100' : 'opacity-0'}`}
      />
    </div>
  );
}
