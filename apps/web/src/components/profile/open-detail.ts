import { useEffect, useRef } from 'react';

/**
 * #1241: a missing detail opens the form that fills it in, on the Profile page (Details to add)
 * or from elsewhere (the Dashboard's To-do: `/profile#<group>`). The group's id is the address.
 */
const OPEN_EVENT = 'jobdeputy:profile-open';

/** Opens a group's form (or brings a part of the page into view) and keeps its address. */
export function openDetail(target: string) {
  globalThis.history?.replaceState(null, '', `#${target}`);
  document.getElementById(target)?.scrollIntoView({ block: 'start' });
  globalThis.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: target }));
}

/**
 * Calls `open` when this group is asked for: by its address when the page opens, or by
 * `openDetail`. Only once it can open (`ready`: its saved data is read).
 */
export function useOpenAt(id: string, ready: boolean, open: () => void) {
  // The latest `open`, so a new one each render doesn't start over.
  const opens = useRef(open);
  opens.current = open;
  useEffect(() => {
    if (!ready) return;
    const go = (target: unknown) => {
      if (target !== id) return;
      opens.current();
      requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }));
    };
    if (globalThis.location?.hash === `#${id}`) go(id);
    const onOpen = (event: Event) => go((event as CustomEvent<string>).detail);
    const onHash = () => go(globalThis.location.hash.slice(1));
    globalThis.addEventListener(OPEN_EVENT, onOpen);
    globalThis.addEventListener('hashchange', onHash);
    return () => {
      globalThis.removeEventListener(OPEN_EVENT, onOpen);
      globalThis.removeEventListener('hashchange', onHash);
    };
  }, [id, ready]);
}
