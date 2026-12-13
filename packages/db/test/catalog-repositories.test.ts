import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import {
  BOARD_COUNT_KEY,
  CatalogBoardRepository,
  type CatalogJob,
  CatalogJobRepository,
  isUtcTime,
  MAX_SCAN_SEGMENTS,
  SCAN_ATTEMPTS,
  SCAN_RETRY_MS,
} from '../src/index.js';

const NOW = new Date('2026-12-06T09:00:00.000Z');

// biome-ignore lint/suspicious/noExplicitAny: commands are inspected as plain objects.
type Cmd = { input: any; constructor: { name: string } };
function client(handler: (cmd: Cmd) => unknown = () => ({})) {
  const send = vi.fn(async (cmd: Cmd) => handler(cmd));
  return { send, client: { send } as unknown as DynamoDBDocumentClient };
}

function cancelled(codes: string[]): Error {
  const e = new Error('cancelled') as Error & { CancellationReasons: { Code: string }[] };
  e.name = 'TransactionCanceledException';
  e.CancellationReasons = codes.map((Code) => ({ Code }));
  return e;
}

const BOARD = {
  boardKey: 'greenhouse:acme',
  adapter: 'greenhouse',
  ref: { family: 'greenhouse', slug: 'acme' },
  lane: 'boards-api.greenhouse.io',
  discoveredBy: 'seed' as const,
};

