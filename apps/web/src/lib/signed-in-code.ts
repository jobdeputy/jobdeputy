import { onlineManager, useQuery } from '@tanstack/react-query';
import { isPublicPage } from '@/components/public/public-paths.ts';
import { keepsSession } from '@/lib/auth/amplify.ts';

/**
 * The signed-in app's code, in a file of its own: the landing and the public pages open without
 * it. Whoever is likely signed in gets it early (`preloadSignedInApp`), so it adds no wait.
 */
const load = () => import('@/components/signed-in-app.tsx');

/** Fetches the code ahead of need. A failure is left to the moment it is needed. */
export function preloadSignedInApp(): void {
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
 * The signed-in app's code as a query, so its wait is any other's: it waits for a connection while
 * offline, and says when it failed.
 */
export function useSignedInCode() {
  return useQuery({
    queryKey: ['signed-in-code'],
    queryFn: async () => (await load()).SignedInApp,
    staleTime: Infinity,
    gcTime: Infinity,
    // Cut off as the connection dropped: asked again once it is back. Any other failure is final.
    retry: () => !onlineManager.isOnline(),
  });
}
