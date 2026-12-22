import { onlineManager, useQuery } from '@tanstack/react-query';
import { isPublicPage } from '@/components/public/public-paths.ts';
import { keepsSession } from '@/lib/auth/amplify.ts';

/**
 * The signed-in pages' code, in a file of its own: the landing and the public pages open without
 * it. Whoever is likely signed in gets it early (`preloadSignedInCode`), so it adds no wait.
 */
const load = () => import('@/components/signed-in-pages.tsx');

/** Fetches the code ahead of need. A failure is left to the moment it is needed. */
export function preloadSignedInCode(): void {
  load().catch(() => {});
}

/**
 * Whether this page will likely show the signed-in app: opened at one of its addresses (or back
 * from the sign-in page), or this browser keeps a sign-in.
 */
export function likelySignedIn(path = window.location.pathname): boolean {
  return (path !== '/' && !isPublicPage(path)) || keepsSession();
}

/** When this tab last loaded the page again for the code, so it never does so in a loop. */
const RELOADED_KEY = 'jobdeputy.reloaded-for-code';
const RELOAD_AGAIN_MS = 60_000;

/** Marks a reload as made; false when one was made just now, or when no mark can be kept. */
function mayReload(now = Date.now()): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOADED_KEY));
    if (last > 0 && now - last < RELOAD_AGAIN_MS) return false;
    sessionStorage.setItem(RELOADED_KEY, String(now));
    return true;
  } catch {
    return false;
  }
}

/** The person asked to try again: the page may load again for it, however soon. */
export function allowReload(): void {
  try {
    sessionStorage.removeItem(RELOADED_KEY);
  } catch {
    // Storage refused: the page is never loaded again by itself.
  }
}

/** Whether the site itself answers (not a dropped connection, nor wifi's own sign-in page). */
async function siteAnswers(): Promise<boolean> {
  try {
    const signal = AbortSignal.timeout(8000);
    return (await fetch('/', { method: 'HEAD', cache: 'no-store', signal })).ok;
  } catch {
    return false;
  }
}

/**
 * The code, for `useSignedInCode`. Its file can be gone: a release deletes the last one's, and this
 * page may be older than it (a tab left open, or a page the browser kept). While the site answers,
 * the page loads again, once, for the new release's; anything else is a failed load.
 */
export async function readSignedInCode(
  read: typeof load = load,
  reload = () => window.location.reload(),
): ReturnType<typeof load> {
  try {
    return await read();
  } catch (error) {
    if (!(await siteAnswers()) || !mayReload()) throw error;
    reload();
    // Still loading, until the page goes.
    return new Promise<never>(() => {});
  }
}

/**
 * The code as a query, so its wait is any other's: the shared loading states, a wait for the
 * connection while offline, and a failure that is said.
 */
export function useSignedInCode() {
  return useQuery({
    queryKey: ['signed-in-code'],
    queryFn: () => readSignedInCode(),
    staleTime: Infinity,
    gcTime: Infinity,
    // Cut off as the connection dropped: asked again once it is back.
    retry: () => !onlineManager.isOnline(),
  });
}
