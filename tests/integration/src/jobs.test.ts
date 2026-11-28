import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { scopesFromClaim } from '@jobdeputy/shared';
import { WEB_SCOPE } from '@jobdeputy/shared/extension';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  callApi,
  createTestUser,
  region,
  stackName,
  stackOutputs,
  type TestUser,
  waitFor,
} from './stack.js';

/** Queue- and table-level tests (as in ping-jobs): CI and nightly runs set it. */
const full = process.env.JD_FULL === '1';

/**
 * Deployed wiring of T07b: a crawl reads the jobs on a page and saves them in the jobs
 * table, once each; GET /me/jobs lists them. Pages come from the stack's own dev-only test
 * site. Which sources are read, and how, is unit-tested (apps/worker/test/jobs-*.test.ts).
 */
let api: string;
let testSite: string;
let user: TestUser;
let other: TestUser;
/** T08c: a user with target roles and their own jobs-per-company limit. */
let picky: TestUser;
/** #52: a user who applies to a job and moves it through its stages. */
let applicant: TestUser;

beforeAll(async () => {
  const outputs = await stackOutputs();
  api = outputs.ApiUrl ?? '';
  testSite = outputs.TestSiteUrl ?? '';
  [user, other, picky, applicant] = await Promise.all([
    createTestUser(outputs),
    createTestUser(outputs),
    createTestUser(outputs),
    createTestUser(outputs),
  ]);
}, 60_000);

afterAll(async () => {
  await Promise.all([user?.delete(), other?.delete(), picky?.delete(), applicant?.delete()]);
});

const site = (page: string) => new URL(`test-site/${page}`, testSite).href;

/** The user's ID: the `sub` of their access token (what the API keys their data by). */
const userIdOf = (token: string): string =>
  JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString()).sub;

/** Submits a page and waits for its crawl to finish (the user has one crawl at a time). */
// biome-ignore lint/suspicious/noExplicitAny: tests read arbitrary JSON responses.
async function crawl(url: string, token = user.accessToken): Promise<any> {
  const res = await callApi(api, 'POST', 'me/crawls', token, { url, aiSource: 'none' });
  expect(res.status, JSON.stringify(res.body)).toBe(202);
  const crawlId = res.body.crawlId as string;
  return waitFor(
    async () => {
      const one = await callApi(api, 'GET', `me/crawls/${crawlId}`, token);
      return ['succeeded', 'failed'].includes(one.body.status) ? one.body : undefined;
    },
    { timeoutMs: 180_000, intervalMs: 3_000 },
  );
}

