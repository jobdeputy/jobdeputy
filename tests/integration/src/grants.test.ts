import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';
import { beforeAll, describe, expect, it } from 'vitest';
import type { FixedAccount } from './fixed-accounts.js';
import { account } from './fixed-setup.js';
import { oneAtATime } from './one-at-a-time.js';
import { callApi, callMcp, region, stackName, stackOutputs, waitFor } from './stack.js';

/**
 * #238 (decision 0027), deployed: an assistant acts for a person only with their yes. The tests'
 * client is the `test` assistant on dev stacks, which enforce grants (AGENT_GRANTS=enforce).
 * Refused without one (with a link to the consent page for this account), allowed at once once
 * granted, a scope taken away stops reads within a minute (the allow cache), and a revoke stops
 * writes at once (their guard) and reads within a minute.
 *
 * `spare` only: the MCP server caches allows per warm container for up to 60 seconds, so an
 * account another file's tools ran as (main, other) could still pass for a moment after its reset.
 */
// #622: POST /mcp has one limit for the whole stack, and grants.test.ts fills it on purpose.
oneAtATime('mcp-route');

let api: string;
let carol: FixedAccount;
let other: FixedAccount;
/** When the test above last saw its first grant allowed: another warm container may keep that
 * allow cached for up to 60 seconds (by design: reads stop within a minute of a revoke). */
let lastOldGrantAllow = 0;

beforeAll(async () => {
  const outputs = await stackOutputs();
  api = outputs.ApiUrl ?? '';
  carol = account('spare');
  other = account('main');
});

type ToolResult = {
  isError?: boolean;
  content: { text: string }[];
  structuredContent?: {
    error?: { code: string; missingScopes?: string[]; consentUrl?: string };
  };
};
const tool = async (name: string, args: Record<string, unknown> = {}): Promise<ToolResult> => {
  // The per-minute refusal is checked below: never waited out here.
  const res = await callMcp(
    api,
    carol.accessToken,
    'tools/call',
    { name, arguments: args },
    { retryRateLimited: false },
  );
  expect(res.status, `${name}: ${JSON.stringify(res.body)}`).toBe(200);
  // A JSON-RPC error (bad arguments, an unknown tool) has no result: say so, not a TypeError.
  expect(res.body?.result, `${name}: ${JSON.stringify(res.body?.error ?? res.body)}`).toBeDefined();
  return res.body.result;
};
/** Why a tool answered as it did: its refusal's code, or its text. */
const why = (r: ToolResult) => JSON.stringify(r.structuredContent?.error ?? r.content?.[0]?.text);
/** Allowed: on failure, the refusal says why (consent_required, grant_check_unavailable, ...). */
const allowed = async (name: string, args: Record<string, unknown> = {}) => {
  const r = await tool(name, args);
  expect(r.isError, `${name}: ${why(r)}`).toBeFalsy();
  return r;
};
const grants = async (who: FixedAccount = carol) =>
  (await callApi(api, 'GET', 'me/grants', who.accessToken)).body as {
    account: string;
    grants: { platform: string; grantId: string; version: number; status: string }[];
  };
/** Until a read is refused: the allow cache keeps a revoked read going for up to 60 seconds. */
const refusedWithin61s = async (name: string) => {
  let last: ToolResult | undefined;
  try {
    return await waitFor(
      async () => {
        last = await tool(name);
        return last.isError ? last : undefined;
      },
      // Every 5 seconds: at most 12 calls a minute, well under the grant's 20 (#241).
      { timeoutMs: 61_000 + 15_000, intervalMs: 5_000 },
    );
  } catch (error) {
    throw new Error(
      `${name} still allowed after 76 s (the allow cache lasts 60): ${last ? why(last) : 'no answer'}`,
      { cause: error },
    );
  }
};

