import { onlineManager, useQuery } from '@tanstack/react-query';
import { isPublicPage } from '@/components/public/public-paths.ts';
import { keepsSession } from '@/lib/auth/amplify.ts';
import { isSigningOut } from '@/lib/auth/signing-out.ts';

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

/**
 * That this tab loaded the page again for the code. Kept until the code loads or the person tries
 * again, however long a failure takes, so the page never loads in a loop.
 */
const RELOADED_KEY = 'jobdeputy.reloaded-for-code';

/** Marks a reload as made; false when one was made already, or when no mark can be kept. */
function mayReload(): boolean {
  try {
    if (sessionStorage.getItem(RELOADED_KEY)) return false;
    sessionStorage.setItem(RELOADED_KEY, '1');
    return true;
  } catch {
    return false;
  }
}

/** The code loaded, or the person asked to try again: the page may load again for it. */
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

/** How long the code may take before its wait is said to have failed. */
export const CODE_LIMIT_MS = 30_000;

/**
 * A download that ran out of time and still hasn't ended. The browser hands the same one to every
 * later import, so only loading the page again starts a new one.
 */
let stalled: Promise<unknown> | undefined;

/** The code within `CODE_LIMIT_MS`; at once when a download already ran out of time. */
async function inTime(read: typeof load): ReturnType<typeof load> {
  if (stalled) throw new Error('The signed-in pages are still stalled.');
  const reading = read();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      stalled = reading;
      // Ended after all: the next try has it, or asks for it anew.
      const ended = () => {
        stalled = undefined;
      };
      reading.then(ended, ended);
      reject(new Error('The signed-in pages took too long.'));
    }, CODE_LIMIT_MS);
  });
  try {
    return await Promise.race([reading, limit]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The code, for `useSignedInCode`. Its file can be gone: a release deletes the last one's, and this
 * page may be older than it (a tab left open, or a page the browser kept). While the site answers,
 * the page loads again, once, for the new release's; anything else is a failed load. Never once
 * `signal` says nobody waits for it any more (signed out, or back on a public page), nor during a
 * sign-out. A slow download is said to have failed first: the page loads again on Try again.
 */
export async function readSignedInCode(
  signal: AbortSignal,
  read: typeof load = load,
  reload = () => window.location.reload(),
): ReturnType<typeof load> {
  const wasStalled = stalled !== undefined;
  try {
    const code = await inTime(read);
    allowReload();
    return code;
  } catch (error) {
    if (stalled && !wasStalled) throw error;
    if (!(await siteAnswers()) || signal.aborted || isSigningOut() || !mayReload()) throw error;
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
    queryFn: ({ signal }) => readSignedInCode(signal),
    staleTime: Infinity,
    gcTime: Infinity,
    // Cut off as the connection dropped: asked again once it is back.
    retry: () => !onlineManager.isOnline(),
  });
}
