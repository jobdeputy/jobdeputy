import { manifestKey, type SnapshotLine, shardKey, shardText } from '@jobdeputy/catalog';
import {
  type CatalogBoard,
  type CatalogJob,
  CompanyApplicationsRepository,
  CompanyLimitRepository,
  DailyPicksRepository,
  JobRepository,
} from '@jobdeputy/db';
import {
  catalogSwitches,
  DEFAULT_CRAWL_LIMITS,
  dailyPicksSwitch,
  picksDay,
} from '@jobdeputy/shared';
import { broughtCompanyKey } from '@jobdeputy/shared/brought-job';
import { atsJobKey, jobIdOf } from '@jobdeputy/shared/job-id';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { picksTables } from '../../../packages/db/test/picks-tables.js';
import {
  CHECKED_AT_MOST,
  countriesWanted,
  type DailyPicksDeps,
  pickForPerson,
  poolParts,
  withHomeCountry,
} from '../src/daily-picks.js';
import { planPicks } from '../src/daily-picks-plan.js';
import { POOL_CACHE_MS, poolReader, roleFamilies } from '../src/daily-picks-pool.js';
import { type PicksWorkerDeps, processRecord } from '../src/daily-picks-worker.js';
import { premiumMembers } from '../src/premium-members.js';
import type { FitInputs } from '../src/relevance/fit.js';

/** Synthetic people, employers and postings only. */
const USER = '00000000-0000-4000-8000-000000000001';
const NOW = '2026-12-20T08:36:00.000Z';
const ON = catalogSwitches.parse({
  enabled: true,
  adapters: { greenhouse: { enabled: true }, gem: { enabled: true }, workday: { enabled: true } },
  launched: { fields: ['it'], countries: ['US', 'GB'] },
});
const H1B = {
  source: 'uscis_h1b',
  matchedName: 'ROCKET SKATES INC',
  approvals: 4,
  asOf: '2026-11-01',
} as const;

/** The catalog's own classifier, made once for the file. */
const familyOf = roleFamilies();
// Building it (all the field packs) is a one-time cost of up to seconds on a busy runner: done
// here, under its own time limit, so it never counts against the first test's 5 s (#705).
beforeAll(() => {
  familyOf('Software Engineer');
}, 60_000);

interface Posting {
  slug: string;
  n?: string;
  over?: Partial<SnapshotLine>;
}

/** One posting as the catalog holds it: its line, its table item, and its board. */
async function posting({ slug, n = '1', over = {} }: Posting) {
  const boardKey = over.boardKey ?? `greenhouse:${slug}`;
  const jobId = await jobIdOf(atsJobKey(boardKey, n));
  const line: SnapshotLine = {
    boardKey,
    jobId,
    title: 'Backend Engineer',
    jobUrl: `https://boards.greenhouse.io/${slug}/jobs/${n}`,
    companyName: slug,
    locations: [{ text: 'Seattle, WA', city: 'Seattle', region: 'WA', country: 'US' }],
    countries: ['US'],
    field: 'it',
    family: 'software',
    occ: { method: 'rule', confidence: 1 },
    classifierVersion: 5,
    firstSeenAt: '2026-12-10T00:00:00.000Z',
    changedAt: '2026-12-10T00:00:00.000Z',
    rev: 1,
    dupKey: `${slug}|backend engineer ${n}|seattle`,
    hasDescription: false,
    source: { adapter: boardKey.split(':')[0] as string },
    seq: 1,
    ...over,
  };
  const stored = {
    ...line,
    externalId: n,
    contentHash: 'x',
    detail: { state: 'not_needed' },
    schemaVersion: 1,
  } as unknown as CatalogJob;
  return { line, stored };
}

const inputs = (over: Partial<FitInputs['profile']> = {}, companyLimit = 3): FitInputs => ({
  profile: {
    roles: [
      {
        roleId: 'R1',
        title: 'Backend Engineer',
        altTitles: [],
        seniority: [],
        exclude: [],
        priority: 50,
      },
    ],
    search: {
      locations: [{ country: 'US' }],
      workplace: [],
      employmentTypes: [],
      seniority: [],
      excludeKeywords: [],
    },
    skills: [],
    ...over,
  },
  companyLimit,
  expiryDays: 7,
  relevanceMaxJobs: 50,
  relevanceMinScore: 30,
});

