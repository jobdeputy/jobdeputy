import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it } from 'vitest';
import {
  type AuditWrite,
  CompanyLimitRepository,
  ConcurrentUpdateError,
  isHidden,
  type JobFit,
  type JobPosting,
  JobRepository,
} from '../src/index.js';
import { checkExpressions } from './dynamo-rules.js';
import { fakeTable } from './fake-ddb.js';
import { fakeJobs } from './fake-jobs.js';

const USER = '0f8fad5b-d9cb-469f-a165-70867728950e';
const J = 'a'.repeat(32);
const DAY = 86_400;
const START = Date.parse('2026-12-01T12:00:00.000Z');

const RELEVANT: JobFit = {
  filter: {
    state: 'candidate',
    roleIds: ['r1'],
    reasons: ['title_match'],
    priority: 50,
    version: 1,
  },
};
const COUNTED: JobFit = { ...RELEVANT, limitState: 'counted' };
const OVER: JobFit = { ...RELEVANT, limitState: 'over_limit' };
const DROPPED: JobFit = {
  filter: { state: 'not_relevant', roleIds: [], reasons: ['place'], priority: 0, version: 1 },
};

function posting(fit: JobFit | undefined, over: Partial<JobPosting> = {}): JobPosting {
  return {
    jobId: J,
    dedupeKey: 'ats:greenhouse:acme:1',
    title: 'Backend Engineer',
    jobUrl: 'https://job-boards.greenhouse.io/acme/jobs/1',
    companyKey: 'greenhouse:acme',
    locations: [{ text: 'Dublin' }],
    contentHash: 'h1',
    extraction: { method: 'ats_feed', version: 1 },
    ...(fit ? { fit } : {}),
    ...over,
  };
}

const audit = (name: string): AuditWrite => ({
  table: 'audit',
  entry: { auditId: 'A1', name, entity: { type: 'job', id: J }, actor: 'user', summary: 's' },
});

/** One job's life on a clock: crawls, scoring runs and the person, against what is stored. */
function setUp() {
  const table = fakeJobs();
  let now = START;
  const repo = new JobRepository(table.client, 'Jobs', () => new Date(now));
  const seconds = () => Math.floor(now / 1000);
  const expires = () => seconds() + 7 * DAY;
  let crawls = 0;
  return {
    table,
    repo,
    expires,
    stored: () => table.get(USER, J),
    /** Days pass, and DynamoDB deletes what expired. */
    days: (count: number) => {
      now += count * DAY * 1000;
      table.expire(new Date(now));
    },
    crawl: (fit: JobFit | undefined = COUNTED, over: Partial<JobPosting> = {}) =>
      repo.save(USER, [posting(fit, over)], {
        sourceId: 'S1',
        crawlId: `C${++crawls}`,
        expiresAt: expires(),
      }),
    aside: (reason?: 'level' | 'pay') =>
      repo.setPutAside(USER, J, reason ? { reason } : {}, audit('job.put_aside')),
    back: () => repo.bringBack(USER, J, audit('job.brought_back'), async () => expires()),
  };
}

