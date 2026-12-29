import { WEB_SIGN_IN_CALLBACK_PATH } from '@jobdeputy/shared/auth';
import { refusalKind } from './refusal.ts';
import { type Auth, AuthError, type SignInMode } from './types.ts';

/** Who the fake's managed login signs in: an existing account, or a new one (`sign-up`). */
export const FAKE_USERS: Record<SignInMode, string> = {
  'sign-in': 'you@example.com',
  'sign-up': 'new@example.com',
};

/** Where the fake keeps its session and its sign-in under way, as Amplify keeps its own. */
const SESSION_KEY = 'jobdeputy.fake-auth.user';
const PENDING_KEY = 'jobdeputy.fake-auth.pending';
/** #153: the test build's switch for the premium tier (screenshots, e2e); gone at sign-out. */
const PREMIUM_KEY = 'jobdeputy.fake-auth.premium';
/** #324: the test build's switch for the admin group (screenshots, e2e); gone at sign-out. */
const ADMIN_KEY = 'jobdeputy.fake-auth.admin';
/** When the fake's session was signed in (seconds), as Cognito's `auth_time`. */
const SIGNED_IN_AT_KEY = 'jobdeputy.fake-auth.signed-in-at';
/** The test build's switch for a sign-in too old to delete the account, until signed in again. */
export const OLD_SIGN_IN_KEY = 'jobdeputy.fake-auth.old-sign-in';

/**
 * The test build's authentication (`--mode e2e`), so browser tests can sign in without Cognito.
 * Like managed login it leaves the page and comes back to `/auth/callback`, at once (there is no
 * page to fill in): signing in gives `you@example.com`, creating an account `new@example.com`.
 * Its session lives in sessionStorage, so it outlasts those page loads, and ends with the tab.
 * An address with `?error=` comes back refused, as managed login does when someone cancels.
 */
export function createFakeAuth({
  delay = 400,
  storage = memoryStorage(),
  go = (url: string) => window.location.assign(url),
  signedInAs,
  premium = false,
  admin = false,
}: {
  delay?: number;
  /** The test build passes sessionStorage; unit tests keep each fake's own. */
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  /** Leaves the page (tests watch it). */
  go?: (url: string) => void;
  /** Starts signed in as this person (unit tests). */
  signedInAs?: string;
  /** #153: the person is in the `premium` group. */
  premium?: boolean;
  /** #324: the person is in the `admin` group. */
  admin?: boolean;
} = {}): Auth {
  if (signedInAs) storage.setItem(SESSION_KEY, signedInAs);
  const settle = () => new Promise((resolve) => setTimeout(resolve, delay));
  // #153: the `premium` option, for this fake's first account only (gone at sign-out).
  let premiumHere = premium;
  let adminHere = admin;
  const read = (key: string) => {
    try {
      return storage.getItem(key);
    } catch {
      return null;
    }
  };

  /** Forgets the session here, as `signOut` does, without leaving the page (#1249). */
  const forget = () => {
    storage.removeItem(SESSION_KEY);
    storage.removeItem(SIGNED_IN_AT_KEY);
    storage.removeItem(PREMIUM_KEY);
    premiumHere = false;
    storage.removeItem(ADMIN_KEY);
    adminHere = false;
  };
  return {
    async currentUser() {
      return read(SESSION_KEY);
    },
    async accessToken() {
      const user = read(SESSION_KEY);
      return user ? `fake-token:${user}` : null;
    },
    async tier() {
      // The test build turns it on with PREMIUM_KEY = '1' in its storage.
      return (premiumHere || read(PREMIUM_KEY) === '1') && read(SESSION_KEY) ? 'premium' : 'free';
    },
    async isAdmin() {
      // The test build turns it on with ADMIN_KEY = '1' in its storage.
      return Boolean((adminHere || read(ADMIN_KEY) === '1') && read(SESSION_KEY));
    },
    async userId() {
      const user = read(SESSION_KEY);
      return user ? `fake-id-${user}` : null;
    },
    async signedInAt() {
      return Number(read(SIGNED_IN_AT_KEY)) || null;
    },
    prepare() {},
    async signIn(mode) {
      await settle();
      storage.setItem(PENDING_KEY, mode);
      go(`${WEB_SIGN_IN_CALLBACK_PATH}?code=fake&state=${mode}`);
    },
    async signInAgain() {
      // As managed login asking for the password again: back signed in as the same person.
      await settle();
      storage.removeItem(OLD_SIGN_IN_KEY);
      const mode = read(SESSION_KEY) === FAKE_USERS['sign-up'] ? 'sign-up' : 'sign-in';
      storage.setItem(PENDING_KEY, mode);
      go(`${WEB_SIGN_IN_CALLBACK_PATH}?code=fake&state=${mode}`);
    },
    async signInWithGoogle() {
      // As Google straight back to the site: signed in as the test build's user.
      await settle();
      storage.setItem(PENDING_KEY, 'sign-in');
      go(`${WEB_SIGN_IN_CALLBACK_PATH}?code=fake&state=sign-in`);
    },
    async signInQuietly(stillWanted = () => true) {
      // As managed login with a shared session: back at once, signed in (the test build's user).
      await settle();
      if (!stillWanted()) return false;
      storage.setItem(PENDING_KEY, 'sign-in');
      go(`${WEB_SIGN_IN_CALLBACK_PATH}?code=fake&state=sign-in`);
      return true;
    },
    async finishSignIn() {
      await settle();
      const params = new URLSearchParams(window.location.search);
      // Kept: React's strict mode finishes twice in development (the next sign-in overwrites it).
      const pending = read(PENDING_KEY);
      const refused = refusalKind(params.get('error_description'));
      if (refused) throw new AuthError(refused);
      if (params.get('error') || params.get('code') !== 'fake') {
        throw new AuthError('sign-in-failed');
      }
      if (pending !== 'sign-in' && pending !== 'sign-up') throw new AuthError('sign-in-failed');
      const email = FAKE_USERS[pending];
      storage.setItem(SESSION_KEY, email);
      storage.setItem(SIGNED_IN_AT_KEY, String(Date.now() / 1000));
      return { email, fresh: true };
    },
    async signOut() {
      forget();
      go('/');
    },
    forgetSession: forget,
  };
}

/** A storage of the fake's own. */
function memoryStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  };
}
