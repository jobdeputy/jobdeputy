/**
 * #250 (layer 1): smoke checks against a deployed stage, from its site's address alone. Everything
 * else comes from the site's /config.json. No sign-in, no credentials, no AI, no writes: only GETs
 * any visitor could send.
 */
import { WEB_SIGN_IN_CALLBACK_PATH } from '@jobdeputy/shared/auth';
import { clientDocumentReturn, MCP_PATH, MCP_RESOURCE_METADATA_PATH } from '@jobdeputy/shared/mcp';

/** The part of `fetch` the checks use, so tests can pass a fake. */
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface CheckResult {
  readonly name: string;
  readonly ok: boolean;
  /** Why it failed, or what passed (or why it was skipped). */
  readonly detail: string;
  /** True when the stage has no such feature (no MCP server, no managed login). */
  readonly skipped?: boolean;
}

/** The fields of the site's /config.json the checks read (infra/lib/cell-stack.ts `WebSignIn`). */
export interface SiteConfig {
  readonly apiUrl: string;
  readonly userPoolId: string;
  readonly userPoolClientId: string;
  readonly authDomain?: string;
  readonly mcp?: {
    readonly url: string;
    readonly clientId: string;
    /** #582: the client documents this stage's pool admits, by address. */
    readonly clientDocuments?: readonly string[];
  };
}

/** Every request gives up after this long, so a hung endpoint fails its check, never the run. */
export const REQUEST_TIMEOUT_MS = 15_000;

/** HSTS must last at least a year (infra/lib/web-stack.ts sets 365 days, with subdomains). */
export const MIN_HSTS_MAX_AGE = 31_536_000;

/** The one Server header allowed: CloudFront's own (it adds it whenever the origin's is removed). */
export const CLOUDFRONT_SERVER = 'CloudFront';

const pass = (name: string, detail: string): CheckResult => ({ name, ok: true, detail });
const fail = (name: string, detail: string): CheckResult => ({ name, ok: false, detail });
const skip = (name: string, detail: string): CheckResult => ({
  name,
  ok: true,
  skipped: true,
  detail,
});

