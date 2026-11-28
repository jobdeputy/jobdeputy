import { useEffect, useRef } from 'react';
import { useAuth } from './auth/index.ts';
import { useExtension } from './extension.ts';

/** How often the site asks the extension, while in view. */
const FOLLOW_MS = 10_000;

/** When this browser last signed in to the site itself (ms), kept beside the session. */
const SIGNED_IN_AT = 'jobdeputy.signedInAt';

/** #120: a sign-in just made here. */
export function markSignedIn(at = Date.now()): void {
  try {
    localStorage.setItem(SIGNED_IN_AT, String(at));
  } catch {
    // Storage refused: the next sign-in here marks it.
  }
}

/** When the site signed in; one from before this was kept counts from now (older sign-outs pass). */
export function signedInAt(): number {
  try {
    const at = Number(localStorage.getItem(SIGNED_IN_AT));
    if (Number.isFinite(at) && at > 0) return at;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
  const now = Date.now();
  markSignedIn(now);
  return now;
}

/**
 * #120 (aligned 2026-11-28): one sign-out for both. When the person signed out in the extension
 * after this site's own sign-in, the site signs out too, as soon as it next asks the extension
 * (on focus): never for a sign-out the site made, nor one from before its sign-in.
 */
export function useFollowExtensionSignOut(onSignedOut: () => void): void {
  const auth = useAuth();
  // Asked every 10 s while the page is in view: signing out in the popup over this tab changes
  // nothing the page can see. A local, passive message (`hello`), never a sign-in.
  const { data } = useExtension({ every: FOLLOW_MS });
  const signingOut = useRef(false);
  const done = useRef(onSignedOut);
  done.current = onSignedOut;
  useEffect(() => {
    if (data?.state !== 'ready' || data.signedIn || data.signedOutAt === undefined) return;
    if (data.signedOutAt <= signedInAt() || signingOut.current) return;
    signingOut.current = true;
    auth.signOut().then(
      () => done.current(),
      () => {
        // Still signed in here (say, offline): asked again on the next look.
        signingOut.current = false;
      },
    );
  }, [data, auth]);
}