describe('a job put aside stays put aside (#1037)', () => {
  it('no later crawl brings it back as new, whatever its verdict, while its posting is open', async () => {
    const t = setUp();
    await t.crawl();
    await t.aside('level');
    const mark = { reason: 'level', at: '2026-12-01T12:00:00.000Z' };
    // Weekly crawls for two months; the filter and the company's limit hide it in turn.
    for (const fit of [RELEVANT, DROPPED, OVER, COUNTED, DROPPED, DROPPED, undefined, OVER]) {
      t.days(8);
      expect(t.stored(), 'still there').toMatchObject({ putAside: mark, status: 'new' });
      const { created } = await t.crawl(fit, { title: 'Senior Backend Engineer' });
      expect(created).toBe(0);
      expect(t.stored()).toMatchObject({ putAside: mark, title: 'Senior Backend Engineer' });
      expect(t.stored()).not.toHaveProperty('ttl');
      expect(isHidden(t.stored() as never)).toBe(true);
    }
    expect((await t.repo.list(USER, 50, undefined, 'shown')).items).toEqual([]);
  });

  it('put aside while hidden, or closing already, it follows its posting: 7 days after the close', async () => {
    const t = setUp();
    await t.crawl(OVER);
    expect(t.stored()).toHaveProperty('ttl');
    await t.aside();
    expect(t.stored()).not.toHaveProperty('ttl');
    t.days(30);
    // Its page stops listing it.
    await t.repo.closeMissing(USER, 'S1', [J], t.expires());
    expect(t.stored()).toMatchObject({ ttl: t.expires(), closedAt: expect.any(String) });
    // Open again within the week: kept, and no expiry.
    t.days(3);
    await t.crawl(DROPPED);
    expect(t.stored()).toMatchObject({ putAside: {} });
    expect(t.stored()).not.toHaveProperty('ttl');
    // Its posting gone for good (404).
    await t.repo.closeGone(USER, [J], t.expires());
    t.days(6);
    expect(t.stored()).toBeDefined();
    t.days(2);
    expect(t.stored()).toBeUndefined();
  });

  it('a job put aside once its posting closed keeps the expiry it has', async () => {
    const t = setUp();
    await t.crawl();
    await t.repo.closeMissing(USER, 'S1', [J], t.expires());
    const { ttl } = t.stored() as { ttl: number };
    t.days(2);
    await t.aside();
    expect(t.stored()).toMatchObject({ ttl, putAside: {} });
  });

  it('a scoring run and a full company never drop the mark or make it expire', async () => {
    for (const write of [
      (t: ReturnType<typeof setUp>) =>
        t.repo.applyRelevance(USER, [{ jobId: J, hide: { reasons: ['llm_low_score'] } }], 1),
      (t: ReturnType<typeof setUp>) =>
        t.repo.applyRelevance(USER, [{ jobId: J, limitState: 'over_limit' }], 1),
      (t: ReturnType<typeof setUp>) =>
        t.repo.applyRelevance(USER, [{ jobId: J, limitState: 'counted' }], 1),
      (t: ReturnType<typeof setUp>) => t.repo.markOverLimit(USER, [J], 1),
    ]) {
      const t = setUp();
      await t.crawl();
      await t.aside('pay');
      await write(t);
      expect(t.stored()).toMatchObject({ putAside: { reason: 'pay' } });
      expect(t.stored()).not.toHaveProperty('ttl');
    }
  });

  it('a brought job brought again, and an answer from the catalog, leave the mark', async () => {
    const t = setUp();
    await t.crawl(COUNTED, { origin: 'pasted' });
    await t.aside();
    await t.crawl(COUNTED, { origin: 'pasted' });
    expect(t.stored()).toHaveProperty('putAside');
    await t.repo.save(USER, [posting(DROPPED, { origin: 'catalog' })], {
      sourceId: 'S1',
      crawlId: 'CAT',
      expiresAt: t.expires(),
      asOf: { readAt: '2026-12-02T00:00:00.000Z' },
    });
    expect(t.stored()).toMatchObject({ lastCrawlId: 'CAT', putAside: {} });
    expect(t.stored()).not.toHaveProperty('ttl');
  });

  it('a hidden job nobody put aside still expires, as before', async () => {
    const t = setUp();
    await t.crawl(DROPPED);
    t.days(3);
    await t.crawl(DROPPED);
    t.days(5);
    expect(t.stored()).toBeUndefined();
  });
});

