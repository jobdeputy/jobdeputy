/**
 * #180: the page asked for while signed out (a job's link, `/matches/<jobId>`), kept through the
 * sign-in page for the tab, so the sign-in lands there and not on Matches.
 */
const KEY = 'jobdeputy.return-to';

/** Kept for the tab: the app's own path only (the caller checks it is one of its pages). */
export function rememberReturnTo(path: string): void {
  try {
    sessionStorage.setItem(KEY, path);
  } catch {
    // Storage unavailable: the sign-in lands on Matches.
  }
}

/**
 * The path kept, once (it is forgotten as it is read), if `isAppPage` takes it: never another
 * site's address (no open redirect), nor a path that isn't a page.
 */
export function takeReturnTo(isAppPage: (path: string) => boolean): string | null {
  let path: string | null = null;
  try {
    path = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
  } catch {
    return null;
  }
  // Same-origin paths only: one slash, then the app's own page.
  if (!path || !path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return null;
  return isAppPage(path) ? path : null;
}
