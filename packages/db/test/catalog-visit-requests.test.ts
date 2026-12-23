import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import { CatalogBoardRepository } from '../src/index.js';

const NOW = new Date('2026-12-08T20:05:00.000Z');

// biome-ignore lint/suspicious/noExplicitAny: commands are inspected as plain objects.
type Cmd = { input: any; constructor: { name: string } };
function client(handler: (cmd: Cmd) => unknown = () => ({})) {
  const send = vi.fn(async (cmd: Cmd) => handler(cmd));
  return { send, client: { send } as unknown as DynamoDBDocumentClient };
}
const conditionFailed = () => {
  const e = new Error('The conditional request failed');
  e.name = 'ConditionalCheckFailedException';
  return e;
};

describe('the planner pass over catalog-boards (#371)', () => {
  it('reads every page, keeps the boards, notes tripped adapters, and skips the other items', async () => {
    const pages = [
      {
        Items: [
          { boardKey: 'greenhouse:acme', detailsRequested: new Set(['b', 'a']) },
          { boardKey: 'ROBOTS#boards-api.greenhouse.io', rules: '' },
          { boardKey: 'ADAPTER#workday', tripped: true },
          { boardKey: 'ADAPTER#lever', tripped: false },
        ],
        LastEvaluatedKey: { boardKey: 'x' },
      },
      {
        Items: [
          { boardKey: 'META#boards', count: 2 },
          { boardKey: 'lever:globex' },
          // The dev test route's own board: never planned for real.
          { boardKey: 'greenhouse:jd-test-1234' },
          // Keys no board may have: reported, never planned.
          { boardKey: 'Greenhouse:Upper' },
          { boardKey: 'MISSING#other', count: 3 },
          // #388: the Workday sites step's memory of a host: never a board, never unreadable.
          { boardKey: 'SITES#acme.wd5.myworkdayjobs.com', checkedAt: '2026-12-01T00:00:00.000Z' },
        ],
      },
    ];
    const { send, client: c } = client(() => pages.shift());
    const { boards, tripped, unreadable } = await new CatalogBoardRepository(
      c,
      'boards',
    ).scanBoards();
    expect(send).toHaveBeenCalledTimes(2);
    const projection = {
      ProjectionExpression:
        'boardKey, adapter, lane, discoveredBy, #status, visit, nextVisitAt, counts, detailsRequested, detailsQueuedAt, launchedFor, closeQueuedAt, tripped',
      ExpressionAttributeNames: { '#status': 'status' },
    };
    expect(send.mock.calls[0]?.[0].input).toEqual({ TableName: 'boards', ...projection });
    expect(send.mock.calls[1]?.[0].input).toEqual({
      TableName: 'boards',
      ...projection,
      ExclusiveStartKey: { boardKey: 'x' },
    });
    expect(boards.map((b) => b.boardKey)).toEqual(['greenhouse:acme', 'lever:globex']);
    // Only whether descriptions wait matters to the planner: one ID is kept.
    expect(boards[0]?.detailsRequested).toEqual(['a']);
    expect(boards[1]).not.toHaveProperty('detailsRequested');
    expect([...tripped]).toEqual(['workday']);
    expect(unreadable).toEqual(['Greenhouse:Upper']);
  });
});

