import { useEffect, useRef } from 'react';
import { useAuth } from './auth/index.ts';
import { useExtension } from './extension.ts';

/** How often the site asks the extension, while in view. */
const FOLLOW_MS = 10_000;

/** When this browser last signed in to the site itself (ms), kept beside the session. */
const SIGNED_IN_AT = 'jobdeputy.signedInAt';
/** #152: when this browser last signed out of the site itself (ms). */
const SIGNED_OUT_AT = 'jobdeputy.signedOutAt';

/** This page's own record, read first: storage that refuses a write never loses a sign-in. */
let signedInHere: number | undefined;

/** #120: a sign-in just made here. */
export function markSignedIn(at = Date.now()): void {
  signedInHere = at;
  try {
    localStorage.setItem(SIGNED_IN_AT, String(at));
  } catch {
    // Storage refused: kept for this page, and an older time never read back after a reload.
    try {
      localStorage.removeItem(SIGNED_IN_AT);
    } catch {
      // Nothing more to do.
    }
  }
}

/** Tests only: this page's own record forgotten. */
export function forgetSignedInHere(): void {
  signedInHere = undefined;
}

/** When the site signed in; one from before this was kept counts from now (older sign-outs pass). */
export function signedInAt(): number {
  let stored: number | undefined;
  try {
    const at = Number(localStorage.getItem(SIGNED_IN_AT));
    if (Number.isFinite(at) && at > 0) stored = at;
  } catch {
    // Storage can't be read: this page's own record, else never follow.
    return signedInHere ?? Number.POSITIVE_INFINITY;
  }
  if (stored === undefined) {
    // Stamped once (storage that refuses the write keeps this page's, never a newer one).
    if (signedInHere !== undefined) return signedInHere;
    markSignedIn(Date.now());
    return signedInHere ?? Date.now();
  }
  // The newer of the two: a write storage refused never brings back an older sign-in.
  return Math.max(stored, signedInHere ?? 0);
}

/**
 * #120: the site signed out: its sign-in time goes too, so a later sign-in that isn't marked
 * (one finished some other way) counts from when its page opens, never from this old time.
 */
export function forgetSignedIn(at = Date.now()): void {
  signedInHere = undefined;
  try {
    localStorage.removeItem(SIGNED_IN_AT);
    // #152: when the site signed out, so an extension sign-in from before it is never followed.
    localStorage.setItem(SIGNED_OUT_AT, String(at));
  } catch {
    // Nothing more to do.
  }
}

/** #152: when the site last signed out itself (0: never, as far as this browser knows). */
export function signedOutAt(): number {
  try {
    const at = Number(localStorage.getItem(SIGNED_OUT_AT));
    return Number.isFinite(at) && at > 0 ? at : 0;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/** #152: a sign-in without a page this tab tried just now (one at most every few minutes). */
const QUIET_TRY = 'jobdeputy.quietSignIn';
const QUIET_EVERY_MS = 5 * 60_000;

/** #152: whether the return this page opened on was a sign-in without a page (said quietly). */
export function wasQuietTry(now = Date.now()): boolean {
  try {
    const at = Number(sessionStorage.getItem(QUIET_TRY));
    return Number.isFinite(at) && now - at < QUIET_EVERY_MS;
  } catch {
    return false;
  }
}

/**
 * #152 (one sign-in for both, both ways): while the site is signed out and the extension signed
 * in more recently than the site's own last sign-out, the site signs itself in without a page:
 * managed login answers at once from the shared session (0022), never with a password page.
 * One try per tab every few minutes: one that can't sign in comes back quietly.
 */
export function useFollowExtensionSignIn(): void {
  const auth = useAuth();
  const { data, dataUpdatedAt } = useExtension({ every: FOLLOW_MS });
  const trying = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: dataUpdatedAt runs it on each look.
  useEffect(() => {
    if (data?.state !== 'ready' || !data.signedIn || data.signedInAt === undefined) return;
    if (data.signedInAt <= signedOutAt() || trying.current || wasQuietTry()) return;
    trying.current = true;
    try {
      sessionStorage.setItem(QUIET_TRY, String(Date.now()));
    } catch {
      // Without it, still one try per page load (`trying`).
    }
    auth.signInQuietly().catch(() => {
      trying.current = false;
    });
  }, [data, dataUpdatedAt, auth]);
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
  const { data, dataUpdatedAt } = useExtension({ every: FOLLOW_MS });
  const signingOut = useRef(false);
  // A session from before the time was kept counts from now: stamped as the page opens, so the
  // first sign-out in the extension after it is followed.
  useEffect(() => {
    signedInAt();
  }, []);
  const done = useRef(onSignedOut);
  done.current = onSignedOut;
  // biome-ignore lint/correctness/useExhaustiveDependencies: dataUpdatedAt runs it on each look, even one with the same answer (a sign-out that failed is tried again).
  useEffect(() => {
    if (data?.state !== 'ready' || data.signedIn || data.signedOutAt === undefined) return;
    if (data.signedOutAt <= signedInAt() || signingOut.current) return;
    signingOut.current = true;
    auth.signOut().then(
      () => {
        forgetSignedIn();
        done.current();
      },
      () => {
        // Still signed in here (say, offline): tried again on the next look.
        signingOut.current = false;
      },
    );
    // Each look, even one with the same answer (TanStack keeps equal data as it was).
  }, [data, dataUpdatedAt, auth]);
}