async function world(postings: Posting[], over: Partial<PicksWorkerDeps> = {}) {
  const made = await Promise.all(postings.map(posting));
  const files = new Map([
    [
      shardKey({ country: 'us', field: 'it', family: 'software' }, '1-0'),
      shardText({ seq: 1, lines: made.map((m) => m.line), gone: [] }),
    ],
    [
      manifestKey('us', 'it'),
      JSON.stringify({
        v: 1,
        country: 'us',
        field: 'it',
        updatedAt: NOW,
        families: {
          software: {
            seq: 1,
            shards: 1,
            files: { '1-0': { seq: 1, jobs: made.length } },
            jobs: made.length,
            updatedAt: NOW,
          },
        },
      }),
    ],
  ]);
  const get = vi.fn(async (key: string) => {
    const text = files.get(key);
    return text === undefined ? undefined : { text, version: 'v' };
  });
  const clock = { now: new Date(NOW) };
  const catalog = new Map(made.map(({ stored }) => [stored.jobId, stored]));
  const boards = new Map(
    made.map(({ line }) => {
      const [ats, slug] = line.boardKey.split(':') as [string, string];
      return [
        line.boardKey,
        {
          boardKey: line.boardKey,
          status: 'ok',
          ref: { ats, slug },
          lastCompleteAt: '2026-12-20T07:10:00.000Z',
        } as unknown as CatalogBoard,
      ];
    }),
  );
  const tables = picksTables();
  let id = 0;
  const deps: PicksWorkerDeps = {
    setting: async () => dailyPicksSwitch.parse({ enabled: true, audience: 'everyone' }),
    switches: async () => ON,
    limits: async () => DEFAULT_CRAWL_LIMITS,
    premium: async () => new Set(),
    isBeingDeleted: async () => false,
    seenOn: async () => '2026-12-19',
    inputs: async () => inputs(),
    pool: poolReader({ get }, () => clock.now.getTime()),
    familyOf,
    picks: new DailyPicksRepository(
      tables.client,
      { usage: 'usage', jobs: 'jobs' },
      () => clock.now,
    ),
    jobs: new JobRepository(tables.client, 'jobs'),
    companies: new CompanyLimitRepository(tables.client, 'usage'),
    applications: new CompanyApplicationsRepository(tables.client, 'usage'),
    catalogJobs: { getJob: async (_board, jobId) => catalog.get(jobId) },
    catalogBoards: { getBoard: async (key) => boards.get(key) },
    auditTable: 'audit',
    newId: () => String(++id),
    now: () => clock.now,
    people: async () => new Set([USER]),
    send: async () => {},
    ...over,
  };
  return {
    ...tables,
    deps,
    files,
    get,
    clock,
    catalog,
    boards,
    ids: made.map(({ stored }) => stored.jobId),
    run: () => pickForPerson(USER, deps),
    companies: () => tables.of('jobs').map((job) => job.companyKey),
  };
}

