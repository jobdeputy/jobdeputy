import { ADMIN_GROUP } from '@jobdeputy/shared/admin';
import {
  groupsFromClaim,
  PREMIUM_GROUP,
  WEB_SCOPES,
  WEB_SIGN_IN_CALLBACK_PATH,
} from '@jobdeputy/shared/auth';
import { readConfig } from '../config.ts';
import { refusalKind } from './refusal.ts';
import { type Auth, AuthError, type FinishedSignIn, type SignInMode } from './types.ts';

/**
 * Amplify, loaded only when needed (someone signs in, comes back from managed login, or a session
 * is stored), so the landing page does not carry it for everyone. The OAuth listener finishes a
 * sign-in managed login came back with as soon as Amplify is configured.
 */
const amplify = () => import('./amplify-code.ts');

/** Where Amplify keeps a signed-in session in localStorage (its key prefix). */
const SESSION_KEYS = 'CognitoIdentityServiceProvider.';

type Amplified = Awaited<ReturnType<typeof amplify>>;

let configured: Promise<Amplified> | undefined;
/** Which set-up is the live one: one given up on must not configure Amplify late. */
let setUps = 0;

/**
 * Loads Amplify, reads the app's config once and sets it up for managed login (#111, code + PKCE,
 * back to this origin's callback); `not-set-up` where there is none.
 */
function configure(): Promise<Amplified> {
  // Limited inside, so a set-up given up on is dropped and the next try reads the config afresh.
  // (A stalled download of Amplify's own code is one the browser shares until it ends; a reload
  // starts it over.)
  configured ??= within(
    (async (setUp: number) => {
      // Amplify's code and the config load side by side; the config is read whole within 8 s.
      const [auth, config] = await Promise.all([amplify(), readConfig()]);
      if (!config?.userPoolId || !config.userPoolClientId || !config.authDomain) {
        throw new AuthError('not-set-up');
      }
      if (setUp !== setUps) throw new AuthError('offline');
      const origin = window.location.origin;
      auth.Amplify.configure({
        Auth: {
          Cognito: {
            userPoolId: config.userPoolId,
            userPoolClientId: config.userPoolClientId,
            loginWith: {
              oauth: {
                domain: config.authDomain,
                scopes: [...WEB_SCOPES],
                redirectSignIn: [origin + WEB_SIGN_IN_CALLBACK_PATH],
                redirectSignOut: [`${origin}/`],
                responseType: 'code',
              },
            },
          },
        },
      });
      return auth;
    })(++setUps),
  ).catch((error: unknown) => {
    // Let a later try read the config again (a network blip, say).
    configured = undefined;
    throw error instanceof AuthError ? error : new AuthError('offline', { cause: error });
  });
  return configured;
}

/**
 * Cognito's refusals that end a session: Amplify clears the stored tokens for these (its
 * isAuthenticationError, which matches names by prefix, as here), so nobody is signed in any more.
 */
const SESSION_ENDED = [
  'NotAuthorizedException',
  'TokenRevokedException',
  'UserNotFoundException',
  'PasswordResetRequiredException',
  'UserNotConfirmedException',
  'RefreshTokenReuseException',
];

/**
 * Managed login's create-account form: Cognito's `/signup` takes the same parameters as
 * `/oauth2/authorize` (code, PKCE, state, return address), and returns the same way.
 */
export function signUpUrl(authorizeUrl: string): string {
  const url = new URL(authorizeUrl);
  url.pathname = '/signup';
  return url.toString();
}

/** How long the set-up, a session check or finishing a sign-in may take: then `offline`. */
export const CALL_LIMIT_MS = 20_000;

/** `work`'s answer, or `offline` after the limit (the work runs on, unheeded). */
async function within<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new AuthError('offline')), CALL_LIMIT_MS);
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}