describe('CatalogBoardRepository (#369)', () => {
  it('adds a new, idle board that is due at once, and counts it in the same transaction', async () => {
    const { send, client: c } = client();
    const repo = new CatalogBoardRepository(c, 'boards', () => NOW);
    await expect(repo.addBoard(BOARD, 500)).resolves.toBe('added');
    expect(send).toHaveBeenCalledTimes(1);
    const [put, count] = send.mock.calls[0]?.[0].input.TransactItems ?? [];
    expect(put.Put).toMatchObject({
      TableName: 'boards',
      ConditionExpression: 'attribute_not_exists(boardKey)',
      Item: {
        ...BOARD,
        status: 'new',
        tier: 'daily',
        visit: { state: 'idle', seq: 0 },
        nextVisitAt: NOW.toISOString(),
        discoveredAt: NOW.toISOString(),
        failures: 0,
        counts: { open: 0, detailsWanted: 0 },
        schemaVersion: 1,
      },
    });
    expect(count.Update).toMatchObject({
      TableName: 'boards',
      Key: { boardKey: BOARD_COUNT_KEY },
      ConditionExpression: '(attribute_not_exists(#count) AND :max > :zero) OR #count < :max',
      ExpressionAttributeValues: { ':max': 500 },
    });
  });

  it('writes only the board fields, whatever else the object holds', async () => {
    const { send, client: c } = client();
    const held = { ...BOARD, userId: 'u-1', email: 'x' };
    await new CatalogBoardRepository(c, 'boards', () => NOW).addBoard(held, 500);
    const item = send.mock.calls[0]?.[0].input.TransactItems[0].Put.Item;
    expect(item.userId).toBeUndefined();
    expect(item.email).toBeUndefined();
  });

  it('answers exists for a board already there, and full at the largest number of boards', async () => {
    const exists = new CatalogBoardRepository(
      client(() => {
        throw cancelled(['ConditionalCheckFailed', 'None']);
      }).client,
      'boards',
    );
    await expect(exists.addBoard(BOARD, 500)).resolves.toBe('exists');
    const full = new CatalogBoardRepository(
      client(() => {
        throw cancelled(['None', 'ConditionalCheckFailed']);
      }).client,
      'boards',
    );
    await expect(full.addBoard(BOARD, 500)).resolves.toBe('full');
    const broken = new CatalogBoardRepository(
      client(() => {
        throw new Error('network');
      }).client,
      'boards',
    );
    await expect(broken.addBoard(BOARD, 500)).rejects.toThrow('network');
  });

  it('refuses a key that is not a board key, so no other item kind is written or read as one', async () => {
    const { send, client: c } = client();
    const repo = new CatalogBoardRepository(c, 'boards');
    for (const boardKey of [
      BOARD_COUNT_KEY,
      'ROBOTS#example.com',
      'acme',
      'Greenhouse:acme',
      'greenhouse:Acme',
      'workday:acme.wd1.myworkdayjobs.com/Ëxternal',
      'greenhouse:ac\u0000me',
      // #372: over 500 bytes, though under 500 characters: its files' keys must fit S3's limit.
      `workday:${'語'.repeat(165)}`,
      '',
    ]) {
      await expect(repo.addBoard({ ...BOARD, boardKey }, 500)).rejects.toThrow(RangeError);
      await expect(repo.getBoard(boardKey)).resolves.toBeUndefined();
    }
    expect(send).not.toHaveBeenCalled();
    // Workday's keys have slashes; Lever's EU boards a second colon.
    for (const boardKey of ['workday:acme.wd1.myworkdayjobs.com/external', 'lever:eu:acme']) {
      await expect(repo.addBoard({ ...BOARD, boardKey }, 500)).resolves.toBe('added');
    }
  });

  it('#387: adds a checked board with its seed, and the tier that date gives', async () => {
    const { send, client: c } = client();
    const repo = new CatalogBoardRepository(c, 'boards', () => NOW);
    const checked = {
      ...BOARD,
      discoveredBy: 'list' as const,
      homeCountry: 'GB',
      seededChangeAt: '2026-09-01T10:00:00.000Z',
    };
    await expect(repo.addBoard(checked, 500)).resolves.toBe('added');
    const item = send.mock.calls[0]?.[0].input.TransactItems[0].Put.Item;
    expect(item).toMatchObject({
      status: 'new',
      discoveredBy: 'list',
      homeCountry: 'GB',
      tier: 'quiet',
      seededChangeAt: '2026-09-01T10:00:00.000Z',
      nextVisitAt: NOW.toISOString(),
    });
    // The seed is not the board's last change: its first complete read sets that.
    expect(item).not.toHaveProperty('lastChangeAt');
    // The tier follows the date, whatever tier is passed (a reused check's may be old).
    for (const [seededChangeAt, tier] of [
      ['2026-12-03T09:00:00.000Z', 'hot'],
      ['2026-11-18T09:00:00.000Z', 'daily'],
      ['2026-10-01T09:00:00.000Z', 'quiet'],
    ] as const) {
      await repo.addBoard({ ...checked, seededChangeAt, tier: 'hot' }, 500);
      expect(send.mock.lastCall?.[0].input.TransactItems[0].Put.Item.tier).toBe(tier);
    }
    // No date: the tier passed, else `daily`.
    const { seededChangeAt: _, ...undated } = checked;
    await repo.addBoard({ ...undated, tier: 'quiet' }, 500);
    expect(send.mock.lastCall?.[0].input.TransactItems[0].Put.Item.tier).toBe('quiet');
    await repo.addBoard(undated, 500);
    expect(send.mock.lastCall?.[0].input.TransactItems[0].Put.Item.tier).toBe('daily');
    const calls = send.mock.calls.length;
    // Only a first tier, and only a real time in the past written as the rules compare it.
    for (const bad of [
      { tier: 'failing' as 'quiet' },
      { seededChangeAt: '2026-12-07' },
      { seededChangeAt: '2027-01-01T00:00:00.000Z' },
      // A day that does not exist: `Date` would roll it over to 3 March.
      { seededChangeAt: '2026-02-31T10:00:00.000Z' },
      { seededChangeAt: '2026-13-01T10:00:00.000Z' },
      { seededChangeAt: '2026-06-01T25:00:00.000Z' },
    ]) {
      await expect(repo.addBoard({ ...checked, ...bad }, 500)).rejects.toThrow(RangeError);
    }
    expect(send).toHaveBeenCalledTimes(calls);
    // Now itself, written without milliseconds, is not after now.
    await expect(
      repo.addBoard({ ...checked, seededChangeAt: '2026-12-06T09:00:00Z' }, 500),
    ).resolves.toBe('added');
  });

  it('#387: a time is real only when it comes back from `Date` as written', () => {
    expect(isUtcTime('2026-12-06T09:00:00Z')).toBe(true);
    expect(isUtcTime('2026-12-06T09:00:00.123Z')).toBe(true);
    expect(isUtcTime('2024-02-29T00:00:00Z')).toBe(true);
    expect(isUtcTime('2026-02-29T00:00:00Z')).toBe(false);
    expect(isUtcTime('2026-04-31T00:00:00Z')).toBe(false);
    expect(isUtcTime('2026-12-06')).toBe(false);
  });

  it('refuses a cap that is no count', async () => {
    const { send, client: c } = client();
    const repo = new CatalogBoardRepository(c, 'boards');
    for (const cap of [-1, 1.5, Number.NaN]) {
      await expect(repo.addBoard(BOARD, cap)).rejects.toThrow(RangeError);
    }
    expect(send).not.toHaveBeenCalled();
  });

  it('reads a board consistently, and the board count (0 before the first board)', async () => {
    const { send, client: c } = client((cmd) =>
      cmd.input.Key.boardKey === BOARD_COUNT_KEY ? {} : { Item: { boardKey: 'greenhouse:acme' } },
    );
    const repo = new CatalogBoardRepository(c, 'boards');
    await expect(repo.getBoard('greenhouse:acme')).resolves.toEqual({
      boardKey: 'greenhouse:acme',
    });
    expect(send.mock.calls[0]?.[0].input.ConsistentRead).toBe(true);
    await expect(repo.boardCount()).resolves.toBe(0);
    const withSet = new CatalogBoardRepository(
      client(() => ({
        Item: { boardKey: 'greenhouse:acme', detailsRequested: new Set(['b', 'a']) },
      })).client,
      'boards',
    );
    await expect(withSet.getBoard('greenhouse:acme')).resolves.toEqual({
      boardKey: 'greenhouse:acme',
      detailsRequested: ['a', 'b'],
    });
    expect(send.mock.calls[1]?.[0].input.ConsistentRead).toBe(true);
    const counted = new CatalogBoardRepository(client(() => ({ Item: { count: 7 } })).client, 'b');
    await expect(counted.boardCount()).resolves.toBe(7);
  });
});

