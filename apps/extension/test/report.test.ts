import { EXTENSION_API_ROUTES } from '@jobdeputy/shared/extension';
import { createReportInput } from '@jobdeputy/shared/reports';
import { describe, expect, it } from 'vitest';
import { createApi } from '../src/api.ts';
import type { Auth } from '../src/auth/session.ts';
import { sendReport } from '../src/report.ts';
import { createTrace, TRACE_KEY } from '../src/trace.ts';

const settings = {
  apiUrl: 'https://api.jobdeputy.test',
  authDomain: 'https://auth.jobdeputy.test',
  clientId: 'e2etestclient0000000000000',
  filesOrigin: 'https://files.jobdeputy.test',
};

/** `chrome.storage.session` in memory, each call a turn later, as Chrome's is. */
function memory() {
  const items = new Map<string, unknown>();
  const later = () => new Promise((resolve) => setTimeout(resolve, 0));
  return {
    items,
    get: async (key: string) => {
      await later();
      return items.get(key);
    },
    set: async (key: string, value: unknown) => {
      await later();
      items.set(key, structuredClone(value));
    },
    remove: async (key: string) => {
      await later();
      items.delete(key);
    },
  };
}

const body = {
  description: 'The form stayed empty.',
  path: '/extension',
  appVersion: '0.1.0',
  userAgent: 'Chrome',
  requestIds: ['req-1'],
};

/** The API client with a trace; each path is answered with a status and a requestId. */
function setUp(answer: (path: string) => Response | Promise<Response>) {
  const storage = memory();
  const now = { signedInAt: 1000 as number | undefined };
  const trace = createTrace({ storage, signedInAt: async () => now.signedInAt });
  const called: string[] = [];
  const api = createApi({
    settings,
    auth: { accessToken: async () => 't', signedOutByApi: async () => {} } as unknown as Auth,
    fetch: (async (url: string, init: RequestInit) => {
      const { pathname } = new URL(url);
      called.push(`${init.method ?? 'GET'} ${pathname}`);
      return answer(pathname);
    }) as unknown as typeof globalThis.fetch,
    trace,
  });
  return { storage, now, trace, api, called };
}
const answered = (status: number, id: string, json: unknown = {}) =>
  new Response(JSON.stringify(json), { status, headers: { 'apigw-requestid': id } });

describe('the requests a report attaches (#164)', () => {
  it('keeps calls answered together, the failed ones first', async () => {
    const { api, trace } = setUp((path) => answered(path === '/b' ? 500 : 200, `id${path[1]}`));
    await Promise.all(['/a', '/b', '/c'].map((path) => api.get(path)));
    const ids = await trace.read();
    expect(ids[0]).toBe('idb');
    expect([...ids].sort()).toEqual(['ida', 'idb', 'idc']);
  });

  it('attaches at most five, as the API takes, and a failed one is never pushed out', async () => {
    const { api, trace } = setUp((path) => answered(path === '/0' ? 500 : 200, `id${path[1]}`));
    for (let i = 0; i < 9; i++) await api.get(`/${i}`);
    expect(await trace.read()).toEqual(['id0', 'id8', 'id7', 'id6', 'id5']);
  });

  it('outlives the worker: a new one reads the same', async () => {
    const { api, trace, storage } = setUp(() => answered(200, 'id1'));
    await api.get('/a');
    await trace.read();
    const next = createTrace({ storage, signedInAt: async () => 1000 });
    expect(await next.read()).toEqual(['id1']);
  });

  it('gives the next person none of the last one’s, a late answer included', async () => {
    let answer = (_: Response) => {};
    const { api, trace, now } = setUp((path) =>
      path === '/late'
        ? new Promise<Response>((resolve) => {
            answer = resolve;
          })
        : answered(200, 'before'),
    );
    await api.get('/a');
    const late = api.get('/late');
    await new Promise((resolve) => setTimeout(resolve, 5));
    now.signedInAt = 2000;
    answer(answered(200, 'late'));
    await late;
    expect(await trace.read()).toEqual([]);
  });

  it('keeps IDs only, and a call never fails for its trace', async () => {
    const { api, trace, storage } = setUp(() => answered(200, 'id1', { secret: 'x' }));
    await api.get('/me/voluntary');
    await trace.read();
    expect(storage.items.get(TRACE_KEY)).toEqual({ by: 1000, failed: [], others: ['id1'] });
    storage.set = async () => {
      throw new Error('full');
    };
    expect((await api.get('/a')).ok).toBe(true);
  });
});

describe('sending a report (#164)', () => {
  it('sends what the API takes, on a route the extension may call, and starts afresh', async () => {
    const { api, trace, called } = setUp((path) =>
      answered(path === '/me/reports' ? 202 : 200, 'id1'),
    );
    await api.get('/a');
    expect(await sendReport(api, trace, body)).toBe('sent');
    expect(called).toEqual(['GET /a', 'POST /me/reports']);
    expect(EXTENSION_API_ROUTES).toContain('POST /me/reports');
    expect(createReportInput.safeParse(body).success).toBe(true);
    expect(await trace.read()).toEqual([]);
  });

  it('says why one was not sent', async () => {
    const outcome = (status: number, json: unknown = {}) => {
      const { api, trace } = setUp(() => answered(status, 'id1', json));
      return sendReport(api, trace, body);
    };
    expect(await outcome(429, { code: 'reports_daily' })).toBe('daily');
    expect(await outcome(429)).toBe('failed');
    expect(await outcome(400)).toBe('invalid');
    expect(await outcome(500)).toBe('failed');
    expect(await outcome(401)).toBe('signed-out');
    const { api, trace } = setUp(() => Promise.reject(new TypeError('Failed to fetch')));
    expect(await sendReport(api, trace, body)).toBe('unsure');
  });
});
