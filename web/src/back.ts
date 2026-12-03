// One stack of "back" handlers for the whole app. Whatever opened last — a game
// page, then a sheet on top of it — closes first. Telegram's native Back button
// is shown while the stack is not empty; Escape does the same in a browser.

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { haptic, tg } from './tg';

interface Entry {
  id: number;
  run: () => void;
}

const stack: Entry[] = [];
const listeners = new Set<() => void>();
let seq = 0;
let installed = false;

function top() {
  if (!stack.length) return;
  haptic.tap();
  stack.at(-1)!.run();
}

function sync() {
  const bb = tg?.BackButton;
  if (bb) {
    if (stack.length) bb.show();
    else bb.hide();
  }
  listeners.forEach((l) => l());
}

function install() {
  if (installed) return;
  installed = true;
  tg?.BackButton?.onClick(top);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && stack.length) top();
  });
}

/** While `active`, the back button (and Escape) runs `onBack`. Later registrations win. */
export function useBack(active: boolean, onBack: () => void) {
  const fn = useRef(onBack);
  fn.current = onBack;
  useEffect(() => {
    if (!active) return;
    install();
    const entry = { id: ++seq, run: () => fn.current() };
    stack.push(entry);
    sync();
    return () => {
      const i = stack.findIndex((e) => e.id === entry.id);
      if (i >= 0) stack.splice(i, 1);
      sync();
    };
  }, [active]);
}

/** True when something can be closed with back (used to show an in-app arrow outside Telegram). */
export function useCanGoBack() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => stack.length > 0,
  );
}

export function goBack() {
  top();
}