const JOB: CatalogJob = {
  boardKey: 'greenhouse:acme',
  jobId: 'ats:greenhouse:acme:123',
  title: 'Software Engineer',
  jobUrl: 'https://boards.greenhouse.io/acme/jobs/123',
  externalId: '123',
  contentHash: 'abc',
  locations: [{ text: 'Austin, TX', country: 'US' }],
  countries: ['US', 'CA'],
  field: 'it',
  occ: { onet: '15-1252.00', method: 'title', confidence: 0.9 },
  classifierVersion: 1,
  firstSeenAt: NOW.toISOString(),
  changedAt: NOW.toISOString(),
  rev: 1,
  dupKey: 'acme|software engineer|austin',
  detail: { state: 'wanted' },
  source: { adapter: 'greenhouse' },
  schemaVersion: 1,
};

describe('CatalogBoardRepository.boardStatus (#385)', () => {
  it('reads a board’s key and status only', async () => {
    const { send, client: c } = client(() => ({
      Item: { boardKey: 'greenhouse:acme', status: 'paused', adapter: 'greenhouse' },
    }));
    const repo = new CatalogBoardRepository(c, 'boards', () => NOW);
    await expect(repo.boardStatus('greenhouse:acme')).resolves.toEqual({
      status: 'paused',
      adapter: 'greenhouse',
    });
    expect(send.mock.calls[0]?.[0].input).toEqual({
      TableName: 'boards',
      Key: { boardKey: 'greenhouse:acme' },
      ProjectionExpression: '#k, #s, #a',
      ExpressionAttributeNames: { '#k': 'boardKey', '#s': 'status', '#a': 'adapter' },
    });
    await expect(repo.boardStatus('MISSING#x')).resolves.toBeUndefined();
  });
});

