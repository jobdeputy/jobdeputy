import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
  REQUEST_TIMEOUT_MS,
  runSmokeChecks,
  type SiteConfig,
  siteOrigin,
} from '../src/checks.js';

const SITE = 'https://dev.example.test';
const API = 'https://abc123.execute-api.us-east-1.amazonaws.com';
const MCP_URL = `${API}/mcp`;
const AUTH = 'auth.dev.example.test';
const LOGIN_PAGE = `https://${AUTH}/login?client_id=webclient`;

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
    [`${SITE}/assets/index-abc.js`]: () =>
      new Response('console.log(1)', { headers: { 'content-type': 'application/javascript' } }),
    [`${API}/me`]: () => Response.json({ message: 'Unauthorized' }, { status: 401 }),
    [`${API}/.well-known/oauth-protected-resource/mcp`]: () =>
      Response.json({ resource: MCP_URL, authorization_servers: ['x'] }),
    [authorizeUrl(SITE, CONFIG)]: () =>
      new Response(null, {
        status: 302,
        headers: { location: LOGIN_PAGE },
      }),
    [LOGIN_PAGE]: () =>
      new Response('<html>sign in</html>', { headers: { 'content-type': 'text/html' } }),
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

afterEach(() => {
  vi.restoreAllMocks();
});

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

  it('gives each request a timeout of REQUEST_TIMEOUT_MS', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    await runSmokeChecks(SITE, fakeFetch(healthy()));
    expect(timeout).toHaveBeenCalled();
    for (const [ms] of timeout.mock.calls) expect(ms).toBe(REQUEST_TIMEOUT_MS);
  });

  it('fails only the check whose request times out, and still runs the rest', async () => {
    const f = fakeFetch(healthy());
    const results = await runSmokeChecks(SITE, async (url, init) => {
      if (url === `${API}/me`) {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      }
      return f(url, init);
    });
    expect(results).toHaveLength(7);
    expect(results.filter((r) => !r.ok)).toEqual([
      {
        name: 'API refuses /me without a token',
        ok: false,
        detail: `GET ${API}/me failed: The operation was aborted due to timeout`,
      },
    ]);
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
    ['HSTS with no max-age', { 'strict-transport-security': 'includeSubDomains' }, /max-age under/],
    ['no nosniff', { 'x-content-type-options': '' }, /x-content-type-options is null/],
    ['a wrong nosniff', { 'x-content-type-options': 'sniff' }, /x-content-type-options is "sniff"/],
    ['no x-frame-options', { 'x-frame-options': '' }, /x-frame-options is null/],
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

  it('passes with a charset on the content-type', async () => {
    const routes = healthy();
    routes[`${SITE}/`] = () =>
      new Response(HTML, {
        headers: { ...SECURITY_HEADERS, 'content-type': 'text/html; charset=utf-8' },
      });
    expect((await checkPage(SITE, fakeFetch(routes))).result.ok).toBe(true);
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

  it('fails on a redirect to https on another host', async () => {
    const routes = healthy();
    routes['http://dev.example.test/'] = () =>
      new Response(null, { status: 301, headers: { location: 'https://elsewhere.test/' } });
    expect((await checkHttpsRedirect(SITE, fakeFetch(routes))).detail).toMatch(
      /redirects to https:\/\/elsewhere.test\/, not https:\/\/dev.example.test/,
    );
  });

  it('fails on a redirect with no location', async () => {
    const routes = healthy();
    routes['http://dev.example.test/'] = () => new Response(null, { status: 301 });
    expect((await checkHttpsRedirect(SITE, fakeFetch(routes))).detail).toMatch(
      /gave 301 with no location/,
    );
  });

  it('fails when the request fails', async () => {
    const result = await checkHttpsRedirect(SITE, async () => {
      throw new Error('connection refused');
    });
    expect(result.ok).toBe(false);
    expect(result.detail).toMatch(/failed: connection refused/);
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

  it.each([
    ['null', null, /is not a JSON object/],
    ['a JSON string', 'just text', /is not a JSON object/],
    ['an empty userPoolId', { ...CONFIG, userPoolId: '' }, /has no userPoolId/],
    ['a non-string authDomain', { ...CONFIG, authDomain: 42 }, /authDomain that is not a string/],
  ])('fails on %s', async (_, body, message) => {
    const routes = healthy();
    routes[`${SITE}/config.json`] = () => Response.json(body);
    const { result, config } = await checkConfig(SITE, fakeFetch(routes));
    expect(result.ok).toBe(false);
    expect(result.detail).toMatch(message);
    expect(config).toBeUndefined();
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

  it.each([
    'text/javascript',
    'application/javascript; charset=utf-8',
    'Text/JavaScript;charset=UTF-8',
  ])('passes with content-type %s', async (type) => {
    const routes = healthy();
    routes[`${SITE}/assets/index-abc.js`] = () =>
      new Response('1', { headers: { 'content-type': type } });
    expect((await checkScriptAsset(SITE, HTML, fakeFetch(routes))).ok).toBe(true);
  });

  it('fails when a missing script comes back as index.html with a 200 (the SPA fallback)', async () => {
    const routes = healthy();
    routes[`${SITE}/assets/index-abc.js`] = () =>
      new Response(HTML, { headers: { 'content-type': 'text/html' } });
    expect((await checkScriptAsset(SITE, HTML, fakeFetch(routes))).detail).toMatch(
      /content-type "text\/html", not JavaScript/,
    );
  });

  it('fails with no content-type, or a lookalike one', async () => {
    for (const type of [undefined, 'text/javascriptx']) {
      const routes = healthy();
      routes[`${SITE}/assets/index-abc.js`] = () => {
        const res = new Response(new Blob(['1']));
        res.headers.delete('content-type');
        if (type) res.headers.set('content-type', type);
        return res;
      };
      expect((await checkScriptAsset(SITE, HTML, fakeFetch(routes))).ok).toBe(false);
    }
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

  it('fails when the metadata is not JSON', async () => {
    const routes = healthy();
    routes[`${API}/.well-known/oauth-protected-resource/mcp`] = () => new Response('<html>');
    expect((await checkMcpMetadata(CONFIG, fakeFetch(routes))).detail).toMatch(/is not JSON/);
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

  it('passes on a redirect to a login page that loads, following only that one redirect', async () => {
    const f = fakeFetch(healthy());
    expect((await checkManagedLogin(SITE, CONFIG, f)).ok).toBe(true);
    expect(f.calls.map(([url, init]) => [url, init?.redirect])).toEqual([
      [authorizeUrl(SITE, CONFIG), 'manual'],
      [LOGIN_PAGE, 'manual'],
    ]);
  });

  it('fails when the login page it redirects to does not load', async () => {
    for (const status of [302, 404, 500]) {
      const routes = healthy();
      routes[LOGIN_PAGE] = () => new Response(null, { status, headers: { location: '/x' } });
      expect((await checkManagedLogin(SITE, CONFIG, fakeFetch(routes))).detail).toBe(
        `the login page /login on ${AUTH} gave ${status}`,
      );
    }
  });

  it('fails on a redirect with no location', async () => {
    const routes = healthy();
    routes[authorizeUrl(SITE, CONFIG)] = () => new Response(null, { status: 302 });
    expect((await checkManagedLogin(SITE, CONFIG, fakeFetch(routes))).detail).toMatch(
      /gave 302 with no location/,
    );
  });

  it('fails on a redirect carrying ?error= on another path', async () => {
    const routes = healthy();
    routes[authorizeUrl(SITE, CONFIG)] = () =>
      new Response(null, {
        status: 302,
        headers: { location: `https://${AUTH}/login?error=unauthorized_client` },
      });
    expect((await checkManagedLogin(SITE, CONFIG, fakeFetch(routes))).detail).toMatch(
      /redirects to an error/,
    );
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

describe('run.ts', () => {
  const pkg = join(dirname(fileURLToPath(import.meta.url)), '..');
  /** Runs the CLI with tsx; only bad-input cases, which exit before any request. */
  const run = (siteUrl?: string) => {
    const env = { ...process.env };
    delete env.JD_SITE_URL;
    if (siteUrl !== undefined) env.JD_SITE_URL = siteUrl;
    return spawnSync(process.execPath, ['--import', 'tsx', 'src/run.ts'], {
      cwd: pkg,
      env,
      encoding: 'utf8',
      timeout: 30_000,
    });
  };

  it.each([
    ['no JD_SITE_URL', undefined, /JD_SITE_URL must be set/],
    ['an http:// site', 'http://x', /must be an https:\/\/ address.*"http:\/\/x"/],
    ['a malformed site', 'not a url', /must be an https:\/\/ address/],
  ])(
    'exits 2 with a clear message for %s',
    (_, siteUrl, message) => {
      const result = run(siteUrl);
      expect(result.status).toBe(2);
      expect(result.stderr).toMatch(message);
      expect(result.stderr).not.toMatch(/\n\s+at /);
    },
    30_000,
  );
});
