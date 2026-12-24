import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';
import { AGENT_SCOPES, MCP_TOOL_ACTIONS } from '@jobdeputy/shared/grants';
import { beforeAll, describe, expect, it } from 'vitest';
import type { FixedAccount } from './fixed-accounts.js';
import { account } from './fixed-setup.js';
import { oneAtATime } from './one-at-a-time.js';
import { callApi, callMcp, region, stackName, stackOutputs, waitFor } from './stack.js';

/**
 * #122 (decision 0023): the deployed MCP server. Its routes are open at API Gateway, so the
 * Lambda's own token check, the 401 that says where to sign in, and the tools reading the
 * caller's own data through the app's routes are proven here. The protocol details are
 * unit-tested (apps/api/test/mcp.test.ts). On dev stacks the server also accepts the tests'
 * client, whose tokens these use.
 */
// #622: POST /mcp has one limit for the whole stack, and grants.test.ts fills it on purpose.
oneAtATime('mcp-route');

let api: string;
let outputs: Record<string, string>;
let alice: FixedAccount;
let bob: FixedAccount;
let testSite: string;

beforeAll(async () => {
  outputs = await stackOutputs();
  api = outputs.ApiUrl ?? '';
  testSite = outputs.TestSiteUrl ?? '';
  [alice, bob] = [account('main'), account('other')];
  // #238: an agent needs the person's yes (0027). These tokens are the tests' client, the `test`
  // assistant on dev stacks: each person allows it everything, as the consent page would.
  for (const person of [alice, bob]) {
    const granted = await callApi(api, 'POST', 'me/grants', person.accessToken, {
      platform: 'test',
      scopes: [...AGENT_SCOPES],
    });
    expect(granted.status, JSON.stringify(granted.body)).toBe(201);
  }
});

const mcp = (token: string | undefined, method: string, params: unknown = {}) =>
  callMcp(api, token, method, params);