/** The app's authentication against Cognito's managed login, through Amplify (#14, #111). */
export const amplifyAuth: Auth = {
  async currentUser() {
    // No session stored: nobody is signed in, and Amplify need not load.
    if (!hasStoredSession()) return null;
    try {
      // One limit for the whole check, so a stall (a token refresh on bad wifi) cannot hold the
      // page up.
      return await within(configure().then(whoIs));
    } catch {
      return null;
    }
  },
  async accessToken() {
    if (!hasStoredSession()) return null;
    // Amplify refreshes a token that has run out. The session is gone only when Cognito refuses
    // it for good (and Amplify clears it); anything else (no network, an answer cut off, a busy
    // or failing Cognito, no answer in time) is a connection problem, and asking again can work.
    try {
      const session = await within(configure().then(({ fetchAuthSession }) => fetchAuthSession()));
      return session.tokens?.accessToken.toString() ?? null;
    } catch (error) {
      const name = (error as { name?: string } | null)?.name ?? '';
      if (SESSION_ENDED.some((ended) => name.startsWith(ended)) || !hasStoredSession()) return null;
      throw error instanceof AuthError ? error : new AuthError('offline', { cause: error });
    }
  },
  async tier() {
    return (await groups()).includes(PREMIUM_GROUP) ? 'premium' : 'free';
  },
  async isAdmin() {
    return (await groups()).includes(ADMIN_GROUP);
  },
  async userId() {
    const id = (await accessClaims())?.sub;
    return typeof id === 'string' && id !== '' ? id : null;
  },
  async signedInAt() {
    const at = (await accessClaims())?.auth_time;
    return typeof at === 'number' ? at : null;
  },
  async signInWithGoogle() {
    // The refused attempt left Amplify's in-flight marks (it never finished it): set up with
    // them, Amplify would take this page for that sign-in's return and clear the new one's PKCE.
    clearInflight();
    const { signInWithRedirect } = await configure();
    try {
      await signInWithRedirect({ provider: 'Google' });
    } catch (error) {
      throw inOurTerms(error);
    }
  },
  async signInAgain() {
    // Forgotten here first: Amplify refuses a new sign-in over a session it holds. Managed login
    // asks for the password (and MFA code) whatever its own session (`prompt=login`).
    clearStoredSession();
    clearInflight();
    const { signInWithRedirect } = await configure();
    try {
      await signInWithRedirect({ options: { prompt: 'LOGIN' } });
    } catch (error) {
      throw inOurTerms(error);
    }
  },
  async signInQuietly(stillWanted = () => true) {
    const { signInWithRedirect } = await configure();
    // Loading Amplify takes a moment: the person may have started a sign-in of their own.
    if (!stillWanted()) return false;
    try {
      await signInWithRedirect({ options: { prompt: 'NONE' } });
      return true;
    } catch (error) {
      throw inOurTerms(error);
    }
  },
  prepare() {
    // Only Amplify's code (the browser keeps it for signIn's own import); not configured here.
    amplify().catch(() => undefined);
  },
  async signIn(mode: SignInMode) {
    const auth = await configure();
    const { signInWithRedirect } = auth;
    const leave = () =>
      signInWithRedirect(
        mode === 'sign-up'
          ? {
              options: {
                authSessionOpener: async (url) => {
                  window.location.assign(signUpUrl(url));
                },
              },
            }
          : undefined,
      );
    try {
      await leave();
    } catch (error) {
      // A session left from before blocks a new sign-in. A readable one is someone's: go home. One
      // that cannot be read is forgotten here (no trip to managed login, whose /logout would race
      // this page's own leaving), then the page leaves once more.
      if ((error as { name?: string } | null)?.name === 'UserAlreadyAuthenticatedException') {
        // Someone is signed in after all (in another tab, say): go home to them, never wipe it.
        if (await whoIs(auth).catch(() => null)) {
          window.location.assign('/');
          return;
        }
        clearStoredSession();
        try {
          await leave();
          return;
        } catch (again) {
          throw inOurTerms(again);
        }
      }
      throw inOurTerms(error);
    }
  },
  finishSignIn() {
    // Once per page load (React's strict mode runs the app's effect twice in development).
    finishing ??= finish();
    return finishing;
  },
  async signOut() {
    const { signOut } = await configure();
    try {
      // Forgets the tokens (revoking the refresh token), then goes through managed login's
      // /logout, which comes back to the site's home. #120: this browser only, never the
      // person's other devices; the extension here is told first (`site-signed-out`).
      await signOut();
    } catch (error) {
      throw inOurTerms(error);
    }
  },
  forgetSession() {
    clearStoredSession();
    clearInflight();
  },
};

let finishing: Promise<FinishedSignIn> | undefined;

/** How long finishing waits for Amplify's code exchange before checking the session itself. */
export const FINISH_LIMIT_MS = 30_000;

/**
 * What the signed-in person's access token says: null when nobody is signed in, the session is gone
 * for good, or sign-in isn't set up here. Fails `offline` when it may read on another try.
 */
async function accessClaims(): Promise<Record<string, unknown> | null> {
  if (!hasStoredSession()) return null;
  try {
    const session = await within(configure().then(({ fetchAuthSession }) => fetchAuthSession()));
    return session.tokens?.accessToken.payload ?? null;
  } catch (error) {
    const name = (error as { name?: string } | null)?.name ?? '';
    if (SESSION_ENDED.some((ended) => name.startsWith(ended)) || !hasStoredSession()) return null;
    if (error instanceof AuthError && error.kind === 'not-set-up') return null;
    throw error instanceof AuthError ? error : new AuthError('offline', { cause: error });
  }
}

/**
 * The signed-in person's Cognito groups, from their access token (#153's tier, #324's admin): none
 * where there are no claims to read (never caching "no group" it didn't read: `accessClaims` fails).
 */
async function groups(): Promise<string[]> {
  return groupsFromClaim((await accessClaims())?.['cognito:groups']);
}

/**
 * Finishes the sign-in managed login came back with. Amplify's OAuth listener exchanges the code as
 * Amplify is configured, and says when it is done on its Hub (a session read waits for it only for
 * 5 minutes after leaving, too short for a new account's email code). An address with neither a
 * code nor an error has nothing to finish.
 */