describe('the daily top 3 (#551)', () => {
  it('never picks from a board of invitations to paid studies (#1157)', async () => {
    const w = await world([{ slug: 'a' }, { slug: 'prolificacademicltd' }, { slug: 'b' }]);
    expect(await w.run()).toMatchObject({ outcome: 'saved', picked: 2, fitting: 2 });
  });

  it('saves the best 3, from 3 employers, to the person’s Matches, marked with the day', async () => {
    const w = await world([{ slug: 'a' }, { slug: 'b' }, { slug: 'c' }, { slug: 'd' }]);
    expect(await w.run()).toEqual({ outcome: 'saved', day: '2026-12-20', picked: 3, fitting: 4 });
    const jobs = w.of('jobs');
    expect(jobs).toHaveLength(3);
    for (const job of jobs) {
      expect(job).toMatchObject({ pickedOn: '2026-12-20', status: 'new', origin: 'catalog' });
      expect(job).not.toHaveProperty('description');
      expect(job).not.toHaveProperty('descriptionHash');
    }
    expect(
      (await new DailyPicksRepository(w.client, { usage: 'usage', jobs: 'jobs' }).latest(USER))
        ?.jobs,
    ).toEqual(
      jobs.map((job) => ({
        jobId: expect.any(String),
        role: 'Backend Engineer',
        employers: [`board:${job.companyKey}`, `name:${String(job.companyKey).split(':')[1]}`],
      })),
    );
    // Each has its place in its company's shown jobs, which is what Matches lists.
    const shown = await w.deps.companies.listShown(USER);
    expect(shown.flatMap((c) => Object.keys(c.shown)).sort()).toEqual(
      jobs.map((job) => String(job.jobId)).sort(),
    );
  });

  it('#546: emails the saved picks once, only from the run that saved the day', async () => {
    const email = vi.fn(async () => 'sent' as const);
    const w = await world([{ slug: 'a' }, { slug: 'b' }, { slug: 'c' }], { email });
    expect(await w.run()).toMatchObject({ outcome: 'saved', picked: 3, email: 'sent' });
    expect(email).toHaveBeenCalledTimes(1);
    const [userId, picks] = email.mock.calls[0] as unknown as [string, { posting: object }[]];
    expect(userId).toBe(USER);
    expect(picks.map(({ posting }) => (posting as { jobId: string }).jobId).sort()).toEqual(
      [...w.ids].sort(),
    );
    // The same day again: nothing new, no second email.
    expect(await w.run()).toEqual({ outcome: 'day_done', day: '2026-12-20' });
    expect(email).toHaveBeenCalledTimes(1);
  });

  it('#555: emails with the day that was saved, which is not UTC’s before 08:00', async () => {
    const email = vi.fn(async () => 'sent' as const);
    const w = await world([{ slug: 'a' }], {
      email,
      now: () => new Date('2026-12-20T02:00:00.000Z'),
    });
    expect(await w.run()).toMatchObject({ outcome: 'saved', day: '2026-12-19' });
    expect(email).toHaveBeenCalledWith(USER, expect.anything(), '2026-12-19');
  });

  it('#546: no new picks, no email; picks switched off, no email', async () => {
    const email = vi.fn(async () => 'sent' as const);
    const none = await world([{ slug: 'a', over: { title: 'Account Executive' } }], { email });
    expect(await none.run()).toEqual({
      outcome: 'saved',
      day: '2026-12-20',
      picked: 0,
      fitting: 0,
    });
    const off = await world([{ slug: 'a' }], {
      email,
      setting: async () => dailyPicksSwitch.parse({ enabled: false }),
    });
    expect(await off.run()).toEqual({ outcome: 'off', day: '2026-12-20' });
    expect(email).not.toHaveBeenCalled();
  });

  it('writes nothing for an account being deleted, and tries again when that cannot be read', async () => {
    const w = await world([{ slug: 'a' }], { isBeingDeleted: async () => true });
    expect(await w.run()).toEqual({ outcome: 'being_deleted', day: '2026-12-20' });
    expect([...w.of('jobs'), ...w.of('usage'), ...w.of('audit')]).toEqual([]);
    w.deps.isBeingDeleted = async () => {
      throw new Error('throttled');
    };
    await expect(w.run()).rejects.toThrow('throttled');
    expect(w.of('usage')).toEqual([]);
  });

  it('nothing fits: the day is saved as none, and nothing is made up', async () => {
    const w = await world([{ slug: 'a', over: { title: 'Account Executive' } }]);
    expect(await w.run()).toMatchObject({ outcome: 'saved', picked: 0, fitting: 0 });
    expect(w.of('jobs')).toEqual([]);
    expect(
      (await new DailyPicksRepository(w.client, { usage: 'usage', jobs: 'jobs' }).latest(USER))
        ?.jobs,
    ).toEqual([]);
  });

  it.each([1, 2])('only %i fit: saves those alone', async (count) => {
    const w = await world([
      ...['a', 'b'].slice(0, count).map((slug) => ({ slug })),
      { slug: 'z', over: { title: 'Nurse' } },
    ]);
    expect(await w.run()).toMatchObject({ outcome: 'saved', picked: count });
    expect(w.of('jobs')).toHaveLength(count);
  });

  it('one company with many jobs takes one place', async () => {
    const w = await world(
      Array.from({ length: 120 }, (_, i) => ({ slug: 'big', n: String(i + 1) })),
    );
    expect(await w.run()).toMatchObject({ picked: 1, fitting: 120 });
  });

  it('one employer on two boards takes one place (#528), by name or by record', async () => {
    const w = await world([
      { slug: 'acme' },
      { slug: 'acmehq', over: { dupKey: 'acme inc|backend engineer|x' } },
      { slug: 'rocket', over: { sponsor: H1B, postedAt: '2026-12-11' } },
      { slug: 'skates', over: { sponsor: H1B, postedAt: '2026-12-10' } },
    ]);
    expect(await w.run()).toMatchObject({ picked: 2 });
    expect(w.companies()).toContain('greenhouse:rocket');
  });

  it('never picks a job the person has: saved, hidden or applied to', async () => {
    const w = await world(['a', 'b', 'c', 'd'].map((slug) => ({ slug })));
    const [a, b, c, d] = w.ids;
    w.set('jobs', { userId: USER, jobId: a, status: 'new' });
    w.set('jobs', {
      userId: USER,
      jobId: b,
      status: 'new',
      filter: { state: 'not_relevant' },
      ttl: 1,
    });
    w.set('jobs', { userId: USER, jobId: c, status: 'applied' });
    expect(await w.run()).toMatchObject({ picked: 1 });
    expect(w.items.get(`jobs|${USER}|${d}`)).toMatchObject({ pickedOn: '2026-12-20' });
  });

  it('never picks or emails a job the person put aside (#1037)', async () => {
    const w = await world(['a', 'b'].map((slug) => ({ slug })));
    const [a, b] = w.ids;
    const aside = { userId: USER, jobId: a, status: 'new', putAside: { reason: 'pay' } };
    w.set('jobs', aside);
    expect(await w.run()).toMatchObject({ picked: 1 });
    expect(w.items.get(`jobs|${USER}|${a}`)).toEqual(aside);
    expect(w.items.get(`usage|${USER}|PICKS#2026-12-20`)).toMatchObject({ jobs: [{ jobId: b }] });
  });

  it('never picks a repost of a job they have, or were given before (0018)', async () => {
    const w = await world([
      { slug: 'a', over: { repostOf: 'applied-before' } },
      { slug: 'b', over: { repostOf: 'picked-before' } },
    ]);
    w.set('jobs', { userId: USER, jobId: 'applied-before', status: 'applied' });
    w.set('usage', { userId: USER, sk: 'PICKS#2026-12-01', jobs: [{ jobId: 'picked-before' }] });
    expect(await w.run()).toMatchObject({ picked: 0 });
  });

  it('never picks the posting a job they brought was matched to (#385)', async () => {
    const w = await world([{ slug: 'a' }]);
    const key = broughtCompanyKey('A');
    w.set('usage', {
      userId: USER,
      sk: `COMPANY#${key}`,
      shown: { brought: { p: 100 } },
      version: 1,
    });
    w.set('jobs', {
      userId: USER,
      jobId: 'brought',
      origin: 'pasted',
      catalogRef: { boardKey: 'greenhouse:a', jobId: w.ids[0] },
    });
    expect(await w.run()).toMatchObject({ picked: 0 });
  });

  it('never picks a job picked before, even once its own item expired', async () => {
    const w = await world([{ slug: 'a' }]);
    await w.run();
    w.items.delete(`jobs|${USER}|${w.ids[0]}`);
    w.items.delete(`usage|${USER}|COMPANY#greenhouse:a`);
    w.clock.now = new Date('2026-12-21T08:36:00Z');
    expect(await w.run()).toMatchObject({ outcome: 'saved', day: '2026-12-21', picked: 0 });
  });

  it('passes over a company at the application limit, on all its boards', async () => {
    const applied = {
      x: '2026-12-15T00:00:00Z',
      y: '2026-12-15T00:00:00Z',
      z: '2026-12-15T00:00:00Z',
    };
    const w = await world([
      { slug: 'acme' },
      { slug: 'acmehq', over: { dupKey: 'acme|backend engineer|x' } },
      { slug: 'brought-co' },
      { slug: 'free' },
    ]);
    w.set('usage', { userId: USER, sk: 'APPLIED#greenhouse:acme', applied, version: 1 });
    w.set('usage', {
      userId: USER,
      sk: `APPLIED#${broughtCompanyKey('Brought Co')}`,
      applied,
      version: 1,
    });
    await w.run();
    expect(w.companies()).toEqual(['greenhouse:free']);
  });

  it('picks from a company with fewer applications, or old ones', async () => {
    const w = await world([{ slug: 'acme' }]);
    w.set('usage', {
      userId: USER,
      sk: 'APPLIED#greenhouse:acme',
      applied: { x: '2026-12-15T00:00:00Z', y: '2026-12-15T00:00:00Z', z: '2026-10-01T00:00:00Z' },
      version: 1,
    });
    expect(await w.run()).toMatchObject({ picked: 1 });
  });

  it('passes over a company whose places in Matches are taken: a pick hides no other job', async () => {
    const w = await world([{ slug: 'full' }, { slug: 'free' }]);
    const shown = { x: { p: 1 }, y: { p: 1 }, z: { p: 1 } };
    w.set('usage', { userId: USER, sk: 'COMPANY#greenhouse:full', shown, version: 5 });
    await w.run();
    expect(w.companies()).toEqual(['greenhouse:free']);
    expect(w.items.get(`usage|${USER}|COMPANY#greenhouse:full`)).toMatchObject({
      shown,
      version: 5,
    });
  });

  it('checks each pick with the catalog’s tables: closed, gone, or its board given no longer', async () => {
    const w = await world(['closed', 'gone', 'out', 'paused', 'ok'].map((slug) => ({ slug })));
    const [closed, gone] = w.ids as [string, string];
    w.catalog.set(closed, { ...(w.catalog.get(closed) as CatalogJob), closedAt: NOW });
    w.catalog.delete(gone);
    for (const [slug, status] of [
      ['out', 'opted_out'],
      ['paused', 'paused'],
    ]) {
      const board = w.boards.get(`greenhouse:${slug}`) as CatalogBoard;
      w.boards.set(`greenhouse:${slug}`, { ...board, status: status as CatalogBoard['status'] });
    }
    await w.run();
    expect(w.companies()).toEqual(['greenhouse:ok']);
  });

  it('a board only the catalog reads keeps the catalog’s key, and names no platform', async () => {
    const w = await world([{ slug: 'g', over: { boardKey: 'gem:g' } }]);
    await w.run();
    expect(w.of('jobs')).toEqual([
      expect.objectContaining({ jobId: w.ids[0], companyKey: 'gem:g' }),
    ]);
    expect(w.of('jobs')[0]).not.toHaveProperty('ats');
  });

  it('on Workday’s shared host, asks about the person’s own ID for the job', async () => {
    const over = { boardKey: 'workday:wd5.myworkdaysite.com/acme/careers' };
    const ref = { ats: 'workday', host: 'wd5.myworkdaysite.com', tenant: 'acme', site: 'careers' };
    const w = await world([{ slug: 'acme', over }]);
    const board = w.boards.get(over.boardKey) as CatalogBoard;
    w.boards.set(over.boardKey, { ...board, ref });
    const own = await jobIdOf(atsJobKey('workday:wd5.myworkdaysite.com/careers', '1'));
    expect(own).not.toBe(w.ids[0]);
    w.set('jobs', { userId: USER, jobId: own, status: 'applied' });
    expect(await w.run()).toMatchObject({ picked: 0 });
    w.items.clear();
    expect(await w.run()).toMatchObject({ picked: 1 });
    expect(w.of('jobs')[0]?.jobId).toBe(own);
  });
});

