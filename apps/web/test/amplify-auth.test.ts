import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CALL_LIMIT_MS, FINISH_LIMIT_MS, signUpUrl } from '../src/lib/auth/amplify.ts';

const amplify = vi.hoisted(() => ({
  configure: vi.fn(),
  signInWithRedirect: vi.fn(),
  signOut: vi.fn(),
  fetchAuthSession: vi.fn(),
  getCurrentUser: vi.fn(),
}));
vi.mock('aws-amplify', () => ({ Amplify: { configure: amplify.configure } }));
vi.mock('aws-amplify/auth', () => amplify);
vi.mock('aws-amplify/auth/enable-oauth-listener', () => ({}));
/** Amplify's Hub, where its OAuth listener says how the code exchange went. */
const hub = vi.hoisted(() => {
  const listeners = new Set<(capsule: { payload: { event: string } }) => void>();
  return {
    listeners,
    say: (event: string) => {
      for (const listener of listeners) listener({ payload: { event } });
    },
  };
});
vi.mock('aws-amplify/utils', () => ({
  Hub: {
    listen: (_channel: string, listener: (capsule: { payload: { event: string } }) => void) => {
      hub.listeners.add(listener);
      return () => hub.listeners.delete(listener);
    },
  },
}));

/**
 * Back on the return address with an exchange under way (Amplify's mark), unless `underWay` is
 * false; Amplify's listener says `event` once it is configured.
 */
function returning(event?: string, search = '?code=c&state=s', underWay = true) {
  window.history.replaceState(null, '', `/auth/callback${search}`);
  if (underWay) localStorage.setItem('CognitoIdentityServiceProvider.client.inflightOAuth', 'true');
  if (event) amplify.configure.mockImplementation(() => setTimeout(() => hub.say(event), 0));
}

const CONFIG = {
  userPoolId: 'us-east-1_abc',
  userPoolClientId: 'client',
  authDomain: 'auth.dev.example.com',
};

/** A fresh adapter (it keeps its configuration for the page), with /config.json answering `body`. */
async function load(
  body: unknown = CONFIG,
  status = 200,
  fetch = vi.fn(async () => new Response(JSON.stringify(body), { status })),
) {
  vi.resetModules();
  vi.stubGlobal('fetch', fetch);
  return (await import('../src/lib/auth/amplify.ts')).amplifyAuth;
}

/** A session whose ID token says `email`. */
const sessionOf = (email: unknown) => ({ tokens: { idToken: { payload: { email } } } });