describe('agent grants (#238, deployed, enforced)', () => {
  it('refuses an assistant without the person’s yes, with a link for this account only', async () => {
    const refused = await tool('get_profile');
    expect(refused.isError, `enforced? ${why(refused)}`).toBe(true);
    const error = refused.structuredContent?.error;
    expect(error).toMatchObject({ code: 'consent_required', missingScopes: ['profile:read'] });
    // The consent link (where the stack has a web app) names this account, by its hint: the
    // signed-in account's own, and not another's (the page blocks a mismatch).
    const mine = (await grants()).account;
    expect(mine).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect((await grants(other)).account).not.toBe(mine);
    if (error?.consentUrl) {
      const link = new URL(error.consentUrl);
      expect(link.pathname).toBe('/connect');
      expect(link.searchParams.get('platform')).toBe('test');
      expect(link.searchParams.get('acct')).toBe(mine);
    }
  });

  it('allows what was granted at once, and asks for what wasn’t', async () => {
    const granted = await callApi(api, 'POST', 'me/grants', carol.accessToken, {
      platform: 'test',
      scopes: ['profile:read', 'jobs:read'],
    });
    expect(granted.status, JSON.stringify(granted.body)).toBe(201);
    // At once: a deny is never cached, and a refused call reads the grant again, consistently.
    await allowed('get_profile');
    await allowed('list_matches');
    const notGranted = await tool('list_resumes');
    expect(notGranted.structuredContent?.error).toMatchObject({
      code: 'consent_required',
      missingScopes: ['documents:read'],
    });
    // A second yes while one is live: changed, not made again.
    const again = await callApi(api, 'POST', 'me/grants', carol.accessToken, {
      platform: 'test',
      scopes: ['jobs:read'],
    });
    expect(again.status, JSON.stringify(again.body)).toBe(409);
  });

  it('a scope taken away stops its reads within a minute; the rest keep working', async () => {
    const [live] = (await grants()).grants;
    expect(live).toBeDefined();
    const changed = await callApi(api, 'PATCH', 'me/grants/test', carol.accessToken, {
      scopes: ['jobs:read'],
      grantId: live?.grantId,
      version: live?.version,
    });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    const refused = await refusedWithin61s('get_profile');
    expect(refused.structuredContent?.error).toMatchObject({ code: 'consent_required' });
    await allowed('list_matches');
    // At an old version: refused, nothing changed.
    const stale = await callApi(api, 'PATCH', 'me/grants/test', carol.accessToken, {
      scopes: ['jobs:read', 'profile:read'],
      grantId: live?.grantId,
      version: live?.version,
    });
    expect(stale.status, JSON.stringify(stale.body)).toBe(409);
  }, 120_000);

  it('a revoke stops writes at once and reads within a minute; a reconnect is a new grant', async () => {
    const [live] = (await grants()).grants;
    expect(live, 'needs the grant the tests above made').toBeDefined();
    const widened = await callApi(api, 'PATCH', 'me/grants/test', carol.accessToken, {
      scopes: ['jobs:read', 'applications:write'],
      grantId: live?.grantId,
      version: live?.version,
    });
    expect(widened.status, JSON.stringify(widened.body)).toBe(200);
    const jobId = await seedJob(carol);
    const move = (stage: string, from: string) =>
      tool('set_application_stage', { jobId, stage, from });
    // Allowed (and now cached in the container that answered).
    const applied = await move('applied', 'new');
    expect(applied.isError, applied.content?.[0]?.text).toBeFalsy();

    lastOldGrantAllow = Date.now();
    const revoked = await callApi(api, 'DELETE', 'me/grants/test', carol.accessToken);
    expect(revoked.status, JSON.stringify(revoked.body)).toBe(204);
    // Writes at once: the write's guard names the grant's version, which the revoke bumped.
    const write = await move('interviewing', 'applied');
    expect(write.isError, why(write)).toBe(true);
    expect(write.structuredContent?.error?.code).toBe('consent_required');
    const job = await callApi(api, 'GET', `me/jobs/${jobId}`, carol.accessToken);
    expect(job.body.status).toBe('applied');
    // Reads within a minute.
    await refusedWithin61s('list_matches');
    // Its history stays (revoked); a new yes is a new grant, the old one's guard never passes.
    const after = await grants();
    expect(after.grants.map((g) => g.status)).toEqual(['revoked']);
    const reconnected = await callApi(api, 'POST', 'me/grants', carol.accessToken, {
      platform: 'test',
      scopes: ['jobs:read'],
    });
    expect(reconnected.status, JSON.stringify(reconnected.body)).toBe(201);
    expect(reconnected.body.grantId).not.toBe(after.grants[0]?.grantId);
    await allowed('list_matches');
    // Each change is in the person's audit log.
    const audit = await callApi(api, 'GET', 'me/audit?limit=50', carol.accessToken);
    expect(audit.status, JSON.stringify(audit.body)).toBe(200);
    const entries = audit.body.entries as { name: string; detail?: Record<string, unknown> }[];
    expect(entries.map((e) => e.name)).toEqual(
      expect.arrayContaining(['grant.created', 'grant.scopes_changed', 'grant.revoked']),
    );
    // #274: the profile was read many times above (the first grant), but each UTC day's summary
    // is one entry, naming the assistant and the kind, never what it read. (A run across
    // midnight has one a day: never two on the same day.)
    const profileReads = (
      entries as { name: string; at: string; detail?: Record<string, unknown> }[]
    ).filter((e) => e.name === 'agent.read' && e.detail?.kind === 'profile');
    expect(profileReads.length, JSON.stringify(entries.map((e) => e.name))).toBeGreaterThan(0);
    const days = profileReads.map((e) => e.at.slice(0, 10));
    expect(new Set(days).size).toBe(days.length);
    expect(new Set(profileReads.map((e) => e.detail?.grantId)).size).toBe(1);
    expect(profileReads[0]?.detail).toMatchObject({ client: 'mcp', platform: 'test' });
  }, 120_000);

  it('an agent that loops is held to 20 calls a minute, then told when to try again (#241)', async () => {
    // The grant made just above (jobs:read), counted afresh. A warm container that cached the
    // revoked grant's allow keeps answering as that grant for up to 60 seconds and counts the
    // call against it, whose minute already holds the test above's calls: the loop was then
    // refused after 16 or 18 (dev, 2026-12-06). So start once every such cache has expired, at
    // the top of a UTC minute, which this grant has used nothing of.
    const cachesGone = lastOldGrantAllow + 61_000;
    const freshMinute = Math.ceil(Math.max(cachesGone, Date.now()) / 60_000) * 60_000;
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, freshMinute - Date.now())));
    // 85 calls span at most two UTC minutes (the API's throttle paces them at 2 a second), so
    // at most 40 pass.
    let limited: ToolResult | undefined;
    let passed = 0;
    for (let i = 0; i < 85 && !limited; i += 1) {
      const res = await tool('list_matches');
      if (!res.isError) passed += 1;
      else limited = res;
    }
    expect(limited, `${passed} calls passed and none was limited`).toBeDefined();
    const error = limited?.structuredContent?.error as { code?: string; retryAfter?: number };
    expect(error?.code, why(limited as ToolResult)).toBe('rate_limited');
    expect(error?.retryAfter).toBeGreaterThanOrEqual(1);
    expect(error?.retryAfter).toBeLessThanOrEqual(60);
    // At least the minute's 20: nothing else counted against this grant in it.
    expect(passed).toBeGreaterThanOrEqual(20);
  }, 240_000);
});

/** A job of the person's own to move (written as the crawl would, as mcp.test.ts does). */
async function seedJob(who: FixedAccount): Promise<string> {
  const userId = JSON.parse(
    Buffer.from(who.accessToken.split('.')[1] ?? '', 'base64url').toString(),
  ).sub as string;
  const jobId = 'd'.repeat(32);
  const now = new Date().toISOString();
  const db = DynamoDBDocumentClient.from(new DynamoDBClient({ region }));
  await db.send(
    new PutCommand({
      TableName: `${stackName()}-jobs`,
      Item: {
        userId,
        jobId,
        type: 'job',
        dedupeKey: 'url:https://example.com/grants-role',
        title: 'Grants Role',
        jobUrl: 'https://example.com/grants-role',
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
      },
    }),
  );
  return jobId;
}