describe('once a day (#551)', () => {
  it('a second run on the day changes nothing, whatever changed since', async () => {
    const w = await world(['a', 'b', 'c', 'd', 'e'].map((slug) => ({ slug })));
    await w.run();
    const before = structuredClone([...w.items]);
    w.clock.now = new Date('2026-12-21T07:59:59Z');
    expect(await w.run()).toEqual({ outcome: 'day_done', day: '2026-12-20' });
    expect([...w.items]).toEqual(before);
  });

  it('gives an employer picked in the last 7 days after others, on any of its boards', async () => {
    const w = await world([
      { slug: 'acme', over: { postedAt: '2026-12-19' } },
      // Its second job, on another board, and newer than anyone else's.
      { slug: 'acmehq', over: { dupKey: 'acme inc|backend engineer|x', postedAt: '2026-12-18' } },
      ...['b', 'c', 'd', 'e', 'f'].map((slug, i) => ({
        slug,
        over: { postedAt: `2026-12-1${5 - i}` },
      })),
    ]);
    await w.run();
    const day = () => w.of('jobs').filter((job) => job.pickedOn === picksDay(w.clock.now));
    const keys = () =>
      day()
        .map((job) => job.companyKey)
        .sort();
    expect(keys()).toEqual(['greenhouse:acme', 'greenhouse:b', 'greenhouse:c']);
    w.clock.now = new Date('2026-12-21T08:36:00Z');
    await w.run();
    expect(keys()).toEqual(['greenhouse:d', 'greenhouse:e', 'greenhouse:f']);
    // Nothing else fits: it is given all the same.
    w.clock.now = new Date('2026-12-22T08:36:00Z');
    await w.run();
    expect(keys()).toEqual(['greenhouse:acmehq']);
  });

  it.each([
    ['2026-12-13', 'greenhouse:other'],
    ['2026-12-12', 'greenhouse:acme'],
  ])('an employer picked on %s: %s comes first on the 20th', async (past, first) => {
    const w = await world([
      { slug: 'acme', over: { postedAt: '2026-12-19' } },
      { slug: 'other', over: { postedAt: '2026-12-11' } },
      // One pick is left to give: the other two places go to a role of a higher priority.
      { slug: 'x', over: { title: 'Data Engineer' } },
      { slug: 'y', over: { title: 'Data Engineer' } },
    ]);
    const { profile } = inputs();
    w.deps.inputs = async () =>
      inputs({
        roles: [
          ...profile.roles,
          {
            roleId: 'R2',
            title: 'Data Engineer',
            altTitles: [],
            seniority: [],
            exclude: [],
            priority: 90,
          },
        ],
      });
    w.set('usage', {
      userId: USER,
      sk: `PICKS#${past}`,
      jobs: [{ jobId: 'gone', employers: ['board:lever:acme', 'name:acme'] }],
    });
    await w.run();
    expect(w.companies()).toContain(first);
    expect(w.companies()).toHaveLength(3);
  });

  it('a new day starts at 08:00 UTC, with other jobs', async () => {
    const w = await world(['a', 'b', 'c', 'd', 'e'].map((slug) => ({ slug })));
    await w.run();
    w.clock.now = new Date('2026-12-21T08:00:00Z');
    expect(await w.run()).toMatchObject({ outcome: 'saved', day: '2026-12-21', picked: 2 });
    expect(new Set(w.of('jobs').map((job) => job.jobId)).size).toBe(5);
  });

  it('runs at the same moment save one day between them', async () => {
    const w = await world(['a', 'b', 'c', 'd', 'e', 'f'].map((slug) => ({ slug })));
    const reports = await Promise.all([w.run(), w.run(), w.run(), w.run()]);
    expect(reports.map((r) => r.outcome).sort()).toEqual([
      'day_done',
      'day_done',
      'day_done',
      'saved',
    ]);
    expect(w.of('jobs')).toHaveLength(3);
    expect(w.of('audit')).toHaveLength(1);
  });

  it('a crawl that saves one of the jobs meanwhile: picks again without it', async () => {
    const w = await world([{ slug: 'a' }, { slug: 'b' }]);
    const save = w.deps.picks.save.bind(w.deps.picks);
    let crawled = false;
    w.deps.picks = Object.assign(Object.create(w.deps.picks), {
      save: (...args: Parameters<typeof save>) => {
        if (!crawled)
          w.set('jobs', { userId: USER, jobId: w.ids[0], status: 'new', title: 'Crawled' });
        crawled = true;
        return save(...args);
      },
    });
    expect(await w.run()).toMatchObject({ outcome: 'saved', picked: 1 });
    expect(w.items.get(`jobs|${USER}|${w.ids[0]}`)).toMatchObject({ title: 'Crawled' });
    expect(w.items.get(`jobs|${USER}|${w.ids[0]}`)).not.toHaveProperty('pickedOn');
  });

  it('gives up, to be tried again, when the jobs never stop changing', async () => {
    const w = await world([{ slug: 'a' }]);
    w.deps.picks = Object.assign(Object.create(w.deps.picks), { save: async () => 'changed' });
    await expect(w.run()).rejects.toThrow('kept changing');
  });
});