async function get(fetchImpl: Fetch, url: string, init: RequestInit = {}): Promise<Response> {
  return fetchImpl(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The site's origin, from JD_SITE_URL (a trailing slash or path is ignored). */
export function siteOrigin(siteUrl: string): string {
  const url = new URL(siteUrl);
  if (url.protocol !== 'https:') throw new Error(`JD_SITE_URL must be https: ${siteUrl}`);
  return url.origin;
}

/** What is wrong with the page's security headers (web-stack.ts `ResponseHeadersPolicy`). */
export function headerProblems(headers: Headers): string[] {
  const problems: string[] = [];
  const hsts = headers.get('strict-transport-security');
  if (!hsts) problems.push('no strict-transport-security');
  else {
    const maxAge = Number(/max-age=(\d+)/i.exec(hsts)?.[1] ?? 'NaN');
    if (!(maxAge >= MIN_HSTS_MAX_AGE)) {
      problems.push(`strict-transport-security max-age under ${MIN_HSTS_MAX_AGE}: "${hsts}"`);
    }
    if (!/includesubdomains/i.test(hsts)) {
      problems.push(`strict-transport-security without includeSubDomains: "${hsts}"`);
    }
  }
  if (!headers.get('content-security-policy')) problems.push('no content-security-policy');
  const nosniff = headers.get('x-content-type-options');
  if (nosniff?.toLowerCase() !== 'nosniff') {
    problems.push(`x-content-type-options is ${JSON.stringify(nosniff)}, not "nosniff"`);
  }
  const frame = headers.get('x-frame-options');
  if (frame?.toUpperCase() !== 'DENY') {
    problems.push(`x-frame-options is ${JSON.stringify(frame)}, not "DENY"`);
  }
  for (const name of [
    'referrer-policy',
    'permissions-policy',
    'cross-origin-opener-policy',
    'cross-origin-resource-policy',
  ]) {
    if (!headers.get(name)) problems.push(`no ${name}`);
  }
  // The policy removes the origin's `Server: AmazonS3`; CloudFront then sends its own
  // `Server: CloudFront`, which no response-headers policy can remove, so only that one may stay.
  const server = headers.get('server');
  if (server !== null && server !== CLOUDFRONT_SERVER) {
    problems.push(`the origin's server header is sent: "${server}"`);
  }
  return problems;
}

/** 1. The site's page: 200 HTML with every security header. Returns the HTML for check 4. */
export async function checkPage(
  site: string,
  fetchImpl: Fetch,
): Promise<{ result: CheckResult; html?: string }> {
  const name = 'Site page and security headers';
  try {
    const res = await get(fetchImpl, `${site}/`);
    if (res.status !== 200) return { result: fail(name, `GET ${site}/ gave ${res.status}`) };
    const type = res.headers.get('content-type') ?? '';
    if (!type.startsWith('text/html')) {
      return { result: fail(name, `GET ${site}/ gave content-type "${type}", not text/html`) };
    }
    const html = await res.text();
    const problems = headerProblems(res.headers);
    if (problems.length > 0) return { result: fail(name, problems.join('; ')), html };
    return { result: pass(name, `200 text/html, all security headers set`), html };
  } catch (error) {
    return { result: fail(name, `GET ${site}/ failed: ${errorText(error)}`) };
  }
}

/** 2. Plain http:// on the site's host redirects to https:// on the same host. */
export async function checkHttpsRedirect(site: string, fetchImpl: Fetch): Promise<CheckResult> {
  const name = 'http:// redirects to https://';
  const host = new URL(site).host;
  const url = `http://${host}/`;
  try {
    const res = await get(fetchImpl, url, { redirect: 'manual' });
    const location = res.headers.get('location');
    if (res.status < 300 || res.status > 399) {
      return fail(name, `GET ${url} gave ${res.status}, not a redirect`);
    }
    if (!location) return fail(name, `GET ${url} gave ${res.status} with no location`);
    const target = new URL(location, url);
    if (target.protocol !== 'https:' || target.host !== host) {
      return fail(name, `GET ${url} redirects to ${location}, not https://${host}`);
    }
    return pass(name, `${res.status} to ${location}`);
  } catch (error) {
    return fail(name, `GET ${url} failed: ${errorText(error)}`);
  }
}

/** 3. /config.json: 200 JSON with the API's address and the sign-in IDs. */
export async function checkConfig(
  site: string,
  fetchImpl: Fetch,
): Promise<{ result: CheckResult; config?: SiteConfig }> {
  const name = 'Site config';
  const url = `${site}/config.json`;
  try {
    const res = await get(fetchImpl, url);
    if (res.status !== 200) return { result: fail(name, `GET ${url} gave ${res.status}`) };
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      return { result: fail(name, `GET ${url} is not JSON`) };
    }
    if (typeof body !== 'object' || body === null) {
      return { result: fail(name, `GET ${url} is not a JSON object`) };
    }
    const config = body as Record<string, unknown>;
    const missing = ['apiUrl', 'userPoolId', 'userPoolClientId'].filter(
      (key) => typeof config[key] !== 'string' || config[key] === '',
    );
    if (missing.length > 0) {
      return { result: fail(name, `${url} has no ${missing.join(', ')}`) };
    }
    const mcp = config.mcp as Record<string, unknown> | undefined;
    if (mcp !== undefined && (typeof mcp?.url !== 'string' || typeof mcp.clientId !== 'string')) {
      return { result: fail(name, `${url} has an mcp entry without url and clientId`) };
    }
    if (config.authDomain !== undefined && typeof config.authDomain !== 'string') {
      return { result: fail(name, `${url} has an authDomain that is not a string`) };
    }
    return { result: pass(name, `apiUrl ${config.apiUrl}`), config: body as SiteConfig };
  } catch (error) {
    return { result: fail(name, `GET ${url} failed: ${errorText(error)}`) };
  }
}

/** The first `<script src>` in the page, resolved against the site. */
export function firstScriptSrc(html: string, site: string): string | undefined {
  const tag = /<script\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(html);
  const src = tag?.[1] ?? tag?.[2] ?? tag?.[3];
  return src ? new URL(src, `${site}/`).toString() : undefined;
}

/** JavaScript's content-types, with or without parameters such as a charset. */
const JAVASCRIPT_TYPE = /^(text|application)\/javascript\s*(;|$)/i;

/** 4. The first script the page names loads, as JavaScript. */
export async function checkScriptAsset(
  site: string,
  html: string | undefined,
  fetchImpl: Fetch,
): Promise<CheckResult> {
  const name = 'Script asset';
  if (html === undefined) return fail(name, 'not checked: the page did not load');
  const url = firstScriptSrc(html, site);
  if (!url) return fail(name, 'the page names no <script src>');
  try {
    const res = await get(fetchImpl, url);
    if (res.status !== 200) return fail(name, `GET ${url} gave ${res.status}`);
    // The site answers a missing file with index.html and a 200 (web-stack.ts `errorResponses`),
    // so only a JavaScript content-type proves the script itself is there.
    const type = res.headers.get('content-type') ?? '';
    if (!JAVASCRIPT_TYPE.test(type)) {
      return fail(name, `GET ${url} gave content-type "${type}", not JavaScript (missing file?)`);
    }
    return pass(name, `200 ${url}`);
  } catch (error) {
    return fail(name, `GET ${url} failed: ${errorText(error)}`);
  }
}

/** 5. The API is up and its authorizer refuses a request with no token. */
export async function checkApi(
  config: SiteConfig | undefined,
  fetchImpl: Fetch,
): Promise<CheckResult> {
  const name = 'API refuses /me without a token';
  if (!config) return fail(name, 'not checked: /config.json did not load');
  const url = `${config.apiUrl.replace(/\/+$/, '')}/me`;
  try {
    const res = await get(fetchImpl, url);
    if (res.status !== 401) return fail(name, `GET ${url} gave ${res.status}, not 401`);
    return pass(name, `401 ${url}`);
  } catch (error) {
    return fail(name, `GET ${url} failed: ${errorText(error)}`);
  }
}

/** Where the MCP server serves its RFC 9728 metadata (as apps/api/src/mcp.ts computes it). */
export function mcpMetadataUrl(mcpUrl: string): string {
  return new URL(MCP_RESOURCE_METADATA_PATH + MCP_PATH, mcpUrl).toString();
}

/** 6. The MCP server's protected-resource metadata, naming the server as its resource. */
export async function checkMcpMetadata(
  config: SiteConfig | undefined,
  fetchImpl: Fetch,
): Promise<CheckResult> {
  const name = 'MCP protected-resource metadata';
  if (!config) return fail(name, 'not checked: /config.json did not load');
  if (!config.mcp) return skip(name, 'skipped: the config has no mcp entry');
  const url = mcpMetadataUrl(config.mcp.url);
  try {
    const res = await get(fetchImpl, url);
    if (res.status !== 200) return fail(name, `GET ${url} gave ${res.status}`);
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      return fail(name, `GET ${url} is not JSON`);
    }
    const resource = (body as { resource?: unknown } | null)?.resource;
    if (resource !== config.mcp.url) {
      return fail(name, `its resource is ${JSON.stringify(resource)}, not "${config.mcp.url}"`);
    }
    return pass(name, `200 ${url}`);
  } catch (error) {
    return fail(name, `GET ${url} failed: ${errorText(error)}`);
  }
}

