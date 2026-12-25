import {
  BROUGHT_PER_COMPANY,
  companyLimitFor,
  compareRank,
  type RankedJob,
  rankedJobSchema,
  toRankedJob,
} from '@jobdeputy/shared';
import { describe, expect, it, vi } from 'vitest';
import { applyCompanyLimit } from '../src/relevance/company-limit.js';
import { fitJobs, rankCompany } from '../src/relevance/fit.js';

const j = (jobId: string, p = 50, t?: string): RankedJob => ({ jobId, p, ...(t ? { t } : {}) });

describe('compareRank', () => {
  it('orders by role priority, then newest posting (unknown last), then ID', () => {
    const jobs = [
      j('e', 50),
      j('d', 50, '2026-09-01'),
      j('c', 90),
      j('b', 50, '2026-09-20'),
      j('a', 50),
    ];
    expect(jobs.sort(compareRank).map((x) => x.jobId)).toEqual(['c', 'b', 'd', 'a', 'e']);
  });
});

describe('titles that only have the role’s words (#760)', () => {
  it('go after ones that name it, within a score and a priority, and before the date', () => {
    const jobs: RankedJob[] = [
      { jobId: 'words-new', p: 50, w: true, t: '2026-12-20' },
      { jobId: 'names-old', p: 50, t: '2026-12-01' },
      { jobId: 'words-high', p: 90, w: true },
      { jobId: 'words-scored', p: 50, s: 80, w: true },
      { jobId: 'names-scored', p: 50, s: 80 },
      { jobId: 'names-scored-low', p: 50, s: 60 },
    ];
    expect(jobs.sort(compareRank).map((x) => x.jobId)).toEqual([
      'names-scored',
      'words-scored',
      'names-scored-low',
      'words-high',
      'names-old',
      'words-new',
    ]);
  });

  it('is stored with the company’s jobs, and read from a page’s cursor', () => {
    const words: RankedJob = { jobId: 'a', p: 10, w: true };
    const { shown } = applyCompanyLimit({}, new Set(['a']), [words], 1);
    expect(shown).toEqual({ a: { p: 10, w: true } });
    // Another page's job that names the role takes the place, though it is no newer.
    const names: RankedJob = { jobId: 'b', p: 10 };
    expect(applyCompanyLimit(shown, new Set(['b']), [names], 1)).toEqual({
      shown: { b: { p: 10 } },
      counted: ['b'],
      overLimit: [],
      pushedOut: ['a'],
    });
    const id = 'a'.repeat(32);
    const read = rankedJobSchema.parse({ jobId: id, p: 10, w: true });
    expect(toRankedJob(read)).toEqual({ jobId: id, p: 10, w: true });
    // One saved before this field reads as it did.
    expect(toRankedJob(rankedJobSchema.parse({ jobId: id, p: 10 }))).toEqual({ jobId: id, p: 10 });
  });

  it('a crawl gives the company’s places to the jobs that name the role', async () => {
    const posting = (jobId: string, title: string, postedAt: string, origin?: 'pasted') =>
      ({
        jobId,
        companyKey: 'greenhouse:acme',
        title,
        postedAt,
        locations: [],
        ...(origin ? { origin } : {}),
      }) as unknown as Parameters<typeof fitJobs>[1][number];
    const store = { get: async () => ({ shown: {}, version: 0 }), put: async () => undefined };
    const roles = [
      {
        roleId: 'r1',
        title: 'Data engineer',
        altTitles: [],
        priority: 50,
        seniority: [],
        exclude: [],
      },
    ];
    const inputs = { profile: { roles, skills: [] }, companyLimit: 2 } as unknown as Parameters<
      typeof fitJobs
    >[2];
    const result = await fitJobs(
      'u',
      [
        posting('center', 'Data Center Engineer', '2026-12-20'),
        posting('names', 'Data Engineer', '2026-12-02'),
        posting('split', 'Software Engineer, Data', '2026-12-01'),
      ],
      inputs,
      store,
      async () => new Set(),
    );
    expect(result.ranked).toEqual(['names', 'split', 'center']);
    expect(result.jobs.map((x) => [x.jobId, x.fit?.limitState])).toEqual([
      ['center', 'over_limit'],
      ['names', 'counted'],
      ['split', 'counted'],
    ]);
    // A job the person brought is their choice, whatever its title.
    const brought = await fitJobs(
      'u',
      [posting('mine', 'Data Center Engineer', '2026-12-20', 'pasted')],
      inputs,
      store,
      async () => new Set(),
    );
    expect(brought.jobs[0]?.fit?.filter).not.toHaveProperty('wordsOnly');
  });
});