beforeEach(() => {
  for (const mock of Object.values(amplify)) mock.mockReset();
  hub.listeners.clear();
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('amplifyAuth', () => {
  it('sets Amplify up for managed login from the app config: code + PKCE, back to this origin', async () => {
    const auth = await load();
    amplify.signInWithRedirect.mockResolvedValue(undefined);
    await expect(auth.signIn('sign-in')).resolves.toBeUndefined();
    expect(amplify.configure).toHaveBeenCalledWith({
      Auth: {
        Cognito: {
          userPoolId: 'us-east-1_abc',
          userPoolClientId: 'client',
          loginWith: {
            oauth: {
              domain: 'auth.dev.example.com',
              scopes: ['openid', 'email', 'aws.cognito.signin.user.admin'],
              redirectSignIn: [`${window.location.origin}/auth/callback`],
              redirectSignOut: [`${window.location.origin}/`],
              responseType: 'code',
            },
          },
        },
      },
    });
    // Signing in: managed login's own page, as Amplify opens it.
    expect(amplify.signInWithRedirect).toHaveBeenCalledWith(undefined);
  });

  it('opens managed login’s create-account form for a new account, with the same sign-in', async () => {
    const auth = await load();
    const open = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
    try {
      amplify.signInWithRedirect.mockImplementation(async (input) => {
        await input.options.authSessionOpener(
          'https://auth.dev.example.com/oauth2/authorize?client_id=client&code_challenge=x&state=s',
        );
      });
      await auth.signIn('sign-up');
      expect(open).toHaveBeenCalledWith(
        'https://auth.dev.example.com/signup?client_id=client&code_challenge=x&state=s',
      );
    } finally {
      open.mockRestore();
    }
    expect(signUpUrl('https://a.example/oauth2/authorize?x=1')).toBe(
      'https://a.example/signup?x=1',
    );
  });

  it.each([
    [null, 404],
    [{ userPoolId: 'us-east-1_abc', userPoolClientId: 'client' }, 200],
  ])(
    'is not set up where the app has no config, or no sign-in address (%j)',
    async (body, status) => {
      const auth = await load(body, status);
      await expect(auth.signIn('sign-in')).rejects.toMatchObject({ kind: 'not-set-up' });
      expect(amplify.signInWithRedirect).not.toHaveBeenCalled();
      // #153: no sign-in set up, no premium, and nothing to ask again.
      localStorage.setItem('CognitoIdentityServiceProvider.client.LastAuthUser', 'abc');
      await expect(auth.tier()).resolves.toBe('free');
    },
  );

  it('forgets an unreadable session left from before here only, then leaves once more', async () => {
    localStorage.setItem('CognitoIdentityServiceProvider.client.abc.refreshToken', 'old');
    const auth = await load();
    amplify.signInWithRedirect
      .mockRejectedValueOnce(
        Object.assign(new Error('signed in'), { name: 'UserAlreadyAuthenticatedException' }),
      )
      .mockResolvedValueOnce(undefined);
    await auth.signIn('sign-in');
    // No trip through managed login's /logout, which would race the page's own leaving.
    expect(amplify.signOut).not.toHaveBeenCalled();
    expect(
      localStorage.getItem('CognitoIdentityServiceProvider.client.abc.refreshToken'),
    ).toBeNull();
    expect(amplify.signInWithRedirect).toHaveBeenCalledTimes(2);
  });

  it('goes home to a readable session in the way (another tab signed in), never wiping it', async () => {
    localStorage.setItem('CognitoIdentityServiceProvider.client.abc.refreshToken', 'theirs');
    const auth = await load();
    amplify.signInWithRedirect.mockRejectedValue(
      Object.assign(new Error('signed in'), { name: 'UserAlreadyAuthenticatedException' }),
    );
    amplify.fetchAuthSession.mockResolvedValue(sessionOf('b@example.com'));
    const open = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
    try {
      await auth.signIn('sign-in');
      expect(open).toHaveBeenCalledWith('/');
    } finally {
      open.mockRestore();
    }
    expect(localStorage.getItem('CognitoIdentityServiceProvider.client.abc.refreshToken')).toBe(
      'theirs',
    );
    expect(amplify.signInWithRedirect).toHaveBeenCalledTimes(1);
  });

  it('prepares by fetching only: nothing configured, nothing signed in (#434)', async () => {
    const auth = await load();
    amplify.configure.mockClear();
    amplify.signInWithRedirect.mockClear();
    expect(() => auth.prepare()).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(amplify.configure).not.toHaveBeenCalled();
    expect(amplify.signInWithRedirect).not.toHaveBeenCalled();
  });

  it('calls a network failure on leaving a network problem', async () => {
    const auth = await load();
    amplify.signInWithRedirect.mockRejectedValue(
      Object.assign(new Error('offline'), { name: 'NetworkError' }),
    );
    await expect(auth.signIn('sign-in')).rejects.toMatchObject({ kind: 'offline' });
  });

  it('finishes the sign-in managed login came back with, once Amplify says so, and gives its email', async () => {
    returning('signInWithRedirect');
    const auth = await load();
    amplify.fetchAuthSession.mockResolvedValue(sessionOf('a@example.com'));
    await expect(auth.finishSignIn()).resolves.toEqual({ email: 'a@example.com', fresh: true });
    // Once per page load, however often asked (React's strict mode asks twice).
    await expect(auth.finishSignIn()).resolves.toEqual({ email: 'a@example.com', fresh: true });
    expect(amplify.configure).toHaveBeenCalledTimes(1);
  });

  it('says a sign-in that Amplify could not finish did not finish', async () => {
    returning('signInWithRedirect_failure');
    const auth = await load();
    await expect(auth.finishSignIn()).rejects.toMatchObject({ kind: 'sign-in-failed' });
  });

  it.each([
    ['', 'neither a code nor an error'],
    ['?error=access_denied&state=s', 'an error'],
  ])('has nothing to finish on a return address with %j (%s), at once', async (search) => {
    returning(undefined, search);
    const auth = await load();
    await expect(auth.finishSignIn()).rejects.toMatchObject({ kind: 'sign-in-failed' });
    expect(amplify.configure).not.toHaveBeenCalled();
  });

  it('says a refusal from the sign-up check in our terms, before anything else (#31)', async () => {
    returning(
      undefined,
      `?error_description=${encodeURIComponent('PreSignUp failed with error Your account is now linked. Please sign in again.')}&error=invalid_request`,
    );
    const auth = await load();
    await expect(auth.finishSignIn()).rejects.toMatchObject({ kind: 'linked' });
  });

  it('takes no refusal from a link nobody signed in through: it did not finish (#31)', async () => {
    returning(
      undefined,
      `?error_description=${encodeURIComponent('PreSignUp failed with error Your account is now linked. Please sign in again.')}&error=invalid_request`,
      false,
    );
    const auth = await load();
    await expect(auth.finishSignIn()).rejects.toMatchObject({ kind: 'sign-in-failed' });
  });

  it('goes straight to Google, forgetting the refused attempt left under way first (#31)', async () => {
    const auth = await load();
    const prefix = 'CognitoIdentityServiceProvider.client';
    for (const key of ['inflightOAuth', 'oauthPKCE', 'oauthState']) {
      localStorage.setItem(`${prefix}.${key}`, 'left');
    }
    localStorage.setItem(`${prefix}.someone.idToken`, 'kept');
    amplify.signInWithRedirect.mockImplementation(async () => {
      expect(localStorage.getItem(`${prefix}.inflightOAuth`)).toBeNull();
      expect(localStorage.getItem(`${prefix}.oauthPKCE`)).toBeNull();
    });
    await auth.signInWithGoogle();
    expect(amplify.signInWithRedirect).toHaveBeenCalledWith({ provider: 'Google' });
    expect(localStorage.getItem(`${prefix}.someone.idToken`)).toBe('kept');
  });

  it('lets the session say at once when no exchange is under way (Back to an old return address)', async () => {
    returning(undefined, '?code=c&state=s', false);
    const auth = await load();
    amplify.fetchAuthSession.mockResolvedValue(sessionOf('a@example.com'));
    // A session from before (#120: the extension isn't told of a sign-in).
    await expect(auth.finishSignIn()).resolves.toEqual({ email: 'a@example.com', fresh: false });
  });

  it('says a return with no exchange under way and no session did not finish, at once', async () => {
    returning(undefined, '?code=c&state=s', false);
    const auth = await load();
    amplify.fetchAuthSession.mockResolvedValue({ tokens: undefined });
    await expect(auth.finishSignIn()).rejects.toMatchObject({ kind: 'sign-in-failed' });
  });

  it('says so when Amplify’s own code never arrives on the way back from signing in', async () => {
    returning();
    vi.resetModules();
    vi.doMock('../src/lib/auth/amplify-code.ts', () => new Promise(() => {}));
    const { amplifyAuth: auth } = await import('../src/lib/auth/amplify.ts');
    vi.useFakeTimers();
    try {
      const finished = expect(auth.finishSignIn()).rejects.toMatchObject({ kind: 'offline' });
      await vi.advanceTimersByTimeAsync(CALL_LIMIT_MS);
      await finished;
    } finally {
      vi.useRealTimers();
      vi.doUnmock('../src/lib/auth/amplify-code.ts');
    }
  });

  it('waits out a slow exchange, then lets the session say (a new account’s long sign-up too)', async () => {
    returning();
    const auth = await load();
    // Set up first (its fetch is real time); the listener never says.
    amplify.signInWithRedirect.mockResolvedValue(undefined);
    await auth.signIn('sign-in');
    vi.useFakeTimers();
    try {
      amplify.fetchAuthSession.mockResolvedValue(sessionOf('a@example.com'));
      const email = auth.finishSignIn();
      // Amplify's code is really read, whatever this clock says: not before it is here.
      await vi.waitFor(() => expect(hub.listeners.size).toBe(1));
      await vi.advanceTimersByTimeAsync(FINISH_LIMIT_MS);
      await expect(email).resolves.toEqual({ email: 'a@example.com', fresh: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it('says a sign-in with no session after the wait did not finish', async () => {
    returning();
    const auth = await load();
    amplify.signInWithRedirect.mockResolvedValue(undefined);
    await auth.signIn('sign-in');
    vi.useFakeTimers();
    try {
      amplify.fetchAuthSession.mockResolvedValue({ tokens: undefined });
      const result = expect(auth.finishSignIn()).rejects.toMatchObject({ kind: 'sign-in-failed' });
      // Amplify's code is really read, whatever this clock says: not before it is here.
      await vi.waitFor(() => expect(hub.listeners.size).toBe(1));
      await vi.advanceTimersByTimeAsync(FINISH_LIMIT_MS);
      await result;
    } finally {
      vi.useRealTimers();
    }
  });

  it('calls a session read that fails after the exchange a network problem', async () => {
    returning('signInWithRedirect');
    const auth = await load();
    amplify.fetchAuthSession.mockRejectedValue(new Error('NetworkError'));
    await expect(auth.finishSignIn()).rejects.toMatchObject({ kind: 'offline' });
  });

  it('finds nobody signed in without loading Amplify when no session is stored', async () => {
    const auth = await load();
    await expect(auth.currentUser()).resolves.toBeNull();
    expect(amplify.configure).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reads the signed-in email from a stored session’s ID token', async () => {
    localStorage.setItem('CognitoIdentityServiceProvider.client.LastAuthUser', 'abc');
    const auth = await load();
    amplify.fetchAuthSession.mockResolvedValue(sessionOf('a@example.com'));
    await expect(auth.currentUser()).resolves.toBe('a@example.com');
    // A session without the claim is still someone's: its login ID or username.
    amplify.fetchAuthSession.mockResolvedValue(sessionOf(undefined));
    amplify.getCurrentUser.mockResolvedValue({ username: 'abc' });
    await expect(auth.currentUser()).resolves.toBe('abc');
    amplify.fetchAuthSession.mockResolvedValue({ tokens: undefined });
    await expect(auth.currentUser()).resolves.toBeNull();
  });

  it('reads the tier from the access token’s groups, and says when it can’t read it now (#153)', async () => {
    const auth = await load();
    // Nobody signed in: free, and Amplify need not load.
    await expect(auth.tier()).resolves.toBe('free');
    expect(amplify.configure).not.toHaveBeenCalled();
    localStorage.setItem('CognitoIdentityServiceProvider.client.LastAuthUser', 'abc');
    const groups = (claim: unknown) => ({
      tokens: { accessToken: { payload: { 'cognito:groups': claim } } },
    });
    amplify.fetchAuthSession.mockResolvedValue(groups(['premium']));
    await expect(auth.tier()).resolves.toBe('premium');
    amplify.fetchAuthSession.mockResolvedValue(groups(['beta']));
    await expect(auth.tier()).resolves.toBe('free');
    amplify.fetchAuthSession.mockResolvedValue({ tokens: undefined });
    await expect(auth.tier()).resolves.toBe('free');
    // A connection problem says so (the badge asks again), never a free tier it didn't read.
    amplify.fetchAuthSession.mockRejectedValue(
      Object.assign(new Error('x'), { name: 'NetworkError' }),
    );
    await expect(auth.tier()).rejects.toMatchObject({ kind: 'offline' });
    // A session Cognito ended for good is nobody's tier.
    amplify.fetchAuthSession.mockRejectedValue(
      Object.assign(new Error('x'), { name: 'NotAuthorizedException' }),
    );
    await expect(auth.tier()).resolves.toBe('free');
  });

  it('reads the person’s ID from the access token (#857)', async () => {
    const auth = await load();
    await expect(auth.userId()).resolves.toBeNull();
    localStorage.setItem('CognitoIdentityServiceProvider.client.LastAuthUser', 'abc');
    const claims = (payload: object) => ({ tokens: { accessToken: { payload } } });
    amplify.fetchAuthSession.mockResolvedValue(claims({ sub: 'user-1', auth_time: 1700 }));
    await expect(auth.signedInAt()).resolves.toBe(1700);
    await expect(auth.userId()).resolves.toBe('user-1');
    amplify.fetchAuthSession.mockResolvedValue(claims({}));
    await expect(auth.userId()).resolves.toBeNull();
    amplify.fetchAuthSession.mockRejectedValue(
      Object.assign(new Error('x'), { name: 'NetworkError' }),
    );
    await expect(auth.userId()).rejects.toMatchObject({ kind: 'offline' });
  });

  it('reads admin from the access token’s groups (#324)', async () => {
    const auth = await load();
    await expect(auth.isAdmin()).resolves.toBe(false);
    localStorage.setItem('CognitoIdentityServiceProvider.client.LastAuthUser', 'abc');
    const groups = (claim: unknown) => ({
      tokens: { accessToken: { payload: { 'cognito:groups': claim } } },
    });
    amplify.fetchAuthSession.mockResolvedValue(groups(['premium', 'admin']));
    await expect(auth.isAdmin()).resolves.toBe(true);
    await expect(auth.tier()).resolves.toBe('premium');
    amplify.fetchAuthSession.mockResolvedValue(groups(['premium']));
    await expect(auth.isAdmin()).resolves.toBe(false);
    amplify.fetchAuthSession.mockRejectedValue(
      Object.assign(new Error('x'), { name: 'NetworkError' }),
    );
    await expect(auth.isAdmin()).rejects.toMatchObject({ kind: 'offline' });
  });

  it('signs out through Amplify (which goes on to managed login’s /logout), or says it could not', async () => {
    const auth = await load();
    amplify.signOut.mockResolvedValue(undefined);
    await expect(auth.signOut()).resolves.toBeUndefined();
    amplify.signOut.mockRejectedValue(Object.assign(new Error('x'), { name: 'NetworkError' }));
    await expect(auth.signOut()).rejects.toMatchObject({ kind: 'offline' });
    // Anything else is not a connection problem.
    amplify.signOut.mockRejectedValue(Object.assign(new Error('x'), { name: 'InvalidOrigin' }));
    await expect(auth.signOut()).rejects.toMatchObject({ kind: 'unknown' });
  });

  // #1249: after the account is deleted, this browser's session goes at once, with no network.
  it('forgets the session here only, with no trip to managed login', async () => {
    const auth = await load();
    const prefix = 'CognitoIdentityServiceProvider.client';
    localStorage.setItem(`${prefix}.LastAuthUser`, 'abc');
    localStorage.setItem(`${prefix}.abc.refreshToken`, 'theirs');
    localStorage.setItem(`${prefix}.abc.idToken`, 'theirs');
    localStorage.setItem('jobdeputy.other', 'kept');
    auth.forgetSession();
    expect(localStorage.getItem(`${prefix}.LastAuthUser`)).toBeNull();
    expect(localStorage.getItem(`${prefix}.abc.refreshToken`)).toBeNull();
    expect(localStorage.getItem(`${prefix}.abc.idToken`)).toBeNull();
    expect(localStorage.getItem('jobdeputy.other')).toBe('kept');
    expect(amplify.signOut).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    localStorage.removeItem('jobdeputy.other');
  });

  it('gives up on a config that does not come in 8 s', async () => {
    const auth = await load();
    amplify.signInWithRedirect.mockResolvedValue(undefined);
    await auth.signIn('sign-in');
    const [, init] = vi.mocked(fetch).mock.calls[0] ?? [];
    expect((init as RequestInit).signal).toBeInstanceOf(AbortSignal);
  });

  it('calls a config that fails to read a network problem, not a missing set-up', async () => {
    vi.resetModules();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        text: async () => {
          throw new DOMException('The operation was aborted.', 'AbortError');
        },
      })),
    );
    const { amplifyAuth } = await import('../src/lib/auth/amplify.ts');
    await expect(amplifyAuth.signIn('sign-in')).rejects.toMatchObject({
      kind: 'offline',
    });
  });

  it('calls a server error on the config a network problem', async () => {
    vi.resetModules();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 503 })),
    );
    const { amplifyAuth } = await import('../src/lib/auth/amplify.ts');
    await expect(amplifyAuth.signIn('sign-in')).rejects.toMatchObject({
      kind: 'offline',
    });
  });

  it('calls a page that is not JSON (the site’s answer to an unknown path) not set up', async () => {
    vi.resetModules();
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response('<!doctype html><title>JobDeputy</title><div id="boot-loader"></div>', {
            status: 200,
          }),
      ),
    );
    const { amplifyAuth } = await import('../src/lib/auth/amplify.ts');
    await expect(amplifyAuth.signIn('sign-in')).rejects.toMatchObject({
      kind: 'not-set-up',
    });
  });

  it('calls a page from someone else (wifi that wants a sign-in first) a network problem', async () => {
    vi.resetModules();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<!doctype html><title>Hotel wifi</title>', { status: 200 })),
    );
    const { amplifyAuth } = await import('../src/lib/auth/amplify.ts');
    await expect(amplifyAuth.signIn('sign-in')).rejects.toMatchObject({
      kind: 'offline',
    });
  });

  it('calls a rate limit on the config a network problem', async () => {
    const auth = await load(null, 429);
    await expect(auth.signIn('sign-in')).rejects.toMatchObject({ kind: 'offline' });
  });

  it('recognises the app’s own page by its boot loader, which index.html has', () => {
    expect(readFileSync('index.html', 'utf8')).toContain('id="boot-loader"');
  });

  it('calls a config from someone else that parses (a proxy’s JSON) a network problem', async () => {
    const auth = await load({ error: 'login required' });
    await expect(auth.signIn('sign-in')).rejects.toMatchObject({ kind: 'offline' });
  });

  it('shows the page signed out when the session check never answers', async () => {
    const auth = await load();
    localStorage.setItem('CognitoIdentityServiceProvider.client.LastAuthUser', 'abc');
    amplify.fetchAuthSession.mockReturnValue(new Promise(() => {}));
    // Set up first (its fetch is real time), then the check that hangs.
    amplify.signInWithRedirect.mockResolvedValue(undefined);
    await auth.signIn('sign-in');
    vi.useFakeTimers();
    try {
      const user = auth.currentUser();
      await vi.advanceTimersByTimeAsync(CALL_LIMIT_MS);
      await expect(user).resolves.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('starts the set-up afresh after one that stalled was given up on', async () => {
    const amplifyAuth = await load(
      CONFIG,
      200,
      vi
        .fn()
        .mockReturnValueOnce(new Promise(() => {}))
        .mockResolvedValueOnce(new Response(JSON.stringify(CONFIG))),
    );
    amplify.signInWithRedirect.mockResolvedValue(undefined);
    vi.useFakeTimers();
    try {
      const first = expect(amplifyAuth.signIn('sign-in')).rejects.toMatchObject({
        kind: 'offline',
      });
      await vi.advanceTimersByTimeAsync(CALL_LIMIT_MS);
      await first;
    } finally {
      vi.useRealTimers();
    }
    await expect(amplifyAuth.signIn('sign-in')).resolves.toBeUndefined();
  });

  it('never lets a set-up given up on configure Amplify late', async () => {
    let arrive = (_: Response) => {};
    const auth = await load(
      CONFIG,
      200,
      vi
        .fn()
        .mockReturnValueOnce(
          new Promise<Response>((resolve) => {
            arrive = resolve;
          }),
        )
        .mockResolvedValue(new Response(JSON.stringify(CONFIG))),
    );
    amplify.signInWithRedirect.mockResolvedValue(undefined);
    vi.useFakeTimers();
    try {
      const first = expect(auth.signIn('sign-in')).rejects.toMatchObject({
        kind: 'offline',
      });
      await vi.advanceTimersByTimeAsync(CALL_LIMIT_MS);
      await first;
    } finally {
      vi.useRealTimers();
    }
    await auth.signIn('sign-in');
    expect(amplify.configure).toHaveBeenCalledTimes(1);
    // The first one's config comes in at last: it is dropped, not applied. (Its body is ready at
    // once, so one task is enough for that set-up to run to its end.)
    arrive({ ok: true, status: 200, text: async () => JSON.stringify(CONFIG) } as Response);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(amplify.configure).toHaveBeenCalledTimes(1);
  });

  it('hands over the access token of a stored session, and none without one', async () => {
    const auth = await load();
    await expect(auth.accessToken()).resolves.toBeNull();
    expect(amplify.fetchAuthSession).not.toHaveBeenCalled();
    localStorage.setItem('CognitoIdentityServiceProvider.client.LastAuthUser', 'abc');
    amplify.fetchAuthSession.mockResolvedValue({
      tokens: { accessToken: { toString: () => 'header.payload.signature' } },
    });
    await expect(auth.accessToken()).resolves.toBe('header.payload.signature');
    // A session Cognito refuses to refresh has no token…
    amplify.fetchAuthSession.mockRejectedValue(
      Object.assign(new Error('Refresh Token has expired'), { name: 'NotAuthorizedException' }),
    );
    await expect(auth.accessToken()).resolves.toBeNull();
    // Recognised by prefix, as Amplify does.
    amplify.fetchAuthSession.mockRejectedValue(
      Object.assign(new Error('reset'), { name: 'PasswordResetRequiredExceptionV2' }),
    );
    await expect(auth.accessToken()).resolves.toBeNull();
    // So does any other session-ending refusal from Cognito…
    amplify.fetchAuthSession.mockRejectedValue(
      Object.assign(new Error('User does not exist.'), { name: 'UserNotFoundException' }),
    );
    await expect(auth.accessToken()).resolves.toBeNull();
    // …but a refresh that could not reach Cognito, or found it busy or failing, or lost its
    // answer, is a connection problem (the session is still stored).
    for (const name of [
      'NetworkError',
      'TooManyRequestsException',
      'InternalErrorException',
      'Unknown',
    ]) {
      amplify.fetchAuthSession.mockRejectedValue(Object.assign(new Error(name), { name }));
      await expect(auth.accessToken()).rejects.toMatchObject({ kind: 'offline' });
    }
    // Once Amplify has cleared the session, whatever the refusal, nobody is signed in.
    amplify.fetchAuthSession.mockImplementation(async () => {
      localStorage.clear();
      throw Object.assign(new Error('gone'), { name: 'SomethingNew' });
    });
    await expect(auth.accessToken()).resolves.toBeNull();
  });
});