/** The authorize request the web app makes (infra: `<site>` + WEB_SIGN_IN_CALLBACK_PATH). */
export function authorizeUrl(site: string, config: SiteConfig & { authDomain: string }): string {
  const params = new URLSearchParams({
    client_id: config.userPoolClientId,
    response_type: 'code',
    scope: 'openid email',
    redirect_uri: `${site}${WEB_SIGN_IN_CALLBACK_PATH}`,
  });
  return `https://${config.authDomain}/oauth2/authorize?${params}`;
}

/** 7. Managed login accepts the web client's sign-in: its page, or a redirect to a page that loads. */
export async function checkManagedLogin(
  site: string,
  config: SiteConfig | undefined,
  fetchImpl: Fetch,
): Promise<CheckResult> {
  const name = 'Managed login';
  if (!config) return fail(name, 'not checked: /config.json did not load');
  const { authDomain } = config;
  if (!authDomain) return skip(name, 'skipped: the config has no authDomain');
  const url = authorizeUrl(site, { ...config, authDomain });
  const { ok, detail } = await signInPage(url, authDomain, fetchImpl);
  return ok ? pass(name, detail) : fail(name, detail);
}

/**
 * Whether managed login takes an authorize request: its page, or a redirect to a page on the
 * login host that loads. A refusal is a redirect to its error page (an unknown client, a return
 * address it doesn't allow): `refusal` is then the error it names. Any other failure (no answer,
 * a page that doesn't load) has none.
 */