async function finish(): Promise<FinishedSignIn> {
  const params = new URLSearchParams(window.location.search);
  // #31: a first Google sign-in the pre-sign-up trigger refused, or stopped after linking.
  // Only for a sign-in under way here: a crafted link can't send anyone to Google.
  const refused = refusalKind(params.get('error_description'));
  if (refused && exchangeUnderWay()) throw new AuthError(refused);
  // Refused or cancelled on managed login, or nothing came back: nothing to finish.
  if (!params.has('code')) throw new AuthError('sign-in-failed');
  // Nothing under way here (Back or Forward to an old return address, or after the browser's
  // back-forward cache cancelled it): no word will come, so the session says at once.
  if (!exchangeUnderWay()) {
    const email = await within(configure().then(whoIs)).catch((error: unknown) => {
      throw error instanceof AuthError ? error : new AuthError('offline', { cause: error });
    });
    // A session from before, not a sign-in made now.
    if (email) return { email, fresh: false };
    throw new AuthError('sign-in-failed');
  }
  let stop = () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const { Hub } = await within(amplify());
    const outcome = new Promise<'done' | 'failed'>((resolve) => {
      stop = Hub.listen('auth', ({ payload }) => {
        if (payload.event === 'signInWithRedirect') resolve('done');
        if (payload.event === 'signInWithRedirect_failure') resolve('failed');
      });
    });
    const auth = await configure();
    // No word in time (a slow exchange, or none under way here): the session says.
    const said = await Promise.race([
      outcome,
      new Promise<'unsure'>((resolve) => {
        timer = setTimeout(() => resolve('unsure'), FINISH_LIMIT_MS);
      }),
    ]);
    if (said === 'failed') throw new AuthError('sign-in-failed');
    const email = await within(whoIs(auth));
    // An exchange was under way on this page: a sign-in made now (slow ones too).
    if (email) return { email, fresh: true };
    throw new AuthError('sign-in-failed');
  } catch (error) {
    throw error instanceof AuthError ? error : new AuthError('offline', { cause: error });
  } finally {
    clearTimeout(timer);
    stop();
  }
}

/**
 * Who is signed in: the email from the ID token (managed login gives no login ID), else the
 * session's login ID or username; null with no session.
 */
async function whoIs(auth: Amplified): Promise<string | null> {
  const session = await auth.fetchAuthSession();
  if (!session.tokens) return null;
  const email = session.tokens.idToken?.payload.email;
  if (typeof email === 'string') return email;
  // A session without the claim (one made before #111, say) is still someone's.
  const user = await auth.getCurrentUser();
  return user.signInDetails?.loginId ?? user.username;
}

/**
 * Whether Amplify has a sign-in with managed login under way in this browser: its mark,
 * `CognitoIdentityServiceProvider.<client>.inflightOAuth` (Amplify 6's key, set when leaving and
 * cleared once the code is exchanged or the sign-in is cancelled). Read before Amplify is set up.
 */
export function exchangeUnderWay(): boolean {
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index) ?? '';
      if (key.startsWith(SESSION_KEYS) && key.endsWith('.inflightOAuth')) {
        return localStorage.getItem(key) === 'true';
      }
    }
  } catch {
    // Storage unavailable: nothing under way.
  }
  return false;
}

/** #31: forgets a sign-in left under way here (Amplify's in-flight, PKCE and state keys). */
function clearInflight(): void {
  try {
    const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index));
    for (const key of keys) {
      if (key?.startsWith(SESSION_KEYS) && /\.(inflightOAuth|oauthPKCE|oauthState)$/.test(key)) {
        localStorage.removeItem(key);
      }
    }
  } catch {
    // Storage unavailable: nothing left to forget.
  }
}

/**
 * Whether this browser keeps a sign-in (Amplify's own key for who it is). Read without Amplify, as
 * a hint only: the session itself may have ended.
 */
export function keepsSession(): boolean {
  try {
    const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index));
    return keys.some((key) => key?.startsWith(SESSION_KEYS) && key.endsWith('.LastAuthUser'));
  } catch {
    // Storage unavailable: nothing kept that can be read.
    return false;
  }
}

/** Forgets a stored session here only (its keys), so a new sign-in can start. */
function clearStoredSession(): void {
  try {
    const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index));
    for (const key of keys) {
      if (key?.startsWith(SESSION_KEYS) && !/\.(inflightOAuth|oauthPKCE|oauthState)/.test(key)) {
        localStorage.removeItem(key);
      }
    }
  } catch {
    // Storage unavailable: nothing stored to forget.
  }
}

/** A failure to leave, in our terms: a network failure is `offline`. */
function inOurTerms(error: unknown): AuthError {
  if (error instanceof AuthError) return error;
  const name = (error as { name?: string } | null)?.name ?? '';
  return new AuthError(name === 'NetworkError' ? 'offline' : 'unknown', { cause: error });
}

/** Whether this browser holds a Cognito session (Amplify's localStorage keys). */
function hasStoredSession(): boolean {
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      if (localStorage.key(index)?.startsWith(SESSION_KEYS)) return true;
    }
  } catch {
    // Storage unavailable: no stored session.
  }
  return false;
}