describe('JobRepository.setPutAside and bringBack (#1037)', () => {
  it('keeps when it was put aside as the reason changes; the history says it once, never why', async () => {
    const t = setUp();
    await t.crawl();
    expect(await t.aside()).toMatchObject({
      kind: 'ok',
      job: { putAside: { at: expect.any(String) } },
    });
    const { at } = (t.stored() as { putAside: { at: string } }).putAside;
    t.days(1);
    expect(await t.aside('pay')).toMatchObject({
      kind: 'ok',
      job: { putAside: { reason: 'pay', at } },
    });
    await t.aside('level');
    expect(t.stored()).toMatchObject({ putAside: { reason: 'level', at } });
    await t.aside();
    expect(t.stored()).toHaveProperty('putAside', { at });
    await t.back();
    expect(t.stored()).not.toHaveProperty('putAside');
    // Brought back twice (two tabs): nothing more is said.
    expect((await t.back()).kind).toBe('ok');
    expect(t.table.others.map((entry) => entry.name)).toEqual([
      'job.put_aside',
      'job.brought_back',
    ]);
    expect(JSON.stringify(t.table.others)).not.toMatch(/pay|level/);
  });

  it('brought back, it is a job like any other: a hidden or closed one expires again', async () => {
    const t = setUp();
    await t.crawl();
    await t.aside();
    await t.back();
    expect(t.stored()).not.toHaveProperty('ttl');
    expect(isHidden(t.stored() as never)).toBe(false);

    await t.aside();
    await t.crawl(DROPPED);
    await t.back();
    expect(t.stored()).toHaveProperty('ttl', t.expires());
  });

  it('an application can’t be put aside, and applying takes the mark off', async () => {
    const t = setUp();
    await t.crawl();
    await t.aside('pay');
    const stage = (to: 'applied' | 'new', from: 'applied' | 'new') =>
      t.repo.setStage(USER, J, { stage: to, from }, audit('job.stage_changed'), async () => 1);
    expect(await stage('applied', 'new')).toMatchObject({ kind: 'ok', job: { status: 'applied' } });
    expect(t.stored()).not.toHaveProperty('putAside');
    expect((await t.aside()).kind).toBe('applied');
    expect((await t.back()).kind).toBe('applied');
    // The apply undone: not put aside again by itself.
    await stage('new', 'applied');
    expect(t.stored()).not.toHaveProperty('putAside');
  });

  it('a job that is gone is not made by putting it aside', async () => {
    const t = setUp();
    expect((await t.aside()).kind).toBe('not-found');
    expect((await t.back()).kind).toBe('not-found');
    expect(t.stored()).toBeUndefined();
  });

  it('closed between the read and the write: read again, so its expiry stands', async () => {
    const t = setUp();
    await t.crawl();
    let once = true;
    const real = t.table.client;
    const racing = {
      send: async (cmd: unknown) => {
        const read = await (real.send as (c: unknown) => Promise<unknown>)(cmd);
        if (once) {
          once = false;
          await t.repo.closeMissing(USER, 'S1', [J], t.expires());
        }
        return read;
      },
    } as unknown as DynamoDBDocumentClient;
    await new JobRepository(racing, 'Jobs').setPutAside(USER, J, {}, audit('job.put_aside'));
    expect(t.stored()).toMatchObject({ putAside: {}, ttl: t.expires() });
  });

  it('gives up when the job keeps changing', async () => {
    const t = setUp();
    await t.crawl();
    let n = 0;
    const busy = {
      send: async (cmd: unknown) => {
        const read = await (t.table.client.send as (c: unknown) => Promise<unknown>)(cmd);
        t.table.put({ ...(t.stored() as object), limitState: `s${n++}` });
        return read;
      },
    } as unknown as DynamoDBDocumentClient;
    await expect(
      new JobRepository(busy, 'Jobs').setPutAside(USER, J, {}, audit('job.put_aside')),
    ).rejects.toBeInstanceOf(ConcurrentUpdateError);
  });

  it('lists only those put aside, a page at a time, and says which of some jobs are', async () => {
    const t = setUp();
    const ids = ['1', '2', '3', '4', '5'].map((c) => c.repeat(32));
    for (const jobId of ids) {
      await t.crawl(COUNTED, { jobId });
      if (jobId !== ids[2]) {
        await t.repo.setPutAside(USER, jobId, {}, audit('job.put_aside'));
      }
    }
    const first = await t.repo.listPutAside(USER, 3);
    expect(first.items.map((j) => j.jobId)).toEqual([ids[0], ids[1], ids[3]]);
    const rest = await t.repo.listPutAside(USER, 3, first.next);
    expect(rest.items.map((j) => j.jobId)).toEqual([ids[4]]);
    expect(rest.next).toBeUndefined();
    expect(await t.repo.putAsideAmong(USER, ids.slice(1, 3))).toEqual(new Set([ids[1]]));
  });
});