async function signInPage(
  url: string,
  authDomain: string,
  fetchImpl: Fetch,
): Promise<{ ok: boolean; detail: string; refusal?: string }> {
  const no = (detail: string) => ({ ok: false, detail });
  try {
    const res = await get(fetchImpl, url, { redirect: 'manual' });
    if (res.status === 200) return { ok: true, detail: `200 on ${authDomain}` };
    if (res.status < 300 || res.status > 399) return no(`GET ${url} gave ${res.status}`);
    const location = res.headers.get('location');
    if (!location) return no(`GET ${url} gave ${res.status} with no location`);
    const target = new URL(location, url);
    if (target.host !== authDomain) return no(`redirects off the login host, to ${location}`);
    if (target.pathname.startsWith('/error') || target.searchParams.has('error')) {
      // Managed login's own "no", and the reason it names (`refusal`).
      return {
        ...no(`redirects to an error: ${location}`),
        refusal: target.searchParams.get('error') ?? 'error',
      };
    }
    // Follow that one redirect: the login page itself must load.
    const page = await get(fetchImpl, target.toString(), { redirect: 'manual' });
    if (page.status !== 200) {
      return no(`the login page ${target.pathname} on ${authDomain} gave ${page.status}`);
    }
    return {
      ok: true,
      detail: `${res.status} to ${target.pathname} on ${authDomain}, which gives 200`,
    };
  } catch (error) {
    return no(`GET ${url} failed: ${errorText(error)}`);
  }
}

/** A PKCE challenge for the check's authorize requests (RFC 7636's own example; no code is ever asked for). */
const PKCE_CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

/** The authorize request an app sends with its own client document as its client ID (#582). */
export function clientDocumentAuthorizeUrl(
  authorizationEndpoint: string,
  mcpUrl: string,
  document: { readonly url: string; readonly returnsTo: string },
): string {
  const params = new URLSearchParams({
    client_id: document.url,
    response_type: 'code',
    scope: 'openid email',
    redirect_uri: document.returnsTo,
    code_challenge: PKCE_CHALLENGE,
    code_challenge_method: 'S256',
    state: 'smoke',
    resource: mcpUrl,
  });
  return `${authorizationEndpoint}?${params}`;
}

async function getJson(fetchImpl: Fetch, url: string): Promise<Record<string, unknown>> {
  const res = await get(fetchImpl, url);
  if (res.status !== 200) throw new Error(`GET ${url} gave ${res.status}`);
  const body: unknown = await res.json().catch(() => {
    throw new Error(`GET ${url} is not JSON`);
  });
  if (typeof body !== 'object' || body === null) throw new Error(`GET ${url} is not a JSON object`);
  return body as Record<string, unknown>;
}

