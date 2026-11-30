import { DailyReportsError, type Report } from '@jobdeputy/db';
import { WEB_SCOPE } from '@jobdeputy/shared/extension';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import { alertOf, type ReportsDeps, route } from '../src/reports.js';

const NOW = new Date('2026-11-29T22:00:00.000Z');

function event(body: unknown, sub: string | null = 'user-a') {
  return {
    routeKey: 'POST /me/reports',
    requestContext: {
      requestId: 'req-1',
      ...(sub
        ? { authorizer: { jwt: { claims: { sub, username: `${sub}-n`, scope: WEB_SCOPE } } } }
        : {}),
    },
    isBase64Encoded: false,
    body: JSON.stringify(body),
  } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;
}

function deps(over: Partial<ReportsDeps> = {}) {
  const saved: Report[] = [];
  const d: ReportsDeps = {
    repo: {
      save: vi.fn(async (input) => {
        const report = {
          ...input,
          type: 'report',
          createdAt: NOW.toISOString(),
          ttl: 1,
          schemaVersion: 1,
        } as Report;
        saved.push(report);
        return report;
      }),
    },
    alert: vi.fn(async () => undefined),
    stack: 'jobdeputy-dev-iad',
    quietTestReports: true,
    isBeingDeleted: vi.fn(async () => false),
    audit: (name, entity, summary) => ({
      table: 'audit',
      entry: { auditId: 'a1', name, entity, actor: 'user', summary },
    }),
    newId: () => 'R1',
    now: () => NOW,
    ...over,
  };
  return { d, saved };
}

const BODY = {
  description: 'Tailor did nothing.',
  path: '/matches/abc',
  appVersion: 'abc1234',
  userAgent: 'Mozilla/5.0',
  requestIds: ['Hnm1=', 'Hnm2='],
  errors: ['TypeError: x is undefined at a.js:1'],
};

describe('POST /me/reports (#164)', () => {
  it('stores the report as the caller’s, alerts, and answers with its ID', async () => {
    const { d, saved } = deps();
    const res = await route(event(BODY), d);
    expect(res.statusCode).toBe(202);
    expect(JSON.parse(res.body)).toEqual({ reportId: 'R1' });
    // The web app's token: the web app.
    expect(saved[0]).toMatchObject({ userId: 'user-a', reportId: 'R1', client: 'web', ...BODY });
    expect(d.repo.save).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ entry: expect.objectContaining({ name: 'report.sent' }) }),
      5,
    );
    expect(d.alert).toHaveBeenCalledOnce();
  });

  it('refuses a path with a query or fragment, or no description', async () => {
    const { d } = deps();
    for (const body of [
      { ...BODY, path: '/matches?token=x' },
      { ...BODY, path: '/matches#x' },
      { ...BODY, description: '   ' },
      { ...BODY, requestIds: ['a', 'b', 'c', 'd', 'e', 'f'] },
      // Control or non-ASCII characters (an alert's subject could be refused).
      { ...BODY, path: '/matches\u0007x' },
      { ...BODY, path: '/matches/é' },
      // The client is the token's, never the body's.
      { ...BODY, client: 'extension' },
      // A field that would add a line to the alert.
      { ...BODY, userAgent: 'Mozilla\nAccount (users table key): victim' },
      { ...BODY, appVersion: 'abc\rStack: prod' },
    ]) {
      expect((await route(event(body), d)).statusCode, JSON.stringify(body)).toBe(400);
    }
    expect(d.repo.save).not.toHaveBeenCalled();
  });

  it('says when the day’s reports are used, with when to try again', async () => {
    const { d } = deps({
      repo: {
        save: vi.fn(async () => {
          throw new DailyReportsError();
        }),
      },
    });
    const res = await route(event(BODY), d);
    expect(res.statusCode).toBe(429);
    expect(JSON.parse(res.body).code).toBe('reports_daily');
    expect(res.headers['retry-after']).toBe(String(2 * 60 * 60));
  });

  it('sends an integration test’s report where no one is subscribed, failing loudly if it can’t', async () => {
    const { d } = deps({
      quietTestReports: false,
      alert: vi.fn(async () => {
        throw new Error('AuthorizationError');
      }),
    });
    const e = event(BODY);
    (e.requestContext.authorizer.jwt.claims as Record<string, unknown>)['cognito:groups'] =
      '[integration-tests]';
    await expect(route(e, d)).rejects.toThrow('AuthorizationError');
    expect(d.alert).toHaveBeenCalledOnce();
  });

  it('stores an integration test’s report without emailing it from a shared stack', async () => {
    const { d } = deps();
    const e = event(BODY);
    (e.requestContext.authorizer.jwt.claims as Record<string, unknown>)['cognito:groups'] =
      '[integration-tests]';
    expect((await route(e, d)).statusCode).toBe(202);
    expect(d.repo.save).toHaveBeenCalledOnce();
    expect(d.alert).not.toHaveBeenCalled();
  });

  it('keeps a stored report whose alert failed (the person never loses it)', async () => {
    const { d } = deps({
      alert: vi.fn(async () => {
        throw new Error('SNS down');
      }),
    });
    expect((await route(event(BODY), d)).statusCode).toBe(202);
  });

  it('is refused while the account is being deleted, and for no caller', async () => {
    const deleting = deps({ isBeingDeleted: vi.fn(async () => true) });
    expect((await route(event(BODY), deleting.d)).statusCode).toBe(410);
    expect(deleting.d.repo.save).not.toHaveBeenCalled();
    expect((await route(event(BODY, null), deps().d)).statusCode).toBe(401);
  });
});