describe('a job the person put aside, at a crawl (#1037)', () => {
  const posting = (jobId: string, title = 'Data Engineer') =>
    ({ jobId, companyKey: 'greenhouse:acme', title, locations: [] }) as unknown as Parameters<
      typeof fitJobs
    >[1][number];
  const roles = [
    {
      roleId: 'r1',
      title: 'Data engineer',
      altTitles: [],
      priority: 50,
      seniority: [],
      exclude: [],
    },
  ];
  const inputs = { profile: { roles, skills: [] }, companyLimit: 2 } as unknown as Parameters<
    typeof fitJobs
  >[2];

  it('takes no place at its company, isn’t scored or counted, and the next job comes in', async () => {
    const put = vi.fn(async () => undefined);
    // Still in the company's list (put aside while this crawl read the page).
    const store = { get: async () => ({ shown: { a: { p: 50 }, b: { p: 50 } }, version: 3 }), put };
    const among = vi.fn(async () => new Set(['a']));
    const result = await fitJobs(
      'u',
      [posting('a'), posting('b'), posting('c'), posting('d'), posting('x', 'Florist')],
      inputs,
      store,
      among,
    );
    // Asked only of the jobs the filter keeps.
    expect(among).toHaveBeenCalledWith('u', ['a', 'b', 'c', 'd']);
    expect(put).toHaveBeenCalledWith('u', 'greenhouse:acme', { b: { p: 50 }, c: { p: 50 } }, 3);
    expect(result).toMatchObject({ relevant: 3, overLimit: 1, ranked: ['b', 'c', 'd'] });
    expect(result.jobs.map((j) => [j.jobId, j.fit?.limitState])).toEqual([
      ['a', undefined],
      ['b', 'counted'],
      ['c', 'counted'],
      ['d', 'over_limit'],
      ['x', undefined],
    ]);
  });

  it('reads no marks when the filter keeps nothing', async () => {
    const among = vi.fn(async () => new Set<string>());
    const store = { get: async () => ({ shown: {}, version: 0 }), put: async () => undefined };
    await fitJobs('u', [posting('x', 'Florist')], inputs, store, among);
    expect(among).not.toHaveBeenCalled();
  });
});

describe('the leave-out settings at a crawl (#1036)', () => {
  it('hide what a crawl read, never a job the person brought', async () => {
    const posting = (jobId: string, over: object = {}) =>
      ({
        jobId,
        companyKey: 'greenhouse:acme',
        title: 'Data Engineer',
        locations: [],
        ...over,
      }) as unknown as Parameters<typeof fitJobs>[1][number];
    const store = { get: async () => ({ shown: {}, version: 0 }), put: async () => undefined };
    const search = {
      locations: [],
      workplace: [],
      employmentTypes: [],
      seniority: [],
      excludeKeywords: [],
      excludeCompanies: ['Acme, Inc.'],
    };
    const inputs = {
      profile: { roles: [], skills: [], search },
      companyLimit: 3,
    } as unknown as Parameters<typeof fitJobs>[2];
    const result = await fitJobs(
      'u',
      [
        posting('board'),
        posting('named', { companyName: 'ACME' }),
        posting('other', { companyKey: 'greenhouse:beta' }),
        posting('mine', { companyKey: 'name:acme', companyName: 'Acme', origin: 'pasted' }),
      ],
      inputs,
      store,
      async () => new Set(),
    );
    expect(result.jobs.map((x) => [x.jobId, x.fit?.filter.state])).toEqual([
      ['board', 'not_relevant'],
      ['named', 'not_relevant'],
      ['other', 'candidate'],
      ['mine', 'candidate'],
    ]);
    expect(result.jobs[0]?.fit?.filter.reasons).toEqual(['company_left_out']);
  });
});