/** How many times an answer that can pass is asked for again, and how long between. */
export const DOCUMENT_TRIES = 3;
const pauseBeforeRetry = () => new Promise<void>((resolve) => setTimeout(resolve, 3_000));

/** A return address no client document names: asked with it, an admitted document is known. */
export const NO_SUCH_RETURN = 'https://client-document-check.invalid/callback';

/**
 * One admitted document, asked of managed login. `fault`: the login host itself keeps failing,
 * which is this stage's. `notChecked`: managed login refuses the document. What its error page
 * says, as seen on a pool with policies (2026-12-18, decision 0023):
 * - `redirect_mismatch` only once Cognito has read the document through a policy that admits it:
 *   the document is known, and only the return address asked with is not its own. That counts as
 *   led to sign-in: the app sends its own.
 * - `invalid_request` both when no policy admits the document and when Cognito could not read an
 *   admitted one at its publisher. From outside the two look the same, so it is asked again, and
 *   then reported, never failed: the deploy made the policies or would have failed itself.
 */
async function documentProblem(
  document: string,
  authorize: string,
  host: string,
  fetchImpl: Fetch,
  pause: () => Promise<void>,
): Promise<{ fault: string } | { notChecked: string } | undefined> {
  for (let attempt = 1; ; attempt += 1) {
    const asked = await signInPage(authorize, host, fetchImpl);
    if (asked.ok || asked.refusal === 'redirect_mismatch') return undefined;
    // Either kind of "no" can pass (one slow answer from the login host, one failed read of the
    // document), so each is believed only after DOCUMENT_TRIES.
    if (attempt < DOCUMENT_TRIES) {
      await pause();
      continue;
    }
    if (asked.refusal === undefined) return { fault: asked.detail };
    return {
      notChecked: `managed login refuses it (${asked.refusal}): Cognito can't read ${document} now, or no policy admits it`,
    };
  }
}

/** A read that can fail in passing (a slow answer): asked up to DOCUMENT_TRIES times. */
async function withTries<T>(read: () => Promise<T>, pause: () => Promise<void>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await read();
    } catch (error) {
      if (attempt === DOCUMENT_TRIES) throw error;
      await pause();
    }
  }
}

/**
 * 8. #582: Claude, Claude Code and VS Code sign in with the server's address alone, each through
 * its own client document, which the stage's `/config.json` lists. Followed as Claude follows it:
 * the server's metadata names the pool, and the pool's OpenID discovery must say it takes client
 * documents. Then managed login is asked for each listed document as a client ID.
 *
 * A failure rolls prod back, so it fails only for what a release of ours can break and a
 * rollback mends:
 * - the pool takes no client document at all, though the config lists some (a pool says it does
 *   once it has a policy; asked a few times, in case that takes a moment after a first deploy);
 * - the metadata, the discovery or the login host does not answer.
 * Each is asked DOCUMENT_TRIES times before it is believed: one slow answer fails no release.
 *
 * What is someone else's to keep, or can't be told from outside, is in the passing line as
 * `NOT CHECKED`: a document managed login refuses (`documentProblem`), and the two things Claude
 * needs that are Cognito's own to say (`none` among the token endpoint methods, PKCE's S256).
 * The Nightly integration tests ask all of that of dev, strictly (`client-documents.test.ts`).
 *
 * The documents asked for are the stage's own list, not this code's `CLIENT_DOCUMENTS`: after a
 * rollback, newer checks run against an older build, and (#586) Codex's document is another for
 * each stage's server. One this code doesn't know is asked with a return address no document
 * names.
 */
