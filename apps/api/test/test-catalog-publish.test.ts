import {
  groupChanges,
  manifestKey,
  publishGroups,
  repairSnapshots,
  shardKey,
} from '@jobdeputy/catalog';
import type { CatalogJob } from '@jobdeputy/db';
import { TEST_BOARD_PREFIX } from '@jobdeputy/shared';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import { route, type TestCatalogPlanDeps } from '../src/test-catalog-plan.js';
import { PUBLISH_CHECK_PLACE, publishCheck } from '../src/test-catalog-publish.js';

const NOW = new Date('2026-12-10T12:00:00.000Z');
const BOARD = `${TEST_BOARD_PREFIX}3f2b8c1e-0d4a-4b7e-9a51-6c2d8e9f0a1b`;

/** A table and a bucket in memory, with a publisher run by hand between the steps. */
function stack() {
  const table: CatalogJob[] = [];
  const objects = new Map<string, { text: string; version: string }>();
  let writes = 0;
  const store = {
    get: async (key: string) => objects.get(key),
    put: async (key: string, text: string, version: string | undefined) => {
      if (objects.get(key)?.version !== version) return false;
      writes += 1;
      objects.set(key, { text, version: `v${writes}` });
      return true;
    },
    write: async (key: string, text: string) => {
      writes += 1;
      objects.set(key, { text, version: `v${writes}` });
    },
    remove: async (key: string) => {
      objects.delete(key);
    },
    removeIf: async (key: string, version: string) =>
      objects.get(key)?.version === version && objects.delete(key),
    list: async (prefix: string) =>
      [...objects]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, { version }]) => ({ key, version, modifiedAt: NOW })),
  };
  /** The table as it is: each job's last write. */
  const current = () => [...new Map(table.map((job) => [job.jobId, job])).values()];
  /** What the repair function of a test stack does. */
  const reports: { rebuilt: string[]; failed: string[]; rebuiltJobs: number }[] = [];
  const repair = async () => {
    reports.push(
      await repairSnapshots({
        store,
        jobs: {
          scan: async function* () {
            yield current();
          },
          getJobs: async (keys) =>
            current().filter((job) => keys.some((k) => k.jobId === job.jobId)),
        },
        now: () => NOW,
        testBoards: true,
        from: 'zz/unclassified',
      }),
    );
  };
  const saveJob = vi.fn(async (job: CatalogJob) => {
    table.push(job);
    return 'written' as const;
  });
  let done = 0;
  /** What the publisher of a test stack does with the writes since its last run. */
  const publish = async () => {
    const groups = groupChanges(
      // As the stream gives a change: the job before it, and after.
      table.slice(done).map((job, i) => {
        const old = table.slice(0, done + i).findLast((j) => j.jobId === job.jobId);
        return { ...(old ? { old } : {}), new: job };
      }),
      { testBoards: true },
    );
    done = table.length;
    if (groups.length > 0) await publishGroups(store, 'zz', 'unclassified', groups, NOW);
  };
  return {
    deps: { jobs: { saveJob }, store, repair, now: () => NOW },
    table,
    objects,
    publish,
    reports,
  };
}

