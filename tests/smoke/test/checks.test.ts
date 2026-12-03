import { describe, expect, it } from 'vitest';
import {
  authorizeUrl,
  checkApi,
  checkConfig,
  checkHttpsRedirect,
  checkManagedLogin,
  checkMcpMetadata,
  checkPage,
  checkScriptAsset,
  type Fetch,
  firstScriptSrc,
  mcpMetadataUrl,
  runSmokeChecks,
  type SiteConfig,
  siteOrigin,
} from '../src/checks.js';

const SITE = 'https://dev.example.test';
const API = 'https://abc123.execute-api.us-east-1.amazonaws.com';
const MCP_URL = `${API}/mcp`;
const AUTH = 'auth.dev.example.test';

const CONFIG = {
  userPoolId: 'us-east-1_pool',
  userPoolClientId: 'webclient',
  apiUrl: API,
  authDomain: AUTH,
  mcp: { url: MCP_URL, clientId: 'mcpclient' },
} satisfies SiteConfig;

const SECURITY_HEADERS = {
  'content-type': 'text/html',
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'content-security-policy': "default-src 'self'",
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=()',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
};

const HTML =
  '<!doctype html><html><head><script type="module" src="/assets/index-abc.js"></script></head></html>';

type Route = () => Response;

/** A healthy stage, by URL; a test replaces one route to break it. */
function healthy(): Record<string, Route> {
  return {
    [`${SITE}/`]: () => new Response(HTML, { headers: SECURITY_HEADERS }),
    'http://dev.example.test/': () =>
      new Response(null, { status: 301, headers: { location: `${SITE}/` } }),
    [`${SITE}/config.json`]: () => Response.json(CONFIG),
    [`${SITE}/assets/index-abc.js`]: () => new Response('console.log(1)'),
    [`${API}/me`]: () => Response.json({ message: 'Unauthorized' }, { status: 401 }),
    [`${API}/.well-known/oauth-protected-resource/mcp`]: () =>
      Response.json({ resource: MCP_URL, authorization_servers: ['x'] }),
    [authorizeUrl(SITE, CONFIG)]: () =>
      new Response(null, {
        status: 302,
        headers: { location: `https://${AUTH}/login?client_id=webclient` },
      }),
  };
}

function fakeFetch(
  routes: Record<string, Route>,
): Fetch & { calls: [string, RequestInit | undefined][] } {
  const calls: [string, RequestInit | undefined][] = [];
  const f = async (url: string, init?: RequestInit) => {
    calls.push([url, init]);
    const route = routes[url];
    return route ? route() : new Response('not found', { status: 404 });
  };
  return Object.assign(f, { calls });
}