export async function checkClientDocuments(
  config: SiteConfig | undefined,
  fetchImpl: Fetch,
  /** Between two tries (the tests wait for nothing). */
  pause: () => Promise<void> = pauseBeforeRetry,
): Promise<CheckResult> {
  const name = 'Client documents';
  if (!config) return fail(name, 'not checked: /config.json did not load');
  // Read from JSON: anything but a list of addresses is no list.
  const listed: unknown = config.mcp?.clientDocuments;
  const documents = Array.isArray(listed)
    ? listed.filter((url): url is string => typeof url === 'string')
    : [];
  if (!config.mcp || documents.length === 0) {
    return skip(name, 'skipped: the config admits no client documents');
  }
  const mcpUrl = config.mcp.url;
  try {
    const metadata = await withTries(() => getJson(fetchImpl, mcpMetadataUrl(mcpUrl)), pause);
    // Claude uses the first entry only.
    const issuer = (metadata.authorization_servers as unknown[] | undefined)?.[0];
    if (typeof issuer !== 'string' || !issuer.startsWith('https://')) {
      return fail(name, `the MCP metadata names no https authorization server`);
    }
    const discoveryUrl = `${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`;
    // Asked again both when it doesn't load and when it doesn't yet say so.
    const lacking = `${discoveryUrl} lacks client_id_metadata_document_supported: true`;
    const discovery = await withTries(async () => {
      const read = await getJson(fetchImpl, discoveryUrl);
      if (read.client_id_metadata_document_supported !== true) throw new Error(lacking);
      return read;
    }, pause);
    const endpoint = discovery.authorization_endpoint;
    if (typeof endpoint !== 'string' || !endpoint.startsWith('https://')) {
      return fail(name, `${discoveryUrl} has no https authorization_endpoint`);
    }
    const lists = (key: string, value: string) =>
      Array.isArray(discovery[key]) && (discovery[key] as unknown[]).includes(value);
    // Cognito's own to say: without either, Claude does not pick its document.
    const notChecked = [
      ...(lists('token_endpoint_auth_methods_supported', 'none')
        ? []
        : [`${discoveryUrl} lacks "none" in token_endpoint_auth_methods_supported`]),
      ...(lists('code_challenge_methods_supported', 'S256')
        ? []
        : [`${discoveryUrl} lacks "S256" in code_challenge_methods_supported`]),
    ];
    const host = new URL(endpoint).host;
    const faults: string[] = [];
    let led = 0;
    for (const url of documents) {
      // #586: Codex's document is one per server, known by the shape of its address.
      const returnsTo = clientDocumentReturn(url) ?? NO_SUCH_RETURN;
      const authorize = clientDocumentAuthorizeUrl(endpoint, mcpUrl, { url, returnsTo });
      const problem = await documentProblem(url, authorize, host, fetchImpl, pause);
      if (!problem) led += 1;
      else if ('fault' in problem) faults.push(`${url}: ${problem.fault}`);
      else notChecked.push(problem.notChecked);
    }
    if (faults.length > 0) return fail(name, faults.join('; '));
    return pass(
      name,
      `${led} of ${documents.length} documents lead to sign-in on ${host}${
        notChecked.length > 0 ? `; NOT CHECKED: ${notChecked.join('; ')}` : ''
      }`,
    );
  } catch (error) {
    return fail(name, errorText(error));
  }
}

/** Every check, in order. A check whose input didn't load fails with that reason. */
export async function runSmokeChecks(
  siteUrl: string,
  fetchImpl: Fetch = fetch,
  /** Between two tries of check 8 (the tests wait for nothing). */
  pause?: () => Promise<void>,
): Promise<CheckResult[]> {
  const site = siteOrigin(siteUrl);
  const page = await checkPage(site, fetchImpl);
  const redirect = await checkHttpsRedirect(site, fetchImpl);
  const config = await checkConfig(site, fetchImpl);
  return [
    page.result,
    redirect,
    config.result,
    await checkScriptAsset(site, page.html, fetchImpl),
    await checkApi(config.config, fetchImpl),
    await checkMcpMetadata(config.config, fetchImpl),
    await checkManagedLogin(site, config.config, fetchImpl),
    await checkClientDocuments(config.config, fetchImpl, pause),
  ];
}
