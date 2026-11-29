import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { callApi, createTestUser, stackOutputs, type TestUser } from './stack.js';

/**
 * #164: the deployed reports API. A report is stored with its account (its grant, its route), the
 * day's limit holds, and a path that could carry a token is refused. On personal and PR stacks
 * (no one subscribed) the test user's reports are sent to the alarm topic, and a failed send fails
 * the request, so the publish grant is proven; shared stacks don't email them.
 */
let api: string;
let user: TestUser;

beforeAll(async () => {
  const outputs = await stackOutputs();
  api = outputs.ApiUrl ?? '';
  user = await createTestUser(outputs);
}, 60_000);

afterAll(async () => {
  await user?.delete();
});

const report = (description: string, path = '/matches') => ({
  description,
  path,
  appVersion: 'integration',
  requestIds: ['integration-request-1'],
  errors: [],
});

describe('Report a problem (#164, deployed)', () => {
  it('stores a report, refuses a path with a query, and holds the day’s limit', async () => {
    // The limit is per UTC day: a run near midnight could count on two days (the server's clock,
    // not this one), so the limit is checked only well away from it.
    const now = new Date();
    const toMidnight =
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1) - now.getTime();
    const awayFromMidnight = toMidnight > 5 * 60_000 && toMidnight < 24 * 60 * 60_000 - 5 * 60_000;
    const first = await callApi(api, 'POST', 'me/reports', user.accessToken, report('First.'));
    expect(first.status, JSON.stringify(first.body)).toBe(202);
    expect(first.body.reportId).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);

    const query = await callApi(
      api,
      'POST',
      'me/reports',
      user.accessToken,
      report('With a query.', '/matches?token=x'),
    );
    expect(query.status).toBe(400);

    // Four more fill the day's five; the sixth is refused, with when to try again.
    for (let i = 2; i <= 5; i += 1) {
      const res = await callApi(api, 'POST', 'me/reports', user.accessToken, report(`#${i}`));
      expect(res.status, `report ${i}`).toBe(202);
    }
    const over = await callApi(api, 'POST', 'me/reports', user.accessToken, report('Sixth.'));
    if (!awayFromMidnight) return;
    expect(over.status).toBe(429);
    expect(over.body.code).toBe('reports_daily');
  });
});