describe('the MCP server (#122, deployed)', () => {
  it('says where to sign in: this API, and the pool as the authorization server', async () => {
    const metadata = await callApi(
      api,
      'GET',
      '.well-known/oauth-protected-resource/mcp',
      undefined,
    );
    expect(metadata.status).toBe(200);
    expect(metadata.body).toMatchObject({
      resource: new URL('mcp', api).toString(),
      authorization_servers: [`https://cognito-idp.${region}.amazonaws.com/${outputs.UserPoolId}`],
    });
    expect(outputs.McpClientId).toMatch(/^[a-z0-9]+$/);
  });

  it('refuses a call without a valid token, naming the metadata', async () => {
    const unsigned = await mcp(undefined, 'tools/list');
    expect(unsigned.status).toBe(401);
    expect(unsigned.headers.get('www-authenticate')).toBe(
      `Bearer resource_metadata="${new URL('.well-known/oauth-protected-resource/mcp', api)}"`,
    );
    const forged = await mcp(`${alice.accessToken.slice(0, -4)}AAAA`, 'tools/list');
    expect(forged.status).toBe(401);
    expect(forged.headers.get('www-authenticate')).toContain('error="invalid_token"');
  });

  it('starts, lists its tools, and reads only the caller’s own data', async () => {
    const init = await mcp(alice.accessToken, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'integration', version: '1' },
    });
    expect(init.status).toBe(200);
    expect(init.body.result.serverInfo.name).toBe('jobdeputy');

    const list = await mcp(alice.accessToken, 'tools/list');
    const names: string[] = list.body.result.tools.map((t: { name: string }) => t.name);
    // get_ai_key_link only where the stack has a web app (the shared stacks; checked below).
    // The tools' own map of permissions, so a tool added there is expected here; the unit test
    // (apps/api/test/mcp.test.ts) spells the list out.
    expect(names.filter((n) => n !== 'get_ai_key_link').sort()).toEqual(
      Object.keys(MCP_TOOL_ACTIONS)
        .filter((n) => n !== 'get_ai_key_link')
        .sort(),
    );

    const call = async (name: string) => {
      const res = await mcp(alice.accessToken, 'tools/call', { name, arguments: {} });
      expect(res.status, name).toBe(200);
      expect(res.body.result.isError, `${name}: ${res.body.result.content?.[0]?.text}`).toBeFalsy();
      return JSON.parse(res.body.result.content[0].text);
    };
    // #608: the switches and the published files are read with the server's own rights. A test
    // stack's catalog is off (or launched nowhere for `ZZ`), so it answers with no jobs.
    const catalog = await mcp(alice.accessToken, 'tools/call', {
      name: 'search_jobs',
      arguments: { country: 'ZZ' },
    });
    expect(catalog.body.result.isError, catalog.body.result.content?.[0]?.text).toBeFalsy();
    expect(JSON.parse(catalog.body.result.content[0].text)).toMatchObject({ jobs: [], total: 0 });
    // Another person's saved profile is theirs alone: Alice's, not saved yet, shows her sign-in
    // email (GET /me/profile's own).
    const saved = await callApi(api, 'PUT', 'me/profile', bob.accessToken, {
      version: 0,
      firstName: 'Bob',
      lastName: 'Other',
    });
    expect(saved.status).toBe(200);
    const own = await call('get_profile');
    expect(own).toMatchObject({ version: 0, email: alice.email });
    expect(own.firstName).toBeUndefined();
    expect(await call('list_matches')).toBeTypeOf('object');
    expect((await call('list_applications')).jobs).toEqual([]);
    // #634: no place saved yet, so no US employers' links.
    expect(await call('list_employer_links')).toEqual({ links: [] });
    // A saved profile: the item itself, read with the MCP server's own grants.
    const mine = await callApi(api, 'PUT', 'me/profile', alice.accessToken, {
      version: 0,
      firstName: 'Ada',
      lastName: 'Lovelace',
      location: { country: 'US' },
    });
    expect(mine.status).toBe(200);
    expect(await call('get_profile')).toMatchObject({ version: 1, firstName: 'Ada' });
    // #273 save_skills: an update of the profile's skills alone, on the deployed grants (an
    // update with its audit entry and the grant's guard), a second time changing nothing.
    const addSkills = async () =>
      (
        await mcp(alice.accessToken, 'tools/call', {
          name: 'save_skills',
          arguments: { skills: ['Go', 'Rust'] },
        })
      ).body.result;
    const added = await addSkills();
    expect(added.isError, added.content?.[0]?.text).toBeFalsy();
    expect(JSON.parse(added.content[0].text)).toMatchObject({ added: ['Go', 'Rust'] });
    const again = await addSkills();
    expect(JSON.parse(again.content[0].text)).toMatchObject({
      added: [],
      alreadyThere: ['Go', 'Rust'],
    });
    expect(await call('get_profile')).toMatchObject({
      version: 3,
      firstName: 'Ada',
      lastName: 'Lovelace',
      skills: ['Go', 'Rust'],
    });
    // #615: what she is looking for, on the deployed grants: a put of the settings, a put and a
    // delete of a role (its count, audit entry and guard with each), read back; hers alone.
    const save = async (name: string, args: object) => {
      const { result } = (await mcp(alice.accessToken, 'tools/call', { name, arguments: args }))
        .body;
      expect(result.isError, `${name}: ${result.content?.[0]?.text}`).toBeFalsy();
      return JSON.parse(result.content[0].text);
    };
    await save('save_search_settings', {
      minSalary: { amount: 150_000, currency: 'USD', period: 'year' },
    });
    // #1036: with the leave-out settings, whose attributes the server's own put may carry.
    const leaveOut = {
      excludeCompanies: ['Example Corp'],
      postedWithin: 'week',
      payStatedOnly: true,
    };
    await save('save_search_settings', { sponsorsOnly: true, ...leaveOut });
    const { added: newRoles } = await save('save_target_roles', {
      add: [{ title: 'Software Engineer', seniority: ['senior'] }, { title: 'Data Engineer' }],
    });
    await save('save_target_roles', {
      update: [{ roleId: newRoles[0].roleId, altTitles: ['SDE'] }],
      remove: [newRoles[1].roleId],
    });
    expect(await call('get_search_settings')).toMatchObject({
      search: { minSalary: { amount: 150_000 }, sponsorsOnly: true, ...leaveOut },
      roles: [{ title: 'Software Engineer', altTitles: ['SDE'], seniority: ['senior'] }],
    });
    expect((await callApi(api, 'GET', 'me/roles', bob.accessToken)).body.roles).toEqual([]);
    // #548: the web app's first jobs, now that she has a role and a country: her saved answers and
    // the catalog's switches, read with that function's own rights (one missing is a 500). A
    // personal or PR stack's catalog is off, so there are none; the shared dev stack's is on,
    // with real open jobs that change by the hour (none is possible too).
    const first = await callApi(api, 'GET', 'me/first-jobs', alice.accessToken);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    if (stackName() === 'jobdeputy-dev-iad') {
      expect(first.body).toMatchObject({ jobs: expect.any(Array) });
      // #1025: how many her saved search finds, counted on the published files. The counts are
      // left out while the catalog gives nothing out (cost-paused, say), so they are asked for
      // only when it plainly answered: a job listed means it counted too.
      if (first.body.jobs.length > 0) expect(first.body.counts).toBeDefined();
      if (first.body.counts !== undefined) {
        expect(first.body.counts).toMatchObject({
          matching: { total: expect.any(Number) },
          addable: { total: expect.any(Number) },
          countries: ['US'],
        });
        expect(first.body.counts.matching.total).toBeGreaterThanOrEqual(
          first.body.counts.addable.total,
        );
      }
      for (const job of first.body.jobs) {
        expect(job).toMatchObject({
          title: expect.any(String),
          companyName: expect.any(String),
          jobUrl: expect.stringMatching(/^https:\/\//),
        });
      }
    } else {
      expect(first.body).toEqual({ jobs: [] });
    }
    // #875: the web app's typed words, counted in `usage` with the same function's own rights.
    const open = await callApi(api, 'GET', 'me/open-jobs?query=engineer', alice.accessToken);
    expect(open.status, JSON.stringify(open.body)).toBe(200);
    expect(open.body).toMatchObject({ jobs: expect.any(Array), total: expect.any(Number) });
    // #619: a search that names only a country uses them, and says so.
    expect(await save('search_jobs', { country: 'ZZ' })).toMatchObject({
      savedFilters: {
        roles: [{ title: 'Software Engineer', altTitles: ['SDE'], levels: ['senior'] }],
        minPay: { amount: 150_000 },
        sponsorsOnly: true,
        ...leaveOut,
      },
      jobs: [],
    });
    // #273 save_answers: answers to Alice's own questions, on the deployed grants. Her first
    // creates the item (an update on condition there is none), the day counted, the guard
    // checked; the same question again keeps the saved answer. Only she sees them.
    const draft = async (answerText: string) =>
      (
        await mcp(alice.accessToken, 'tools/call', {
          name: 'save_answers',
          arguments: { answers: [{ question: 'Why this team?', answer: answerText }] },
        })
      ).body.result;
    const drafted = await draft('The API work.');
    expect(drafted.isError, drafted.content?.[0]?.text).toBeFalsy();
    expect(JSON.parse(drafted.content[0].text)).toMatchObject({ saved: ['Why this team?'] });
    const redrafted = await draft('Something else.');
    expect(JSON.parse(redrafted.content[0].text)).toMatchObject({
      saved: [],
      skipped: ['Why this team?'],
    });
    const questions = await callApi(api, 'GET', 'me/questions', alice.accessToken);
    expect(questions.body).toMatchObject({
      version: 1,
      entries: [{ question: 'Why this team?', answer: 'The API work.' }],
    });
    expect((await callApi(api, 'GET', 'me/questions', bob.accessToken)).body.entries).toEqual([]);
    expect((await call('list_resumes')).documents).toEqual([]);
    // #273 get_tailoring_packet: its reads (résumés, the company's shown jobs, the jobs limit,
    // the profile) on the deployed grants. Alice has no résumé, so the tailoring route's own
    // 422 no_resume, as the tool's error (a missing right would be a 500).
    const tailorPacket = await mcp(alice.accessToken, 'tools/call', {
      name: 'get_tailoring_packet',
      arguments: { companyKey: 'site:example.com' },
    });
    expect(tailorPacket.status).toBe(200);
    expect(tailorPacket.body.result.isError).toBe(true);
    expect(JSON.parse(tailorPacket.body.result.content[0].text)).toMatchObject({
      status: 422,
      code: 'no_resume',
    });
    // #122: where Alice stands, from the same reads (a new account: nothing yet, next steps).
    const view = await call('get_overview');
    expect(view).toMatchObject({
      plan: 'Free',
      resumes: { count: 0, defaultReady: false },
      matches: { count: 0 },
      applications: { count: 0 },
      searches: { running: 0 },
    });
    expect(view.nextSteps.length).toBeGreaterThan(0);
    // The key page's tool is offered exactly where the overview links to that page, and always
    // on the shared dev stack, which has the web app (personal and PR stacks have none).
    expect(names.includes('get_ai_key_link')).toBe(view.links?.ai !== undefined);
    if (stackName() === 'jobdeputy-dev-iad') expect(names).toContain('get_ai_key_link');
  });

  // #122 write tools: the stage change's own transaction, on the deployed grants (the job, its
  // audit entry, the APPLIED# usage item), for the caller's own job only.
  it('moves the caller’s own job through its stages, and never another person’s', async () => {
    const userId = (token: string): string =>
      JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString()).sub;
    const jobId = 'c'.repeat(32);
    const now = new Date().toISOString();
    const db = DynamoDBDocumentClient.from(new DynamoDBClient({ region }));
    const seededJob = {
      userId: userId(alice.accessToken),
      jobId,
      type: 'job',
      dedupeKey: 'url:https://example.com/mcp-role',
      title: 'MCP Role',
      jobUrl: 'https://example.com/mcp-role',
      companyKey: 'site:example.com',
      companyName: 'Example Test Co',
      locations: [],
      contentHash: 'seeded',
      extraction: { method: 'schema_org', version: 1 },
      firstCrawlId: 'c',
      lastCrawlId: 'c',
      firstSeenAt: now,
      lastSeenAt: now,
      status: 'new',
      starred: false,
      createdAt: now,
      updatedAt: now,
      schemaVersion: 1,
    };
    await db.send(new PutCommand({ TableName: `${stackName()}-jobs`, Item: seededJob }));
    const move = async (token: string, stage: string, from: string) =>
      (
        await mcp(token, 'tools/call', {
          name: 'set_application_stage',
          arguments: { jobId, stage, from },
        })
      ).body.result;

    // #273 application_packet: what applying needs, on the deployed grants (the PACKET# record,
    // the grant's day count, the audit entry, the guard), for the caller's own new job only.
    const packet = async (token: string) =>
      (await mcp(token, 'tools/call', { name: 'application_packet', arguments: { jobId } })).body
        .result;
    const issued = await packet(alice.accessToken);
    expect(issued.isError, issued.content?.[0]?.text).toBeFalsy();
    const contents = JSON.parse(issued.content[0].text);
    expect(contents).toMatchObject({
      job: { jobId, title: 'MCP Role', company: 'Example Test Co' },
      questions: expect.any(Array),
    });
    expect(contents.packetId).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(contents.instructions).toContain('record_application');
    // The record, the day's count and the audit entry are one transaction (the guard last): its
    // `agent.packet` entry, in the person's own history, says it went through. CI's test role
    // may not read tables (only seed jobs and sources), so the items' shapes are the unit
    // tests' (agent-packets.test.ts).
    const grants = await callApi(api, 'GET', 'me/grants', alice.accessToken);
    const grantId = (grants.body.grants as { platform: string; grantId: string }[]).find(
      (g) => g.platform === 'test',
    )?.grantId;
    const history = await callApi(api, 'GET', 'me/audit?limit=50', alice.accessToken);
    expect(
      (history.body.entries as { name: string; detail?: Record<string, unknown> }[]).find(
        (e) => e.name === 'agent.packet',
      )?.detail,
    ).toMatchObject({
      client: 'mcp',
      platform: 'test',
      grantId,
      jobId,
      packetId: contents.packetId,
    });
    // Bob's packet for Alice's job: not found among his.
    const refused = await packet(bob.accessToken);
    expect(refused.isError).toBe(true);
    expect(JSON.parse(refused.content[0].text)).toMatchObject({ status: 404 });

    // #273 record_application: the person said they submitted it. Bob can't record Alice's
    // packet (not his); Alice records with it, and the job keeps the packet's evidence.
    const recordWith = async (token: string) =>
      (
        await mcp(token, 'tools/call', {
          name: 'record_application',
          arguments: { jobId, packetId: contents.packetId },
        })
      ).body.result;
    const bobs = await recordWith(bob.accessToken);
    expect(bobs.isError).toBe(true);
    // Not his job (the stage is read first, as his own): 404, nothing changed.
    expect(JSON.parse(bobs.content[0].text)).toMatchObject({ status: 404 });
    const applied = await recordWith(alice.accessToken);
    expect(applied.isError, applied.content?.[0]?.text).toBeFalsy();
    expect(JSON.parse(applied.content[0].text)).toMatchObject({ jobId, status: 'applied' });
    // The stage change's audit entry names the packet (its evidence is written on the job in
    // the same transaction; CI's test role may not read tables, so its shape is the unit tests').
    const changes = (await callApi(api, 'GET', 'me/audit?limit=50', alice.accessToken)).body
      .entries as { name: string; detail?: Record<string, unknown> }[];
    expect(
      changes.find((e) => e.name === 'job.stage_changed' && e.detail?.packetId)?.detail,
    ).toMatchObject({
      stage: 'applied',
      client: 'mcp',
      platform: 'test',
      grantId,
      packetId: contents.packetId,
      confirmedBy: 'person',
    });
    expect((await callApi(api, 'GET', `me/jobs/${jobId}`, alice.accessToken)).body.status).toBe(
      'applied',
    );
    // The app never shows it.
    expect(
      (await callApi(api, 'GET', `me/jobs/${jobId}`, alice.accessToken)).body,
    ).not.toHaveProperty('appliedPacket');
    // The same record again: nothing changed, not an error.
    const again_ = await recordWith(alice.accessToken);
    expect(again_.isError, again_.content?.[0]?.text).toBeFalsy();
    expect(JSON.parse(again_.content[0].text)).toMatchObject({ status: 'applied' });
    // Applied now: no packet for it.
    expect(JSON.parse((await packet(alice.accessToken)).content[0].text)).toMatchObject({
      status: 409,
      code: 'not-new',
    });
    const interviewing = await move(alice.accessToken, 'interviewing', 'applied');
    expect(JSON.parse(interviewing.content[0].text)).toMatchObject({ status: 'interviewing' });
    // The same change again (a retry): it's where it was asked to be, so not an error.
    const again = await move(alice.accessToken, 'interviewing', 'applied');
    expect(again.isError, again.content?.[0]?.text).toBeFalsy();
    // As the app shows it.
    const job = await callApi(api, 'GET', `me/jobs/${jobId}`, alice.accessToken);
    expect(job.body.status).toBe('interviewing');
    // set_application_stage still records an apply itself (new → applied), on a second job.
    const otherJob = 'd'.repeat(32);
    await db.send(
      new PutCommand({
        TableName: `${stackName()}-jobs`,
        Item: {
          ...seededJob,
          jobId: otherJob,
          dedupeKey: 'url:https://example.com/mcp-role-2',
          jobUrl: 'https://example.com/mcp-role-2',
          status: 'new',
        },
      }),
    );
    const direct = (
      await mcp(alice.accessToken, 'tools/call', {
        name: 'set_application_stage',
        arguments: { jobId: otherJob, stage: 'applied', from: 'new' },
      })
    ).body.result;
    expect(direct.isError, direct.content?.[0]?.text).toBeFalsy();
    expect(JSON.parse(direct.content[0].text)).toMatchObject({
      jobId: otherJob,
      status: 'applied',
    });
    // #157 get_interview_packet, on the deployed grants (dev has it on): a job Alice is
    // interviewing for is found though its posting closed, and the refusal is only that she has
    // no résumé (tailoring.test.ts reads a whole packet). To Bob it is not found.
    const interviewJob = 'e'.repeat(32);
    await db.send(
      new PutCommand({
        TableName: `${stackName()}-jobs`,
        Item: {
          ...seededJob,
          jobId: interviewJob,
          dedupeKey: 'url:https://example.com/mcp-role-3',
          jobUrl: 'https://example.com/mcp-role-3',
          description: 'We need someone who writes TypeScript.',
          status: 'interviewing',
          appliedAt: now,
          stageAt: now,
          closedAt: now,
        },
      }),
    );
    for (const [token, refusal] of [
      [alice.accessToken, { status: 422, code: 'no_resume' }],
      [bob.accessToken, { status: 404 }],
    ] as const) {
      const practice = (
        await mcp(token, 'tools/call', {
          name: 'get_interview_packet',
          arguments: { jobId: interviewJob },
        })
      ).body.result;
      expect(practice.isError).toBe(true);
      expect(JSON.parse(practice.content[0].text)).toMatchObject(refusal);
    }
    // #273 save_ratings: the assistant's own rating, on the deployed grants (the job's
    // `agentRating`, the grant's day count, the audit entry, the guard), shown with the job.
    const rate = async (token: string) =>
      (
        await mcp(token, 'tools/call', {
          name: 'save_ratings',
          arguments: { ratings: [{ jobId, score: 77, reasons: ['Fits the role'] }] },
        })
      ).body.result;
    const rated = await rate(alice.accessToken);
    expect(rated.isError, rated.content?.[0]?.text).toBeFalsy();
    expect(JSON.parse(rated.content[0].text)).toEqual({ saved: [jobId], notFound: [] });
    expect(
      (await callApi(api, 'GET', `me/jobs/${jobId}`, alice.accessToken)).body.agentRating,
    ).toMatchObject({ score: 77, reasons: ['Fits the role'], platform: 'test' });
    // Bob's rating can't land on Alice's job: not found among his.
    expect(JSON.parse((await rate(bob.accessToken)).content[0].text)).toEqual({
      saved: [],
      notFound: [jobId],
    });
    // Bob can't reach Alice's job: his own data only.
    const theirs = await move(bob.accessToken, 'rejected', 'interviewing');
    expect(theirs.isError).toBe(true);
    expect((await callApi(api, 'GET', `me/jobs/${jobId}`, alice.accessToken)).body.status).toBe(
      'interviewing',
    );
  });

  it('starts a search with no AI, whatever the person’s setting (find_jobs, #240)', async () => {
    // Bob's own key (the dev-only stub provider: no call leaves AWS), and his default.
    const saved = await callApi(api, 'PUT', 'me/ai-keys/stub', bob.accessToken, {
      apiKey: `stub-integration-${'z'.repeat(8)}-valid`,
      modelId: 'stub-model',
      consent: true,
    });
    expect(saved.status).toBe(202);
    await waitFor(
      async () => {
        const res = await callApi(api, 'GET', 'me/ai-keys', bob.accessToken);
        const key = res.body.keys?.find((k: { provider: string }) => k.provider === 'stub');
        return key?.status === 'valid' ? key : undefined;
      },
      { timeoutMs: 90_000, intervalMs: 2_000 },
    );
    const settings = await callApi(api, 'PUT', 'me/ai-settings', bob.accessToken, {
      defaultSource: 'stub',
      version: 0,
    });
    expect(settings.status).toBe(200);

    const find = async (token: string, args: Record<string, string>) =>
      (await mcp(token, 'tools/call', { name: 'find_jobs', arguments: args })).body.result;
    const ended = (crawlId: string) =>
      waitFor(
        async () => {
          const c = await callApi(api, 'GET', `me/crawls/${crawlId}`, bob.accessToken);
          return ['succeeded', 'failed'].includes(c.body.status) ? c.body : undefined;
        },
        { timeoutMs: 120_000 },
      );
    // #240 (0027): an assistant's search never uses AI, his own key or the platform's, even
    // when it names one and his default is his key: keyword matching only (aiSource none), so
    // nothing is charged to him or to JobDeputy.
    const named = await find(bob.accessToken, {
      url: new URL('test-site/jobs?page=51', testSite).href,
      aiSource: 'stub',
    });
    expect(named.isError, named.content?.[0]?.text).toBeFalsy();
    const crawl = JSON.parse(named.content[0].text);
    expect(crawl).toMatchObject({ status: 'queued', aiSource: 'none' });
    const done = await ended(crawl.crawlId);
    // No AI run after it.
    expect(done.relevance).toBeUndefined();
    // Its progress, read from the assistant (get_search): as the app shows it.
    const progress = (
      await mcp(bob.accessToken, 'tools/call', {
        name: 'get_search',
        arguments: { crawlId: crawl.crawlId },
      })
    ).body.result;
    expect(progress.isError, progress.content?.[0]?.text).toBeFalsy();
    expect(['succeeded', 'failed']).toContain(JSON.parse(progress.content[0].text).status);
    // The audit names the assistant as the client.
    const audit = await callApi(api, 'GET', 'me/audit?limit=50', bob.accessToken);
    expect(
      audit.body.entries.find(
        (e: { name: string; entity: { id: string } }) =>
          e.name === 'crawl.requested' && e.entity.id === crawl.crawlId,
      )?.detail,
    ).toMatchObject({ client: 'mcp' });
    // Alice has no key: no AI either way, so her search starts all the same.
    const hers = await find(alice.accessToken, {
      url: new URL('test-site/jobs?page=52', testSite).href,
    });
    expect(hers.isError, hers.content?.[0]?.text).toBeFalsy();
    const third = JSON.parse(hers.content[0].text);
    expect(third).toMatchObject({ aiSource: 'none' });
    // Ended before the next file resets the accounts, so no work runs after.
    await waitFor(
      async () => {
        const c = await callApi(api, 'GET', `me/crawls/${third.crawlId}`, alice.accessToken);
        return ['succeeded', 'failed'].includes(c.body.status) ? c.body : undefined;
      },
      { timeoutMs: 120_000 },
    );
    // #386: a job his assistant hands over (made-up text) is a search of one job, with no
    // AI either, though his default is his key; it is saved to his Matches.
    const brought = (
      await mcp(bob.accessToken, 'tools/call', {
        name: 'bring_job',
        arguments: {
          title: 'Integration Parcel Sorter Engineer',
          companyName: 'Example Parcel Works',
          description:
            'Build the software that sorts parcels in an example warehouse. TypeScript and queues.',
        },
      })
    ).body.result;
    expect(brought.isError, brought.content?.[0]?.text).toBeFalsy();
    const bring = JSON.parse(brought.content[0].text);
    const broughtDone = await ended(bring.crawlId);
    expect(broughtDone).toMatchObject({ status: 'succeeded', aiSource: 'none' });
    expect(broughtDone.relevance).toBeUndefined();
    const job = await callApi(api, 'GET', `me/jobs/${bring.paste.jobId}`, bob.accessToken);
    expect(job.status).toBe(200);
    expect(job.body.title).toBe('Integration Parcel Sorter Engineer');
  }, 480_000);
});
