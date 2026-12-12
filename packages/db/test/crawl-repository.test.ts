import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import {
  GetCommand,
  type QueryCommand,
  TransactWriteCommand,
  type UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import {
  ActiveCrawlError,
  AUDIT_TTL_SECONDS,
  AuditRepository,
  auditItem,
  CRAWL_TTL_SECONDS,
  CrawlRepository,
  CrawlSettingsRepository,
  crawlsToday,
  DailyLimitError,
  GrantGuardError,
  grantGuard,
  sourceIdFor,
  TooManyActiveCrawlsError,
  USAGE_DAY_TTL_SECONDS,
  VersionConflictError,
} from '../src/index.js';

const NOW = new Date('2026-09-28T12:00:00.000Z');
const USER = '0f8fad5b-d9cb-469f-a165-70867728950e';
const TABLES = { crawls: 'Crawls', sources: 'Sources', audit: 'Audit', usage: 'Usage' };
const named = (name: string, extra: Record<string, unknown> = {}) =>
  Object.assign(new Error(name), { name, ...extra });

function client(handler: (cmd: unknown) => unknown = () => ({})) {
  const send = vi.fn(async (cmd: unknown) => handler(cmd));
  return { c: { send } as unknown as DynamoDBDocumentClient, send };
}
/** The command sent in call `n` (fails the test if there was none). */
function sent<T>(send: { mock: { calls: unknown[][] } }, n: number): T {
  const call = send.mock.calls[n];
  if (!call) throw new Error(`No call ${n}`);
  return call[0] as T;
}
const repo = (c: DynamoDBDocumentClient) => new CrawlRepository(c, TABLES, () => NOW);
const audit = (name: string) => ({
  auditId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2E',
  name,
  entity: { type: 'crawl', id: 'C1' },
  actor: 'user' as const,
  summary: 'x',
});

describe('sourceIdFor', () => {
  it('is deterministic, 32 hex characters, and differs per URL', () => {
    const a = sourceIdFor('https://example.com/jobs');
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(sourceIdFor('https://example.com/jobs')).toBe(a);
    expect(sourceIdFor('https://example.com/jobs?page=2')).not.toBe(a);
  });
});

describe('auditItem', () => {
  it('adds the type, times, schema version, and a one-year expiry', () => {
    const item = auditItem({ ...audit('crawl.requested'), userId: USER }, NOW);
    expect(item).toMatchObject({
      type: 'audit',
      userId: USER,
      createdAt: NOW.toISOString(),
      schemaVersion: 1,
      ttl: NOW.getTime() / 1000 + AUDIT_TTL_SECONDS,
    });
  });
});

describe('CrawlRepository.request', () => {
  const input = {
    userId: USER,
    crawlId: 'C1',
    sourceId: 'S1',
    url: 'https://Example.com/jobs#x',
    normalizedUrl: 'https://example.com/jobs',
    audit: audit('crawl.requested'),
    dailyLimit: 20,
    maxActive: 3,
  };
  const cancelled = (...codes: string[]) =>
    named('TransactionCanceledException', {
      CancellationReasons: codes.map((Code) => ({ Code })),
    });

  it('saves the source, queues the crawl, and audits it in one transaction', async () => {
    const { c, send } = client();
    const crawl = await repo(c).request(input);
    expect(crawl).toMatchObject({
      status: 'queued',
      attempts: 0,
      url: 'https://example.com/jobs',
      sourceId: 'S1',
      ttl: NOW.getTime() / 1000 + CRAWL_TTL_SECONDS,
    });
    const tx = sent<TransactWriteCommand>(send, 0);
    expect(tx).toBeInstanceOf(TransactWriteCommand);
    const [source, put, entry] = tx.input.TransactItems ?? [];
    expect(source?.Update?.TableName).toBe('Sources');
    expect(source?.Update?.ConditionExpression).toBe('attribute_not_exists(activeCrawlId)');
    expect(source?.Update?.UpdateExpression).toContain('activeCrawlId = :crawlId');
    expect(put?.Put).toMatchObject({
      TableName: 'Crawls',
      Item: { crawlId: 'C1', status: 'queued' },
    });
    expect(entry?.Put).toMatchObject({
      TableName: 'Audit',
      Item: { name: 'crawl.requested', userId: USER },
    });
  });

  it('queues a brought job as a crawl of kind paste, its source `pasted` (#385)', async () => {
    const { c, send } = client();
    const paste = {
      jobId: 'a'.repeat(32),
      origin: 'pasted' as const,
      title: 'Engineer',
      companyName: 'Acme',
      description: 'Build the robots that sort parcels.',
    };
    const url = `paste:${paste.jobId}`;
    const crawl = await repo(c).request({ ...input, url, normalizedUrl: url, paste });
    expect(crawl).toMatchObject({ kind: 'paste', paste, url });
    const [source, put] = sent<TransactWriteCommand>(send, 0).input.TransactItems ?? [];
    expect(put?.Put?.Item).toMatchObject({ kind: 'paste', paste });
    expect(JSON.stringify(source?.Update)).toContain('pasted');
  });

  it('may replace a named stale crawl, and only that one', async () => {
    const { c, send } = client();
    await repo(c).request({ ...input, replacing: 'OLD' });
    const source = sent<TransactWriteCommand>(send, 0).input.TransactItems?.[0]?.Update;
    expect(source?.ConditionExpression).toBe(
      'attribute_not_exists(activeCrawlId) OR activeCrawlId = :replacing',
    );
    expect(source?.ExpressionAttributeValues?.[':replacing']).toBe('OLD');
  });

  it('counts the crawl for today (only below the limit) and this month, in the same transaction', async () => {
    const { c, send } = client();
    await repo(c).request(input);
    const [, , , day, month] = sent<TransactWriteCommand>(send, 0).input.TransactItems ?? [];
    expect(day?.Update).toMatchObject({
      TableName: 'Usage',
      Key: { userId: USER, sk: 'DAY#2026-09-28' },
      ConditionExpression: 'attribute_not_exists(crawls) OR crawls < :limit',
    });
    expect(day?.Update?.UpdateExpression).toContain('crawls = if_not_exists(crawls, :zero) + :one');
    expect(day?.Update?.ExpressionAttributeValues).toMatchObject({
      ':limit': 20,
      ':ttl': NOW.getTime() / 1000 + USAGE_DAY_TTL_SECONDS,
    });
    expect(month?.Update).toMatchObject({
      TableName: 'Usage',
      Key: { userId: USER, sk: 'MONTH#2026-09' },
    });
    expect(month?.Update?.ConditionExpression).toBeUndefined();
  });

  it('reports an active crawl on the same page', async () => {
    const { c } = client(() => {
      throw cancelled('ConditionalCheckFailed', 'None', 'None', 'None', 'None');
    });
    await expect(repo(c).request(input)).rejects.toBeInstanceOf(ActiveCrawlError);
  });

  it('holds an active slot in the same transaction, only while fewer than maxActive are held', async () => {
    const { c, send } = client();
    await repo(c).request(input);
    const active = sent<TransactWriteCommand>(send, 0).input.TransactItems?.[5]?.Update;
    expect(active).toMatchObject({
      TableName: 'Usage',
      Key: { userId: USER, sk: 'ACTIVE' },
      ConditionExpression: 'attribute_not_exists(crawlIds) OR size(crawlIds) < :maxActive',
    });
    expect(active?.UpdateExpression).toContain('ADD crawlIds :id');
    expect(active?.ExpressionAttributeValues?.[':id']).toEqual(new Set(['C1']));
    expect(active?.ExpressionAttributeValues?.[':maxActive']).toBe(3);
  });

  it('reports a full active set', async () => {
    const { c } = client(() => {
      throw cancelled('None', 'None', 'None', 'None', 'None', 'ConditionalCheckFailed');
    });
    await expect(repo(c).request(input)).rejects.toBeInstanceOf(TooManyActiveCrawlsError);
  });

  it('prefers the daily limit over a full active set (the day will not clear by waiting)', async () => {
    const { c } = client(() => {
      throw cancelled(
        'None',
        'None',
        'None',
        'ConditionalCheckFailed',
        'None',
        'ConditionalCheckFailed',
      );
    });
    await expect(repo(c).request(input)).rejects.toBeInstanceOf(DailyLimitError);
  });

  it('retries a conflict on the shared counters instead of failing (found on real AWS)', async () => {
    let calls = 0;
    const { c, send } = client(() => {
      calls += 1;
      if (calls === 1)
        throw cancelled(
          'None',
          'None',
          'None',
          'TransactionConflict',
          'TransactionConflict',
          'None',
        );
      return {};
    });
    await expect(repo(c).request(input)).resolves.toMatchObject({ status: 'queued' });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('reads and frees active slots', async () => {
    const { c, send } = client((cmd) =>
      cmd instanceof GetCommand ? { Item: { crawlIds: new Set(['A', 'B']) } } : {},
    );
    expect(await repo(c).getActiveCrawlIds(USER)).toEqual(['A', 'B']);
    await repo(c).releaseActive(USER, ['A']);
    await repo(c).releaseActive(USER, []);
    expect(send).toHaveBeenCalledTimes(2);
    expect(sent<UpdateCommand>(send, 1).input).toMatchObject({
      TableName: 'Usage',
      Key: { userId: USER, sk: 'ACTIVE' },
      UpdateExpression: 'DELETE crawlIds :ids SET updatedAt = :now',
      ExpressionAttributeValues: { ':ids': new Set(['A']) },
    });
    const { c: empty } = client(() => ({}));
    expect(await repo(empty).getActiveCrawlIds(USER)).toEqual([]);
  });

  it('reports the daily limit', async () => {
    const { c } = client(() => {
      throw cancelled('None', 'None', 'None', 'ConditionalCheckFailed', 'None');
    });
    await expect(repo(c).request(input)).rejects.toBeInstanceOf(DailyLimitError);
  });

  it('prefers the active crawl when both conditions fail (a duplicate is not counted)', async () => {
    const { c } = client(() => {
      throw cancelled('ConditionalCheckFailed', 'None', 'None', 'ConditionalCheckFailed', 'None');
    });
    await expect(repo(c).request(input)).rejects.toBeInstanceOf(ActiveCrawlError);
  });

  it('passes other failures through', async () => {
    const { c } = client(() => {
      throw cancelled('None', 'ConditionalCheckFailed', 'None', 'None', 'None');
    });
    await expect(repo(c).request(input)).rejects.toThrow('TransactionCanceledException');
  });

  it("reads today's count, 0 when nothing was counted", async () => {
    const { c, send } = client(() => ({ Item: { crawls: 7 } }));
    expect(await crawlsToday(c, 'Usage', USER, NOW)).toBe(7);
    expect(sent<GetCommand>(send, 0).input).toMatchObject({
      TableName: 'Usage',
      Key: { userId: USER, sk: 'DAY#2026-09-28' },
      ConsistentRead: true,
    });
    const { c: empty } = client(() => ({}));
    expect(await crawlsToday(empty, 'Usage', USER, NOW)).toBe(0);
  });
});

describe('CrawlRepository.request with a grant guard (#236)', () => {
  const guard = grantGuard('Grants', {
    userId: USER,
    platform: 'claude',
    grantId: 'G',
    version: 2,
  });
  const input = {
    userId: USER,
    crawlId: 'C1',
    sourceId: 'S1',
    url: 'https://example.com/jobs',
    normalizedUrl: 'https://example.com/jobs',
    audit: audit('crawl.requested'),
    dailyLimit: 20,
    maxActive: 3,
    grantGuard: guard,
  };

  it('puts the guard last, after every counter', async () => {
    const { c, send } = client();
    await repo(c).request(input);
    const items = sent<TransactWriteCommand>(send, 0).input.TransactItems ?? [];
    expect(items).toHaveLength(7);
    expect(items[6]).toBe(guard);
  });

  it('a revoked grant is GrantGuardError, not a busy page or a full day', async () => {
    const { c } = client(() => {
      throw named('TransactionCanceledException', {
        CancellationReasons: [
          'ConditionalCheckFailed',
          'None',
          'None',
          'ConditionalCheckFailed',
          'None',
          'None',
          'ConditionalCheckFailed',
        ].map((Code) => ({ Code })),
      });
    });
    await expect(repo(c).request(input)).rejects.toBeInstanceOf(GrantGuardError);
  });
});

describe('CrawlRepository.start', () => {
  it('claims a queued or retried crawl and counts the attempt', async () => {
    const { c, send } = client(() => ({
      Attributes: { crawlId: 'C1', status: 'running', attempts: 1 },
    }));
    const crawl = await repo(c).start(USER, 'C1');
    expect(crawl?.attempts).toBe(1);
    const cmd = sent<UpdateCommand>(send, 0);
    expect(cmd.input.ConditionExpression).toBe('#status IN (:queued, :running)');
    expect(cmd.input.UpdateExpression).toContain('attempts = attempts + :one');
    expect(cmd.input.UpdateExpression).toContain('startedAt = if_not_exists(startedAt, :now)');
  });

  it('returns undefined for a finished or missing crawl (a duplicate delivery)', async () => {
    const { c } = client(() => {
      throw named('ConditionalCheckFailedException');
    });
    expect(await repo(c).start(USER, 'C1')).toBeUndefined();
  });
});

describe('CrawlRepository.recordRetry', () => {
  it('notes the error only on a running crawl, trimmed', async () => {
    const { c, send } = client();
    await repo(c).recordRetry(USER, 'C1', { code: 'timeout', message: 'x'.repeat(1000) });
    const cmd = sent<UpdateCommand>(send, 0);
    expect(cmd.input.ConditionExpression).toBe('#status = :running');
    expect(cmd.input.ExpressionAttributeValues).toMatchObject({
      ':error': { code: 'timeout', message: 'x'.repeat(300) },
    });
  });

  it('ignores a crawl that has meanwhile finished', async () => {
    const { c } = client(() => {
      throw named('ConditionalCheckFailedException');
    });
    await expect(
      repo(c).recordRetry(USER, 'C1', { code: 'timeout', message: 'x' }),
    ).resolves.toBeUndefined();
  });
});

describe('CrawlRepository.finish', () => {
  const crawl = { userId: USER, crawlId: 'C1', sourceId: 'S1' };
  const result = {
    finalUrl: 'https://example.com/jobs',
    httpStatus: 200,
    contentType: 'text/html',
    bytes: 10,
    s3Key: 'k',
  };

  it('drops a brought job’s text when its run ends (#385): the job holds it then', async () => {
    const { c, send } = client();
    const paste = {
      jobId: 'J1',
      origin: 'pasted' as const,
      title: 'Engineer',
      companyName: 'Acme',
      description: 'Build the robots.',
    };
    await repo(c).finish(
      { ...crawl, paste },
      { status: 'failed', error: { code: 'blocked', message: 'x' } },
      audit('crawl.failed'),
    );
    const update = sent<TransactWriteCommand>(send, 0).input.TransactItems?.[0]?.Update;
    expect(update?.UpdateExpression).toMatch(/REMOVE lastError, #paste\.#pasteText$/);
    expect(update?.ExpressionAttributeNames).toMatchObject({
      '#paste': 'paste',
      '#pasteText': 'description',
    });
  });

  it('succeeds and audits in one transaction, then frees the source', async () => {
    const { c, send } = client();
    expect(
      await repo(c).finish(crawl, { status: 'succeeded', result }, audit('crawl.succeeded')),
    ).toBe(true);
    const tx = sent<TransactWriteCommand>(send, 0).input.TransactItems ?? [];
    expect(tx[0]?.Update?.ConditionExpression).toBe('#status IN (:queued, :running)');
    expect(tx[0]?.Update?.UpdateExpression).toContain('#result = :outcome');
    expect(tx[0]?.Update?.ExpressionAttributeNames).toEqual({
      '#status': 'status',
      '#result': 'result',
    });
    expect(tx[1]?.Put?.Item).toMatchObject({ name: 'crawl.succeeded' });
    // The crawl's active slot is freed in the same transaction.
    expect(tx[2]?.Update).toMatchObject({
      TableName: 'Usage',
      Key: { userId: USER, sk: 'ACTIVE' },
      ExpressionAttributeValues: { ':ids': new Set(['C1']) },
    });
    const source = sent<UpdateCommand>(send, 1);
    expect(source.input).toMatchObject({
      TableName: 'Sources',
      ConditionExpression: 'activeCrawlId = :crawlId',
      UpdateExpression: 'SET lastCrawledAt = :now, updatedAt = :now REMOVE activeCrawlId',
    });
  });

  it('records what the crawl read on the crawl, and the board on the source (T07b)', async () => {
    const { c, send } = client();
    const stats = { jobsFound: 3, jobsNew: 2, jobsUpdated: 1 };
    const extraction = {
      outcome: 'read' as const,
      method: 'ats_feed' as const,
      board: 'lever:acme',
      skipped: 0,
    };
    await repo(c).finish(
      crawl,
      {
        status: 'succeeded',
        result,
        stats,
        extraction,
        source: { kind: 'ats_board', ats: 'lever', lastFound: 3 },
      },
      audit('crawl.succeeded'),
    );
    const update = sent<TransactWriteCommand>(send, 0).input.TransactItems?.[0]?.Update;
    expect(update?.UpdateExpression).toContain('#stats = :stats, #extraction = :extraction');
    expect(update?.ExpressionAttributeNames).toMatchObject({
      '#stats': 'stats',
      '#extraction': 'extraction',
    });
    expect(update?.ExpressionAttributeValues).toMatchObject({
      ':stats': stats,
      ':extraction': extraction,
    });
    expect(sent<UpdateCommand>(send, 1).input).toMatchObject({
      UpdateExpression:
        'SET lastCrawledAt = :now, updatedAt = :now, #kind = :kind, #stats = :stats, ats = :ats REMOVE activeCrawlId',
      ExpressionAttributeNames: { '#kind': 'kind', '#stats': 'stats' },
      ExpressionAttributeValues: {
        ':kind': 'ats_board',
        ':ats': 'lever',
        ':stats': { lastFound: 3 },
      },
    });
  });

  it('remembers the jobs a page lists (T07c); an empty list is removed, not stored', async () => {
    const finishWith = async (listedJobIds?: string[]) => {
      const { c, send } = client();
      await repo(c).finish(
        crawl,
        {
          status: 'succeeded',
          result,
          source: {
            kind: 'unknown',
            lastFound: 0,
            ...(listedJobIds !== undefined ? { listedJobIds } : {}),
          },
        },
        audit('crawl.succeeded'),
      );
      return sent<UpdateCommand>(send, 1).input;
    };
    const some = await finishWith(['j1', 'j2']);
    expect(some.UpdateExpression).toContain('#listed = :listed');
    expect(some.ExpressionAttributeNames).toMatchObject({ '#listed': 'listedJobIds' });
    expect(some.ExpressionAttributeValues?.[':listed']).toEqual(new Set(['j1', 'j2']));
    const none = await finishWith([]);
    expect(none.UpdateExpression).toMatch(/REMOVE activeCrawlId, #listed$/);
    expect(none.ExpressionAttributeValues).not.toHaveProperty(':listed');
    const unknown = await finishWith(undefined);
    expect(unknown.UpdateExpression).not.toContain('#listed');
    expect(unknown.ExpressionAttributeNames).not.toHaveProperty('#listed');
  });

  it('ends a crawl the catalog answered with no result: it read no page (#374)', async () => {
    const { c, send } = client();
    await repo(c).finish(
      crawl,
      { status: 'succeeded', source: { kind: 'ats_board', lastFound: 1 } },
      audit('crawl.succeeded'),
    );
    const update = sent<TransactWriteCommand>(send, 0).input.TransactItems?.[0]?.Update;
    expect(update?.UpdateExpression).toMatch(/^SET #status = :status, finishedAt = :now/);
    expect(update?.ExpressionAttributeNames).toEqual({ '#status': 'status' });
    expect(update?.ExpressionAttributeValues).not.toHaveProperty(':outcome');
  });

  it('fails with a trimmed error', async () => {
    const { c, send } = client();
    await repo(c).finish(
      crawl,
      { status: 'failed', error: { code: 'blocked', message: 'y'.repeat(999) } },
      audit('crawl.failed'),
    );
    const update = sent<TransactWriteCommand>(send, 0).input.TransactItems?.[0]?.Update;
    expect(update?.UpdateExpression).toContain('#error = :outcome');
    expect(update?.ExpressionAttributeNames).toEqual({ '#status': 'status', '#error': 'error' });
    expect(update?.ExpressionAttributeValues).toMatchObject({
      ':outcome': { code: 'blocked', message: 'y'.repeat(300) },
    });
  });

  it('does nothing (no audit, no source change) for a crawl already finished', async () => {
    const { c, send } = client(() => {
      throw named('TransactionCanceledException', {
        CancellationReasons: [
          { Code: 'ConditionalCheckFailed' },
          { Code: 'None' },
          { Code: 'None' },
        ],
      });
    });
    expect(
      await repo(c).finish(crawl, { status: 'succeeded', result }, audit('crawl.succeeded')),
    ).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('leaves a source that has moved on to a newer crawl alone', async () => {
    let calls = 0;
    const { c } = client(() => {
      calls += 1;
      if (calls === 2) throw named('ConditionalCheckFailedException');
      return {};
    });
    expect(
      await repo(c).finish(crawl, { status: 'succeeded', result }, audit('crawl.succeeded')),
    ).toBe(true);
  });
});

describe('reads', () => {
  it('gets sources and crawls with consistent reads', async () => {
    const { c, send } = client(() => ({ Item: { crawlId: 'C1' } }));
    await repo(c).getCrawl(USER, 'C1');
    await repo(c).getSource(USER, 'S1');
    const [crawl, source] = send.mock.calls.map((call) => call[0] as GetCommand);
    expect(crawl?.input).toMatchObject({
      TableName: 'Crawls',
      Key: { userId: USER, crawlId: 'C1' },
      ConsistentRead: true,
    });
    expect(source?.input).toMatchObject({
      TableName: 'Sources',
      Key: { userId: USER, sourceId: 'S1' },
    });
  });

  it('lists crawls and audit entries newest first, one page at a time', async () => {
    const { c, send } = client(() => ({
      Items: [{ crawlId: 'C2' }],
      LastEvaluatedKey: { userId: USER, crawlId: 'C2' },
    }));
    const page = await repo(c).listCrawls(USER, 1, 'C3');
    expect(page).toEqual({ items: [{ crawlId: 'C2' }], next: 'C2' });
    const query = sent<QueryCommand>(send, 0);
    expect(query.input).toMatchObject({
      TableName: 'Crawls',
      ScanIndexForward: false,
      // #50: room for a list's company crawls, which are left out.
      Limit: 51,
      FilterExpression: 'attribute_not_exists(parentCrawlId)',
      ExclusiveStartKey: { userId: USER, crawlId: 'C3' },
    });

    const { c: c2, send: send2 } = client(() => ({ Items: [] }));
    expect(await new AuditRepository(c2, 'Audit').list(USER, 20)).toEqual({ items: [] });
    expect(sent<QueryCommand>(send2, 0).input.ExclusiveStartKey).toBeUndefined();
  });
});

describe('DynamoDB reserved words', () => {
  // Found on a real table: `result` is reserved, and a mocked client cannot tell. Every
  // expression the repository sends is checked for these words used without a placeholder.
  const RESERVED = [
    'result',
    'error',
    'status',
    'type',
    'url',
    'kind',
    'name',
    'source',
    'ttl',
    'stats',
    'extraction',
  ];

  it('are never used bare in any expression', async () => {
    const { c, send } = client(() => ({ Attributes: {} }));
    const r = repo(c);
    const crawl = { userId: USER, crawlId: 'C1', sourceId: 'S1' };
    await r.request({
      userId: USER,
      crawlId: 'C1',
      sourceId: 'S1',
      url: 'u',
      normalizedUrl: 'u',
      audit: audit('crawl.requested'),
      dailyLimit: 20,
      maxActive: 3,
      replacing: 'OLD',
    });
    await r.start(USER, 'C1');
    await r.recordRetry(USER, 'C1', { code: 'timeout', message: 'x' });
    const result = {
      finalUrl: 'u',
      httpStatus: 200,
      contentType: 'text/html',
      bytes: 1,
      s3Key: 'k',
    };
    await r.finish(crawl, { status: 'succeeded', result }, audit('crawl.succeeded'));
    await r.finish(
      crawl,
      {
        status: 'succeeded',
        result,
        stats: { jobsFound: 1, jobsNew: 1, jobsUpdated: 0 },
        extraction: { outcome: 'read', method: 'ats_feed', board: 'lever:acme', skipped: 0 },
        source: { kind: 'ats_board', ats: 'lever', lastFound: 1 },
      },
      audit('crawl.succeeded'),
    );
    await r.finish(
      crawl,
      { status: 'failed', error: { code: 'blocked', message: 'x' } },
      audit('crawl.failed'),
    );

    const expressions = send.mock.calls.flatMap(([cmd]) => {
      const input = (cmd as { input: Record<string, unknown> }).input;
      const updates = (input.TransactItems as { Update?: Record<string, unknown> }[] | undefined)
        ?.map((i) => i.Update)
        .filter((u) => u !== undefined) ?? [input];
      return updates.flatMap(
        (u) => [u.UpdateExpression, u.ConditionExpression].filter(Boolean) as string[],
      );
    });
    expect(expressions.length).toBeGreaterThan(8);
    for (const expression of expressions) {
      for (const word of RESERVED) {
        expect(expression, expression).not.toMatch(new RegExp(`(^|[^#:\\w])${word}\\b`));
      }
    }
  });
});

describe('CrawlSettingsRepository', () => {
  const change = { table: 'Audit', entry: audit('crawl_limit.changed') };

  it("saves the user's limit with its audit entry in one transaction", async () => {
    const { c, send } = client((cmd) => (cmd instanceof GetCommand ? {} : {}));
    const saved = await new CrawlSettingsRepository(c, 'Prefs', () => NOW).save(
      USER,
      { dailyLimit: 5 },
      0,
      change,
    );
    expect(saved).toMatchObject({
      sk: 'CRAWL_SETTINGS',
      type: 'crawl_settings',
      dailyLimit: 5,
      version: 1,
    });
    const [put, entry] = sent<TransactWriteCommand>(send, 1).input.TransactItems ?? [];
    expect(put?.Put).toMatchObject({
      TableName: 'Prefs',
      ConditionExpression: 'attribute_not_exists(userId)',
    });
    expect(entry?.Put).toMatchObject({ TableName: 'Audit', Item: { name: 'crawl_limit.changed' } });
  });

  it('goes back to the default with null, checking the version it read', async () => {
    const { c, send } = client((cmd) =>
      cmd instanceof GetCommand ? { Item: { version: 2, dailyLimit: 5, createdAt: 'then' } } : {},
    );
    const saved = await new CrawlSettingsRepository(c, 'Prefs', () => NOW).save(
      USER,
      {},
      2,
      change,
    );
    expect(saved).not.toHaveProperty('dailyLimit');
    expect(saved).toMatchObject({ version: 3, createdAt: 'then' });
    const put = sent<TransactWriteCommand>(send, 1).input.TransactItems?.[0]?.Put;
    expect(put).toMatchObject({
      ConditionExpression: 'version = :expected',
      ExpressionAttributeValues: { ':expected': 2 },
    });
  });

  it('refuses a stale version before writing, and a concurrent save at write time', async () => {
    const { c, send } = client(() => ({ Item: { version: 3 } }));
    await expect(
      new CrawlSettingsRepository(c, 'Prefs').save(USER, { dailyLimit: 5 }, 2, change),
    ).rejects.toBeInstanceOf(VersionConflictError);
    expect(send).toHaveBeenCalledTimes(1);

    const { c: racing } = client((cmd) => {
      if (cmd instanceof GetCommand) return {};
      throw named('TransactionCanceledException', {
        CancellationReasons: [{ Code: 'ConditionalCheckFailed' }, { Code: 'None' }],
      });
    });
    await expect(
      new CrawlSettingsRepository(racing, 'Prefs').save(USER, { dailyLimit: 5 }, 0, change),
    ).rejects.toBeInstanceOf(VersionConflictError);
  });
});

describe('list runs (#50)', () => {
  const cancelled = (...codes: string[]) =>
    named('TransactionCanceledException', {
      CancellationReasons: codes.map((Code) => ({ Code })),
    });
  const listInput = {
    userId: USER,
    crawlId: 'C1',
    sourceId: 'S1',
    url: 'https://github.com/SimplifyJobs/New-Grad-Positions/tree/dev',
    normalizedUrl: 'https://github.com/simplifyjobs/new-grad-positions',
    audit: audit('crawl.requested'),
    dailyLimit: 20,
    maxActive: 1,
    list: {
      source: { kind: 'github' as const, owner: 'SimplifyJobs', repo: 'New-Grad-Positions' },
      perDay: 2,
    },
  };

  it("queues a list run as a crawl that is also counted against the day's lists", async () => {
    const { c, send } = client();
    const crawl = await repo(c).request(listInput);
    expect(crawl).toMatchObject({
      kind: 'list',
      listSource: listInput.list.source,
      trigger: 'user',
    });
    const items = sent<TransactWriteCommand>(send, 0).input.TransactItems ?? [];
    expect(items[0]?.Update?.UpdateExpression).toContain('#kind = :kind');
    expect(items[0]?.Update?.ExpressionAttributeValues?.[':kind']).toBe('list');
    const day = items[3]?.Update;
    expect(day?.UpdateExpression).toContain('lists = if_not_exists(lists, :zero) + :one');
    expect(day?.ConditionExpression).toBe(
      '(attribute_not_exists(crawls) OR crawls < :limit) AND (attribute_not_exists(lists) OR lists < :lists)',
    );
    expect(day?.ExpressionAttributeValues?.[':lists']).toBe(2);
  });

  it("keeps a single crawl's day count and source kind as they were", async () => {
    const { c, send } = client();
    const { list: _list, ...single } = listInput;
    await repo(c).request(single);
    const items = sent<TransactWriteCommand>(send, 0).input.TransactItems ?? [];
    expect(items[0]?.Update?.UpdateExpression).toContain('#kind = if_not_exists(#kind, :kind)');
    expect(items[0]?.Update?.ExpressionAttributeValues?.[':kind']).toBe('unknown');
    expect(items[3]?.Update?.UpdateExpression).not.toContain('lists');
    expect(items[3]?.Update?.ConditionExpression).toBe(
      'attribute_not_exists(crawls) OR crawls < :limit',
    );
  });

  it("refuses every list run when the admin allows none, even before the day's first", async () => {
    const { c, send } = client();
    await expect(
      repo(c).request({ ...listInput, list: { ...listInput.list, perDay: 0 } }),
    ).rejects.toBeInstanceOf(DailyLimitError);
    expect(send).not.toHaveBeenCalled();
  });

  it('reports a full day of lists as the daily limit', async () => {
    const { c } = client(() => {
      throw cancelled('None', 'None', 'None', 'ConditionalCheckFailed', 'None', 'None');
    });
    await expect(repo(c).request(listInput)).rejects.toBeInstanceOf(DailyLimitError);
  });

  it("tells the list run that a company crawl ended, in the crawl's own transaction", async () => {
    const { c, send } = client();
    await repo(c).finish(
      { userId: USER, crawlId: 'C2', sourceId: 'S2', parentCrawlId: 'C1' },
      { status: 'failed', error: { code: 'blocked', message: 'x' } },
      audit('crawl.failed'),
    );
    const items = sent<TransactWriteCommand>(send, 0).input.TransactItems ?? [];
    const parent = items.find((i) => i.Update?.Key?.crawlId === 'C1')?.Update;
    expect(parent).toMatchObject({
      TableName: 'Crawls',
      UpdateExpression: 'DELETE runningIds :id ADD childrenEnded :one SET updatedAt = :now',
      ExpressionAttributeValues: { ':id': new Set(['C2']), ':one': 1 },
    });
    expect(parent?.ConditionExpression).toBeUndefined();
  });

  it("lists only top-level crawls, reading on past a list's company crawls to fill the page", async () => {
    const pages = [
      { Items: [], LastEvaluatedKey: { userId: USER, crawlId: 'C9' } },
      {
        Items: [{ crawlId: 'C5' }, { crawlId: 'C4' }],
        LastEvaluatedKey: { userId: USER, crawlId: 'C4' },
      },
    ];
    const { c, send } = client(() => pages.shift() ?? { Items: [] });
    expect(await repo(c).listCrawls(USER, 2)).toEqual({
      items: [{ crawlId: 'C5' }, { crawlId: 'C4' }],
      next: 'C4',
    });
    expect(sent<QueryCommand>(send, 1).input.ExclusiveStartKey).toEqual({
      userId: USER,
      crawlId: 'C9',
    });
    expect(sent<QueryCommand>(send, 1).input.Limit).toBe(52);
  });

  it('stops after five reads, with a cursor to go on from', async () => {
    const { c, send } = client(() => ({
      Items: [],
      LastEvaluatedKey: { userId: USER, crawlId: 'C1' },
    }));
    expect(await repo(c).listCrawls(USER, 20)).toEqual({ items: [], next: 'C1' });
    expect(send).toHaveBeenCalledTimes(5);
  });

  it('ends at the last page without a cursor', async () => {
    const { c } = client(() => ({ Items: [{ crawlId: 'C1' }] }));
    expect(await repo(c).listCrawls(USER, 20)).toEqual({ items: [{ crawlId: 'C1' }] });
  });
});