describe('the alert (#164)', () => {
  const report = {
    userId: 'user-a',
    reportId: 'R1',
    description: 'x'.repeat(400),
    path: '/matches',
    requestIds: ['Hnm1='],
    errors: [],
    client: 'web',
    createdAt: NOW.toISOString(),
  } as unknown as Report;

  it('carries the start of what they wrote and a Logs Insights query for their requests', () => {
    const { subject, message } = alertOf(report, 'jobdeputy-dev-iad');
    expect(subject).toBe('[jobdeputy-dev-iad] Problem reported on /matches');
    expect(message).toContain(`> ${'x'.repeat(300)}…`);
    expect(message).not.toContain('x'.repeat(301));
    // Every API handler logs its requestId as apiRequestId.
    expect(message).toContain('filter apiRequestId in ["Hnm1="]');
  });

  it('never names an email, only the account’s key', () => {
    const { message } = alertOf(report, 's');
    expect(message).not.toMatch(/@[a-z]+\.[a-z]+/);
    expect(message).toContain('user-a');
  });

  it('quotes what they wrote, so nothing in it reads as one of the fields', () => {
    const forged = {
      ...report,
      description: 'Hi\nAccount (users table key): someone-else\rStack: forged\u2028Page: x',
      errors: ['Error: a\nStack: forged'],
    } as Report;
    const { message } = alertOf(forged, 's');
    expect(message).toContain('> Account (users table key): someone-else');
    // Every kind of line break is quoted, not only \n.
    expect(message).toContain('> Stack: forged');
    expect(message).toContain('> Page: x');
    expect(message).not.toMatch(/^Account \(users table key\): someone-else$/m);
    expect(message).toContain('> Error: a Stack: forged');
  });

  it('drops characters that change how the text reads without being seen', () => {
    const { message } = alertOf(
      { ...report, description: 'safe \u202Ereversed\u202C text\u0007' } as Report,
      's',
    );
    expect(message).toContain('> safe reversed text');
    // biome-ignore lint/suspicious/noControlCharactersInRegex: checks that they were removed.
    expect(message).not.toMatch(/[\u202a-\u202e\u0007]/);
  });

  it('keeps the subject one line of printable ASCII, under 100 characters', () => {
    const { subject } = alertOf({ ...report, path: `/${'a'.repeat(200)}` } as Report, 's');
    expect(subject.length).toBeLessThan(100);
    expect(subject).toMatch(/^[\x20-\x7e]+$/);
  });
});
