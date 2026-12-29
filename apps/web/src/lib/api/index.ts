import { createContext, useContext, useMemo } from 'react';
import { OLD_SIGN_IN_KEY } from '../auth/fake.ts';
import { type Auth, useAuth } from '../auth/index.ts';
import { type Config, readConfig } from '../config.ts';
import { type ApiClient, createApiClient } from './client.ts';
import { createFakeApi } from './fake.ts';

export {
  type ApiClient,
  ApiError,
  type ApiErrorKind,
  type ApiMethod,
  DEFAULT_RETRY_AFTER_SECONDS,
  type FieldError,
  isFinal,
  type UploadForm,
  type UploadOptions,
} from './client.ts';

/** The site's /config.json, read once for the page (and again after a failed read). */
let config: Promise<Config | null> | undefined;
export function siteConfig(): Promise<Config | null> {
  config ??= readConfig().catch((error: unknown) => {
    config = undefined;
    throw error;
  });
  return config;
}

/** The cell's API address, or null where the site has none. */
const readApiUrl = async () => (await siteConfig())?.apiUrl ?? null;

/**
 * The test build's in-memory API (`--mode e2e`; the production build leaves it out): one per
 * sign-in, shared by every screen that uses it, keyed by whoever that sign-in says is signed in.
 */
const testBuildApis = new WeakMap<Auth, ApiClient>();
export function testBuildApi(auth: Auth): ApiClient | null {
  if (import.meta.env.MODE !== 'e2e') return null;
  let api = testBuildApis.get(auth);
  if (!api) {
    // #248: an assistant allowed here has 10 clean applications behind it, so the screens show
    // auto-apply ready to turn on.
    api = createFakeApi({
      user: () => auth.currentUser(),
      autoApplyStreak: 10,
      // Delete account's sign-in-again step, turned on by a test (the fake sign-in clears it).
      reauthRequired: () => sessionStorage.getItem(OLD_SIGN_IN_KEY) === '1',
    });
    testBuildApis.set(auth, api);
  }
  return api;
}

/**
 * The API client for the screens: the cell's API, with the token of whoever `AuthContext` says is
 * signed in (so a test's own sign-in is the one used), or the in-memory fake in the test build. A
 * tree may provide its own client instead through `ApiContext` (the unit tests do).
 */
export const ApiContext = createContext<ApiClient | null>(null);

export function useApi(): ApiClient {
  const provided = useContext(ApiContext);
  const auth = useAuth();
  return useMemo(
    () =>
      provided ??
      testBuildApi(auth) ??
      createApiClient({ apiUrl: readApiUrl, accessToken: () => auth.accessToken() }),
    [provided, auth],
  );
}