describe('CatalogBoardRepository.countMissing (#385)', () => {
  it('adds one to the site’s count and writes nothing else', async () => {
    const { send, client: c } = client();
    await new CatalogBoardRepository(c, 'boards', () => NOW).countMissing('linkedin.com');
    expect(send.mock.calls[0]?.[0].input).toEqual({
      TableName: 'boards',
      Key: { boardKey: 'MISSING#linkedin.com' },
      UpdateExpression: 'ADD #count :one SET updatedAt = :now',
      ExpressionAttributeNames: { '#count': 'count' },
      ExpressionAttributeValues: { ':one': 1, ':now': NOW.toISOString() },
    });
  });

  it('refuses anything that is not a site name', async () => {
    const { send, client: c } = client();
    const repo = new CatalogBoardRepository(c, 'boards', () => NOW);
    await expect(repo.countMissing('a#b')).rejects.toThrow();
    await expect(repo.countMissing('')).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });
});

describe('CatalogJobRepository (#369)', () => {
  it('writes a job only when it is new or its rev is higher, with countries as a string set', async () => {
    const { send, client: c } = client();
    const repo = new CatalogJobRepository(c, 'jobs');
    await expect(repo.saveJob({ ...JOB, remoteCountries: [] })).resolves.toBe('written');
    const input = send.mock.calls[0]?.[0].input;
    expect(input.ConditionExpression).toBe('attribute_not_exists(jobId) OR #rev < :rev');
    expect(input.ExpressionAttributeValues).toEqual({ ':rev': 1 });
    expect(input.Item.countries).toEqual(new Set(['US', 'CA']));
    // No empty set in DynamoDB: an empty list is no attribute.
    expect('remoteCountries' in input.Item).toBe(false);
  });

  it('answers stale for a replayed or older write, and rethrows anything else', async () => {
    const failed = new Error('conditional');
    failed.name = 'ConditionalCheckFailedException';
    const stale = new CatalogJobRepository(
      client(() => {
        throw failed;
      }).client,
      'jobs',
    );
    await expect(stale.saveJob(JOB)).resolves.toBe('stale');
    const broken = new CatalogJobRepository(
      client(() => {
        throw new Error('throttled');
      }).client,
      'jobs',
    );
    await expect(broken.saveJob(JOB)).rejects.toThrow('throttled');
  });

  it('refuses a rev that is not a positive whole number, and a ttl on an open job', async () => {
    const { send, client: c } = client();
    const repo = new CatalogJobRepository(c, 'jobs');
    for (const rev of [0, -1, 1.5, Number.NaN]) {
      await expect(repo.saveJob({ ...JOB, rev })).rejects.toThrow(RangeError);
    }
    // A ttl exactly when the job is closed: an open job never expires.
    await expect(repo.saveJob({ ...JOB, ttl: 1 })).rejects.toThrow(RangeError);
    await expect(repo.saveJob({ ...JOB, closedAt: NOW.toISOString() })).rejects.toThrow(RangeError);
    const closed = { ...JOB, closedAt: NOW.toISOString() };
    const at = NOW.getTime() / 1000;
    for (const ttl of [at, at + 31 * 86_400, (at + 86_400) * 1000, at + 0.5]) {
      await expect(repo.saveJob({ ...closed, ttl })).rejects.toThrow(RangeError);
    }
    // A job of another board is never written into this board's partition.
    await expect(repo.saveJob({ ...JOB, jobId: 'ats:greenhouse:other:1' })).rejects.toThrow(
      RangeError,
    );
    expect(send).not.toHaveBeenCalled();
    await expect(repo.saveJob({ ...closed, ttl: at + 14 * 86_400 })).resolves.toBe('written');
  });

  it('reads a job back with its sets as sorted arrays', async () => {
    const { client: c } = client(() => ({
      Item: { ...JOB, countries: new Set(['US', 'CA']), remoteCountries: new Set(['IN']) },
    }));
    const job = await new CatalogJobRepository(c, 'jobs').getJob(JOB.boardKey, JOB.jobId);
    expect(job?.countries).toEqual(['CA', 'US']);
    expect(job?.remoteCountries).toEqual(['IN']);
    const none = new CatalogJobRepository(client(() => ({})).client, 'jobs');
    await expect(none.getJob(JOB.boardKey, 'x')).resolves.toBeUndefined();
  });

  it('passes over the whole table a page at a time, with only the attributes asked for (#382)', async () => {
    const { send, client: c } = client((cmd) =>
      cmd.input.ExclusiveStartKey
        ? { Items: [{ boardKey: 'b', jobId: 'b', rev: 2 }] }
        : {
            Items: [{ boardKey: 'a', jobId: 'a', rev: 1, countries: new Set(['US', 'CA']) }],
            LastEvaluatedKey: { boardKey: 'a', jobId: 'a' },
          },
    );
    const pages: unknown[] = [];
    const repo = new CatalogJobRepository(c, 'jobs');
    for await (const page of repo.scanJobs(['boardKey', 'jobId', 'rev', 'countries'])) {
      pages.push(page);
    }
    expect(pages).toEqual([
      [{ boardKey: 'a', jobId: 'a', rev: 1, countries: ['CA', 'US'] }],
      [{ boardKey: 'b', jobId: 'b', rev: 2 }],
    ]);
    expect(send.mock.calls.map(([cmd]) => cmd.constructor.name)).toEqual([
      'ScanCommand',
      'ScanCommand',
    ]);
    expect(send.mock.calls[0]?.[0].input).toEqual({
      TableName: 'jobs',
      ProjectionExpression: '#a0, #a1, #a2, #a3',
      ExpressionAttributeNames: {
        '#a0': 'boardKey',
        '#a1': 'jobId',
        '#a2': 'rev',
        '#a3': 'countries',
      },
    });
    expect(send.mock.calls[1]?.[0].input.ExclusiveStartKey).toEqual({ boardKey: 'a', jobId: 'a' });
  });

  it('reads the table in parts side by side, one request in flight a part (#382)', async () => {
    // Three parts: part 0 has two pages, part 1 one, part 2 none. Each answer waits until
    // the test lets it go, so the order of arrival is the test's.
    const gates = new Map<string, () => void>();
    let inFlight = 0;
    let most = 0;
    const { send, client: c } = client(async (cmd) => {
      const { Segment: part, ExclusiveStartKey: start } = cmd.input;
      inFlight += 1;
      most = Math.max(most, inFlight);
      await new Promise<void>((go) => gates.set(`${part}${start ? '+' : ''}`, go));
      inFlight -= 1;
      if (part === 0 && !start) {
        return { Items: [{ boardKey: 'a', jobId: '1' }], LastEvaluatedKey: { boardKey: 'a' } };
      }
      return part === 2 ? {} : { Items: [{ boardKey: `p${part}`, jobId: start ? '2' : '1' }] };
    });
    const repo = new CatalogJobRepository(c, 'jobs');
    const pages: unknown[] = [];
    const done = (async () => {
      for await (const page of repo.scanJobs(['boardKey', 'jobId'], 3)) pages.push(page);
    })();
    const letGo = async (gate: string) => {
      await vi.waitFor(() => expect(gates.has(gate)).toBe(true));
      gates.get(gate)?.();
      gates.delete(gate);
    };
    // Every part is asked at once; the slowest first page does not hold the others back.
    await letGo('1');
    await letGo('0');
    await letGo('0+');
    await letGo('2');
    await done;
    expect(pages).toEqual([
      [{ boardKey: 'p1', jobId: '1' }],
      [{ boardKey: 'a', jobId: '1' }],
      [{ boardKey: 'p0', jobId: '2' }],
      [],
    ]);
    expect(most).toBe(3);
    const inputs = send.mock.calls.map(([cmd]) => cmd.input);
    expect(inputs.map((i) => [i.Segment, i.TotalSegments, i.ExclusiveStartKey])).toEqual([
      [0, 3, undefined],
      [1, 3, undefined],
      [2, 3, undefined],
      [0, 3, { boardKey: 'a' }],
    ]);
  });

  it('asks again for a page DynamoDB throttled, slower each time, and then gives up (#382)', async () => {
    vi.useFakeTimers();
    try {
      const fail = (name: string) => Object.assign(new Error(name), { name });
      // Part 1's first page is throttled twice, then read.
      let throttles = 0;
      const { send, client: c } = client(async (cmd) => {
        if (cmd.input.Segment === 1 && throttles < 2) {
          throttles += 1;
          throw fail(
            throttles === 1 ? 'ProvisionedThroughputExceededException' : 'ThrottlingException',
          );
        }
        return { Items: [{ boardKey: `p${cmd.input.Segment}`, jobId: '1' }] };
      });
      const pages: unknown[] = [];
      const done = (async () => {
        for await (const page of new CatalogJobRepository(c, 'jobs').scanJobs(['boardKey'], 2)) {
          pages.push(page);
        }
      })();
      // Part 0's page and part 1's first try; the second try waits 0.2 s, the third 0.4 s.
      await vi.advanceTimersByTimeAsync(SCAN_RETRY_MS - 1);
      expect(send).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(send).toHaveBeenCalledTimes(3);
      await vi.advanceTimersByTimeAsync(2 * SCAN_RETRY_MS - 1);
      expect(send).toHaveBeenCalledTimes(3);
      await vi.advanceTimersByTimeAsync(1);
      await done;
      expect(send).toHaveBeenCalledTimes(4);
      expect(pages).toHaveLength(2);
      // Always throttled: given up after the last try, and thrown.
      const always = client(async () => {
        throw fail('RequestLimitExceeded');
      });
      const lost = (async () => {
        for await (const _ of new CatalogJobRepository(always.client, 'jobs').scanJobs(['a'])) {
          // Until it throws.
        }
      })();
      const caught = lost.catch((error: unknown) => error);
      await vi.runAllTimersAsync();
      expect(await caught).toMatchObject({ name: 'RequestLimitExceeded' });
      expect(always.send).toHaveBeenCalledTimes(SCAN_ATTEMPTS);
      expect(SCAN_ATTEMPTS).toBe(5);
    } finally {
      vi.useRealTimers();
    }
  });

  it('throws a part’s failure, and takes no number of parts DynamoDB would not (#382)', async () => {
    const { client: c } = client(async (cmd) => {
      if (cmd.input.Segment === 1) throw new Error('throttled');
      return { Items: [{ boardKey: 'a', jobId: '1' }], LastEvaluatedKey: { boardKey: 'a' } };
    });
    const repo = new CatalogJobRepository(c, 'jobs');
    const read = async (segments: number) => {
      for await (const _ of repo.scanJobs(['boardKey'], segments)) {
        // Until it throws.
      }
    };
    await expect(read(2)).rejects.toThrow('throttled');
    for (const segments of [0, -1, 1.5, MAX_SCAN_SEGMENTS + 1, Number.NaN]) {
      await expect(read(segments)).rejects.toThrow('A scan is read in 1 to 16 parts');
    }
  });

  it('reads many jobs as they are now, a hundred a request, and asks again for what was not read (#382)', async () => {
    const keys = Array.from({ length: 150 }, (_, i) => ({ boardKey: 'b', jobId: `j${i}` }));
    let calls = 0;
    const { send, client: c } = client((cmd) => {
      calls += 1;
      const asked = cmd.input.RequestItems.jobs.Keys as { boardKey: string; jobId: string }[];
      // The first request is throttled for its last two keys; j149 is not in the table.
      const held = calls === 1 ? asked.slice(-2) : [];
      return {
        Responses: {
          jobs: asked
            .filter((key) => !held.includes(key) && key.jobId !== 'j149')
            .map((key) => ({ ...JOB, ...key, countries: new Set(['US']) })),
        },
        ...(held.length > 0 ? { UnprocessedKeys: { jobs: { Keys: held } } } : {}),
      };
    });
    const jobs = await new CatalogJobRepository(c, 'jobs').getJobs(keys);
    expect(jobs).toHaveLength(149);
    expect(new Set(jobs.map((job) => job.jobId)).size).toBe(149);
    expect(jobs[0]?.countries).toEqual(['US']);
    expect(send.mock.calls.map(([cmd]) => cmd.input.RequestItems.jobs.Keys.length)).toEqual([
      100, 2, 50,
    ]);
    for (const [cmd] of send.mock.calls) {
      expect(cmd.constructor.name).toBe('BatchGetCommand');
      expect(cmd.input.RequestItems.jobs.ConsistentRead).toBe(true);
    }
    await expect(new CatalogJobRepository(c, 'jobs').getJobs([])).resolves.toEqual([]);
  });

  it('throws when a batch of jobs is still not read after its retries (#382)', async () => {
    vi.useFakeTimers();
    try {
      const { send, client: c } = client((cmd) => ({
        UnprocessedKeys: { jobs: { Keys: cmd.input.RequestItems.jobs.Keys } },
      }));
      const read = new CatalogJobRepository(c, 'jobs').getJobs([{ boardKey: 'b', jobId: 'j' }]);
      const failed = expect(read).rejects.toThrow('Catalog jobs not read after retries');
      await vi.runAllTimersAsync();
      await failed;
      expect(send).toHaveBeenCalledTimes(7);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads every open job of a board across DynamoDB's pages, consistently", async () => {
    const { send, client: c } = client((cmd) =>
      cmd.input.ExclusiveStartKey
        ? { Items: [{ ...JOB, jobId: 'b' }] }
        : { Items: [{ ...JOB, jobId: 'a' }], LastEvaluatedKey: { boardKey: 'x', jobId: 'a' } },
    );
    const jobs = await new CatalogJobRepository(c, 'jobs').openJobs('greenhouse:acme');
    expect(jobs.map((j) => j.jobId)).toEqual(['a', 'b']);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0]?.[0].input).toMatchObject({
      KeyConditionExpression: 'boardKey = :board',
      FilterExpression: 'attribute_not_exists(closedAt)',
      ConsistentRead: true,
    });
    expect(send.mock.calls[1]?.[0].input.ExclusiveStartKey).toEqual({ boardKey: 'x', jobId: 'a' });
  });

  it('reads every job of a board, closed ones too, for a visit to compare with (#372)', async () => {
    const closed = { ...JOB, jobId: 'b', closedAt: NOW.toISOString(), ttl: 1 };
    const { send, client: c } = client((cmd) =>
      cmd.input.ExclusiveStartKey
        ? { Items: [{ ...closed, countries: new Set(['US', 'CA']) }] }
        : { Items: [{ ...JOB, jobId: 'a' }], LastEvaluatedKey: { boardKey: 'x', jobId: 'a' } },
    );
    const jobs = await new CatalogJobRepository(c, 'jobs').boardJobs('greenhouse:acme');
    expect(jobs.map((j) => [j.jobId, j.closedAt])).toEqual([
      ['a', undefined],
      ['b', NOW.toISOString()],
    ]);
    expect(jobs[1]?.countries).toEqual(['CA', 'US']);
    expect(send).toHaveBeenCalledTimes(2);
    const input = send.mock.calls[0]?.[0].input;
    expect(input).toMatchObject({
      KeyConditionExpression: 'boardKey = :board',
      ConsistentRead: true,
    });
    expect(input).not.toHaveProperty('FilterExpression');
  });
});

