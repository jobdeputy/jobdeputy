/**
 * What the app needs from authentication, in our words: screens never see Cognito or Amplify.
 * Since #111 (decision 0021) people sign in, sign up, confirm their email and reset a password on
 * Cognito's managed login page (auth.<site>), shared with the extension; the app only leaves for
 * it and finishes the sign-in it returns with. `amplify.ts` implements it against Cognito;
 * `fake.ts` is the test build's stand-in.
 */
import type { Tier } from '@jobdeputy/shared/crawl';

/** What a return from managed login finished (#120). */
export interface FinishedSignIn {
  email: string;
  fresh: boolean;
}

export type Auth = {
  /** The signed-in person's email, or null. */
  currentUser(): Promise<string | null>;
  /**
   * The signed-in person's access token for the API (refreshed when it has run out), or null when
   * nobody is signed in or Cognito has ended the session. Fails `offline` when the refresh may
   * work on another try (no network, an answer cut off, a busy or failing Cognito, no answer in
   * time), and `not-set-up` where sign-in is not configured.
   */
  accessToken(): Promise<string | null>;
  /**
   * #153: the signed-in person's tier as their token says (the Cognito group `premium`), for
   * showing only: the API holds every limit itself. `free` when nobody is signed in; fails
   * `offline` when the token can't be read now. A change of group shows once the token is next
   * refreshed (an hour at most).
   */
  tier(): Promise<Tier>;
  /**
   * #324: whether the signed-in person is an admin (the Cognito group `admin`), to show the Admin
   * page: the API refuses anyone else itself. False when nobody is signed in; fails `offline`
   * when the token can't be read now. A change of group shows with the next token.
   */
  isAdmin(): Promise<boolean>;
  /**
   * #857: the signed-in person's ID as their token has it (Cognito's `sub`, the API's `userId`), to
   * keep what this browser holds for them apart from anyone else's. Null when nobody is signed in;
   * fails `offline` when the token can't be read now.
   */
  userId(): Promise<string | null>;
  /**
   * When the person last signed in for real, in seconds (Cognito's `auth_time`, which a refreshed
   * token keeps): what the API checks before it deletes the account. Null when the token doesn't
   * say, or nobody is signed in; fails `offline` when it can't be read now.
   */
  signedInAt(): Promise<number | null>;
  /**
   * Leaves for managed login: its sign-in form, or its create-account form (`sign-up`). Resolves
   * once the browser is on its way; fails (`offline`, `not-set-up`, `unknown`) when it cannot.
   */
  signIn(mode: SignInMode): Promise<void>;
  /**
   * #434: fetches the code `signIn` needs ahead of a click (the landing, while idle), so the
   * leaving starts sooner. Only downloads; never fails, never signs in.
   */
  prepare(): void;
  /**
   * #248: leaves for managed login to sign in again for real (`prompt=login`: never the shared
   * session), for a change that needs a recent sign-in (turning on auto-apply). The session here
   * is forgotten first; the sign-in comes back as any other.
   */
  signInAgain(): Promise<void>;
  /** #31: straight to Google (no managed login page), after a first sign-in linked an account. */
  signInWithGoogle(): Promise<void>;
  /**
   * #152: leaves for managed login without a page (`prompt=none`): it comes back at once, signed
   * in from the shared session, or with `login_required` (said quietly). Never a password page.
   */
  signInQuietly(stillWanted?: () => boolean): Promise<boolean>;
  /**
   * On the return address (`/auth/callback`): finishes the sign-in managed login came back with,
   * and gives the person's email. Fails `sign-in-failed` when there is none to finish (cancelled,
   * refused, or the page opened by itself), `offline` when the exchange could not be made.
   * `fresh` (#120): a sign-in made just now, not a session from before (Back to an old return
   * address): only then is the extension told.
   */
  finishSignIn(): Promise<FinishedSignIn>;
  /**
   * Signs out here, then of managed login too (its `/logout`, which comes back to the site), so
   * the next sign-in asks again. The extension's own sign-in is not touched.
   */
  signOut(): Promise<void>;
  /**
   * #1249: forgets this browser's session at once, with no trip to managed login: once the account
   * is deleted its login is already being removed, so there is nothing left to sign out of.
   */
  forgetSession(): void;
};

export type SignInMode = 'sign-in' | 'sign-up';

/** Why an auth step failed, in the terms the app explains to people. */
export type AuthErrorKind =
  /** The network failed, or Cognito did not answer in time. */
  | 'offline'
  /** Sign-in is not configured where the app runs. */
  | 'not-set-up'
  /** Managed login came back without a sign-in to finish (cancelled, or refused). */
  | 'sign-in-failed'
  /** #31: Google is now joined to the account with the same address: sign in with it once more. */
  | 'linked'
  /** #31: Google did not say the address is verified. */
  | 'unverified'
  /** #31: the account with this address can't take Google yet: its password still works. */
  | 'needs-password'
  /** #31: more than one account has this address. */
  | 'ambiguous'
  /** #321: prod is a closed private beta, and this address isn't invited. */
  | 'invite-only'
  | 'unknown';

export class AuthError extends Error {
  constructor(
    readonly kind: AuthErrorKind,
    options?: ErrorOptions,
  ) {
    super(kind, options);
    this.name = 'AuthError';
  }
}