describe('a file that cannot be read (#551)', () => {
  const shard = shardKey({ country: 'us', field: 'it', family: 'software' }, '1-0');
  const saysNothing = async (w: Awaited<ReturnType<typeof world>>) => {
    await expect(w.run()).rejects.toThrow();
    expect([...w.items]).toEqual([]);
  };

  it('missing, damaged, or refused: throws, saves no day, and the next try reads it again', async () => {
    const w = await world([{ slug: 'a' }]);
    const good = w.files.get(shard) as string;
    w.files.delete(shard);
    await saysNothing(w);
    w.files.set(shard, 'not a file');
    await saysNothing(w);
    w.files.set(shard, good);
    w.get.mockRejectedValueOnce(new Error('AccessDenied'));
    await saysNothing(w);
    expect(await w.run()).toMatchObject({ outcome: 'saved', picked: 1 });
  });

  it('a damaged manifest: the same', async () => {
    const w = await world([{ slug: 'a' }]);
    w.files.set(manifestKey('us', 'it'), '{}');
    await saysNothing(w);
  });

  it('nothing published yet for the person’s countries: no day is saved, and no failure', async () => {
    const w = await world([{ slug: 'a' }]);
    w.files.clear();
    expect(await w.run()).toMatchObject({ outcome: 'not_published' });
    expect([...w.items]).toEqual([]);
  });

  it('reads the files once for many people, and again after the cache’s time', async () => {
    const w = await world([{ slug: 'a' }]);
    await Promise.resolve(w.run());
    await pickForPerson('00000000-0000-4000-8000-000000000002', w.deps);
    expect(w.get).toHaveBeenCalledTimes(2);
    w.clock.now = new Date(w.clock.now.getTime() + POOL_CACHE_MS);
    await pickForPerson('00000000-0000-4000-8000-000000000003', w.deps);
    expect(w.get).toHaveBeenCalledTimes(4);
  });
});

