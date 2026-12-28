import { type MouseEvent, useEffect, useState } from 'react';

/**
 * The signed-in app's pages by path (#33): real URLs, through the History API (the site serves
 * the app at each of them, `APP_ONLY_PATHS`, see infra/lib/web-stack.ts). Two pages don't need a
 * router library; this grows with them.
 */
const CHANGE = 'jobdeputy:navigate';

/** The current path; follows Back and Forward, and `navigate`. `/` in the build's render (#603). */
export function usePath(): string {
  const [path, setPath] = useState(() =>
    typeof window === 'undefined' ? '/' : window.location.pathname,
  );
  useEffect(() => {
    const update = () => setPath(window.location.pathname);
    window.addEventListener('popstate', update);
    window.addEventListener(CHANGE, update);
    return () => {
      window.removeEventListener('popstate', update);
      window.removeEventListener(CHANGE, update);
    };
  }, []);
  return path;
}

/** #1219: the current query (`?stage=…`), following navigation as `usePath` does. */
export function useSearch(): string {
  const [search, setSearch] = useState(() =>
    typeof window === 'undefined' ? '' : window.location.search,
  );
  useEffect(() => {
    const update = () => setSearch(window.location.search);
    window.addEventListener('popstate', update);
    window.addEventListener(CHANGE, update);
    return () => {
      window.removeEventListener('popstate', update);
      window.removeEventListener(CHANGE, update);
    };
  }, []);
  return search;
}

/** Marks a history entry the app made on top of the page it came from (see `leave`). */
const STACKED = 'jobdeputy:stacked';

/**
 * Goes to `path` (a new history entry, or `replace` the current one, for a redirect). `stacked`
 * marks the new entry as opened over the current page (a job's sheet, #121), so `leave` can go
 * Back to it.
 */
export function navigate(
  path: string,
  { replace = false, stacked = false }: { replace?: boolean; stacked?: boolean } = {},
): void {
  if (window.location.pathname + window.location.search === path) return;
  const state = stacked ? { [STACKED]: true } : null;
  if (replace) window.history.replaceState(state, '', path);
  else window.history.pushState(state, '', path);
  window.dispatchEvent(new Event(CHANGE));
}

/**
 * Leaves the current address for `path`, the page under it: Back, when the app opened it over
 * that page (so Back and Forward stay as the person made them), else a replace (arrived by a
 * link: Back would leave the app).
 */
export function leave(path: string): void {
  if (window.location.pathname === path) return;
  const state: unknown = window.history.state;
  if (typeof state === 'object' && state !== null && STACKED in state) window.history.back();
  else navigate(path, { replace: true });
}

/**
 * A link's click, handled in the app: a plain click goes to the page without reloading; a click
 * with a modifier (a new tab or window) is the browser's.
 */
export function followLink(event: MouseEvent<HTMLAnchorElement>, path: string): void {
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  navigate(path);
}
