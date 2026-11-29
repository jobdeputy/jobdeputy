/**
 * #180: the page asked for while signed out (a job's link, `/matches/<jobId>`), kept through the
 * sign-in page for the tab, so the sign-in lands there and not on Matches.
 */
const KEY = 'jobdeputy.return-to';

/** How long it is kept: a sign-in soon after the link; a later one lands on Matches. */
export const RETURN_TO_MS = 30 * 60 * 1000;

/**
 * Kept for the tab: the app's own address (path, query and fragment; the caller checks its path
 * is one of its pages).
 */
export function rememberReturnTo(address: string): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ address, at: Date.now() }));
  } catch {
    // Storage unavailable: the sign-in lands on Matches.
  }
}

/** Forgotten: the tab was opened at no page, or signed in (a later sign-in starts afresh). */
export function forgetReturnTo(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Storage unavailable: nothing was kept.
  }
}

/**
 * The address kept, once (it is forgotten as it is read), if `isAppPage` takes its path: never
 * another site's address (no open redirect), nor a path that isn't a page.
 */
export function takeReturnTo(
  isAppPage: (path: string) => boolean,
  now = Date.now(),
): string | null {
  let kept: string | null = null;
  try {
    const raw = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    const saved: unknown = raw ? JSON.parse(raw) : null;
    if (
      typeof saved === 'object' &&
      saved !== null &&
      'address' in saved &&
      'at' in saved &&
      typeof saved.address === 'string' &&
      typeof saved.at === 'number' &&
      now - saved.at <= RETURN_TO_MS
    ) {
      kept = saved.address;
    }
  } catch {
    return null;
  }
  // Same-origin only: one slash, then the app's own page (read as the browser would).
  if (!kept || !kept.startsWith('/') || kept.startsWith('//') || kept.includes('\\')) return null;
  let url: URL;
  try {
    url = new URL(kept, window.location.origin);
  } catch {
    return null;
  }
  if (url.origin !== window.location.origin || !isAppPage(url.pathname)) return null;
  return url.pathname + url.search + url.hash;
}