describe('who and when not (#551)', () => {
  const nothing = async (over: Partial<DailyPicksDeps>, outcome: string) => {
    const w = await world([{ slug: 'a' }], over);
    expect(await w.run()).toEqual({ outcome, day: '2026-12-20' });
    expect([...w.items]).toEqual([]);
    return w;
  };

  it('switched off: reads nothing of the person or the catalog', async () => {
    const person = vi.fn();
    const w = await nothing(
      { setting: async () => dailyPicksSwitch.parse({}), inputs: person, switches: person },
      'off',
    );
    expect(person).not.toHaveBeenCalled();
    expect(w.get).not.toHaveBeenCalled();
  });

  it('the catalog off, or the cost mode paused: off', async () => {
    await nothing({ switches: async () => catalogSwitches.parse({}) }, 'off');
    await nothing({ limits: async () => ({ ...DEFAULT_CRAWL_LIMITS, costMode: 'paused' }) }, 'off');
  });

  it('a setting that cannot be read: throws, never a guess', async () => {
    const down = async () => {
      throw new Error('SSM');
    };
    for (const over of [
      { setting: down },
      { switches: down },
      {
        premium: down,
        setting: async () => dailyPicksSwitch.parse({ enabled: true, audience: 'premium' }),
      },
    ]) {
      const w = await world([{ slug: 'a' }], over);
      await expect(w.run()).rejects.toThrow('SSM');
      expect([...w.items]).toEqual([]);
    }
  });

  it('premium only (the default, 0035 as amended, #551): a free account gets none, a premium one does', async () => {
    const setting = async () => dailyPicksSwitch.parse({ enabled: true });
    await nothing({ setting }, 'not_eligible');
    const w = await world([{ slug: 'a' }], { setting, premium: async () => new Set([USER]) });
    expect(await w.run()).toMatchObject({ outcome: 'saved', picked: 1 });
  });

  it('everyone: a free account gets them, and nobody’s tier is asked', async () => {
    const premium = vi.fn();
    const setting = async () => dailyPicksSwitch.parse({ enabled: true, audience: 'everyone' });
    const w = await world([{ slug: 'a' }], { setting, premium });
    expect(await w.run()).toMatchObject({ outcome: 'saved', picked: 1 });
    expect(premium).not.toHaveBeenCalled();
  });

  it('no active role (or an account deleted meanwhile): no day is saved', async () => {
    await nothing({ inputs: async () => inputs({ roles: [] }) }, 'no_role');
  });

  it('#549: a person who said they are not looking gets none, and no day is saved', async () => {
    // #546: nor an email, though they chose it.
    const email = vi.fn(async () => 'sent' as const);
    const w = await nothing(
      { inputs: async () => ({ ...inputs(), searchStatus: 'not_looking' }), email },
      'not_looking',
    );
    expect(email).not.toHaveBeenCalled();
    // Saying they look again: the same day's run picks for them, and emails them.
    w.deps.inputs = async () => ({ ...inputs(), searchStatus: 'exploring' });
    expect(await w.run()).toMatchObject({ outcome: 'saved', picked: 1, email: 'sent' });
    expect(email).toHaveBeenCalledTimes(1);
  });

  it('#700: away more than 30 days: no picks, no email, no day saved; a visit brings them back', async () => {
    const email = vi.fn(async () => 'sent' as const);
    const inputsRead = vi.fn(async () => inputs());
    // Last seen 2026-11-19: 31 days before the picks day.
    const w = await nothing(
      { seenOn: async () => '2026-11-19', email, inputs: inputsRead },
      'inactive',
    );
    expect(email).not.toHaveBeenCalled();
    // Nothing of the person is read past the visit.
    expect(inputsRead).not.toHaveBeenCalled();
    expect(w.get).not.toHaveBeenCalled();
    // Exactly 30 days away still gets them.
    const edge = await world([{ slug: 'a' }], { seenOn: async () => '2026-11-20' });
    expect(await edge.run()).toMatchObject({ outcome: 'saved', picked: 1 });
    // They visit (the API records today): the same day's run picks for them, and emails them.
    w.deps.seenOn = async () => '2026-12-20';
    expect(await w.run()).toMatchObject({ outcome: 'saved', picked: 1, email: 'sent' });
    expect(email).toHaveBeenCalledTimes(1);
  });

  it('#700: no visit recorded counts as one on the day visits began to be kept', async () => {
    const w = await world([{ slug: 'a' }], { seenOn: async () => undefined });
    expect(await w.run()).toMatchObject({ outcome: 'saved', picked: 1 });
    // 31 days after that day, still none recorded: paused.
    const later = await world([{ slug: 'a' }], { seenOn: async () => undefined });
    later.clock.now = new Date('2027-01-23T09:00:00.000Z');
    expect(await later.run()).toEqual({ outcome: 'inactive', day: '2027-01-23' });
  });

  it('#700: tries again when the last visit cannot be read', async () => {
    const w = await world([{ slug: 'a' }], {
      seenOn: async () => {
        throw new Error('throttled');
      },
    });
    await expect(w.run()).rejects.toThrow('throttled');
    expect([...w.items]).toEqual([]);
  });

  it('no place saved, or none in a launched country: no day is saved', async () => {
    const { search } = inputs().profile;
    const at = (country?: string) => async () =>
      inputs({
        search: {
          ...(search as NonNullable<typeof search>),
          locations: country ? [{ country }] : [],
        },
      });
    await nothing({ inputs: at() }, 'no_country');
    await nothing({ inputs: at('IN') }, 'no_country');
  });

  it('no place saved: the person’s own country, whole, as the first jobs take it', async () => {
    const { search } = inputs().profile;
    const none = { ...(search as NonNullable<typeof search>), locations: [] };
    const w = await world([{ slug: 'a' }, { slug: 'b' }, { slug: 'c' }, { slug: 'd' }], {
      inputs: async () => ({ ...inputs({ search: none }), homeCountry: 'US' }),
    });
    expect(await w.run()).toMatchObject({ outcome: 'saved', picked: 3 });
    // Lives in a country not launched: still none.
    await nothing(
      { inputs: async () => ({ ...inputs({ search: none }), homeCountry: 'IN' }) },
      'no_country',
    );
  });

  it('a saved place wins over the person’s own country; an empty role list is open to any', () => {
    const [role] = inputs().profile.roles;
    const r = role as NonNullable<typeof role>;
    const saved = withHomeCountry({ ...inputs(), homeCountry: 'GB' });
    expect(countriesWanted(saved.profile)).toEqual(['US']);
    const { search } = inputs().profile;
    const open = withHomeCountry({
      ...inputs({
        roles: [{ ...r, locations: [] }],
        search: { ...(search as NonNullable<typeof search>), locations: [] },
      }),
      homeCountry: 'uk',
    });
    expect(countriesWanted(open.profile)).toEqual(['GB']);
    expect(withHomeCountry(inputs({ search: undefined })).profile.search).toBeUndefined();
  });

  it('takes a role’s own places before the settings’', () => {
    const [role] = inputs().profile.roles;
    const roles = [{ ...(role as NonNullable<typeof role>), locations: [{ country: 'uk' }] }];
    expect(countriesWanted(inputs({ roles }).profile)).toEqual(['GB']);
  });

  it('stops at its bound, and says so', async () => {
    const w = await world(
      Array.from({ length: CHECKED_AT_MOST + 60 }, (_, i) => ({ slug: `s${i}` })),
    );
    for (const id of w.ids) w.set('jobs', { userId: USER, jobId: id });
    expect(await w.run()).toMatchObject({ picked: 0, stoppedEarly: true });
  });
});