describe('CompanyLimitRepository.setPlace (#1037)', () => {
  it('gives up one job’s place and gives it back, over a crawl ranking the company meanwhile', async () => {
    const t = fakeTable();
    const repo = new CompanyLimitRepository(t.client, 'Usage');
    await repo.put(USER, 'greenhouse:acme', { a: { p: 50 }, b: { p: 40, s: 80 } }, 0);
    // A crawl saves its ranking between this one's read and write.
    t.hooks.beforePut = () => {
      delete t.hooks.beforePut;
      t.items.set(`${USER}|COMPANY#greenhouse:acme`, {
        userId: USER,
        sk: 'COMPANY#greenhouse:acme',
        shown: { a: { p: 50 }, b: { p: 40, s: 80 }, c: { p: 10 } },
        version: 7,
      });
    };
    await repo.setPlace(USER, 'greenhouse:acme', 'b', undefined);
    expect(await repo.get(USER, 'greenhouse:acme')).toEqual({
      shown: { a: { p: 50 }, c: { p: 10 } },
      version: 8,
    });
    // Nothing to change: nothing written.
    await repo.setPlace(USER, 'greenhouse:acme', 'b', undefined);
    await repo.setPlace(USER, 'greenhouse:other', 'b', undefined);
    expect((await repo.get(USER, 'greenhouse:acme')).version).toBe(8);
    expect((await repo.get(USER, 'greenhouse:other')).version).toBe(0);
    await repo.setPlace(USER, 'greenhouse:acme', 'b', { p: 40, s: 80 });
    expect((await repo.get(USER, 'greenhouse:acme')).shown).toHaveProperty('b', { p: 40, s: 80 });
  });

  it('gives up when crawls keep ranking the company', async () => {
    const t = fakeTable();
    const repo = new CompanyLimitRepository(t.client, 'Usage');
    await repo.put(USER, 'k', { a: { p: 1 } }, 0);
    let version = 1;
    t.hooks.beforePut = () => {
      const item = t.items.get(`${USER}|COMPANY#k`) as Record<string, unknown>;
      item.version = ++version;
    };
    await expect(repo.setPlace(USER, 'k', 'a', undefined)).rejects.toBeInstanceOf(
      ConcurrentUpdateError,
    );
  });
});

describe('the fake jobs table refuses what DynamoDB refuses', () => {
  const names = { '#at': 'at' };
  const values = { ':at': 'x' };
  it.each([
    [
      'a reserved word',
      { ConditionExpression: 'putAside.at = :at', ExpressionAttributeValues: values },
    ],
    ['a name not given', { ConditionExpression: 'attribute_exists(putAside.#at)' }],
    ['a value not given', { ConditionExpression: 'updatedAt = :at' }],
    ['a name not used', { UpdateExpression: 'REMOVE putAside', ExpressionAttributeNames: names }],
    [
      'a value not used',
      { UpdateExpression: 'REMOVE putAside', ExpressionAttributeValues: values },
    ],
  ])('%s', (_what, input) => {
    expect(() => checkExpressions(input)).toThrow(/reserved keyword: at|Not defined|Not used/);
  });
  it('and nothing else', () => {
    checkExpressions({
      ConditionExpression: 'attribute_not_exists(putAside) OR putAside.#at = :at',
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
    });
  });
});