describe('the reclassify script’s reads and writes (#380)', () => {
  it('reads every board’s status, adapter, visit, open jobs and last queued version and time, and skips the rest', async () => {
    const visit = { state: 'idle', seq: 2 };
    const pages = [
      {
        Items: [
          {
            boardKey: 'greenhouse:acme',
            status: 'ok',
            adapter: 'greenhouse',
            visit,
            counts: { open: 4 },
            reclassifyQueuedFor: 2,
            reclassifyQueuedAt: '2026-12-10T10:00:00.000Z',
          },
          { boardKey: 'ADAPTER#workday', tripped: true },
          { boardKey: 'greenhouse:jd-test-1234', status: 'ok', visit, counts: { open: 1 } },
        ],
        LastEvaluatedKey: { boardKey: 'x' },
      },
      {
        Items: [
          { boardKey: 'lever:globex', status: 'new', adapter: 'lever', visit },
          { boardKey: 'META#boards' },
        ],
      },
    ];
    const { send, client: c } = client(() => pages.shift());
    const boards = await new CatalogBoardRepository(c, 'boards').reclassifyScan();
    expect(send.mock.calls[0]?.[0].input).toEqual({
      TableName: 'boards',
      ProjectionExpression:
        'boardKey, #status, adapter, visit, counts, reclassifyQueuedFor, reclassifyQueuedAt',
      ExpressionAttributeNames: { '#status': 'status' },
    });
    expect(send.mock.calls[1]?.[0].input.ExclusiveStartKey).toEqual({ boardKey: 'x' });
    expect(boards).toEqual([
      {
        boardKey: 'greenhouse:acme',
        status: 'ok',
        adapter: 'greenhouse',
        visit,
        open: 4,
        reclassifyQueuedFor: 2,
        reclassifyQueuedAt: '2026-12-10T10:00:00.000Z',
      },
      { boardKey: 'lever:globex', status: 'new', adapter: 'lever', visit, open: 0 },
    ]);
  });

  it('queues a reclassify visit on an idle board it may read, only if nothing changed, and records the attempt', async () => {
    const { send, client: c } = client();
    const repo = new CatalogBoardRepository(c, 'boards', () => NOW);
    const visit = await repo.requestReclassify('greenhouse:acme', { seq: 3 }, 2);
    expect(visit).toMatchObject({
      state: 'queued',
      seq: 4,
      reason: 'reclassify',
      queuedAt: NOW.toISOString(),
    });
    const input = send.mock.calls[0]?.[0].input;
    expect(input).toMatchObject({
      Key: { boardKey: 'greenhouse:acme' },
      UpdateExpression:
        'SET visit = :visit, reclassifyQueuedFor = :version, reclassifyQueuedAt = :at',
      ConditionExpression:
        'visit.#seq = :seq AND visit.#state = :idle AND #status IN (:s0, :s1, :s2)',
    });
    expect(input.ExpressionAttributeValues).toMatchObject({
      ':version': 2,
      ':at': NOW.toISOString(),
      ':seq': 3,
      ':idle': 'idle',
      ':s0': 'new',
      ':s1': 'ok',
      ':s2': 'failing',
    });
    const busy = client(() => {
      throw conditionFailed();
    });
    await expect(
      new CatalogBoardRepository(busy.client, 'boards').requestReclassify(
        'greenhouse:acme',
        { seq: 3 },
        2,
      ),
    ).resolves.toBeUndefined();
    await expect(repo.requestReclassify('ROBOTS#x', { seq: 1 }, 2)).rejects.toThrow(
      'Not a board key',
    );
    await expect(repo.requestReclassify('greenhouse:acme', { seq: 1 }, 1.5)).rejects.toThrow(
      'Not a version',
    );
  });
});