describe('compareRank with scores (T08d)', () => {
  it('scored jobs first by score, then unscored ones by priority', () => {
    const jobs: RankedJob[] = [
      { jobId: 'unscored-top', p: 100 },
      { jobId: 'scored-low', p: 10, s: 31 },
      { jobId: 'scored-high', p: 10, s: 90 },
      { jobId: 'scored-tie', p: 50, s: 90 },
    ];
    expect([...jobs].sort(compareRank).map((j) => j.jobId)).toEqual([
      'scored-tie',
      'scored-high',
      'scored-low',
      'unscored-top',
    ]);
  });

  it('keeps the score in the shown list, so later crawls rank against it', () => {
    const result = applyCompanyLimit(
      { old: { p: 99 } },
      new Set(['a']),
      [{ jobId: 'a', p: 10, s: 40 }],
      1,
    );
    expect(result.shown).toEqual({ a: { p: 10, s: 40 } });
    expect(result.pushedOut).toEqual(['old']);
  });
});

describe('applyCompanyLimit', () => {
  it('shows the best candidates up to the limit and hides the rest', () => {
    const result = applyCompanyLimit(
      {},
      new Set(['a', 'b', 'c', 'x']),
      [j('a', 10), j('b', 90), j('c', 50)],
      2,
    );
    expect(result).toEqual({
      shown: { b: { p: 90 }, c: { p: 50 } },
      counted: ['b', 'c'],
      overLimit: ['a'],
      pushedOut: [],
    });
  });

  it('jobs other pages listed keep competing; a better one pushes them out', () => {
    const previous = { old1: { p: 50, t: '2026-09-01' }, old2: { p: 30 } };
    const result = applyCompanyLimit(previous, new Set(['n']), [j('n', 50, '2026-09-25')], 2);
    expect(result.shown).toEqual({
      n: { p: 50, t: '2026-09-25' },
      old1: { p: 50, t: '2026-09-01' },
    });
    expect(result.counted).toEqual(['n']);
    expect(result.pushedOut).toEqual(['old2']);
  });

  it('a job this crawl read and dropped leaves the list, freeing its place', () => {
    const previous = { gone: { p: 90 }, kept: { p: 10 } };
    const result = applyCompanyLimit(previous, new Set(['gone', 'new']), [j('new', 20)], 2);
    expect(result.shown).toEqual({ new: { p: 20 }, kept: { p: 10 } });
    expect(result.pushedOut).toEqual([]);
  });

  it('ranks the same job again with what this crawl read (it is not counted twice)', () => {
    const result = applyCompanyLimit({ a: { p: 10 } }, new Set(['a']), [j('a', 90)], 1);
    expect(result).toMatchObject({ shown: { a: { p: 90 } }, counted: ['a'], overLimit: [] });
  });

  it('a lower limit trims what was shown; nothing read means nothing changes', () => {
    const previous = { a: { p: 90 }, b: { p: 50 }, c: { p: 10 } };
    const lower = applyCompanyLimit(previous, new Set(), [], 1);
    expect(lower.shown).toEqual({ a: { p: 90 } });
    expect(lower.pushedOut).toEqual(['b', 'c']);
    expect(applyCompanyLimit(previous, new Set(), [], 3).shown).toEqual(previous);
  });
});

describe('rankCompany: a brought employer (#385)', () => {
  it('shows every brought job up to BROUGHT_PER_COMPANY, whatever the person’s limit', async () => {
    const store = {
      get: async () => ({ shown: { a: { p: 100 }, b: { p: 100 }, c: { p: 100 } }, version: 1 }),
      put: async () => undefined,
    };
    const result = await rankCompany(store, 'u', 'name:acme', new Set(['d']), [j('d', 100)], 3);
    expect(result.counted).toEqual(['d']);
    expect(result.pushedOut).toEqual([]);
    expect(companyLimitFor('name:acme', 3)).toBe(BROUGHT_PER_COMPANY);
    expect(companyLimitFor('greenhouse:acme', 3)).toBe(3);
    const board = await rankCompany(store, 'u', 'greenhouse:acme', new Set(['d']), [j('d', 10)], 3);
    expect(board.overLimit).toEqual(['d']);
  });
});
