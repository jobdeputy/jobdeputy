import { describe, expect, it } from 'vitest';
import { ADMIN_GROUP, inviteInput, parseInviteList } from '../src/admin.js';
import { callerFromEvent } from '../src/auth.js';

const withGroups = (groups: string) =>
  ({
    routeKey: 'GET /admin/invites',
    requestContext: {
      authorizer: { jwt: { claims: { sub: 'u-1', username: 'n-1', 'cognito:groups': groups } } },
    },
  }) as never;

describe('admin (#324)', () => {
  it('marks a caller in the admin group, and only them', () => {
    expect(ADMIN_GROUP).toBe('admin');
    expect(callerFromEvent(withGroups('[admin premium]'))?.admin).toBe(true);
    expect(callerFromEvent(withGroups('[premium]'))).not.toHaveProperty('admin');
    expect(callerFromEvent(withGroups('[administrators]'))).not.toHaveProperty('admin');
  });

  it('takes a plain address, trimmed and in lower case', () => {
    expect(inviteInput.parse({ email: '  Ada.Lovelace+jd@Gmail.com ' })).toEqual({
      email: 'ada.lovelace+jd@gmail.com',
    });
  });

  it.each([
    'not-an-email',
    'a,b@gmail.com',
    'a b@gmail.com',
    '"a"@gmail.com',
    'a@gmail',
    'a@example.com',
    `${'a'.repeat(250)}@gmail.com`,
  ])('refuses %s', (email) => {
    expect(inviteInput.safeParse({ email }).success).toBe(false);
  });

  it('refuses anything else in the body', () => {
    expect(inviteInput.safeParse({ email: 'a@gmail.com', admin: true }).success).toBe(false);
  });

  it('reads the stored list: any case and spaces, no empties or repeats', () => {
    expect(parseInviteList(' A@x.org ,b@y.org,, a@X.org ,')).toEqual(['a@x.org', 'b@y.org']);
    expect(parseInviteList(undefined)).toEqual([]);
    expect(parseInviteList('')).toEqual([]);
  });
});
