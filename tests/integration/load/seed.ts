import { AGENT_SCOPES } from '@jobdeputy/shared/grants';
import { callApi, waitFor } from '../src/stack.js';

/**
 * #168: gives a wiped fixed account an account like a real one, through the app's own routes:
 * a profile and a target role, one list run of the stack's test site (`list-load`: 20 companies,
 * 5 roles each, crawled with no AI, so no model call), APPLIED_PER_USER of its matches moved to
 * Applied, and the `test` assistant allowed every scope (the MCP scenario's grant, as the consent
 * page would give it). Returns the job IDs the reads use.
 */
export const APPLIED_PER_USER = 10;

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
  const started = await callApi(api, 'POST', 'me/crawls', token, {
    url: new URL('test-site/list-load', testSite).href,
    aiSource: 'none',
  });
  ok('list run', started, 202);
  const listId = (started.body as { crawlId: string }).crawlId;
  // The list ends once every company crawl it started has ended.
  await waitFor(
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
  const jobs = (matches.body as { jobs?: { jobId: string; companyKey: string }[] }).jobs ?? [];
  if (jobs.length < APPLIED_PER_USER) {
    throw new Error(`only ${jobs.length} matches after the list run; expected many more`);
  }
  // One application per company, as applying's own cooldown would allow.
  const applied = new Set<string>();
  for (const job of jobs) {
    if (applied.size >= APPLIED_PER_USER) break;
    if ([...applied].some((id) => jobs.find((j) => j.jobId === id)?.companyKey === job.companyKey))
      continue;
    ok(
      `apply ${job.jobId}`,
      await callApi(api, 'PUT', `me/jobs/${job.jobId}/stage`, token, {
        stage: 'applied',
        from: 'new',
      }),
      200,
    );
    applied.add(job.jobId);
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
