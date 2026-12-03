/**
 * #250 (layer 1): smoke checks against a deployed stage, from its site's address alone. Everything
 * else comes from the site's /config.json. No sign-in, no credentials, no AI, no writes: only GETs
 * any visitor could send.
 */
import { WEB_SIGN_IN_CALLBACK_PATH } from '@jobdeputy/shared/auth';
import { MCP_PATH, MCP_RESOURCE_METADATA_PATH } from '@jobdeputy/shared/mcp';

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
  readonly mcp?: { readonly url: string; readonly clientId: string };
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
  try {
    const res = await get(fetchImpl, url, { redirect: 'manual' });
    if (res.status === 200) return pass(name, `200 on ${authDomain}`);
    if (res.status < 300 || res.status > 399) {
      return fail(name, `GET ${url} gave ${res.status}`);
    }
    const location = res.headers.get('location');
    if (!location) return fail(name, `GET ${url} gave ${res.status} with no location`);
    const target = new URL(location, url);
    if (target.host !== authDomain) {
      return fail(name, `redirects off the login host, to ${location}`);
    }
    if (target.pathname.startsWith('/error') || target.searchParams.has('error')) {
      return fail(name, `redirects to an error: ${location}`);
    }
    // Follow that one redirect: the login page itself must load.
    const page = await get(fetchImpl, target.toString(), { redirect: 'manual' });
    if (page.status !== 200) {
      return fail(name, `the login page ${target.pathname} on ${authDomain} gave ${page.status}`);
    }
    return pass(name, `${res.status} to ${target.pathname} on ${authDomain}, which gives 200`);
  } catch (error) {
    return fail(name, `GET ${url} failed: ${errorText(error)}`);
  }
}

/** Every check, in order. A check whose input didn't load fails with that reason. */
export async function runSmokeChecks(
  siteUrl: string,
  fetchImpl: Fetch = fetch,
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
  ];
}
