import { unsubscribeToken, VersionConflictError } from '@jobdeputy/db';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import { unsubscribeCopy } from '../src/picks-email-unsubscribe.js';
import { type ProfileDeps, route } from '../src/profile.js';

/** Synthetic people and keys only. */
const USER = '00000000-0000-4000-8000-000000000001';
const KEY = 'k'.repeat(64);
const NOW = new Date('2026-12-20T09:00:00.000Z');
const SAVED = {
  userId: USER,
  sk: 'PROFILE',
  type: 'profile',
  schemaVersion: 1,
  version: 4,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-02T00:00:00.000Z',
  firstName: 'Pat',
  lastName: 'Lee',
  email: 'pat@example.com',
  homeCell: 'iad',
  skills: [],
  languages: [],
  links: { other: [] },
  picksEmail: true,
};

/** Without a Cognito token: the route is open at API Gateway. */
const event = (method: 'GET' | 'POST', token?: string) =>
  ({
    routeKey: `${method} /email/unsubscribe`,
    requestContext: { requestId: 'req-1' },
    isBase64Encoded: false,
    ...(token === undefined ? {} : { queryStringParameters: { token } }),
    ...(method === 'POST' ? { body: 'List-Unsubscribe=One-Click' } : {}),
  }) as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;

function deps(profile: object | undefined = SAVED) {
  const save = vi.fn(async (_u: string, f: object, v: number) => ({ ...SAVED, ...f, version: v }));
  const d = {
    picksEmailKey: async () => KEY as string | undefined,
    profiles: { get: vi.fn(async () => profile), save, setSkills: vi.fn() },
    isBeingDeleted: vi.fn(async () => false),
    audit: vi.fn((name: string) => ({ table: 'Audit', entry: { name } })),
    now: () => NOW,
  };
  return d as unknown as ProfileDeps & typeof d;
}

const token = (key = KEY, at = NOW) => unsubscribeToken(key, USER, at);

describe('the picks email’s unsubscribe link (#546)', () => {
  it('one click (RFC 8058) turns the email off, without signing in, and records it', async () => {
    const d = deps();
    const res = await route(event('POST', token()), d);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.body).toContain(unsubscribeCopy.done);
    expect(d.profiles.save).toHaveBeenCalledTimes(1);
    const [userId, fields, version] = d.profiles.save.mock.calls[0] as [string, object, number];
    expect(userId).toBe(USER);
    expect(version).toBe(4);
    // Everything else on the profile kept; none of the stored item's own keys sent as fields.
    expect(fields).toEqual({
      firstName: 'Pat',
      lastName: 'Lee',
      email: 'pat@example.com',
      homeCell: 'iad',
      skills: [],
      languages: [],
      links: { other: [] },
      picksEmail: false,
    });
    expect(d.audit).toHaveBeenCalledWith(
      'profile.picksEmailStopped',
      { type: 'profile', id: 'PROFILE' },
      expect.any(String),
      { version: 5 },
    );
  });

  it('opening the link only asks: a mail scanner that follows it changes nothing', async () => {
    const d = deps();
    const res = await route(event('GET', token()), d);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<form method="post">');
    expect(res.body).toContain(unsubscribeCopy.button);
    expect(d.profiles.save).not.toHaveBeenCalled();
  });

  it.each<[string, string | undefined]>([
    ['no token', undefined],
    ['a token signed with another key', token('x'.repeat(64))],
    ['an expired token', token(KEY, new Date(NOW.getTime() - 181 * 86_400_000))],
    ['a changed token', token().replace(USER, '00000000-0000-4000-8000-000000000002')],
  ])('refuses %s, and changes nothing', async (_why, given) => {
    for (const method of ['GET', 'POST'] as const) {
      const d = deps();
      const res = await route(event(method, given), d);
      expect(res.statusCode).toBe(400);
      expect(res.body).toContain(unsubscribeCopy.invalid);
      expect(d.profiles.get).not.toHaveBeenCalled();
      expect(d.profiles.save).not.toHaveBeenCalled();
    }
  });

  it('honours no link while the signing key is not set up', async () => {
    const d = deps();
    d.picksEmailKey = async () => undefined;
    expect((await route(event('POST', token()), d)).statusCode).toBe(400);
    expect(d.profiles.save).not.toHaveBeenCalled();
  });

  it.each<[string, object | undefined]>([
    ['already off', { ...SAVED, picksEmail: false }],
    ['a deleted account', undefined],
  ])('says done, changing nothing, for %s', async (_why, profile) => {
    const d = deps();
    d.profiles.get.mockResolvedValue(profile as typeof SAVED);
    const res = await route(event('POST', token()), d);
    expect(res.statusCode).toBe(200);
    expect(d.profiles.save).not.toHaveBeenCalled();
  });

  it('writes nothing for an account being deleted', async () => {
    const d = deps();
    d.isBeingDeleted.mockResolvedValue(true);
    expect((await route(event('POST', token()), d)).statusCode).toBe(200);
    expect(d.profiles.save).not.toHaveBeenCalled();
  });

  it('reads again when the profile was saved meanwhile', async () => {
    const d = deps();
    d.profiles.save.mockRejectedValueOnce(new VersionConflictError(5));
    expect((await route(event('POST', token()), d)).statusCode).toBe(200);
    expect(d.profiles.save).toHaveBeenCalledTimes(2);
  });

  it('is not served where the stack has no key parameter', async () => {
    const d = deps();
    delete (d as Partial<ProfileDeps>).picksEmailKey;
    expect((await route(event('POST', token()), d)).statusCode).toBe(404);
  });
});
