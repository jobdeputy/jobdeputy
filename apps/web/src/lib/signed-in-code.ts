import { onlineManager, type QueryClient, useQuery } from '@tanstack/react-query';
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

const CODE_KEY = ['signed-in-code'];

/** How long the code may take before its wait is said to have failed. */
export const CODE_LIMIT_MS = 30_000;

/**
 * The code, for `useSignedInCode`. A download over `CODE_LIMIT_MS` is said to have failed, but goes
 * on: the app opens by itself once it arrives.
 */
export async function readSignedInCode(
  queries: QueryClient,
  read: typeof load = load,
): ReturnType<typeof load> {
  const reading = read();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const over = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error('The signed-in pages took too long.'));
      reading.then(
        (code) => queries.setQueryData(CODE_KEY, code),
        () => {},
      );
    }, CODE_LIMIT_MS);
  });
  try {
    return await Promise.race([reading, over]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The code as a query, so its wait is any other's: the shared loading states, a wait for the
 * connection while offline, and a failure that is said.
 */
export function useSignedInCode() {
  return useQuery({
    queryKey: CODE_KEY,
    queryFn: ({ client }) => readSignedInCode(client),
    staleTime: Infinity,
    gcTime: Infinity,
    // Cut off as the connection dropped: asked again once it is back.
    retry: () => !onlineManager.isOnline(),
  });
}

/**
 * Try again, once the code has failed: the whole page, since its file can be gone (a release
 * deletes the last one's) or its download dead, and the browser would hand the same one back. Only
 * ever as the person asks: by itself it could cut off a sign-out, or what they are typing.
 */
export function loadPageAgain(): void {
  window.location.reload();
}
