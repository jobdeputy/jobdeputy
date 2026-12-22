import { lazy } from 'react';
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
 * The signed-in app. Its file can be gone: a release deletes the last one's, and a tab may have
 * been open since before it. Under the boot loader nothing more is done: it offers Reload itself.
 * Later (from a public page), the page loads again at the address asked for, once: the boot loader
 * is there then.
 */
export const SignedInApp = lazy(async () => {
  try {
    return { default: (await load()).SignedInApp };
  } catch {
    if (!document.getElementById('boot-loader')) window.location.reload();
    return new Promise<never>(() => {});
  }
});