describe('only the files a person’s roles need (#699)', () => {
  /** A published layout: per country, the families of `it` and their shard counts. */
  const layout = {
    us: { software: 2, data: 1, qa: 1 },
    gb: { software: 1, data: 1 },
  } as const;

  /** The catalog split by country and family, each file holding one posting of its own. */
  async function split(w: Awaited<ReturnType<typeof world>>) {
    w.files.clear();
    const keys: string[] = [];
    for (const [country, families] of Object.entries(layout)) {
      const manifest: Record<string, unknown> = {};
      for (const [family, shards] of Object.entries(families)) {
        const files: Record<string, { seq: number; jobs: number }> = {};
        for (let i = 0; i < shards; i++) {
          const name = `${shards}-${i}`;
          const { line } = await posting({
            slug: `${country}-${family}-${i}`,
            over: {
              family,
              title: family === 'data' ? 'Data Engineer' : 'Backend Engineer',
              countries: [country.toUpperCase()],
            },
          });
          const key = shardKey({ country, field: 'it', family }, name);
          w.files.set(key, shardText({ seq: 1, lines: [line], gone: [] }));
          keys.push(key);
          files[name] = { seq: 1, jobs: 1 };
        }
        manifest[family] = { seq: 1, shards, files, jobs: shards, updatedAt: NOW };
      }
      w.files.set(
        manifestKey(country, 'it'),
        JSON.stringify({ v: 1, country, field: 'it', updatedAt: NOW, families: manifest }),
      );
    }
    return keys;
  }

  const role = (title: string, over: Partial<FitInputs['profile']['roles'][number]> = {}) => ({
    roleId: title,
    title,
    altTitles: [],
    seniority: [],
    exclude: [],
    priority: 50,
    ...over,
  });
  const reads = (w: Awaited<ReturnType<typeof world>>) =>
    w.get.mock.calls.map(([key]) => key as string).sort();
  const us = (family: string, shard = '1-0') =>
    shardKey({ country: 'us', field: 'it', family }, shard);

  it('a US software role reads the US software files alone, and the picks are the same', async () => {
    const w = await world([]);
    await split(w);
    w.deps.inputs = async () => inputs({ roles: [role('Senior Backend Engineer')] });
    expect(await w.run()).toMatchObject({ outcome: 'saved', fitting: 2 });
    expect(reads(w)).toEqual([
      manifestKey('us', 'it'),
      us('software', '2-0'),
      us('software', '2-1'),
    ]);
  });

  it('a title of another family, or another country, adds its files', async () => {
    const w = await world([]);
    await split(w);
    w.deps.inputs = async () =>
      inputs({
        roles: [
          role('Backend Engineer', { altTitles: ['Data Engineer'] }),
          role('QA Engineer', { locations: [{ country: 'UK' }] }),
        ],
      });
    await w.run();
    expect(reads(w)).toEqual(
      [
        manifestKey('gb', 'it'),
        manifestKey('us', 'it'),
        us('data'),
        us('software', '2-0'),
        us('software', '2-1'),
        // The UK role's family has no file there: its manifest alone is read.
      ].sort(),
    );
  });

  it('a role whose family cannot be known reads all of the field’s files, never none', async () => {
    const w = await world([]);
    const keys = await split(w);
    w.deps.inputs = async () => inputs({ roles: [role('Engineer')] });
    await w.run();
    expect(reads(w)).toEqual(
      [manifestKey('us', 'it'), ...keys.filter((key) => key.includes('/us/'))].sort(),
    );
  });

  it('keeps each file by its key: the next role reads only what it adds', async () => {
    const w = await world([]);
    await split(w);
    w.deps.inputs = async () => inputs({ roles: [role('Backend Engineer')] });
    await w.run();
    w.get.mockClear();
    w.deps.inputs = async () =>
      inputs({ roles: [role('Backend Engineer', { altTitles: ['Data Engineer'] })] });
    await pickForPerson('00000000-0000-4000-8000-000000000002', w.deps);
    expect(reads(w)).toEqual([us('data')]);
  });

  it('places a role title as the catalog placed its jobs', () => {
    expect(familyOf('Senior Backend Engineer')).toEqual({ field: 'it', family: 'software' });
    expect(familyOf('Machine Learning Engineer')).toEqual({ field: 'it', family: 'data' });
    expect(familyOf('Engineer').family).toBeUndefined();
  });

  it('lists each country’s field once, with its families or none for all', () => {
    const parts = poolParts(
      inputs({
        roles: [
          role('Backend Engineer'),
          role('Data Scientist'),
          role('Engineer', { locations: [{ country: 'GB' }, { country: 'IN' }] }),
        ],
      }).profile,
      { countries: ['US', 'GB'], fields: ['it'] },
      familyOf,
    );
    expect(parts).toEqual([
      { country: 'GB', field: 'it' },
      { country: 'US', field: 'it', families: new Set(['software', 'data']) },
    ]);
  });
});