describe('requesting a visit (#371)', () => {
  it('queues an idle board with a new visit and the next seq, only if nothing changed', async () => {
    const { send, client: c } = client();
    const repo = new CatalogBoardRepository(c, 'boards', () => NOW);
    const visit = await repo.requestVisit('greenhouse:acme', {
      reason: 'schedule',
      seen: { state: 'idle', seq: 3 },
    });
    expect(visit).toMatchObject({ state: 'queued', seq: 4, reason: 'schedule' });
    expect(visit?.visitId).toMatch(/^[0-9a-f-]{36}$/);
    const input = send.mock.calls[0]?.[0].input;
    expect(input).toMatchObject({
      TableName: 'boards',
      Key: { boardKey: 'greenhouse:acme' },
      UpdateExpression: 'SET visit = :visit',
      ConditionExpression:
        'visit.#seq = :seq AND visit.#state = :state AND #status IN (:s0, :s1, :s2, :s3)',
      ExpressionAttributeValues: {
        ':visit': { ...visit, queuedAt: NOW.toISOString() },
        ':seq': 3,
        ':state': 'idle',
        ':s0': 'new',
        ':s1': 'ok',
        ':s2': 'failing',
        ':s3': 'blocked',
      },
    });
    // The whole visit is replaced: no `cursor` of an earlier visit is left.
    expect(input.ExpressionAttributeValues[':visit']).not.toHaveProperty('cursor');
  });

  it('takes back a lost visit only if it is the same one the planner saw', async () => {
    const { send, client: c } = client();
    const repo = new CatalogBoardRepository(c, 'boards', () => NOW);
    const queuedAt = '2026-12-06T07:00:00.000Z';
    await repo.requestVisit('greenhouse:acme', {
      reason: 'schedule',
      seen: { state: 'running', seq: 7, queuedAt },
    });
    await repo.requestVisit('greenhouse:acme', {
      reason: 'schedule',
      seen: { state: 'queued', seq: 7 },
    });
    const [lost, noTime] = send.mock.calls.map((call) => call[0].input);
    expect(lost.ConditionExpression).toContain(
      'AND visit.queuedAt = :queuedAt AND attribute_not_exists(visit.startedAt)',
    );
    expect(lost.ExpressionAttributeValues).toMatchObject({
      ':queuedAt': queuedAt,
      ':state': 'running',
      ':seq': 7,
    });
    expect(noTime.ConditionExpression).toContain('AND attribute_not_exists(visit.queuedAt)');
    await repo.requestVisit('greenhouse:acme', {
      reason: 'schedule',
      seen: { state: 'running', seq: 7, queuedAt, startedAt: '2026-12-06T09:00:00.000Z' },
    });
    const started = send.mock.calls[2]?.[0].input;
    expect(started.ConditionExpression).toContain('AND visit.startedAt = :startedAt');
    expect(started.ExpressionAttributeValues[':startedAt']).toBe('2026-12-06T09:00:00.000Z');
  });

  it('queues descriptions only for a new or ok board, and notes when', async () => {
    const { send, client: c } = client();
    const repo = new CatalogBoardRepository(c, 'boards', () => NOW);
    await repo.requestVisit('greenhouse:acme', {
      reason: 'details',
      seen: { state: 'idle', seq: 0 },
    });
    const input = send.mock.calls[0]?.[0].input;
    expect(input.UpdateExpression).toBe('SET visit = :visit, detailsQueuedAt = :now');
    expect(input.ConditionExpression).toContain('#status IN (:s0, :s1)');
    expect(input.ExpressionAttributeValues).toMatchObject({
      ':s0': 'new',
      ':s1': 'ok',
      ':now': NOW.toISOString(),
    });
  });

  it("queues an opted-out board's closing visit only while it has open jobs", async () => {
    const { send, client: c } = client();
    const repo = new CatalogBoardRepository(c, 'boards', () => NOW);
    await repo.requestVisit('greenhouse:acme', {
      reason: 'close',
      seen: { state: 'idle', seq: 2 },
    });
    const input = send.mock.calls[0]?.[0].input;
    expect(input.ConditionExpression).toBe(
      'visit.#seq = :seq AND visit.#state = :state AND #status IN (:s0) AND counts.#open > :zero',
    );
    expect(input.ExpressionAttributeValues).toMatchObject({ ':s0': 'opted_out', ':zero': 0 });
    expect(input.ExpressionAttributeNames).toMatchObject({ '#open': 'open' });
    // Recorded, so the planner queues a closing visit at most once a day.
    expect(input.UpdateExpression).toBe('SET visit = :visit, closeQueuedAt = :now');
    expect(input.ExpressionAttributeValues[':now']).toBe(NOW.toISOString());
  });

  it('gives undefined when the board changed meanwhile, and throws any other error', async () => {
    const seen = { state: 'idle' as const, seq: 0 };
    const changed = new CatalogBoardRepository(
      client(() => {
        throw conditionFailed();
      }).client,
      'boards',
    );
    await expect(
      changed.requestVisit('greenhouse:acme', { reason: 'schedule', seen }),
    ).resolves.toBeUndefined();
    const broken = new CatalogBoardRepository(
      client(() => {
        throw new Error('throttled');
      }).client,
      'boards',
    );
    await expect(
      broken.requestVisit('greenhouse:acme', { reason: 'schedule', seen }),
    ).rejects.toThrow('throttled');
    await expect(broken.requestVisit('META#boards', { reason: 'schedule', seen })).rejects.toThrow(
      RangeError,
    );
  });
});

describe('lanes (#371)', () => {
  it('refuses a board whose lane cannot be a message group (a host of at most 128 characters)', async () => {
    const { send, client: c } = client();
    const repo = new CatalogBoardRepository(c, 'boards');
    const board = {
      boardKey: 'workday:x',
      adapter: 'workday',
      ref: {},
      discoveredBy: 'seed' as const,
    };
    for (const lane of [`${'a'.repeat(125)}.com`, 'Upper.example.com', 'a b.com', '']) {
      await expect(repo.addBoard({ ...board, lane }, 10)).rejects.toThrow(RangeError);
    }
    expect(send).not.toHaveBeenCalled();
    await expect(repo.addBoard({ ...board, lane: `${'a'.repeat(124)}.com` }, 10)).resolves.toBe(
      'added',
    );
  });
});

describe('board keys safe in the visit message (#371 review)', () => {
  it('refuses a key with a quote or a backslash, which the Pipe would copy into JSON', async () => {
    const { send, client: c } = client();
    const repo = new CatalogBoardRepository(c, 'boards');
    for (const boardKey of ['workday:host/site"x', 'workday:host/site\\x']) {
      await expect(
        repo.addBoard(
          { boardKey, adapter: 'workday', ref: {}, lane: 'host.example.com', discoveredBy: 'seed' },
          10,
        ),
      ).rejects.toThrow(RangeError);
    }
    expect(send).not.toHaveBeenCalled();
  });
});

