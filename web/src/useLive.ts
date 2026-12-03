import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChartState } from '@lootgifts/shared/chart';
import type { CrashState, HoneypotState, RouletteState } from '@lootgifts/shared/live';
import { liveUrl } from './api';

type Of<G> = G extends 'roulette' ? RouletteState : G extends 'crash' ? CrashState : G extends 'chart' ? ChartState : HoneypotState;

/**
 * Follows a live table over a WebSocket, reconnecting with backoff.
 * `skew` is server time minus local time, so countdowns match the server.
 */
export function useLive<G extends 'roulette' | 'honeypot' | 'crash' | 'chart'>(game: G) {
  const [state, setState] = useState<Of<G> | null>(null);
  const [online, setOnline] = useState(false);
  const skew = useRef(0);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let stop = false;
    let retry = 0;
    let timer = 0;
    let ping = 0;
    const connect = () => {
      ws = new WebSocket(liveUrl(game));
      ws.onopen = () => {
        retry = 0;
        setOnline(true);
        ping = window.setInterval(() => ws?.readyState === 1 && ws.send('ping'), 25_000);
      };
      ws.onmessage = (e) => {
        if (e.data === 'pong') return;
        const s = JSON.parse(e.data) as Of<G>;
        skew.current = s.now - Date.now();
        setState(s);
      };
      ws.onclose = () => {
        setOnline(false);
        clearInterval(ping);
        if (stop) return;
        timer = window.setTimeout(connect, Math.min(10_000, 500 * 2 ** retry++));
      };
    };
    connect();
    // Telegram suspends hidden apps; reconnect at once when the player comes back.
    const onVisible = () => {
      if (!document.hidden && ws && ws.readyState > 1) {
        clearTimeout(timer);
        connect();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stop = true;
      clearTimeout(timer);
      clearInterval(ping);
      document.removeEventListener('visibilitychange', onVisible);
      ws?.close();
    };
  }, [game]);

  const serverNow = useCallback(() => Date.now() + skew.current, []);
  return { state, online, serverNow };
}

/** Seconds left until `endsAt` on the server clock, re-rendering every 200 ms. */
export function useCountdown(endsAt: number, serverNow: () => number) {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    const tick = () => setLeft(Math.max(0, endsAt - serverNow()));
    tick();
    const t = window.setInterval(tick, 200);
    return () => clearInterval(t);
  }, [endsAt, serverNow]);
  return left;
}
