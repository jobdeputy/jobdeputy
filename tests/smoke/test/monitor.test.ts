import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MONITOR_EMAIL, MONITOR_ROUTES } from '@jobdeputy/shared/auth';
import { describe, expect, it } from 'vitest';
import type { Fetch } from '../src/checks.js';
import {
  isAccessDenied,
  MONITOR_READS,
  type MonitorAws,
  runMonitorChecks,
  tokenClaims,
} from '../src/monitor.js';

// #250 (layer 2): the monitor checks, against a fake AWS and a fake API. The password and the
// token must reach only where they belong, and a role not yet allowed to read the password skips
// the run only when asked to.

const STACK = 'jobdeputy-dev-iad';
const API = 'https://abc123.execute-api.us-east-1.amazonaws.com';
const PASSWORD = 'test-only-monitor-password';
const OUTPUTS = {
  ApiUrl: `${API}/`,
  UserPoolId: 'us-east-1_pool',
  MonitorClientId: 'monitor-client',
  MonitorPasswordParameter: '/jobdeputy/jobdeputy-dev-iad/monitor/us-east-1_pool/password',
};
const SUB = '11111111-2222-3333-4444-555555555555';

/** An unsigned token with these claims (the checks only read them; the API verifies). */
function token(claims: Record<string, unknown>): string {
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${part({ alg: 'none' })}.${part(claims)}.sig`;
}
const TOKEN = token({ sub: SUB, client_id: 'monitor-client', 'cognito:groups': ['monitor'] });

function denied(name = 'AccessDeniedException') {
  return Object.assign(new Error('not authorized to perform this action'), { name });
}

function fakeAws(overrides: Partial<MonitorAws> = {}) {
  const signIns: Parameters<MonitorAws['signIn']>[0][] = [];
  const aws: MonitorAws = {
    outputs: async () => ({ ...OUTPUTS }),
    password: async () => PASSWORD,
    signIn: async (input) => {
      signIns.push(input);
      return TOKEN;
    },
    ...overrides,
  };
  return { aws, signIns };
}

type Route = (init?: RequestInit) => Response;

/** A healthy API, by `METHOD url`. */
function healthy(): Record<string, Route> {
  return {
    [`GET ${API}/me`]: () => Response.json({ userId: SUB, email: MONITOR_EMAIL, homeCell: 'iad' }),
    [`GET ${API}/me/profile`]: () =>
      Response.json({ version: 0, email: MONITOR_EMAIL, homeCell: 'iad', skills: [] }),
    [`GET ${API}/me/jobs`]: () => Response.json({ jobs: [] }),
    [`GET ${API}/me/crawl-settings`]: () =>
      Response.json({ dailyLimit: 5, usedToday: 0, version: 0 }),
    [`GET ${API}/me/ai-settings`]: () => Response.json({ defaultSource: 'platform', version: 0 }),
    [`DELETE ${API}/me`]: () =>
      Response.json({ code: 'monitor-account', title: 'Monitor account' }, { status: 403 }),
    [`GET ${API}/me/documents`]: () => Response.json({ message: 'Unauthorized' }, { status: 401 }),
  };
}

function fakeFetch(routes: Record<string, Route>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const f: Fetch = async (url, init) => {
    calls.push({ url, ...(init ? { init } : {}) });
    const route = routes[`${init?.method ?? 'GET'} ${url}`];
    return route ? route(init) : new Response('not found', { status: 404 });
  };
  return Object.assign(f, { calls });
}

describe('runMonitorChecks (#250)', () => {
  it('passes on a healthy stack: signs in as the monitor through its client and reads', async () => {
    const { aws, signIns } = fakeAws();
    const f = fakeFetch(healthy());
    const run = await runMonitorChecks({ stack: STACK, aws, fetch: f });
    expect(run.skipped).toBeUndefined();
    expect(run.results.filter((r) => !r.ok)).toEqual([]);
    expect(run.results.map((r) => r.name)).toEqual([
      'Stack outputs',
      'Monitor password',
      'Monitor sign-in',
      ...MONITOR_ROUTES,
      'DELETE /me is refused',
      'A route off its list is refused',
    ]);
    expect(signIns).toEqual([
      {
        userPoolId: OUTPUTS.UserPoolId,
        clientId: OUTPUTS.MonitorClientId,
        username: MONITOR_EMAIL,
        password: PASSWORD,
      },
    ]);
  });

  it('reads exactly the routes the API allows the monitor', () => {
    expect(MONITOR_READS.map((r) => r.route)).toEqual([...MONITOR_ROUTES]);
  });

  it("sends the token only to the stack's API, with a timeout, and never the password", async () => {
    const f = fakeFetch(healthy());
    await runMonitorChecks({ stack: STACK, aws: fakeAws().aws, fetch: f });
    for (const { url, init } of f.calls) {
      expect(url.startsWith(`${API}/me`)).toBe(true);
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      expect(headers.authorization).toBe(`Bearer ${TOKEN}`);
      expect(JSON.stringify(init)).not.toContain(PASSWORD);
    }
    // Its only non-GET is DELETE /me, with no body (no confirmation: even a broken guard deletes
    // nothing).
    const writes = f.calls.filter(({ init }) => (init?.method ?? 'GET') !== 'GET');
    expect(writes.map(({ url, init }) => [init?.method, url, init?.body])).toEqual([
      ['DELETE', `${API}/me`, undefined],
    ]);
  });

  it('never puts the password or the token in a result', async () => {
    const routes = healthy();
    routes[`GET ${API}/me/jobs`] = () => new Response('oops', { status: 500 });
    const run = await runMonitorChecks({
      stack: STACK,
      aws: fakeAws().aws,
      fetch: fakeFetch(routes),
    });
    const text = JSON.stringify(run);
    expect(text).not.toContain(PASSWORD);
    expect(text).not.toContain(TOKEN);
  });

  it.each([
    [
      'a read that fails',
      `GET ${API}/me/jobs`,
      () => new Response('x', { status: 500 }),
      'GET /me/jobs',
    ],
    [
      'GET /me with another email',
      `GET ${API}/me`,
      () => Response.json({ userId: SUB, email: 'someone@example.com', homeCell: 'iad' }),
      'GET /me',
    ],
    [
      'GET /me for another user',
      `GET ${API}/me`,
      () => Response.json({ userId: 'other', email: MONITOR_EMAIL, homeCell: 'iad' }),
      'GET /me',
    ],
    [
      'settings without a version',
      `GET ${API}/me/ai-settings`,
      () => Response.json({ defaultSource: 'platform' }),
      'GET /me/ai-settings',
    ],
    [
      'jobs that are no list',
      `GET ${API}/me/jobs`,
      () => Response.json({ jobs: {} }),
      'GET /me/jobs',
    ],
    [
      'DELETE /me accepted',
      `DELETE ${API}/me`,
      () => Response.json({}, { status: 400 }),
      'DELETE /me is refused',
    ],
    [
      'a route off the list answering',
      `GET ${API}/me/documents`,
      () => Response.json({ documents: [] }),
      'A route off its list is refused',
    ],
  ])('fails on %s, and still runs the rest', async (_, key, route, failed) => {
    const routes = healthy();
    routes[key] = route;
    const run = await runMonitorChecks({
      stack: STACK,
      aws: fakeAws().aws,
      fetch: fakeFetch(routes),
    });
    expect(run.results.filter((r) => !r.ok).map((r) => r.name)).toEqual([failed]);
    expect(run.results).toHaveLength(3 + MONITOR_ROUTES.length + 2);
  });

  it('fails a request that throws (a timeout) as that check only', async () => {
    const f = fakeFetch(healthy());
    const run = await runMonitorChecks({
      stack: STACK,
      aws: fakeAws().aws,
      fetch: async (url, init) => {
        if (url === `${API}/me/profile`) throw new DOMException('timed out', 'TimeoutError');
        return f(url, init);
      },
    });
    expect(run.results.filter((r) => !r.ok)).toEqual([
      { name: 'GET /me/profile', ok: false, detail: 'failed: TimeoutError: timed out' },
    ]);
  });

  it('fails early on a stack with no monitor', async () => {
    const { aws } = fakeAws({ outputs: async () => ({ ApiUrl: `${API}/`, UserPoolId: 'p' }) });
    const run = await runMonitorChecks({
      stack: 'jobdeputy-dev-pr1-iad',
      aws,
      fetch: fakeFetch({}),
    });
    expect(run.results).toEqual([
      {
        name: 'Stack outputs',
        ok: false,
        detail:
          'jobdeputy-dev-pr1-iad has no MonitorClientId, MonitorPasswordParameter: no monitor here?',
      },
    ]);
  });

  it("fails a token that is not the monitor's", async () => {
    const other = token({ sub: SUB, client_id: 'web-client', 'cognito:groups': ['monitor'] });
    const run = await runMonitorChecks({
      stack: STACK,
      aws: fakeAws({ signIn: async () => other }).aws,
      fetch: fakeFetch(healthy()),
    });
    expect(run.results.at(-1)).toMatchObject({ name: 'Monitor sign-in', ok: false });
    expect(run.results).toHaveLength(3);
  });

  it('fails a wrong password (sign-in refused) with what Cognito said', async () => {
    const refused = Object.assign(new Error('Incorrect username or password.'), {
      name: 'NotAuthorizedException',
    });
    const run = await runMonitorChecks({
      stack: STACK,
      aws: fakeAws({
        signIn: async () => {
          throw refused;
        },
      }).aws,
      fetch: fakeFetch(healthy()),
      skipOnAccessDenied: true,
    });
    expect(run.skipped).toBeUndefined();
    expect(run.results.at(-1)).toEqual({
      name: 'Monitor sign-in',
      ok: false,
      detail: 'NotAuthorizedException: Incorrect username or password.',
    });
  });

  describe('a role not yet allowed (decision 0029, maintainer steps)', () => {
    const cases: [string, Partial<MonitorAws>][] = [
      [
        'to read the password',
        {
          password: async () => {
            throw denied();
          },
        },
      ],
      [
        'to sign in',
        {
          signIn: async () => {
            throw denied('AccessDeniedException');
          },
        },
      ],
    ];

    it.each(cases)('skips the run when %s, if asked, with a notice', async (_, override) => {
      const f = fakeFetch(healthy());
      const run = await runMonitorChecks({
        stack: STACK,
        aws: fakeAws(override).aws,
        fetch: f,
        skipOnAccessDenied: true,
      });
      expect(run.skipped).toMatch(/maintainer's step in decision 0029/);
      expect(run.results.every((r) => r.ok)).toBe(true);
      expect(f.calls).toEqual([]);
    });

    it.each(cases)('fails the run when %s otherwise (prod never skips)', async (_, override) => {
      const run = await runMonitorChecks({
        stack: STACK,
        aws: fakeAws(override).aws,
        fetch: fakeFetch(healthy()),
      });
      expect(run.skipped).toBeUndefined();
      expect(run.results.some((r) => !r.ok)).toBe(true);
    });

    it('fails, never skips, any other error', async () => {
      const run = await runMonitorChecks({
        stack: STACK,
        aws: fakeAws({
          password: async () => {
            throw Object.assign(new Error('no such parameter'), { name: 'ParameterNotFound' });
          },
        }).aws,
        fetch: fakeFetch(healthy()),
        skipOnAccessDenied: true,
      });
      expect(run.skipped).toBeUndefined();
      expect(run.results.at(-1)).toMatchObject({ name: 'Monitor password', ok: false });
    });
  });

  it('knows IAM refusals by name', () => {
    expect(isAccessDenied(denied('AccessDenied'))).toBe(true);
    expect(isAccessDenied(denied('AccessDeniedException'))).toBe(true);
    expect(isAccessDenied(denied('NotAuthorizedException'))).toBe(false);
    expect(isAccessDenied(undefined)).toBe(false);
  });

  it('reads token claims, and none from a malformed token', () => {
    expect(tokenClaims(TOKEN).sub).toBe(SUB);
    expect(tokenClaims('not-a-token')).toEqual({});
  });
});

describe('the monitor command', () => {
  const pkg = join(dirname(fileURLToPath(import.meta.url)), '..');

  it('exits 2 before any AWS call without JD_STACK', () => {
    const env: Record<string, string> = { ...(process.env as Record<string, string>) };
    delete env.JD_STACK;
    const res = spawnSync(process.execPath, ['--import', 'tsx', 'src/monitor-run.ts'], {
      cwd: pkg,
      env,
      encoding: 'utf8',
      timeout: 30_000,
    });
    expect(res.status).toBe(2);
    expect(res.stderr).toMatch(/JD_STACK must be set/);
  });
});