describe('one board as the planner sees it (#371 review)', () => {
  it('reads it with the scan’s own projection', async () => {
    const { send, client: c } = client(() => ({
      Item: {
        boardKey: 'greenhouse:jd-test-1',
        lane: 'x.example.test',
        detailsRequested: new Set(['z', 'y']),
      },
    }));
    const board = await new CatalogBoardRepository(c, 'boards').plannerBoard(
      'greenhouse:jd-test-1',
    );
    expect(send.mock.calls[0]?.[0].input).toMatchObject({
      Key: { boardKey: 'greenhouse:jd-test-1' },
      ConsistentRead: true,
      ProjectionExpression:
        'boardKey, adapter, lane, discoveredBy, #status, visit, nextVisitAt, counts, detailsRequested, detailsQueuedAt, launchedFor, closeQueuedAt, tripped',
    });
    expect(board).toEqual({
      boardKey: 'greenhouse:jd-test-1',
      lane: 'x.example.test',
      detailsRequested: ['y'],
    });
  });
});

describe('releasing a lost visit (#371 review)', () => {
  it('sets it back to idle with the next seq, only if it is still the one seen', async () => {
    const { send, client: c } = client();
    const repo = new CatalogBoardRepository(c, 'boards');
    const seen = { state: 'queued' as const, seq: 5, queuedAt: '2026-12-01T00:00:00.000Z' };
    await expect(repo.releaseVisit('greenhouse:acme', seen)).resolves.toEqual({
      state: 'idle',
      seq: 6,
    });
    const input = send.mock.calls[0]?.[0].input;
    expect(input.UpdateExpression).toBe('SET visit = :visit');
    expect(input.ConditionExpression).toBe(
      'visit.#seq = :seq AND visit.#state = :state AND visit.queuedAt = :queuedAt AND attribute_not_exists(visit.startedAt)',
    );
    expect(input.ExpressionAttributeValues).toMatchObject({
      ':seq': 5,
      ':state': 'queued',
      ':queuedAt': seen.queuedAt,
    });
  });

  it('gives undefined when the board changed meanwhile', async () => {
    const repo = new CatalogBoardRepository(
      client(() => {
        throw conditionFailed();
      }).client,
      'boards',
    );
    await expect(
      repo.releaseVisit('greenhouse:acme', { state: 'running', seq: 1 }),
    ).resolves.toBeUndefined();
  });

  it('never adds a board under the test route’s prefix', async () => {
    const { send, client: c } = client();
    await expect(
      new CatalogBoardRepository(c, 'boards').addBoard(
        {
          boardKey: 'greenhouse:jd-test-real',
          adapter: 'greenhouse',
          ref: {},
          lane: 'boards-api.greenhouse.io',
          discoveredBy: 'seed',
        },
        10,
      ),
    ).rejects.toThrow(RangeError);
    expect(send).not.toHaveBeenCalled();
  });
});

describe('the dev test route’s boards (#371 review)', () => {
  it('are marked `test`, which the visit Pipe never passes, under the shared prefix only', async () => {
    const { send, client: c } = client();
    const repo = new CatalogBoardRepository(c, 'boards');
    await repo.putTestBoard('greenhouse:jd-test-abc', {
      status: 'ok',
      counts: { open: 1, detailsWanted: 0 },
    });
    expect(send.mock.calls[0]?.[0].input.Item).toMatchObject({
      boardKey: 'greenhouse:jd-test-abc',
      discoveredBy: 'test',
      lane: 'jd-test-abc.example.test',
      visit: { state: 'idle', seq: 0 },
      ttl: expect.any(Number),
    });
    await expect(
      repo.putTestBoard('greenhouse:acme', { status: 'ok', counts: { open: 1, detailsWanted: 0 } }),
    ).rejects.toThrow(RangeError);
    await expect(repo.deleteTestBoard('greenhouse:acme')).rejects.toThrow(RangeError);
  });
});

describe('a test board for the Pipe check (#371 review)', () => {
  it('is one the Pipe passes, with a ref the adapter can read', async () => {
    const { send, client: c } = client();
    await new CatalogBoardRepository(c, 'boards').putTestBoard(
      'greenhouse:jd-test-abc',
      { status: 'ok', counts: { open: 1, detailsWanted: 0 } },
      { piped: true },
    );
    expect(send.mock.calls[0]?.[0].input.Item).toMatchObject({
      discoveredBy: 'seed',
      ref: { ats: 'greenhouse', slug: 'jd-test-abc' },
      ttl: expect.any(Number),
    });
  });
});

describe('how a board was discovered (#371 review)', () => {
  it('refuses a new board the visit Pipe would never pass', async () => {
    const { send, client: c } = client();
    await expect(
      new CatalogBoardRepository(c, 'boards').addBoard(
        {
          boardKey: 'greenhouse:acme',
          adapter: 'greenhouse',
          ref: {},
          lane: 'boards-api.greenhouse.io',
          discoveredBy: 'import' as 'seed',
        },
        10,
      ),
    ).rejects.toThrow(RangeError);
    expect(send).not.toHaveBeenCalled();
  });
});
