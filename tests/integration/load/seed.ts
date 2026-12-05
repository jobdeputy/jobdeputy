import { AGENT_SCOPES } from '@jobdeputy/shared/grants';
import { callApi, waitFor } from '../src/stack.js';

/**
 * #168: gives a wiped fixed account an account like a real one, through the app's own routes:
 * a profile, a target role and the most jobs a company may show (10), one list run of the stack's
 * test site (`list-load`: 100 jobs from 20 companies, crawled with no AI, so no model call), as
 * many of its matches moved to Applied as applying's company limit allows, and the `test`
 * assistant allowed every scope (the MCP scenario's grant, as the consent page would give it).
 * Returns the job IDs the reads use.
 *
 * All the test site's pages share one host, and a careers page's jobs are keyed by host
 * (`site:<host>`), so its 20 companies are one company to the app: Matches shows 10 jobs and 3
 * can be applied to, where a real account spread over 20 companies shows more. The jobs list
 * (`GET /me/jobs`) still holds all 100.
 */
export const COMPANY_JOBS_LIMIT = 10;

export interface SeededUser {
  token: string;
  jobIds: string[];
}

export async function seedUser(api: string, testSite: string, token: string): Promise<SeededUser> {
  const ok = (what: string, res: { status: number; body: unknown }, ...expected: number[]) => {
    if (!expected.includes(res.status)) {
      throw new Error(`${what}: ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`);
    }
  };
  ok(
    'profile',
    await callApi(api, 'PUT', 'me/profile', token, {
      version: 0,
      firstName: 'Load',
      lastName: 'Test',
      headline: 'Platform engineer',
    }),
    200,
  );
  ok('role', await callApi(api, 'POST', 'me/roles', token, { title: 'Engineer' }), 201);
  ok(
    'company jobs limit',
    await callApi(api, 'PUT', 'me/crawl-settings', token, {
      version: 0,
      dailyLimit: null,
      companyJobsLimit: COMPANY_JOBS_LIMIT,
    }),
    200,
  );
  const started = await callApi(api, 'POST', 'me/crawls', token, {
    url: new URL('test-site/list-load', testSite).href,
    aiSource: 'none',
  });
  ok('list run', started, 202);
  const listId = (started.body as { crawlId: string }).crawlId;
  // The list ends once every company crawl it started has ended.
  const ended = await waitFor(
    async () => {
      const one = await callApi(api, 'GET', `me/crawls/${listId}`, token);
      const body = one.body as { status?: string; list?: { waiting?: number; running?: number } };
      if (body.status === 'failed') throw new Error(`list run failed: ${JSON.stringify(body)}`);
      return body.status === 'succeeded' && !body.list?.waiting && !body.list?.running
        ? body
        : undefined;
    },
    { timeoutMs: 600_000, intervalMs: 5_000 },
  );
  const matches = await callApi(api, 'GET', 'me/matches', token);
  ok('matches', matches, 200);
  const jobs = (matches.body as { jobs?: { jobId: string }[] }).jobs ?? [];
  if (jobs.length < COMPANY_JOBS_LIMIT) {
    throw new Error(
      `only ${jobs.length} matches after the list run; expected at least the company limit: ${JSON.stringify(ended).slice(0, 1500)}`,
    );
  }
  // Applying's own company limit (3 in 30 days) stops it: its refusal ends the applications.
  let applied = 0;
  for (const job of jobs) {
    const res = await callApi(api, 'PUT', `me/jobs/${job.jobId}/stage`, token, {
      stage: 'applied',
      from: 'new',
    });
    if (res.status !== 200 && applied > 0) break;
    ok(`apply ${job.jobId}`, res, 200);
    applied += 1;
  }
  ok(
    'grant',
    await callApi(api, 'POST', 'me/grants', token, {
      platform: 'test',
      scopes: [...AGENT_SCOPES],
    }),
    200,
    201,
  );
  return { token, jobIds: jobs.map((j) => j.jobId) };
}