describe('jobs (deployed)', () => {
  it('saves the jobs a page describes, once each, however often it is crawled', async () => {
    const url = site('jobs-schema-org');
    const first = await crawl(url);
    expect(first).toMatchObject({
      status: 'succeeded',
      stats: { jobsFound: 2, jobsNew: 2, jobsUpdated: 0 },
      extraction: { outcome: 'read', method: 'schema_org', skipped: 0 },
    });

    const list = await callApi(api, 'GET', 'me/jobs', user.accessToken);
    expect(list.status).toBe(200);
    expect(list.body.jobs.map((j: { title: string }) => j.title).sort()).toEqual([
      'Backend Engineer',
      'Data Engineer',
    ]);
    const backend = list.body.jobs.find((j: { title: string }) => j.title === 'Backend Engineer');
    expect(backend).toMatchObject({
      companyName: 'Example Test Co',
      locations: [{ text: 'Pune, IN', city: 'Pune', country: 'IN' }],
      employmentType: 'full_time',
      jobUrl: site('jobs-schema-org/backend-engineer'),
      hasDescription: true,
      status: 'new',
      starred: false,
      // T08c: no target roles, so kept, and within the company's limit.
      hidden: false,
      fit: { state: 'candidate', reasons: ['no_target_roles'], limitState: 'counted' },
    });
    expect(backend).not.toHaveProperty('description');

    const one = await callApi(api, 'GET', `me/jobs/${backend.jobId}`, user.accessToken);
    expect(one.body).toMatchObject({
      description: 'Build the APIs of Example Test Co.\n\n- TypeScript\n- AWS',
      descriptionTruncated: false,
      firstCrawlId: first.crawlId,
      lastCrawlId: first.crawlId,
    });

    // Again: the same two jobs, updated in place (0008 deduplication).
    const second = await crawl(url);
    expect(second.stats).toEqual({
      jobsFound: 2,
      jobsNew: 0,
      jobsUpdated: 0,
      jobsClosed: 0,
      jobsRelevant: 2,
      jobsOverLimit: 0,
      pagesFetched: 1,
    });
    const again = await callApi(api, 'GET', 'me/jobs', user.accessToken);
    expect(again.body.jobs).toHaveLength(2);
    const updated = await callApi(api, 'GET', `me/jobs/${backend.jobId}`, user.accessToken);
    expect(updated.body).toMatchObject({
      firstCrawlId: first.crawlId,
      lastCrawlId: second.crawlId,
      firstSeenAt: one.body.firstSeenAt,
    });
    expect(updated.body.lastSeenAt > one.body.lastSeenAt).toBe(true);
  });

  it('a page with jobs only in plain HTML succeeds with none, and says why', async () => {
    const result = await crawl(site('jobs'));
    expect(result).toMatchObject({
      status: 'succeeded',
      stats: { jobsFound: 0, jobsNew: 0, jobsUpdated: 0 },
      extraction: { outcome: 'no_readable_jobs' },
    });
  });

  it("keeps each user's jobs private", async () => {
    const mine = await callApi(api, 'GET', 'me/jobs', user.accessToken);
    const jobId = mine.body.jobs[0]?.jobId as string;
    expect(jobId).toMatch(/^[0-9a-f]{32}$/);
    const [peek, theirs, theirCompanies] = await Promise.all([
      callApi(api, 'GET', `me/jobs/${jobId}`, other.accessToken),
      callApi(api, 'GET', 'me/jobs', other.accessToken),
      callApi(api, 'GET', 'me/companies', other.accessToken),
    ]);
    expect(peek.status).toBe(404);
    expect(theirs.body.jobs).toEqual([]);
    expect(theirCompanies.body).toEqual({ companies: [] });
    expect((await callApi(api, 'GET', 'me/jobs', undefined)).status).toBe(401);
    expect((await callApi(api, 'GET', 'me/companies', undefined)).status).toBe(401);
  });

  // T07c. The test site holds no state, so the page cannot drop a job between crawls:
  // instead a job the page "listed before" is seeded, and must be closed by the next
  // complete crawl, while the jobs the page still lists stay open.
  it.runIf(full)('closes a job the page no longer lists, and only that one', async () => {
    const url = site('jobs-schema-org');
    const first = await crawl(url);
    expect(first.status).toBe('succeeded');
    const db = DynamoDBDocumentClient.from(new DynamoDBClient({ region }));
    const gone = 'f'.repeat(32);
    const now = new Date().toISOString();
    await db.send(
      new PutCommand({
        TableName: `${stackName()}-jobs`,
        Item: {
          userId: userIdOf(user.accessToken),
          jobId: gone,
          type: 'job',
          dedupeKey: 'url:https://example.com/closed-role',
          title: 'Closed Role',
          jobUrl: 'https://example.com/closed-role',
          companyKey: 'site:example.com',
          locations: [],
          contentHash: 'seeded',
          extraction: { method: 'schema_org', version: 1 },
          sourceIds: new Set([first.sourceId]),
          firstCrawlId: first.crawlId,
          lastCrawlId: first.crawlId,
          firstSeenAt: now,
          lastSeenAt: now,
          status: 'new',
          starred: false,
          createdAt: now,
          updatedAt: now,
          schemaVersion: 1,
        },
      }),
    );
    await db.send(
      new UpdateCommand({
        TableName: `${stackName()}-sources`,
        Key: { userId: userIdOf(user.accessToken), sourceId: first.sourceId },
        UpdateExpression: 'ADD listedJobIds :gone',
        ExpressionAttributeValues: { ':gone': new Set([gone]) },
      }),
    );

    const second = await crawl(url);
    expect(second.stats).toMatchObject({
      jobsFound: 2,
      jobsNew: 0,
      jobsClosed: 1,
      pagesFetched: 1,
    });
    const closed = await callApi(api, 'GET', `me/jobs/${gone}`, user.accessToken);
    expect(closed.body.closedAt).toBeDefined();
    // T08c: closed and never acted on, so it expires (DynamoDB time to live).
    expect(Date.parse(closed.body.expiresAt) - Date.now()).toBeGreaterThan(6 * 86_400_000);
    expect(closed.body.sourceIds).toEqual([]);
    const list = await callApi(api, 'GET', 'me/jobs', user.accessToken);
    const open = list.body.jobs.filter((j: { closedAt?: string }) => j.closedAt === undefined);
    expect(open.map((j: { title: string }) => j.title).sort()).toEqual([
      'Backend Engineer',
      'Data Engineer',
    ]);
  });

  it('T08c: keeps the jobs that fit the target roles, at most the limit per company, and says why', async () => {
    const token = picky.accessToken;
    const role = await callApi(api, 'POST', 'me/roles', token, { title: 'Backend Engineer' });
    expect(role.status, JSON.stringify(role.body)).toBe(201);
    const settings = await callApi(api, 'PUT', 'me/crawl-settings', token, {
      version: 0,
      dailyLimit: null,
      companyJobsLimit: 1,
    });
    expect(settings.body).toMatchObject({ companyJobsLimit: 1, customCompanyJobsLimit: 1 });

    const url = site('jobs-schema-org');
    const first = await crawl(url, token);
    expect(first.stats).toMatchObject({ jobsFound: 2, jobsRelevant: 1, jobsOverLimit: 0 });
    const titles = async (view?: string) =>
      (await callApi(api, 'GET', `me/jobs${view ? `?view=${view}` : ''}`, token)).body.jobs
        .map(
          // biome-ignore lint/suspicious/noExplicitAny: tests read arbitrary JSON responses.
          (j: any) =>
            `${j.title}: ${j.fit.state} ${j.fit.reasons.join(',')} ${j.fit.limitState ?? '-'} ${j.hidden}`,
        )
        .sort();
    expect(await titles()).toEqual(['Backend Engineer: candidate title_match counted false']);
    expect(await titles('all')).toEqual([
      'Backend Engineer: candidate title_match counted false',
      'Data Engineer: not_relevant title_no_match - true',
    ]);

    // Both fit now; the limit of 1 shows the newer (Data Engineer, posted later).
    const renamed = await callApi(api, 'PUT', `me/roles/${role.body.roleId}`, token, {
      version: 1,
      title: 'Engineer',
    });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
    const second = await crawl(url, token);
    expect(second.stats).toMatchObject({ jobsFound: 2, jobsRelevant: 2, jobsOverLimit: 1 });
    expect(await titles()).toEqual(['Data Engineer: candidate title_match counted false']);
    const all = (await callApi(api, 'GET', 'me/jobs?view=all', token)).body.jobs;
    // biome-ignore lint/suspicious/noExplicitAny: tests read arbitrary JSON responses.
    const backend = all.find((j: any) => j.title === 'Backend Engineer');
    expect(backend).toMatchObject({ hidden: true, fit: { limitState: 'over_limit' } });
    // Hidden: deleted after 7 days unless shown again.
    expect(Date.parse(backend.expiresAt) - Date.now()).toBeGreaterThan(6 * 86_400_000);
    // biome-ignore lint/suspicious/noExplicitAny: tests read arbitrary JSON responses.
    expect(all.find((j: any) => j.title === 'Data Engineer')).not.toHaveProperty('expiresAt');

    // #49: the same jobs by company: one company, with only its shown job.
    const companies = await callApi(api, 'GET', 'me/companies', token);
    expect(companies.status, JSON.stringify(companies.body)).toBe(200);
    expect(
      // biome-ignore lint/suspicious/noExplicitAny: tests read arbitrary JSON responses.
      companies.body.companies.map((c: any) => c.jobs.map((j: any) => j.title)),
    ).toEqual([['Data Engineer']]);
    expect(companies.body).not.toHaveProperty('nextCursor');
  });

  it('#52: a job applied to moves from Matches to Applications, through its stages, and back', async () => {
    const token = applicant.accessToken;
    await crawl(site('jobs-schema-org'), token);
    // biome-ignore lint/suspicious/noExplicitAny: tests read arbitrary JSON responses.
    const titlesOf = (body: any) => body.jobs.map((j: any) => j.title).sort();
    const matches = await callApi(api, 'GET', 'me/matches', token);
    expect(matches.status, JSON.stringify(matches.body)).toBe(200);
    expect(titlesOf(matches.body)).toEqual(['Backend Engineer', 'Data Engineer']);
    expect(matches.body.truncated).toBe(false);
    // biome-ignore lint/suspicious/noExplicitAny: tests read arbitrary JSON responses.
    const backend = matches.body.jobs.find((j: any) => j.title === 'Backend Engineer');
    const stage = (stage: string, from: string, as = token) =>
      callApi(api, 'PUT', `me/jobs/${backend.jobId}/stage`, as, { stage, from });
    // The index is eventually consistent: wait for it to show what was just written.
    const applications = (count: number) =>
      waitFor(
        async () => {
          const res = await callApi(api, 'GET', 'me/applications', token);
          return res.body.jobs?.length === count ? res.body : undefined;
        },
        { timeoutMs: 30_000, intervalMs: 1_000 },
      );

    // #125: the job's tailored résumé and cover letter (seeded: a real run is tailoring's
    // test). Applying records both and marks them in the same transaction (IAM on real AWS).
    const db = DynamoDBDocumentClient.from(new DynamoDBClient({ region }));
    const userId = userIdOf(token);
    const documents = `${stackName()}-documents`;
    const versions = { resume: '01JZZZZZZZZZZZZZZZZZZZZZR1', letter: '01JZZZZZZZZZZZZZZZZZZZZZC1' };
    const now = new Date().toISOString();
    for (const [kind, documentId] of [
      ['resume', versions.resume],
      ['cover_letter', versions.letter],
    ] as const) {
      await db.send(
        new PutCommand({
          TableName: documents,
          Item: {
            userId,
            documentId,
            type: 'document',
            kind,
            origin: 'generated',
            status: 'ready',
            title: 'Seeded version',
            companyKey: backend.companyKey,
            jobIds: [backend.jobId],
            baseDocumentId: '01JZZZZZZZZZZZZZZZZZZZZZB1',
            // No files: this test never downloads them; deleted with the test user.
            aiSource: 'platform',
            platformRun: true,
            tailoring: { calls: 0, attempts: 1 },
            createdAt: now,
            updatedAt: now,
            schemaVersion: 1,
          },
        }),
      );
    }
    await db.send(
      new UpdateCommand({
        TableName: `${stackName()}-jobs`,
        Key: { userId, jobId: backend.jobId },
        UpdateExpression: 'SET materials = :m',
        ExpressionAttributeValues: {
          ':m': { resumeDocumentId: versions.resume, coverLetterDocumentId: versions.letter },
        },
      }),
    );
    const marks = async () =>
      Promise.all(
        [versions.resume, versions.letter].map(async (documentId) => {
          const res = await db.send(
            new GetCommand({
              TableName: documents,
              Key: { userId, documentId },
              ConsistentRead: true,
            }),
          );
          return res.Item?.appliedJobIds ? [...res.Item.appliedJobIds] : undefined;
        }),
      );

    const applied = await stage('applied', 'new');
    expect(applied.status, JSON.stringify(applied.body)).toBe(200);
    expect(applied.body).toMatchObject({
      status: 'applied',
      appliedResumeId: versions.resume,
      appliedCoverLetterId: versions.letter,
    });
    expect(applied.body.appliedAt).toBe(applied.body.stageAt);
    expect(await marks()).toEqual([[backend.jobId], [backend.jobId]]);
    // PR E: the apply also wrote the company's cooldown item in the same transaction (IAM and
    // the three-table transaction on real AWS); one application is under the limit.
    const after = (await callApi(api, 'GET', 'me/matches', token)).body;
    expect(titlesOf(after)).toEqual(['Data Engineer']);
    expect(after.jobs[0].coolingDownUntil).toBeUndefined();
    expect(after.cooldown).toEqual({ limit: expect.any(Number), days: expect.any(Number) });
    expect((await applications(1)).jobs[0]).toMatchObject({
      jobId: backend.jobId,
      status: 'applied',
      appliedAt: applied.body.appliedAt,
    });

    // A change from a stage the job has left (another tab) is refused, not overwritten, and
    // the answer says where the job is now.
    const stale = await stage('applied', 'new');
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('stage-changed');
    expect(stale.body.job).toMatchObject({ jobId: backend.jobId, status: 'applied' });
    // Someone else's job does not exist for them.
    expect((await stage('offer', 'applied', other.accessToken)).status).toBe(404);

    const interviewing = await stage('interviewing', 'applied');
    expect(interviewing.body).toMatchObject({
      status: 'interviewing',
      appliedAt: applied.body.appliedAt,
    });
    await waitFor(
      async () => {
        const res = await callApi(api, 'GET', 'me/applications', token);
        return res.body.jobs?.[0]?.status === 'interviewing' ? true : undefined;
      },
      { timeoutMs: 30_000, intervalMs: 1_000 },
    );

    // A later stage is history: it cannot be undone. Back to applied first, then undo ("Yes"
    // by mistake): back to Matches, out of Applications.
    expect((await stage('new', 'interviewing')).status).toBe(400);
    expect((await stage('applied', 'interviewing')).status).toBe(200);
    const undone = await stage('new', 'applied');
    expect(undone.body.status).toBe('new');
    expect(undone.body).not.toHaveProperty('appliedAt');
    // #125: and lets the versions go (pruning may delete them again).
    expect(undone.body).not.toHaveProperty('appliedResumeId');
    expect(undone.body).not.toHaveProperty('appliedCoverLetterId');
    expect(await marks()).toEqual([undefined, undefined]);
    expect(titlesOf((await callApi(api, 'GET', 'me/matches', token)).body)).toEqual([
      'Backend Engineer',
      'Data Engineer',
    ]);
    await applications(0);

    const audit = await callApi(api, 'GET', 'me/audit', token);
    expect(
      // biome-ignore lint/suspicious/noExplicitAny: tests read arbitrary JSON responses.
      audit.body.entries.filter((e: any) => e.name === 'job.stage_changed').length,
    ).toBe(4);
  });

  it("#54 PR D: a real token's scope claim carries the web scope the API reads (Caller.webScope)", () => {
    // The API takes every stage change only from tokens with WEB_SCOPE in `scope`; the extension's
    // lack it (decision 0020). The stage moves above pass on the deployed authorizer's claims, and
    // this pins the claim's shape they rely on: one space-separated string.
    const payload = JSON.parse(
      Buffer.from(user.accessToken.split('.')[1] ?? '', 'base64url').toString(),
    ) as { scope?: unknown };
    expect(typeof payload.scope).toBe('string');
    expect(scopesFromClaim(payload.scope)).toContain(WEB_SCOPE);
  });
});