describe('the message (#551)', () => {
  const record = (body: string) => ({ body, attributes: {} }) as never;

  it('refuses one that is no person', async () => {
    const w = await world([]);
    for (const body of ['x', '{}', '{"userId":"a"}', '{"plan":false}']) {
      await expect(processRecord(record(body), w.deps)).rejects.toThrow('Malformed message');
    }
  });

  it('the daily one queues the people, and picks nothing itself', async () => {
    const send = vi.fn(async () => {});
    const w = await world([{ slug: 'a' }], { send });
    await processRecord(record('{"plan":true}'), w.deps);
    expect(send).toHaveBeenCalledExactlyOnceWith([USER]);
    expect([...w.items]).toEqual([]);
  });

  it('logs counts, never the person', async () => {
    const w = await world([{ slug: 'a' }]);
    const said: string[] = [];
    const spies = [
      vi.spyOn(console, 'info').mockImplementation((...args) => void said.push(args.join(' '))),
      vi.spyOn(process.stdout, 'write').mockImplementation((text) => {
        said.push(String(text));
        return true;
      }),
    ];
    await processRecord(record(JSON.stringify({ userId: USER })), w.deps);
    for (const spy of spies) spy.mockRestore();
    expect(said.join('\n')).toContain('"outcome":"saved"');
    for (const word of [USER, 'Backend', 'greenhouse', w.ids[0]]) {
      expect(said.join('\n')).not.toContain(word);
    }
  });
});

describe('the daily run (#551)', () => {
  const people = Array.from({ length: 23 }, (_, i) => `u${i}`);
  const plan = async (setting: object, over = {}) => {
    const send = vi.fn(async (_ids: string[]) => {});
    const report = await planPicks({
      setting: async () => dailyPicksSwitch.parse(setting),
      switches: async () => ON,
      premium: async () => new Set(['u3', 'without-a-role']),
      people: async () => new Set(people),
      send,
      ...over,
    });
    return { report, send };
  };

  it('off: queues nobody, and reads nobody', async () => {
    const asked = vi.fn();
    const { send } = await plan({}, { people: asked, switches: asked, premium: asked });
    expect(send).not.toHaveBeenCalled();
    expect(asked).not.toHaveBeenCalled();
  });

  it('the catalog off: queues nobody', async () => {
    const { report } = await plan(
      { enabled: true },
      { switches: async () => catalogSwitches.parse({}) },
    );
    expect(report.queued).toBe(0);
  });

  it('premium (the default, #551): only premium people with a role', async () => {
    const { send } = await plan({ enabled: true });
    expect(send.mock.calls).toEqual([[['u3']]]);
  });

  it('everyone: each person with a role once, 10 at a time', async () => {
    const { report, send } = await plan({ enabled: true, audience: 'everyone' });
    expect(report.queued).toBe(23);
    expect(send.mock.calls.map(([ids]) => ids.length)).toEqual([10, 10, 3]);
    expect(send.mock.calls.flatMap(([ids]) => ids)).toEqual(people);
  });

  it('fails when a person was not queued, so the message is tried again', async () => {
    const send = vi.fn().mockRejectedValue(new Error('not queued'));
    await expect(plan({ enabled: true, audience: 'everyone' }, { send })).rejects.toThrow(
      'not queued',
    );
  });
});

describe('who is premium (#551)', () => {
  it('lists the group’s pages, by ID, and keeps them 5 minutes', async () => {
    let at = 0;
    const user = (sub: string) => ({ Attributes: [{ Name: 'sub', Value: sub }] });
    const send = vi
      .fn()
      .mockResolvedValueOnce({ Users: [user('a')], NextToken: 'n' })
      .mockResolvedValueOnce({ Users: [user('b'), {}] })
      .mockResolvedValue({ Users: [] });
    const members = premiumMembers({ send } as never, 'pool', () => at);
    expect([...(await members())]).toEqual(['a', 'b']);
    await members();
    expect(send).toHaveBeenCalledTimes(2);
    at = 5 * 60_000;
    expect((await members()).size).toBe(0);
  });
});