describe('runSmokeChecks', () => {
  it('passes every check on a healthy stage', async () => {
    const results = await runSmokeChecks(`${SITE}/some/path`, fakeFetch(healthy()));
    expect(results).toHaveLength(7);
    expect(results.filter((r) => !r.ok)).toEqual([]);
    expect(results.some((r) => r.skipped)).toBe(false);
  });

  it('sends only GETs, with no credentials, each with a timeout', async () => {
    const f = fakeFetch(healthy());
    await runSmokeChecks(SITE, f);
    for (const [, init] of f.calls) {
      expect(init?.method).toBeUndefined();
      expect(init?.headers).toBeUndefined();
      expect(init?.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it('fails the checks that need the config when it does not load', async () => {
    const routes = healthy();
    routes[`${SITE}/config.json`] = () => new Response('gone', { status: 403 });
    const results = await runSmokeChecks(SITE, fakeFetch(routes));
    expect(results.filter((r) => !r.ok).map((r) => r.name)).toEqual([
      'Site config',
      'API refuses /me without a token',
      'MCP protected-resource metadata',
      'Managed login',
    ]);
    expect(results[4]?.detail).toMatch(/config.json did not load/);
  });

  it('refuses a site that is not https', async () => {
    await expect(runSmokeChecks('http://dev.example.test', fakeFetch(healthy()))).rejects.toThrow(
      /must be https/,
    );
  });
});

describe('siteOrigin', () => {
  it('drops any path and trailing slash', () => {
    expect(siteOrigin('https://dev.example.test/')).toBe(SITE);
  });
});

describe('1. checkPage', () => {
  it('passes with 200 HTML and every header, and returns the HTML', async () => {
    const { result, html } = await checkPage(SITE, fakeFetch(healthy()));
    expect(result.ok).toBe(true);
    expect(html).toBe(HTML);
  });

  it('fails on a non-200', async () => {
    const routes = healthy();
    routes[`${SITE}/`] = () => new Response('', { status: 503 });
    const { result } = await checkPage(SITE, fakeFetch(routes));
    expect(result).toMatchObject({ ok: false, detail: `GET ${SITE}/ gave 503` });
  });

  it('fails when the page is not HTML', async () => {
    const routes = healthy();
    routes[`${SITE}/`] = () =>
      new Response('{}', { headers: { ...SECURITY_HEADERS, 'content-type': 'application/json' } });
    const { result } = await checkPage(SITE, fakeFetch(routes));
    expect(result.detail).toMatch(/not text\/html/);
  });

  it.each([
    [
      'a short HSTS',
      { 'strict-transport-security': 'max-age=300; includeSubDomains' },
      /max-age under/,
    ],
    [
      'HSTS without subdomains',
      { 'strict-transport-security': 'max-age=63072000' },
      /includeSubDomains/,
    ],
    ['no HSTS', { 'strict-transport-security': '' }, /no strict-transport-security/],
    ['no CSP', { 'content-security-policy': '' }, /no content-security-policy/],
    ['no nosniff', { 'x-content-type-options': '' }, /x-content-type-options/],
    ['SAMEORIGIN framing', { 'x-frame-options': 'SAMEORIGIN' }, /x-frame-options is "SAMEORIGIN"/],
    ['no referrer-policy', { 'referrer-policy': '' }, /no referrer-policy/],
    ['no permissions-policy', { 'permissions-policy': '' }, /no permissions-policy/],
    ['no COOP', { 'cross-origin-opener-policy': '' }, /no cross-origin-opener-policy/],
    ['no CORP', { 'cross-origin-resource-policy': '' }, /no cross-origin-resource-policy/],
    ["the origin's server header", { server: 'AmazonS3' }, /server header is sent: "AmazonS3"/],
  ])('fails with %s', async (_, change, message) => {
    const headers = new Headers({ ...SECURITY_HEADERS, ...change });
    for (const [key, value] of Object.entries(change)) if (value === '') headers.delete(key);
    const routes = healthy();
    routes[`${SITE}/`] = () => new Response(HTML, { headers });
    const { result } = await checkPage(SITE, fakeFetch(routes));
    expect(result.ok).toBe(false);
    expect(result.detail).toMatch(message);
  });

  it("passes with CloudFront's own server header, which no policy can remove", async () => {
    const routes = healthy();
    routes[`${SITE}/`] = () =>
      new Response(HTML, { headers: { ...SECURITY_HEADERS, server: 'CloudFront' } });
    expect((await checkPage(SITE, fakeFetch(routes))).result.ok).toBe(true);
  });

  it('fails when the request fails', async () => {
    const { result } = await checkPage(SITE, async () => {
      throw new Error('getaddrinfo ENOTFOUND');
    });
    expect(result.detail).toMatch(/failed: getaddrinfo ENOTFOUND/);
  });
});

describe('2. checkHttpsRedirect', () => {
  it('passes on a redirect to https on the same host, without following it', async () => {
    const f = fakeFetch(healthy());
    expect((await checkHttpsRedirect(SITE, f)).ok).toBe(true);
    expect(f.calls[0]?.[1]?.redirect).toBe('manual');
  });

  it('fails when http:// serves the page', async () => {
    const routes = healthy();
    routes['http://dev.example.test/'] = () => new Response(HTML);
    expect((await checkHttpsRedirect(SITE, fakeFetch(routes))).detail).toMatch(
      /gave 200, not a redirect/,
    );
  });

  it('fails on a redirect elsewhere', async () => {
    const routes = healthy();
    routes['http://dev.example.test/'] = () =>
      new Response(null, { status: 301, headers: { location: 'http://dev.example.test/x' } });
    expect((await checkHttpsRedirect(SITE, fakeFetch(routes))).detail).toMatch(/not https:\/\//);
  });
});

describe('3. checkConfig', () => {
  it('passes and returns the config', async () => {
    const { result, config } = await checkConfig(SITE, fakeFetch(healthy()));
    expect(result.ok).toBe(true);
    expect(config).toEqual(CONFIG);
  });

  it('fails when a field is missing', async () => {
    const routes = healthy();
    routes[`${SITE}/config.json`] = () => Response.json({ apiUrl: API, userPoolId: 'p' });
    const { result, config } = await checkConfig(SITE, fakeFetch(routes));
    expect(result.detail).toMatch(/has no userPoolClientId/);
    expect(config).toBeUndefined();
  });

  it('fails when it is not JSON (the SPA fallback serving index.html)', async () => {
    const routes = healthy();
    routes[`${SITE}/config.json`] = () => new Response(HTML);
    expect((await checkConfig(SITE, fakeFetch(routes))).result.detail).toMatch(/is not JSON/);
  });

  it('fails when the mcp entry is incomplete', async () => {
    const routes = healthy();
    routes[`${SITE}/config.json`] = () => Response.json({ ...CONFIG, mcp: { url: MCP_URL } });
    expect((await checkConfig(SITE, fakeFetch(routes))).result.detail).toMatch(/mcp entry/);
  });
});

describe('4. checkScriptAsset', () => {
  it('passes when the first script loads', async () => {
    expect((await checkScriptAsset(SITE, HTML, fakeFetch(healthy()))).ok).toBe(true);
  });

  it('fails when the script is missing', async () => {
    const routes = healthy();
    delete routes[`${SITE}/assets/index-abc.js`];
    expect((await checkScriptAsset(SITE, HTML, fakeFetch(routes))).detail).toBe(
      `GET ${SITE}/assets/index-abc.js gave 404`,
    );
  });

  it('fails when the page names no script', async () => {
    expect((await checkScriptAsset(SITE, '<html></html>', fakeFetch(healthy()))).detail).toMatch(
      /names no <script src>/,
    );
  });

  it('fails when the page did not load', async () => {
    expect((await checkScriptAsset(SITE, undefined, fakeFetch(healthy()))).ok).toBe(false);
  });

  it('finds the first script, in any quoting, and resolves it', () => {
    expect(firstScriptSrc("<script>1</script><script src='a.js'></script>", SITE)).toBe(
      `${SITE}/a.js`,
    );
    expect(firstScriptSrc('<script defer src=https://cdn.test/b.js>', SITE)).toBe(
      'https://cdn.test/b.js',
    );
  });
});

describe('5. checkApi', () => {
  it('passes on 401', async () => {
    expect((await checkApi(CONFIG, fakeFetch(healthy()))).ok).toBe(true);
  });

  it('copes with a trailing slash on apiUrl', async () => {
    expect((await checkApi({ ...CONFIG, apiUrl: `${API}/` }, fakeFetch(healthy()))).ok).toBe(true);
  });

  it.each([200, 403, 500, 503])('fails on %i', async (status) => {
    const routes = healthy();
    routes[`${API}/me`] = () => new Response('', { status });
    expect((await checkApi(CONFIG, fakeFetch(routes))).detail).toBe(
      `GET ${API}/me gave ${status}, not 401`,
    );
  });
});

describe('6. checkMcpMetadata', () => {
  it('reads the metadata where the MCP server serves it', () => {
    expect(mcpMetadataUrl(MCP_URL)).toBe(`${API}/.well-known/oauth-protected-resource/mcp`);
  });

  it('passes when the resource is the server', async () => {
    expect((await checkMcpMetadata(CONFIG, fakeFetch(healthy()))).ok).toBe(true);
  });

  it('fails when the resource differs', async () => {
    const routes = healthy();
    routes[`${API}/.well-known/oauth-protected-resource/mcp`] = () =>
      Response.json({ resource: `${API}/other` });
    expect((await checkMcpMetadata(CONFIG, fakeFetch(routes))).detail).toMatch(
      /its resource is ".*\/other", not/,
    );
  });

  it('fails when the metadata is missing', async () => {
    const routes = healthy();
    delete routes[`${API}/.well-known/oauth-protected-resource/mcp`];
    expect((await checkMcpMetadata(CONFIG, fakeFetch(routes))).detail).toMatch(/gave 404/);
  });

  it('is skipped when the stage has no MCP server', async () => {
    const { mcp: _, ...noMcp } = CONFIG;
    expect(await checkMcpMetadata(noMcp, fakeFetch(healthy()))).toMatchObject({
      ok: true,
      skipped: true,
    });
  });
});

describe('7. checkManagedLogin', () => {
  it('asks for the web client, the code flow and the site callback', () => {
    const url = new URL(authorizeUrl(SITE, CONFIG));
    expect(url.host).toBe(AUTH);
    expect(url.pathname).toBe('/oauth2/authorize');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'webclient',
      response_type: 'code',
      scope: 'openid email',
      redirect_uri: `${SITE}/auth/callback`,
    });
  });

  it('passes on a redirect to the login page, without following it', async () => {
    const f = fakeFetch(healthy());
    expect((await checkManagedLogin(SITE, CONFIG, f)).ok).toBe(true);
    expect(f.calls[0]?.[1]?.redirect).toBe('manual');
  });

  it('passes on 200', async () => {
    const routes = healthy();
    routes[authorizeUrl(SITE, CONFIG)] = () => new Response('<html>login</html>');
    expect((await checkManagedLogin(SITE, CONFIG, fakeFetch(routes))).ok).toBe(true);
  });

  it('fails on 400', async () => {
    const routes = healthy();
    routes[authorizeUrl(SITE, CONFIG)] = () => new Response('', { status: 400 });
    expect((await checkManagedLogin(SITE, CONFIG, fakeFetch(routes))).detail).toMatch(/gave 400/);
  });

  it('fails on a redirect to the error page (a callback mismatch)', async () => {
    const routes = healthy();
    routes[authorizeUrl(SITE, CONFIG)] = () =>
      new Response(null, {
        status: 302,
        headers: { location: `https://${AUTH}/error?error=redirect_mismatch` },
      });
    expect((await checkManagedLogin(SITE, CONFIG, fakeFetch(routes))).detail).toMatch(
      /redirects to an error/,
    );
  });

  it('fails on a redirect to another host', async () => {
    const routes = healthy();
    routes[authorizeUrl(SITE, CONFIG)] = () =>
      new Response(null, { status: 302, headers: { location: 'https://elsewhere.test/login' } });
    expect((await checkManagedLogin(SITE, CONFIG, fakeFetch(routes))).detail).toMatch(
      /off the login host/,
    );
  });

  it('is skipped when the stage has no managed login', async () => {
    const { authDomain: _, ...noLogin } = CONFIG;
    expect(await checkManagedLogin(SITE, noLogin, fakeFetch(healthy()))).toMatchObject({
      ok: true,
      skipped: true,
    });
  });
});