describe('CatalogJobRepository.matchCandidates (#385)', () => {
  it('reads open jobs, projected, not strongly consistent, at most maxPages pages', async () => {
    const { send, client: c } = client(() => ({
      Items: [{ boardKey: 'greenhouse:acme', jobId: '1', title: 'Engineer' }],
      LastEvaluatedKey: { boardKey: 'greenhouse:acme', jobId: '1' },
    }));
    const repo = new CatalogJobRepository(c, 'jobs');
    const read = await repo.matchCandidates('greenhouse:acme', { maxPages: 2 });
    expect(read.complete).toBe(false);
    expect(read.jobs).toHaveLength(2);
    expect(send).toHaveBeenCalledTimes(2);
    const input = send.mock.calls[0]?.[0].input;
    expect(input.ConsistentRead).toBeUndefined();
    expect(input.FilterExpression).toBe('attribute_not_exists(#closed)');
    expect(Object.values(input.ExpressionAttributeNames)).toEqual(
      // #399: `sponsor`, a brought job's match's employer record.
      expect.arrayContaining(['title', 'companyName', 'locations', 'applyUrl', 'sponsor']),
    );
    expect(Object.values(input.ExpressionAttributeNames)).not.toContain('description');
    const whole = client(() => ({ Items: [] }));
    expect(
      await new CatalogJobRepository(whole.client, 'jobs').matchCandidates('greenhouse:acme', {
        maxPages: 2,
      }),
    ).toEqual({ jobs: [], complete: true });
  });
});