describe('the publish check of POST /test/catalog-plan (#382)', () => {
  it('writes two jobs of a board of its own, in the country no country has', async () => {
    const s = stack();
    const put = await publishCheck({ step: 'put' }, s.deps);
    expect(put.boardKey).toMatch(new RegExp(`^${TEST_BOARD_PREFIX}[0-9a-f-]{36}$`));
    expect(put.written).toEqual(['written', 'written']);
    expect(s.table.map((j) => [j.boardKey, j.countries, j.field, j.family, j.rev])).toEqual([
      [put.boardKey, ['ZZ'], 'unclassified', undefined, 1],
      [put.boardKey, ['ZZ'], 'unclassified', undefined, 1],
    ]);
    expect(new Set(s.table.map((j) => j.jobId)).size).toBe(2);
    expect(new Set(s.table.map((j) => j.dupKey)).size).toBe(2);
  });

  it('reads nothing before the publisher ran, then what a reader of the files sees', async () => {
    const s = stack();
    const { boardKey } = (await publishCheck({ step: 'put' }, s.deps)) as { boardKey: string };
    expect(await publishCheck({ step: 'read', boardKey }, s.deps)).toEqual({
      boardKey,
      seq: null,
      published: [],
      archivedThrough: null,
    });
    await s.publish();
    expect(s.objects.has(manifestKey('zz', 'unclassified'))).toBe(true);
    expect(s.objects.has(shardKey(PUBLISH_CHECK_PLACE, '1-0'))).toBe(true);
    expect(await publishCheck({ step: 'read', boardKey }, s.deps)).toEqual({
      boardKey,
      seq: 1,
      published: [
        { externalId: '1', rev: 1 },
        { externalId: '2', rev: 1 },
      ],
      archivedThrough: null,
    });
    // Another run's board, in the same file, is not this one's.
    expect(await publishCheck({ step: 'read', boardKey: BOARD }, s.deps)).toMatchObject({
      published: [],
    });
  });

  it('closes the first job, then the second, each with a time to live of an hour', async () => {
    const s = stack();
    const { boardKey } = (await publishCheck({ step: 'put' }, s.deps)) as { boardKey: string };
    await s.publish();
    await publishCheck({ step: 'close', boardKey }, s.deps);
    expect(s.table.at(-1)).toMatchObject({
      externalId: '1',
      rev: 2,
      closedAt: NOW.toISOString(),
      ttl: NOW.getTime() / 1000 + 3600,
    });
    await s.publish();
    expect(await publishCheck({ step: 'read', boardKey }, s.deps)).toMatchObject({
      published: [{ externalId: '2', rev: 1 }],
    });
    // Both, so a run that stopped before `close` leaves nothing open.
    await publishCheck({ step: 'remove', boardKey }, s.deps);
    expect(s.table.slice(-2).map((j) => [j.externalId, j.rev, j.closedAt])).toEqual([
      ['1', 2, NOW.toISOString()],
      ['2', 2, NOW.toISOString()],
    ]);
    await s.publish();
    expect(await publishCheck({ step: 'read', boardKey }, s.deps)).toMatchObject({ published: [] });
  });

  it('writes text that is no file over the check’s files, which the repair builds again', async () => {
    const s = stack();
    const { boardKey } = (await publishCheck({ step: 'put' }, s.deps)) as { boardKey: string };
    await s.publish();
    const key = shardKey(PUBLISH_CHECK_PLACE, '1-0');
    expect(await publishCheck({ step: 'damage', boardKey }, s.deps)).toEqual({
      boardKey,
      damaged: [key],
    });
    // Until the repair has run, a read says so and names no job.
    expect(await publishCheck({ step: 'read', boardKey }, s.deps)).toEqual({
      boardKey,
      seq: 1,
      published: [],
      damaged: true,
    });
    expect(await publishCheck({ step: 'repair' }, s.deps)).toEqual({ started: true });
    expect(s.reports).toMatchObject([{ rebuilt: [key], failed: [], rebuiltJobs: 2 }]);
    expect(await publishCheck({ step: 'read', boardKey }, s.deps)).toEqual({
      boardKey,
      seq: 2,
      published: [
        { externalId: '1', rev: 1 },
        { externalId: '2', rev: 1 },
      ],
      archivedThrough: expect.any(String),
    });
  });

  it('damages nothing before the publisher wrote a file', async () => {
    const s = stack();
    const { boardKey } = (await publishCheck({ step: 'put' }, s.deps)) as { boardKey: string };
    expect(await publishCheck({ step: 'damage', boardKey }, s.deps)).toEqual({
      boardKey,
      damaged: [],
    });
    expect(s.objects.size).toBe(0);
  });

  it('does not count a line whose write was not committed', async () => {
    const s = stack();
    const { boardKey } = (await publishCheck({ step: 'put' }, s.deps)) as { boardKey: string };
    await s.publish();
    // The manifest as it was before the commit: the file's lines are above its number.
    const key = manifestKey('zz', 'unclassified');
    const manifest = JSON.parse(s.objects.get(key)?.text ?? '{}');
    manifest.families.none.files['1-0'].seq = 0;
    s.objects.set(key, { text: JSON.stringify(manifest), version: 'x' });
    expect(await publishCheck({ step: 'read', boardKey }, s.deps)).toMatchObject({ published: [] });
  });
});

const event = (body: unknown) =>
  ({
    body: JSON.stringify(body),
    isBase64Encoded: false,
    requestContext: {
      requestId: 'r-1',
      authorizer: {
        jwt: { claims: { sub: 'u-1', username: 'u-1', 'cognito:groups': '[integration-tests]' } },
      },
    },
  }) as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;

describe('the route’s publish case (#382)', () => {
  const base = { stage: 'dev', boards: {} } as unknown as TestCatalogPlanDeps;

  it('refuses on a stack that does not publish test boards', async () => {
    const res = await route(event({ case: 'publish', step: 'put' }), base);
    expect(res.statusCode).toBe(409);
    expect(JSON.parse(String(res.body))).toMatchObject({ code: 'no-publish-check' });
  });

  it('needs the board for every step after the first, and a test board’s key', async () => {
    const s = stack();
    const deps = { ...base, publish: s.deps };
    expect((await route(event({ case: 'publish', step: 'read' }), deps)).statusCode).toBe(400);
    const other = { case: 'publish', step: 'read', boardKey: 'greenhouse:acme' };
    expect((await route(event(other), deps)).statusCode).toBe(400);
    const put = await route(event({ case: 'publish', step: 'put' }), deps);
    expect(put.statusCode).toBe(200);
    const { boardKey } = JSON.parse(String(put.body));
    const read = await route(event({ case: 'publish', step: 'read', boardKey }), deps);
    expect(JSON.parse(String(read.body))).toEqual({
      boardKey,
      seq: null,
      published: [],
      archivedThrough: null,
    });
  });
});
