import { useEffect, useRef } from 'react';
import { useAuth } from './auth/index.ts';
import { runSignOut } from './auth/signing-out.ts';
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
  signedOutHere = at;
  try {
    localStorage.removeItem(SIGNED_IN_AT);
  } catch {
    // Nothing more to do.
  }
  try {
    // #152: when the site signed out, so an extension sign-in from before it is never followed.
    localStorage.setItem(SIGNED_OUT_AT, String(at));
  } catch {
    // Kept for this page (`signedOutHere`).
  }
}

/** #152: this page's own record of its sign-out (storage may refuse the write). */
let signedOutHere = 0;

/** #152: when the site last signed in itself, as kept (0: none kept), read without stamping. */
function lastSignedIn(): number {
  try {
    const at = Number(localStorage.getItem(SIGNED_IN_AT));
    return Math.max(Number.isFinite(at) && at > 0 ? at : 0, signedInHere ?? 0);
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/** #152: when the site last signed out itself (0: never, as far as this browser knows). */
export function signedOutAt(): number {
  try {
    const at = Number(localStorage.getItem(SIGNED_OUT_AT));
    return Math.max(Number.isFinite(at) && at > 0 ? at : 0, signedOutHere);
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/** #152: the extension sign-in the site last tried to follow (every tab: never the same twice). */
const FOLLOWED = 'jobdeputy.followedSignIn';
/** #152: this tab is leaving for a sign-in without a page (when; read once on the way back). */
const QUIET_RETURN = 'jobdeputy.quietReturn';
/** A quiet return counts only this soon after leaving (else it was something else). */
const QUIET_RETURN_MS = 2 * 60_000;

/** Read once per page load (React's development check runs the app's effect twice). */
let quietTaken: boolean | undefined;

/**
 * #152: whether the return this page opened on is the sign-in without a page it left for. Read
 * once per page load and used up (a later sign-in of the person's own says what went wrong).
 */
export function takeQuietReturn(now = Date.now()): boolean {
  if (quietTaken !== undefined) return quietTaken;
  try {
    const at = Number(sessionStorage.getItem(QUIET_RETURN));
    sessionStorage.removeItem(QUIET_RETURN);
    quietTaken = Number.isFinite(at) && at > 0 && now - at < QUIET_RETURN_MS;
  } catch {
    quietTaken = false;
  }
  return quietTaken;
}

/** Tests only: a new page load. */
export function forgetQuietReturn(): void {
  quietTaken = undefined;
}

/** This tab's own mark beside the extension sign-in it follows (two tabs at once: one goes). */
const tab = Math.random().toString(36).slice(2);

/** Marks a try at `signedInAt`, or false when storage can't keep it (then never try: no loops). */
function markTry(signedInAt: number): boolean {
  try {
    const seen = localStorage.getItem(FOLLOWED);
    if (seen !== null && Number(seen.split(':')[0]) === signedInAt) return false;
    const mine = `${signedInAt}:${tab}`;
    localStorage.setItem(FOLLOWED, mine);
    if (localStorage.getItem(FOLLOWED) !== mine) return false;
    // Only once this tab goes: a mark left by a tab that didn't would hide a real failure.
    sessionStorage.setItem(QUIET_RETURN, String(Date.now()));
    return sessionStorage.getItem(QUIET_RETURN) !== null;
  } catch {
    return false;
  }
}

/** A try that never left the page: its marks go, so a later look (or sign-in) is as before. */
function unmarkTry(signedInAt: number): void {
  try {
    if (localStorage.getItem(FOLLOWED) === `${signedInAt}:${tab}`)
      localStorage.removeItem(FOLLOWED);
    sessionStorage.removeItem(QUIET_RETURN);
  } catch {
    // Nothing more to do.
  }
}

/**
 * #152 (one sign-in for both, both ways): while the site is signed out and the extension signed
 * in more recently than the site's own last sign-out, the site signs itself in without a page:
 * managed login answers at once from the shared session (0022), never with a password page.
 * Each extension sign-in is followed at most once, by any tab; never while the person is using
 * the sign-in drawer (`paused`, checked again after each wait); a tab whose session another tab
 * made just picks it up.
 */
export function useFollowExtensionSignIn(paused: boolean): void {
  const auth = useAuth();
  const { data, dataUpdatedAt } = useExtension({ every: FOLLOW_MS });
  const trying = useRef(false);
  const pausedNow = useRef(paused);
  pausedNow.current = paused;
  // biome-ignore lint/correctness/useExhaustiveDependencies: dataUpdatedAt runs it on each look.
  useEffect(() => {
    if (paused || trying.current) return;
    if (data?.state !== 'ready' || !data.signedIn || data.signedInAt === undefined) return;
    const extensionAt = data.signedInAt;
    // Only an extension sign-in newer than the site's own last sign-out and last sign-in (a
    // session that ended without a sign-out never brings back an older one).
    if (extensionAt <= Math.max(signedOutAt(), lastSignedIn())) return;
    trying.current = true;
    const attempt = async () => {
      // Signed in in another tab meanwhile: that session, not a new one.
      if (await auth.currentUser().catch(() => null)) {
        window.location.assign('/');
        return;
      }
      // The person opened the drawer meanwhile: theirs, never raced.
      if (pausedNow.current || !markTry(extensionAt)) {
        trying.current = false;
        return;
      }
      try {
        // Asked once more just before leaving (loading the sign-in takes a moment).
        if (!(await auth.signInQuietly(() => !pausedNow.current))) {
          unmarkTry(extensionAt);
          trying.current = false;
        }
      } catch {
        // Never left the page: as if never tried.
        unmarkTry(extensionAt);
        trying.current = false;
      }
    };
    // One tab at a time across the browser (a write read back in the same tab proves nothing);
    // the lock goes as the page leaves, and the next tab then finds this sign-in followed.
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
    if (locks) {
      void locks
        .request('jobdeputy.followSignIn', { ifAvailable: true }, async (lock) => {
          if (lock) await attempt();
          else trying.current = false;
        })
        .catch(() => {
          trying.current = false;
        });
    } else void attempt();
  }, [data, dataUpdatedAt, auth, paused]);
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
    runSignOut(() => auth.signOut()).then(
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
