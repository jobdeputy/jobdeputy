import { WEB_SCOPE } from '@jobdeputy/shared/extension';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type AdminInvitesDeps, inviteMessage, route } from '../src/admin-invites.js';

const ADMIN = {
  sub: 'admin-1',
  username: 'a-1',
  scope: `openid ${WEB_SCOPE}`,
  'cognito:groups': '[admin]',
};

function event(
  routeKey: string,
  init: { body?: unknown; query?: Record<string, string> } = {},
  claims: Record<string, unknown> = ADMIN,
) {
  return {
    routeKey,
    requestContext: { requestId: 'req-1', authorizer: { jwt: { claims } } },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    ...(init.query ? { queryStringParameters: init.query } : {}),
  } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;
}

const body = (response: { body?: string }) => JSON.parse(response.body ?? '{}');

let stored: string[];
let deps: AdminInvitesDeps & {
  writeList: ReturnType<typeof vi.fn>;
  sendInvite: ReturnType<typeof vi.fn>;
};

beforeEach(() => {
  stored = ['ada@gmail.com'];
  deps = {
    readList: async () => [...stored],
    writeList: vi.fn(async (list: string[]) => {
      stored = [...list];
    }),
    sendInvite: vi.fn(async () => true),
  };
});

describe('admin invites (#324)', () => {
  it('answers only an admin of the web app', async () => {
    const others: Record<string, unknown>[] = [
      { ...ADMIN, 'cognito:groups': '[premium]' },
      { ...ADMIN, 'cognito:groups': undefined },
      // An agent's or the extension's token: no web scope, even in the group.
      { ...ADMIN, scope: 'openid jobs:read' },
    ];
    for (const claims of others) {
      for (const routeKey of [
        'GET /admin/invites',
        'POST /admin/invites',
        'DELETE /admin/invites',
      ]) {
        const response = await route(
          event(
            routeKey,
            { body: { email: 'eve@gmail.com' }, query: { email: 'ada@gmail.com' } },
            claims,
          ),
          deps,
        );
        expect(response.statusCode, routeKey).toBe(403);
        expect(body(response).code).toBe('not-admin');
      }
    }
    expect(deps.writeList).not.toHaveBeenCalled();
    expect(deps.sendInvite).not.toHaveBeenCalled();
    expect((await route(event('GET /admin/invites', {}, {}), deps)).statusCode).toBe(401);
  });

  it('lists the invited addresses', async () => {
    const response = await route(event('GET /admin/invites'), deps);
    expect(response.statusCode).toBe(200);
    expect(body(response)).toEqual({ invites: ['ada@gmail.com'] });
  });

  it('invites an address (trimmed, lower case) and emails it', async () => {
    const response = await route(
      event('POST /admin/invites', { body: { email: ' Grace@Company.co.uk ' } }),
      deps,
    );
    expect(response.statusCode).toBe(200);
    expect(body(response)).toEqual({
      email: 'grace@company.co.uk',
      emailSent: true,
      invites: ['ada@gmail.com', 'grace@company.co.uk'],
    });
    expect(stored).toEqual(['ada@gmail.com', 'grace@company.co.uk']);
    expect(deps.sendInvite).toHaveBeenCalledWith('grace@company.co.uk');
  });

  it('keeps the invite when the email could not go', async () => {
    deps.sendInvite.mockResolvedValueOnce(false);
    const response = await route(
      event('POST /admin/invites', { body: { email: 'g@x.org' } }),
      deps,
    );
    expect(body(response)).toMatchObject({ email: 'g@x.org', emailSent: false });
    expect(stored).toContain('g@x.org');
  });

  it('sends again for an address already invited, without a second entry', async () => {
    const response = await route(
      event('POST /admin/invites', { body: { email: 'ADA@gmail.com' } }),
      deps,
    );
    expect(body(response).invites).toEqual(['ada@gmail.com']);
    expect(deps.writeList).not.toHaveBeenCalled();
    expect(deps.sendInvite).toHaveBeenCalledWith('ada@gmail.com');
  });

  it.each([
    [{ email: 'not an email' }],
    [{ email: 'a,b@gmail.com' }],
    [{ email: 'it-1@example.com' }],
    [{ email: 'a@gmail.com', extra: 1 }],
    [{}],
  ])('refuses %j', async (input) => {
    const response = await route(event('POST /admin/invites', { body: input }), deps);
    expect(response.statusCode).toBe(400);
    expect(deps.writeList).not.toHaveBeenCalled();
    expect(deps.sendInvite).not.toHaveBeenCalled();
  });

  it('removes an invite, and leaves the list alone for one not on it', async () => {
    let response = await route(
      event('DELETE /admin/invites', { query: { email: 'Ada@Gmail.com' } }),
      deps,
    );
    expect(body(response)).toEqual({ invites: [] });
    expect(stored).toEqual([]);
    response = await route(event('DELETE /admin/invites', { query: { email: 'x@y.org' } }), deps);
    expect(response.statusCode).toBe(200);
    expect(deps.writeList).toHaveBeenCalledTimes(1);
    response = await route(event('DELETE /admin/invites'), deps);
    expect(response.statusCode).toBe(400);
  });

  it('removes any entry the list holds, even one the invite rules would refuse now', async () => {
    stored = ['it-1@example.com', 'ada@gmail.com'];
    const response = await route(
      event('DELETE /admin/invites', { query: { email: 'IT-1@example.com' } }),
      deps,
    );
    expect(body(response)).toEqual({ invites: ['ada@gmail.com'] });
  });

  it('says when the list is full, and keeps it as it was', async () => {
    deps.writeList.mockRejectedValueOnce(
      Object.assign(new Error('too long'), { name: 'ValidationException' }),
    );
    const response = await route(
      event('POST /admin/invites', { body: { email: 'g@x.org' } }),
      deps,
    );
    expect(response.statusCode).toBe(409);
    expect(body(response).code).toBe('list-full');
    expect(deps.sendInvite).not.toHaveBeenCalled();
  });

  it('refuses the monitor and an ID-token-style caller without the web scope', async () => {
    const response = await route(
      event('GET /admin/invites', {}, { ...ADMIN, scope: undefined }),
      deps,
    );
    expect(response.statusCode).toBe(403);
  });

  it('answers 404 for any other route', async () => {
    expect((await route(event('PUT /admin/invites'), deps)).statusCode).toBe(404);
  });

  it('writes an invite that links to the site, and names no one', () => {
    const message = inviteMessage('https://app.jobdeputy.com');
    expect(message.subject).toContain('private beta');
    expect(message.text).toContain('https://app.jobdeputy.com');
    expect(message.html).toContain('href="https://app.jobdeputy.com"');
  });
});
