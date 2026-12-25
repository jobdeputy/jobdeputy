import { manifestKey, type SnapshotLine, shardKey, shardText } from '@jobdeputy/catalog';
import { type FilterProfile, jobFilter } from '@jobdeputy/catalog/filter';
import { type CatalogSwitches, catalogSwitches, searchCountsSchema } from '@jobdeputy/shared';
import { describe, expect, it, vi } from 'vitest';
import { IT_FAMILIES } from '../../../packages/catalog/src/classify/packs/it.js';
import {
  CatalogUnavailableError,
  catalogSearcher,
  SEARCH_CACHE_MS,
  SEARCH_FAMILIES,
  SHORT_FORMS,
  searchWords,
  spread,
  titleWords,
} from '../src/catalog-search.js';

const line = (id: string, over: Partial<SnapshotLine> = {}): SnapshotLine => ({
  boardKey: 'greenhouse:acme',
  jobId: id,
  title: 'Backend Engineer',
  jobUrl: `https://boards.greenhouse.io/acme/jobs/${id}`,
  companyName: 'Acme',
  locations: [{ text: 'Seattle, WA', city: 'Seattle', region: 'WA', country: 'US' }],
  countries: ['US'],
  field: 'it',
  family: 'software',
  occ: { method: 'rule', confidence: 1 },
  classifierVersion: 5,
  firstSeenAt: '2026-12-01T00:00:00.000Z',
  changedAt: '2026-12-01T00:00:00.000Z',
  rev: 1,
  dupKey: id,
  hasDescription: false,
  source: { adapter: 'greenhouse' },
  seq: 1,
  ...over,
});

const ON = catalogSwitches.parse({
  enabled: true,
  adapters: { greenhouse: { enabled: true } },
  launched: { fields: ['it'], countries: ['US', 'GB'] },
});

/** A published country: each family one file, as the publisher writes it. */
function published(families: Record<string, SnapshotLine[]>, country = 'us') {
  const files = new Map<string, string>();
  const manifest = {
    v: 1,
    country,
    field: 'it',
    updatedAt: '2026-12-01T00:00:00.000Z',
    families: Object.fromEntries(
      Object.entries(families).map(([family, lines]) => {
        files.set(
          shardKey({ country, field: 'it', family }, '1-0'),
          shardText({ seq: 1, lines, gone: [] }),
        );
        const jobs = lines.length;
        return [
          family,
          { seq: 1, shards: 1, files: { '1-0': { seq: 1, jobs } }, jobs, updatedAt: 'x' },
        ];
      }),
    ),
  };
  files.set(manifestKey(country, 'it'), JSON.stringify(manifest));
  return files;
}

function searcher(files: Map<string, string>, switches: CatalogSwitches = ON, cacheJobs?: number) {
  const state = { now: 0, switches };
  const get = vi.fn(async (key: string) => {
    const text = files.get(key);
    return text === undefined ? undefined : { text, version: 'v' };
  });
  const search = catalogSearcher({
    switches: async () => state.switches,
    store: { get },
    now: () => state.now,
    ...(cacheJobs === undefined ? {} : { cacheJobs }),
  });
  return { search, get, state };
}

const ids = (answer: { jobs: { jobUrl: string }[] }) =>
  answer.jobs.map((job) => job.jobUrl.split('/').pop());

describe('the catalog search (#608)', () => {
  it('offers exactly the IT pack’s families', () => {
    expect([...SEARCH_FAMILIES].sort()).toEqual([...IT_FAMILIES].sort());
  });

  it('leaves out a job whose text refuses sponsorship only in the countries it is needed in (#548)', async () => {
    const refuses = { facets: { sponsorship: 'not_offered' } };
    const { search } = searcher(
      published({ software: [line('1', refuses), line('2', { ...refuses, facets: {} })] }),
    );
    expect(ids(await search({ country: 'US' }))).toEqual(['1', '2']);
    expect(ids(await search({ country: 'US', needsSponsorshipIn: ['GB'] }))).toEqual(['1', '2']);
    expect(ids(await search({ country: 'US', needsSponsorshipIn: ['GB', 'US'] }))).toEqual(['2']);
  });

  it('keeps to the links a caller accepts, in its count too (#548)', async () => {
    const { search } = searcher(published({ software: [line('1'), line('2')] }));
    const found = await search({ country: 'US', link: (url) => url.endsWith('/2') });
    expect(ids(found)).toEqual(['2']);
    expect(found.total).toBe(1);
  });

  it('gives a job’s summary and links, never the catalog’s own fields', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { level: 'senior', source: { adapter: 'greenhouse', credit: 'Via X' } }),
        ],
      }),
    );
    expect(await search({ country: 'us' })).toEqual({
      jobs: [
        {
          title: 'Backend Engineer',
          companyName: 'Acme',
          jobUrl: 'https://boards.greenhouse.io/acme/jobs/1',
          locations: ['Seattle, WA'],
          firstSeenAt: '2026-12-01T00:00:00.000Z',
          family: 'software',
          level: 'senior',
          credit: 'Via X',
        },
      ],
      total: 1,
      countries: ['US', 'GB'],
    });
  });

  it('filters by words, place, family, level, remote and sponsorship', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1'),
          line('2', { title: 'C++ Engineer', workplace: 'remote', level: 'senior' }),
          line('3', { companyName: 'Zürich Labs', locations: [{ text: 'Austin, TX' }] }),
          line('4', { facets: { sponsorship: 'not_offered' }, title: 'Go Developer' }),
          line('5', { facets: { sponsorship: 'offered' }, title: 'Google Ads Developer' }),
        ],
        data: [line('6', { family: 'data', title: 'Data Engineer' })],
      }),
    );
    const found = async (filters: object) =>
      ids(await search({ country: 'US', ...filters })).sort();
    expect(await found({})).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(await found({ query: 'engin' })).toEqual(['1', '2', '3', '6']);
    expect(await found({ query: 'c++' })).toEqual(['2']);
    expect(await found({ query: 'go' })).toEqual(['4']);
    expect(await found({ query: 'zurich backend' })).toEqual(['3']);
    expect(await found({ place: 'austin' })).toEqual(['3']);
    expect(await found({ family: 'data' })).toEqual(['6']);
    expect(await found({ level: 'senior' })).toEqual(['2']);
    expect(await found({ remote: true })).toEqual(['2']);
    expect(await found({ sponsor: 'sponsors' })).toEqual(['5']);
    expect(await found({ sponsor: 'not_wont' })).toEqual(['1', '2', '3', '5', '6']);
  });

  it('finds only jobs known to be hybrid, onsite, contract or part time (#900)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { workplace: 'hybrid', employmentType: 'full_time' }),
          line('2', { workplace: 'onsite', employmentType: 'contract' }),
          // Temporary work is on a contract (#929).
          line('21', { employmentType: 'temporary' }),
          line('27', { title: 'Freelance Backend Engineer' }),
          line('28', { title: 'Backend Engineer (Temporary, Remote)' }),
          line('29', { title: 'Temporary/Seasonal Backend Engineer' }),
          line('24', { title: 'High Temp Backend Engineer', employmentType: 'full_time' }),
          line('25', { title: 'Backend Engineer PRN', employmentType: 'internship' }),
          line('26', { title: 'Backend Engineer (Temp)', employmentType: 'full_time' }),
          line('23', { title: 'Temporary Works Backend Engineer', employmentType: 'full_time' }),
          line('22', { title: 'Full-Time Backend Engineer', employmentType: 'temporary' }),
          line('3', { title: 'Backend Engineer (Contract)' }),
          line('4', { title: 'Part-Time Backend Engineer' }),
          line('5'),
          line('17', { title: 'Temporary Backend Engineer' }),
          line('16', { title: 'Backend Engineer, Contract Pricing', employmentType: 'full_time' }),
          line('15', {
            title: 'Backend Engineer (Full or Part Time)',
            employmentType: 'part_time',
          }),
          line('13', { title: 'Backend Engineer (Contractor)', employmentType: 'full_time' }),
          line('14', { title: 'Backend Engineer, Fixed-Term' }),
          line('10', { title: 'Backend Engineer (Part-Time)', employmentType: 'full_time' }),
          line('11', { title: 'Backend Engineer Intern', employmentType: 'full_time' }),
          line('12', { title: 'Backend Engineer, Part-Time MBA Programs' }),
          line('6', { title: 'Backend Engineer, Smart Contract Platform' }),
          line('7', {
            title: 'Backend Engineer, Contract Management',
            employmentType: 'full_time',
          }),
          line('8', { title: 'Backend Engineer (Contract)', employmentType: 'full_time' }),
          line('9', {
            title: 'Backend Engineer, Full-Time or Part-Time',
            employmentType: 'full_time',
          }),
        ],
      }),
    );
    const found = async (asked: object) =>
      ids(await search({ country: 'US', query: 'backend engineer', ...asked })).sort();
    expect(await found({ workplace: 'hybrid' })).toEqual(['1']);
    expect(await found({ workplace: 'onsite' })).toEqual(['2']);
    expect(await found({ employmentType: 'contract' })).toEqual([
      '13',
      '14',
      '17',
      '2',
      '21',
      '22',
      '26',
      '27',
      '28',
      '29',
      '3',
      '8',
    ]);
    expect(await found({ employmentType: 'part_time' })).toEqual(['10', '15', '25', '4', '9']);
    // Most jobs don't say: full time leaves out only those that say something else.
    expect(await found({ employmentType: 'full_time' })).toEqual([
      '1',
      '12',
      '15',
      '16',
      '22',
      '27',
      '5',
      '6',
      '7',
      '9',
    ]);
    expect(await found({ limit: 50 })).toHaveLength(26);
  });

  it('leaves out the levels ruled out, by the title where no level is known (#1045)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Software Engineer', level: undefined }),
          line('2', { title: 'Senior Software Engineer', level: 'senior' }),
          line('3', { title: 'Staff+ Software Engineer', level: undefined }),
          line('4', { title: 'Software Engineer II', level: 'mid' }),
          line('5', { title: 'Software Engineer, Member of Technical Staff', level: undefined }),
        ],
      }),
    );
    const found = await search({
      country: 'US',
      query: 'software engineer',
      notLevel: ['senior', 'lead'],
    });
    expect(ids(found).sort()).toEqual(['1', '4', '5']);
  });

  it('finds a job that any of several lines finds, the best of them first (#1044)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { facets: { skills: ['Python'] }, firstSeenAt: '2026-12-05T00:00:00.000Z' }),
          line('2', { title: 'Python Developer' }),
          line('3', { title: 'Java Developer', facets: { skills: ['Python'] } }),
          line('4', { title: 'Rust Developer' }),
          line('5', { title: 'Python Intern' }),
        ],
      }),
    );
    const queries = ['java developer', 'python developer'];
    const found = await search({
      country: 'US',
      query: 'java or python developer',
      queries,
      skillsInText: true,
    });
    // Found by both lines, a job is listed once.
    expect(found.total).toBe(3);
    expect(ids(found).slice(0, 2).sort()).toEqual(['2', '3']);
    expect(ids(found)[2]).toBe('1');
    // The year is no word of the title, in these lines either.
    const interns = await search({
      country: 'US',
      query: 'java or python intern 2027',
      queries: ['java intern 2027', 'python intern 2027'],
    });
    expect(ids(interns)).toEqual(['5']);
  });

  it('finds a skill the job’s text asks for, after the titles, only when asked to (#909)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', {
            facets: { skills: ['Python', 'AWS'] },
            firstSeenAt: '2026-12-05T00:00:00.000Z',
          }),
          line('2', { title: 'Python Developer' }),
          line('3', { facets: { skills: ['Java'] } }),
          line('4', { title: 'Product Manager', facets: { skills: ['Python'] } }),
          line('5', { facets: { skills: 'Python' } }),
          line('6', { companyName: 'Stripe', facets: { skills: ['Python', 'Kafka'] } }),
          line('7', { title: 'Web Developer', facets: { skills: ['Kafka'] } }),
          line('9', { title: 'Software Engineer', facets: { skills: ['Rust'] } }),
          line('10', { title: 'Engineering Manager', facets: { skills: ['Rust'] } }),
          line('11', {
            title: 'Accountant',
            companyName: 'Acme Engineering',
            facets: { skills: ['Rust'] },
          }),
          line('12', { title: 'Software Engineering Internship', facets: { skills: ['Rust'] } }),
          line('8', { title: 'Site Reliability Engineer', facets: { skills: ['Kafka'] } }),
        ],
      }),
    );
    const found = async (query: string, skillsInText?: boolean) =>
      ids(await search({ country: 'US', query, skillsInText }));
    expect(await found('python developer')).toEqual(['2']);
    expect(await found('python developer', true)).toEqual(['2', '1', '6']);
    expect(await found('python developer at Stripe', true)).toEqual(['6']);
    expect(await found('python jobs at Stripe', true)).toEqual(['6']);
    // The other words are read in every way a search is.
    expect(await found('kafka web development', true)).toEqual(['7']);
    // A developer or engineer, not who leads them or works at an engineering firm.
    expect(await found('rust developer', true)).toEqual(['12', '9']);
    expect(await found('kafka sre', true)).toEqual(['8']);
    // An "and" between two skills is no word of a title.
    expect(await found('backend python and aws developer', true)).toEqual(['1']);
    expect((await found('kafka jobs', true)).sort()).toEqual(['6', '7', '8']);
    expect(await found('python and aws developer', true)).toEqual(['1']);
    expect((await found('python', true)).sort()).toEqual(['1', '2', '4', '6']);
    // The answer never lists them.
    const { jobs } = await search({ country: 'US', query: 'python', skillsInText: true });
    expect(JSON.stringify(jobs)).not.toContain('AWS');
  });

  it('finds the clearance a job’s text asks for, or any of them (#918)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { facets: { clearances: ['TS/SCI', 'Polygraph'] } }),
          line('2', { facets: { clearances: ['Secret'], skills: ['Python'] } }),
          line('3', { facets: { skills: ['Python'] } }),
        ],
      }),
    );
    const found = async (query: string) =>
      ids(await search({ country: 'US', query, skillsInText: true })).sort();
    expect(await found('ts/sci')).toEqual(['1']);
    expect(await found('security clearance backend engineer')).toEqual(['1', '2']);
    expect(await found('secret clearance python developer')).toEqual(['2']);
  });

  it('puts a match in the title first, then the newest, and pages without gaps', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { postedAt: '2026-12-01T00:00:00Z' }),
          line('2', { postedAt: '2026-12-05T00:00:00Z' }),
          line('3', { title: 'Developer', companyName: 'Backend Co', postedAt: '2026-12-09' }),
        ],
      }),
    );
    const first = await search({ country: 'US', query: 'backend', limit: 2 });
    expect([ids(first), first.total, first.nextOffset]).toEqual([['2', '1'], 3, 2]);
    const rest = await search({ country: 'US', query: 'backend', limit: 2, offset: 2 });
    expect([ids(rest), rest.nextOffset]).toEqual([['3'], undefined]);
  });

  it('leaves out duplicates, and links that are no web address', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1'),
          line('2', { dupOf: 'lever:acme#1' }),
          line('3', { jobUrl: 'javascript:alert(1)' }),
        ],
      }),
    );
    expect(ids(await search({ country: 'US' }))).toEqual(['1']);
  });

  it('shows nothing, and reads nothing, where the catalog is off or not launched', async () => {
    const files = published({ software: [line('1')] });
    const off = searcher(files, { ...ON, enabled: false });
    expect(await off.search({ country: 'US' })).toEqual({ jobs: [], total: 0, countries: [] });
    const unlaunched = searcher(files, { ...ON, launched: { fields: [], countries: ['US'] } });
    expect((await unlaunched.search({ country: 'US' })).countries).toEqual([]);
    const elsewhere = searcher(files);
    expect(await elsewhere.search({ country: 'IN' })).toEqual({
      jobs: [],
      total: 0,
      countries: ['US', 'GB'],
    });
    for (const { get } of [off, unlaunched, elsewhere]) expect(get).not.toHaveBeenCalled();
  });

  it('hides a source as soon as its adapter is switched off, cached jobs included', async () => {
    const { search, state } = searcher(
      published({
        software: [line('1'), line('2', { source: { adapter: 'lever' } })],
      }),
      { ...ON, adapters: { greenhouse: { enabled: true }, lever: { enabled: true } } },
    );
    expect((await search({ country: 'US' })).total).toBe(2);
    state.switches = ON;
    expect(ids(await search({ country: 'US' }))).toEqual(['1']);
  });

  it('reads a file again only once its time is up', async () => {
    const files = published({ software: [line('1')] });
    const { search, get, state } = searcher(files);
    const shard = shardKey({ country: 'us', field: 'it', family: 'software' }, '1-0');
    const reads = () => get.mock.calls.filter(([key]) => key === shard).length;
    await search({ country: 'US' });
    await search({ country: 'US' });
    expect(reads()).toBe(1);
    files.set(shard, shardText({ seq: 1, lines: [], gone: [] }));
    state.now = SEARCH_CACHE_MS;
    expect((await search({ country: 'US' })).total).toBe(0);
    expect(reads()).toBe(2);
  });

  it('answers from the other families when a file cannot be read, and says so', async () => {
    const files = published({ software: [line('1')], data: [line('2', { family: 'data' })] });
    files.set(shardKey({ country: 'us', field: 'it', family: 'data' }, '1-0'), 'not a file');
    const { search } = searcher(files);
    const answer = await search({ country: 'US' });
    expect([ids(answer), answer.partial]).toEqual([['1'], true]);
  });

  it('leaves out one malformed job, never its family', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1'),
          line('2', { source: undefined as never }),
          line('3', { locations: [null] as never }),
          line('4', { companyName: 7 as never }),
        ],
      }),
    );
    const answer = await search({ country: 'US' });
    expect([ids(answer), answer.partial]).toEqual([['1'], undefined]);
  });

  it('asks one place for every word', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { locations: [{ text: 'Portland, ME' }, { text: 'Salem, OR' }] }),
          line('2', { locations: [{ text: 'Austin, TX' }, { text: 'Portland, OR' }] }),
        ],
      }),
    );
    expect(ids(await search({ country: 'US', place: 'Portland, OR' }))).toEqual(['2']);
  });

  it('reads every file of a split family, and says so when one named is not there', async () => {
    const files = published({ software: [line('1')] });
    const at = { country: 'us', field: 'it', family: 'software' };
    const manifest = JSON.parse(files.get(manifestKey('us', 'it')) ?? '');
    manifest.families.software.shards = 2;
    manifest.families.software.files = { '2-0': { seq: 1, jobs: 1 }, '2-1': { seq: 1, jobs: 1 } };
    files.set(manifestKey('us', 'it'), JSON.stringify(manifest));
    files.set(shardKey(at, '2-0'), shardText({ seq: 1, lines: [line('1')], gone: [] }));
    files.set(shardKey(at, '2-1'), shardText({ seq: 1, lines: [line('2')], gone: [] }));
    expect(ids(await searcher(files).search({ country: 'US' })).sort()).toEqual(['1', '2']);
    files.delete(shardKey(at, '2-1'));
    expect((await searcher(files).search({ country: 'US' })).partial).toBe(true);
  });

  it('past the cap, still keeps the families it has room for', async () => {
    const two = [line('1'), line('2')];
    const { search, get } = searcher(published({ software: two, data: two }), ON, 3);
    await search({ country: 'US' });
    const before = get.mock.calls.length;
    await search({ country: 'US' });
    // The manifest, and the one family there was no room for.
    expect(get.mock.calls.length - before).toBe(2);
  });

  it('reads "UK" as GB, and a launched country with no file yet as no jobs', async () => {
    const { search } = searcher(published({ software: [line('1')] }, 'gb'));
    expect((await search({ country: 'uk' })).total).toBe(1);
    expect((await search({ country: 'US' })).total).toBe(0);
  });

  it('is unavailable while the switches can’t be read', async () => {
    const search = catalogSearcher({
      switches: async () => Promise.reject(new Error('ssm')),
      store: { get: async () => undefined },
      now: () => 0,
    });
    await expect(search({ country: 'US' })).rejects.toBeInstanceOf(CatalogUnavailableError);
  });

  it('counts a "Backend Dev" as a developer beside a skill, and no "Dev Manager" (#961)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Backend Dev', facets: { skills: ['Python'] } }),
          line('2', { title: 'Backend Engineer', facets: { skills: ['Python'] } }),
          line('3', { title: 'Dev Manager', facets: { skills: ['Python'] } }),
          line('5', { title: 'Business Development Intern', facets: { skills: ['Python'] } }),
          line('6', { title: 'DevRel Manager', facets: { skills: ['Python'] } }),
          line('8', { title: 'Research and Dev Engineer', facets: { skills: ['Java'] } }),
          line('9', { title: 'Research & Dev Technician', facets: { skills: ['Python'] } }),
          line('10', { title: 'Market Dev Rep', facets: { skills: ['Python'] } }),
          line('7', { title: 'Software Development Intern', facets: { skills: ['Go'] } }),
          line('4', { title: 'Backend Dev', facets: { skills: ['Java'] } }),
        ],
      }),
    );
    for (const query of ['python dev', 'python developer'])
      expect(
        (await search({ country: 'US', query, skillsInText: true })).jobs
          .map((job) => job.jobUrl.split('/').pop())
          .sort(),
      ).toEqual(['1', '2']);
    // As typed, "dev" starts "development".
    const { jobs } = await search({
      country: 'US',
      query: 'golang software dev intern',
      skillsInText: true,
    });
    expect(jobs.map((job) => job.jobUrl.split('/').pop())).toEqual(['7']);
  });

  it('puts one title of an employer in several cities a page apart (#967)', async () => {
    const two = (n: number) => String(n).padStart(2, '0');
    const { search } = searcher(
      published({
        software: [
          ...[1, 2, 3].map((n) =>
            line(`0${n}`, { title: 'Support Engineer', companyName: 'Many Cities' }),
          ),
          ...Array.from({ length: 45 }, (_, i) =>
            line(two(i + 4), { title: 'Support Engineer', companyName: `Employer ${i}` }),
          ),
          // A weaker match: never before a repeat that matches better.
          line('90', { title: 'Engineer, Customer Support', companyName: 'Many Cities' }),
        ],
      }),
    );
    const found: string[] = [];
    let offset: number | undefined = 0;
    while (offset !== undefined) {
      const page = await search({ country: 'US', query: 'support engineer', offset });
      expect(page.total).toBe(49);
      found.push(...page.jobs.map((job) => job.jobUrl.split('/').pop() ?? ''));
      offset = page.nextOffset;
    }
    // Each is found once, and the weaker match is last.
    expect(new Set(found).size).toBe(49);
    expect(found).toHaveLength(49);
    expect(found.at(-1)).toBe('90');
    const [first = -1, second = -1, third = -1] = ['01', '02', '03'].map((id) => found.indexOf(id));
    expect(first).toBe(0);
    expect(second).toBeGreaterThanOrEqual(18);
    expect(third - second).toBeGreaterThanOrEqual(18);
  });

  it('fills the places of the repeats it moves, one group of equal matches at a time (#967)', () => {
    type One = { key: string | undefined; group: number; id: number };
    const inOrder = (ones: readonly One[]) =>
      spread(
        ones,
        (a, b) => a.group === b.group,
        (one) => one.key,
      );
    let id = 0;
    const many = (count: number, group: number, key?: string): One[] =>
      Array.from({ length: count }, () => {
        id += 1;
        return { key: key ?? `other ${id}`, group, id };
      });
    // Three employers' batches first: each page has one of each.
    const batches = [
      ...many(20, 0, 'a'),
      ...many(20, 0, 'b'),
      ...many(20, 0, 'c'),
      ...many(400, 0),
    ];
    const shown = inOrder(batches);
    expect(shown).toHaveLength(batches.length);
    expect(new Set(shown).size).toBe(batches.length);
    for (let at = 0; at < 400; at += 20)
      expect(new Set(shown.slice(at, at + 20).map((one) => one.key)).size).toBe(20);
    expect(shown.slice(0, 3).map((one) => one.key)).toEqual(['a', 'b', 'c']);

    // Ten of one title in the better group: in the next, only the last shown counts.
    const groups = inOrder([...many(10, 0, 'a'), ...many(1, 1, 'a'), ...many(60, 1)]);
    expect(groups.slice(0, 10).every((one) => one.group === 0)).toBe(true);
    expect(groups.findLastIndex((one) => one.key === 'a')).toBe(29);

    // Nothing else left: in turns.
    expect(inOrder([...many(3, 0, 'a'), ...many(3, 0, 'b')]).map((one) => one.key)).toEqual([
      'a',
      'b',
      'a',
      'b',
      'a',
      'b',
    ]);

    // Nothing else to show, or no employer's name: the order as it was.
    const alone = many(30, 0, 'a');
    expect(inOrder(alone)).toEqual(alone);
    const nameless = many(30, 0).map((one) => ({ ...one, key: undefined }));
    expect(inOrder(nameless)).toEqual(nameless);
  });

  it('puts 50,000 jobs a page apart without comparing each with every repeat (#967)', () => {
    let reads = 0;
    const jobs = Array.from({ length: 50_000 }, (_, at) => ({
      at,
      key: at < 10_000 ? 'one title' : `title ${at % 10 === 0 ? at % 700 : at}`,
    }));
    const shown = spread(
      jobs,
      () => true,
      (job) => {
        reads += 1;
        return job.key;
      },
    );
    expect(new Set(shown).size).toBe(jobs.length);
    expect(reads).toBe(jobs.length);
  });

  it('leaves out words that only start like the one asked for (#966)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Sales Engineer' }),
          line('2', { title: 'Salesforce Engineer' }),
          line('3', { title: 'Product Engineer' }),
          line('4', { title: 'Production Engineer' }),
          line('5', { title: 'Software Engineer, Developer Productivity' }),
          line('6', { title: 'Java Engineer' }),
          line('7', { title: 'JavaScript Engineer' }),
          line('8', { title: 'Accountant', companyName: 'Salesforce' }),
          line('9', { title: 'Software Engineer, Products' }),
          line('10', { title: 'Reactor Operator' }),
          line('11', { title: 'Accountant, Internal Audit' }),
          line('12', { title: 'Accounting Internship' }),
        ],
      }),
    );
    const ids = async (query: string) =>
      (await search({ country: 'US', query })).jobs
        .map((job) => job.jobUrl.split('/').pop())
        .sort();
    expect(await ids('sales engineer')).toEqual(['1']);
    expect(await ids('product engineer')).toEqual(['3', '9']);
    expect(await ids('java engineer')).toEqual(['6']);
    expect(await ids('react')).toEqual([]);
    expect(await ids('intern')).toEqual(['12']);
    // Asked for themselves, or begun: each is found.
    expect(await ids('salesforce')).toEqual(['2', '8']);
    expect(await ids('salesf')).toEqual(['2', '8']);
    expect(await ids('production engineer')).toEqual(['4']);
    expect(await ids('javascript')).toEqual(['7']);
    expect(await ids('eng')).toEqual(['1', '2', '3', '4', '5', '6', '7', '9']);
  });

  it('reads short forms as the words they stand for, asked for or written in a title', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Senior Software Engineer' }),
          line('2', { title: 'Sr. Software Development Engineer' }),
          line('3', { title: 'SDE II' }),
          line('4', { title: 'Senior Product Designer' }),
        ],
      }),
    );
    const ids = async (query: string) =>
      (await search({ country: 'US', query })).jobs
        .map((job) => job.jobUrl.split('/').pop())
        .sort();
    expect(await ids('sr sde')).toEqual(['1', '2']);
    expect(await ids('Sr. SWE')).toEqual(['1', '2']);
    expect(await ids('software engineer')).toEqual(['1', '2', '3']);
    expect(await ids('sr')).toEqual(['1', '2', '4']);
  });

  it('finds by "dev", "SDE2" and "AIML" what their full words find (#961)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Java Developer' }),
          line('2', { title: 'Senior Java Engineer' }),
          line('3', { title: 'Java Dev' }),
          line('4', { title: 'SDE II' }),
          line('5', { title: 'Software Engineer 2' }),
          line('6', { title: 'AI/ML Engineer' }),
          line('7', { title: 'DevOps Engineer' }),
          line('8', { title: 'Business Development Manager' }),
          line('9', { title: 'Developer Tools Manager' }),
          line('10', { title: 'Web Development Intern' }),
        ],
      }),
    );
    const ids = async (query: string) =>
      (await search({ country: 'US', query })).jobs
        .map((job) => job.jobUrl.split('/').pop())
        .sort();
    expect(await ids('java dev')).toEqual(['1', '2', '3']);
    expect(await ids('java devs')).toEqual(['1', '2', '3']);
    expect(await ids('java developer')).toEqual(['1', '2', '3']);
    expect(await ids('sde2')).toEqual(['4', '5']);
    expect(await ids('aiml engineer')).toEqual(['6']);
    expect(await ids('machine learning dev')).toEqual(await ids('machine learning developer'));
    expect(await ids('machine learning dev')).toEqual(['6']);
    // Other work, and other words.
    expect(await ids('dev ops')).toEqual(['7']);
    expect(await ids('business dev')).toEqual(['8']);
    expect(await ids('dev tools')).toEqual(['9']);
    // As typed, it starts "development".
    expect(await ids('web dev intern')).toEqual(['10']);
  });

  it('puts titles that name the saved role before newer ones that only have its words', async () => {
    const at = (day: number) => ({ postedAt: `2026-12-${day}T00:00:00.000Z` });
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Data Engineer', ...at(11) }),
          line('2', { title: 'Data Center Engineer', ...at(13) }),
          line('3', { title: 'Software Engineer, Data', ...at(12) }),
        ],
      }),
    );
    const ids = async (query?: string) =>
      (
        await search({
          country: 'US',
          wanted: wants({}, query ? [] : ['Data engineer']),
          ...(query ? { query } : {}),
        })
      ).jobs.map((job) => job.jobUrl.split('/').pop());
    expect(await ids()).toEqual(['3', '1', '2']);
    // Two roles: naming either counts, whatever their priority.
    const both = wants({}, ['Data engineer', 'Data center engineer']);
    if (both.roles[0]) both.roles[0].priority = 90;
    const { jobs } = await search({ country: 'US', wanted: both });
    expect(jobs.map((job) => job.jobUrl.split('/').pop())).toEqual(['2', '3', '1']);
    // Words of their own: side by side first (#817), then the newest.
    expect(await ids('data engineer')).toEqual(['1', '2', '3']);
  });

  it('puts titles with the words side by side first, in either wording (#817)', async () => {
    const at = (day: number) => ({ postedAt: `2026-12-${day}T00:00:00.000Z` });
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Senior Network Engineer, Data Center', ...at(20) }),
          line('2', { title: 'Data Engineer', ...at(11) }),
          line('3', { title: 'Data Developer II', ...at(12) }),
          line('4', { title: 'Accountant', companyName: 'Data Engineer Co', ...at(21) }),
          line('5', { title: 'Sr. Data Engineering Lead', ...at(10) }),
          line('6', { title: 'Engineer, Data', ...at(13) }),
        ],
      }),
    );
    const found = async (query: string) => ids(await search({ country: 'US', query }));
    expect(await found('data engineer')).toEqual(['3', '2', '5', '1', '6', '4']);
    expect(await found('data engineer jobs')).toEqual(['3', '2', '5', '1', '6', '4']);
    // Pages hold the same order.
    const { jobs } = await search({ country: 'US', query: 'data engineer', offset: 2, limit: 2 });
    expect(ids({ jobs })).toEqual(['5', '1']);
  });

  describe('who leads engineers, in a search for an engineer (#1153)', () => {
    const at = (day: number) => ({ postedAt: `2026-12-${day}T00:00:00.000Z` });
    const { search } = searcher(
      published({
        cloud: [
          line('1', {
            title: 'Director, Site Reliability Engineering',
            level: 'director',
            ...at(20),
          }),
          line('3', { title: 'Site Reliability Engineer', ...at(10) }),
          line('4', { title: 'Site Reliability Engineering, Incidents', ...at(12) }),
          // A bank's grade, not a leader.
          line('5', {
            title: 'Site Reliability Engineer - Vice President',
            level: 'executive',
            ...at(11),
          }),
          line('6', { title: 'Reliability Engineer, Web Site', ...at(18) }),
        ],
        tpm: [
          line('2', {
            title: 'Site Reliability Engineering Program Manager',
            family: 'tpm',
            ...at(19),
          }),
        ],
      }),
    );
    const found = async (query: string) => ids(await search({ country: 'US', query }));

    it.each(['site reliability engineer', 'sre', 'site reliability engineer jobs'])(
      'comes after the engineers it equals, before the words apart: "%s"',
      async (query) => {
        expect(await found(query)).toEqual(['4', '5', '3', '1', '2', '6']);
      },
    );

    it('keeps its place when it is asked for, or the field alone is', async () => {
      expect((await found('site reliability engineering manager'))[0]).toBe('2');
      expect((await found('site reliability engineering')).slice(0, 2)).toEqual(['1', '2']);
      const both = await search({
        country: 'US',
        queries: ['site reliability engineer', 'program manager'],
      });
      expect(ids(both).slice(0, 2)).toEqual(['1', '2']);
    });

    it.each([
      [
        'cyber security analyst',
        'Senior Product Manager (Product Operations and Analytics) - Security',
        'Information Security Analyst',
      ],
      [
        'penetration tester',
        'Senior Manager, Security Engineering, Offensive Security',
        'Security Engineer, Offensive Security',
      ],
      ['product designer', 'Associate Director, Product Designer', 'Product Designer'],
      ['solutions architect', 'Manager, Solutions Architects', 'Solutions Architect'],
    ])('comes after the other hands-on roles too: "%s" (#1159)', async (query, leads, does) => {
      const { search: one } = searcher(
        published({
          security: [
            line('1', { title: leads, family: 'security', level: 'manager', ...at(20) }),
            line('2', { title: does, family: 'security', ...at(10) }),
          ],
        }),
      );
      expect(ids(await one({ country: 'US', query }))).toEqual(['2', '1']);
    });

    it.each([
      'Business Analyst, Payments',
      'Business Analyst II',
      'Product Management Business Analyst',
      'Business Analyst | Product Management',
    ])(
      'keeps an analyst whose field is products among the analysts: "%s" (#1159)',
      async (title) => {
        const { search: one } = searcher(
          published({
            product: [
              line('1', { title, family: 'product', ...at(20) }),
              line('2', { title: 'Business Analyst', family: 'product', ...at(10) }),
            ],
          }),
        );
        expect(ids(await one({ country: 'US', query: 'business analyst' }))).toEqual(['1', '2']);
      },
    );

    it('keeps its place when managers or directors are asked for by level', async () => {
      const query = 'site reliability engineer';
      for (const by of [{ level: ['director'] }, { levelIfKnown: ['director'] }] as const)
        expect(ids(await search({ country: 'US', query, ...by }))[0]).toBe('1');
    });

    it.each([
      ['Software Engineer, Ads Manager', 'manager', ['1', '2']],
      ['Software Engineer - Director', 'director', ['1', '2']],
      ['Software Developer Manager, AI', 'manager', ['2', '1']],
      ['Manager, Software Engineer', 'manager', ['2', '1']],
      ['Senior Manager Software Engineer', 'manager', ['2', '1']],
      ['Software Engineer Product Owner', 'manager', ['2', '1']],
      ['Access Management Software Engineer, Ads Manager', 'manager', ['1', '2']],
      ['Software Engineer II, Ads Manager', 'manager', ['1', '2']],
    ] as const)('reads the role that comes first: "%s"', async (title, level, order) => {
      const { search: one } = searcher(
        published({
          software: [
            line('1', { title, level, ...at(20) }),
            line('2', { title: 'Software Engineer', ...at(10) }),
          ],
        }),
      );
      expect(ids(await one({ country: 'US', query: 'software engineer' }))).toEqual(order);
    });

    it('keeps its place in "developer relations", which asks for no developer', async () => {
      const relations = searcher(
        published({
          software: [
            line('1', { title: 'Head of Developer Relations', level: 'director', ...at(20) }),
            line('2', { title: 'Developer Relations Lead', ...at(10) }),
          ],
        }),
      );
      const { jobs } = await relations.search({ country: 'US', query: 'developer relations' });
      expect(ids({ jobs })).toEqual(['1', '2']);
    });
  });

  it('puts the other spellings of a role beside it, the newest first (#817)', async () => {
    const at = (day: number) => ({ postedAt: `2026-12-${day}T00:00:00.000Z` });
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Registered Nurse', ...at(10) }),
          line('2', { title: 'Hospice RN', ...at(12) }),
          line('3', { title: 'Sysadmin', ...at(10) }),
          line('4', { title: 'Systems Administrator', ...at(12) }),
          line('5', { title: 'Nurse, Registered', ...at(20) }),
          line('6', { title: 'VP, Engineering Operations', ...at(10) }),
          line('7', { title: 'Vice President of Engineering', ...at(12) }),
          line('8', { title: 'Director of Engineering', ...at(12) }),
          line('9', { title: 'Director, Engineering Programs', ...at(10) }),
        ],
      }),
    );
    const found = async (query: string) => ids(await search({ country: 'US', query }));
    expect(await found('registered nurse')).toEqual(['2', '1', '5']);
    for (const query of ['sysadmin', 'systems administrator', 'sysadmin jobs'])
      expect(await found(query), query).toEqual(['4', '3']);
    for (const query of ['vp engineering', 'vp of engineering'])
      expect(await found(query), query).toEqual(['7', '6']);
    for (const query of ['director engineering', 'director of engineering'])
      expect(await found(query), query).toEqual(['8', '9']);
  });

  it('finds a job by the other spelling of its title', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'System Administrator' }),
          line('2', { title: 'Linux Systems Admin' }),
          line('3', { title: 'Sysadmins' }),
          line('4', { title: 'Sys Admin II' }),
          line('5', { title: 'Cyber Security Engineer' }),
          line('6', { title: 'Cybersecurity Engineer' }),
          line('7', { title: 'Admin Assistant' }),
          line('8', { title: 'Software Engineer, Systematic Trading' }),
          line('9', { title: 'Office Administrator', companyName: 'Cisco Systems' }),
          line('10', { title: 'Database Administrator, Payroll Systems' }),
          line('11', { title: 'Physical Security Guard', companyName: 'CyberArk' }),
          line('12', { title: 'Cyber Security Analyst', companyName: 'Cisco Systems' }),
        ],
      }),
    );
    const ids = async (query: string, wanted?: FilterProfile) =>
      (await search({ country: 'US', query, ...(wanted ? { wanted } : {}) })).jobs
        .map((job) => job.jobUrl.split('/').pop())
        .sort();
    for (const query of ['system administrator', 'sysadmin', 'sys admin'])
      expect(await ids(query)).toEqual(expect.arrayContaining(['1', '2', '3', '4']));
    expect(await ids('sysadmin')).toEqual(['1', '2', '3', '4']);
    // "jobs" at the end asks for nothing more, in this spelling too (#809).
    for (const query of ['sysadmin jobs', 'sysadmin job openings', 'Sysadmin roles '])
      expect(await ids(query), query).toEqual(['1', '2', '3', '4']);
    expect(await ids('cybersecurity')).toEqual(['12', '5', '6']);
    expect(await ids('cisco systems cybersecurity')).toEqual(['12']);
    for (const query of ['cybersecurity engineer', 'cyber security engineer'])
      expect(await ids(query)).toEqual(['5', '6']);
    expect(await ids('sysadmin acme')).toEqual(['1', '2', '3', '4']);
    // As written, as before: the start of a word, and an "Admin Assistant" is no "administrator".
    expect(await ids('cybersec')).toEqual(['6']);
    expect(await ids('administrator')).toEqual(['1', '10', '2', '3', '4', '9']);
    expect(await ids('systems engineer')).toEqual([]);
    // A word the person excluded is read in the other spelling too.
    expect(await ids('security engineer', wants({ excludeKeywords: ['cyber security'] }))).toEqual(
      [],
    );
    // The saved role reads the same spellings.
    expect(await ids('sysadmin', wants({}, ['Systems administrator']))).toEqual([
      '1',
      '2',
      '3',
      '4',
    ]);
  });

  it('finds a job by a phrase, and by the short form of its words (#813)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Software Engineer', companyName: 'Databricks' }),
          line('2', { title: 'Vice President, Engineering' }),
          line('3', { title: 'VP of Engineering' }),
          line('4', { title: 'UX Designer' }),
          line('5', { title: 'Information Security Analyst' }),
          line('6', { title: 'AppSec Lead' }),
          line('7', { title: 'MLOps Lead' }),
          line('8', { title: 'Machine Learning Ops Developer' }),
          line('9', { title: 'User Interface/Experience Developer' }),
          line('10', { title: 'Network Technician', companyName: 'AT&T' }),
          line('11', { title: 'Network Technician', companyName: 'T-Mobile' }),
          line('12', { title: 'Network Technician', companyName: 'Infosec Global' }),
        ],
      }),
    );
    const found = async (query: string) => ids(await search({ country: 'US', query })).sort();
    for (const query of [
      'engineer at databricks',
      'a software engineer at Databricks',
      'jobs at databricks',
    ])
      expect(await found(query), query).toEqual(['1']);
    for (const query of ['vp engineering', 'vp of engineering', 'vice president of engineering'])
      expect(await found(query), query).toEqual(['2', '3']);
    expect(await found('user experience designer')).toEqual(['4']);
    expect(await found('infosec analyst')).toEqual(['5']);
    expect(await found('application security lead')).toEqual(['6']);
    expect(await found('ml ops lead')).toEqual(['7']);
    expect(await found('mlops engineer')).toEqual(['8']);
    expect(await found('ml ops engineer')).toEqual(['8']);
    expect(await found('user experience engineer')).toEqual(['9']);
    for (const query of [
      'engineer jobs at Databricks?',
      '(jobs at Databricks)',
      'Databricks - jobs!',
      'databricks,jobs',
      'databricks jobs/roles',
    ])
      expect(await found(query), query).toEqual(['1']);
    expect(await found('technician at AT&T')).toEqual(['10']);
    expect(await found('technician at Infosec Global')).toEqual(['12']);
    for (const query of [
      'job openings at Databricks',
      'software engineer job openings at Databricks',
    ])
      expect(await found(query), query).toEqual(['1']);
    for (const query of ['for', 'jobs for', 'the']) expect(await found(query), query).toEqual([]);
  });

  it('finds the jobs of an area by its name (#811)', async () => {
    const at = (id: string, city: string, region: string) =>
      line(id, { locations: [{ text: `${city}, ${region}`, city, region, country: 'US' }] });
    const { search } = searcher(
      published({
        software: [
          at('1', 'San Francisco', 'CA'),
          at('2', 'Palo Alto', 'CA'),
          at('3', 'Bellevue', 'WA'),
          at('4', 'Seattle', 'WA'),
          line('5', { locations: [{ text: 'SF Bay Area', region: 'CA', country: 'US' }] }),
        ],
      }),
    );
    const found = async (place: string) => ids(await search({ country: 'US', place })).sort();
    expect(await found('Bay Area')).toEqual(['1', '2', '5']);
    expect(await found('SF')).toEqual(['1', '5']);
    expect(await found('Greater Seattle')).toEqual(['3', '4']);
    expect(await found('Seattle')).toEqual(['4']);
  });

  it('finds a job by its words written another way (#809)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Software Engineer', postedAt: '2026-12-05T00:00:00Z' }),
          line('2', { title: 'Software Developer', postedAt: '2026-12-01T00:00:00Z' }),
          line('3', { title: 'Frontend Engineer' }),
          line('4', { title: 'Front-End Developer' }),
          line('5', { title: 'Back End Engineer' }),
          line('6', { title: 'C++ Programmer' }),
          line('7', { title: 'QA Analyst' }),
          line('8', { title: 'Product Manager' }),
          line('9', { title: 'Data Analyst, Developer Relations' }),
          line('10', { title: 'Analyst, Systematic Trading' }),
        ],
        cloud: [line('11', { title: 'DevOps Lead', family: 'cloud' })],
      }),
    );
    const found = async (query: string) => ids(await search({ country: 'US', query }));
    // Either wording is the role: the newest first (#817).
    expect(await found('software developer')).toEqual(['1', '2']);
    for (const query of [
      'software engineers',
      'software engineer jobs',
      'software developer roles',
    ])
      expect((await found(query)).sort(), query).toEqual(['1', '2']);
    for (const query of ['front end', 'frontend', 'front-end developers', 'frontend engineer'])
      expect((await found(query)).sort(), query).toEqual(['3', '4']);
    expect(await found('backend engineer')).toEqual(['5']);
    expect(await found('cpp')).toEqual(['6']);
    expect(await found('quality assurance')).toEqual(['7']);
    expect(await found('product managers')).toEqual(['8']);
    for (const query of ['dev ops', 'dev-ops', 'devops jobs'])
      expect(await found(query), query).toEqual(['11']);
    // A plural finds no longer word, and a developer with no field named is a software one (#969).
    for (const query of ['developer', 'developers', 'programmer'])
      expect((await found(query)).sort(), query).toEqual(
        query === 'programmer' ? ['1', '2', '6'] : ['1', '2', '4', '9'],
      );
    expect((await found('engineer')).sort()).toEqual(['1', '3', '5']);
    expect(await found('systems analyst')).toEqual([]);
    expect(await found('jobs')).toEqual([]);
    expect(
      ids(
        await search({
          country: 'US',
          query: 'software engineers',
          wanted: wants({ excludeKeywords: ['developer relations', 'software'] }),
        }),
      ),
    ).toEqual([]);
  });

  it('finds the same jobs for "architects" as for "architect" (#823)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Solutions Architect' }),
          line('2', { title: 'Solution Architect, Retail' }),
          line('3', { title: 'Cybersecurity Engineer' }),
          line('4', { title: 'Security Engineering Manager' }),
        ],
      }),
    );
    const found = async (query: string) => ids(await search({ country: 'US', query })).sort();
    for (const query of [
      'solutions architect',
      'Solutions Architects',
      'solutions architects jobs',
    ])
      expect(await found(query), query).toEqual(['1', '2']);
    for (const query of ['security engineer', 'security engineers'])
      expect(await found(query), query).toEqual(['3', '4']);
  });

  it('finds who does the work by the name of the work (#840)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Software Engineer' }),
          line('2', { title: 'Director, Software Engineering' }),
          line('3', { title: 'Data Scientist' }),
          line('4', { title: 'Head of Data Science' }),
          line('5', { title: 'Senior Product Manager' }),
          line('6', { title: 'Product Management Intern' }),
          line('7', { title: 'Risk Manager' }),
          line('8', { title: 'Systems Administrator' }),
          line('9', { title: 'Software Development Manager' }),
        ],
      }),
    );
    const found = async (query: string) => ids(await search({ country: 'US', query }));
    // The titles with the words asked for come first.
    expect(await found('software engineering')).toEqual(['2', '1']);
    expect(await found('Data Science jobs')).toEqual(['4', '3']);
    expect(await found('product management')).toEqual(['6', '5']);
    expect(await found('senior product management')).toEqual(['5']);
    expect((await found('software development')).sort()).toEqual(['1', '2', '9']);
    expect(await found('system administration')).toEqual(['8']);
    for (const query of ['risk management', 'head of software engineering'])
      expect(await found(query), query).toEqual([]);
  });

  it('reads who does the work as a search of its own (#840)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Full Stack Developer' }),
          line('2', { title: 'Software Engineer Intern' }),
          line('3', { title: 'Data Engineer', firstSeenAt: '2026-01-01T00:00:00.000Z' }),
          line('4', { title: 'Network Engineer, Data Center' }),
          line('5', { title: 'System Administrator' }),
          line('6', { title: 'Data Scientist', companyName: 'Databricks' }),
          line('7', { title: 'Data Scientist', companyName: 'Acme' }),
          line('8', { title: 'Software Engineering Manager' }),
        ],
      }),
    );
    const found = async (query: string) => ids(await search({ country: 'US', query }));
    // "Full" is no field in "full time" only.
    expect(await found('full stack development')).toEqual(['1']);
    expect(await found('full-stack development')).toEqual(['1']);
    expect(await found('full-time data science')).toEqual([]);
    expect(await found('entry-level full-stack development')).toEqual([]);
    // A level or a kind of contract after the work, and an employer.
    expect(await found('software engineering intern')).toEqual(['2']);
    expect(await found('data science internship')).toEqual([]);
    expect(await found('data science at Databricks')).toEqual(['6']);
    // The words side by side come first, though the other is newer.
    expect(await found('data engineering')).toEqual(['3', '4']);
    // In every spelling: the filter reads "system" as "systems".
    expect(await found('systems administration')).toEqual(['5']);
    // More is asked for than the work.
    expect(await found('software engineering manager')).toEqual(['8']);
  });

  it('finds British and American spellings by either (#867)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Technical Programme Manager' }),
          line('2', { title: 'Technical Program Manager' }),
          line('3', { title: 'Data Centre Technician' }),
          line('4', { title: 'Data Center Technician' }),
        ],
      }),
    );
    const found = async (query: string) => ids(await search({ country: 'US', query })).sort();
    for (const query of ['programme manager', 'program manager', 'technical programme managers'])
      expect(await found(query), query).toEqual(['1', '2']);
    for (const query of ['data centre technician', 'data center'])
      expect(await found(query), query).toEqual(['3', '4']);
  });

  it('finds a role posted under another name (#864)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Help Desk Technician' }),
          line('2', { title: 'IT Support Specialist' }),
          line('3', { title: 'Senior IT Support Engineer' }),
          line('4', { title: 'Network Technician' }),
          line('5', { title: 'Product Designer' }),
          line('6', { title: 'UX Designer' }),
          line('7', { title: 'AI Engineer' }),
          line('8', { title: 'Offensive Security Engineer' }),
          line('9', { title: 'Member of Technical Staff' }),
          line('10', { title: 'Software Engineer, New Grad' }),
        ],
      }),
    );
    const found = async (query: string, excludeKeywords: string[] = []) =>
      ids(
        await search({
          country: 'US',
          query,
          wanted: {
            roles: [],
            skills: [],
            search: {
              locations: [],
              workplace: [],
              employmentTypes: [],
              seniority: [],
              excludeKeywords,
            },
          },
        }),
      );
    // The title with the words asked for comes first.
    for (const query of [
      'help desk technician',
      'Helpdesk Technicians',
      'help desk technician jobs',
    ])
      expect(await found(query), query).toEqual(['1', '2', '3']);
    expect(await found('senior help desk technician')).toEqual(['3']);
    expect(await found('help desk technician', ['engineer'])).toEqual(['1', '2']);
    expect(await found('UX designer')).toEqual(['6', '5']);
    expect(await found('AI/ML engineer')).toEqual(['7']);
    expect(await found('pentester')).toEqual(['8']);
    expect(await found('MTS')).toEqual(['9']);
    expect(await found('graduate software engineer')).toEqual(['10']);
    expect(await found('IT technician')).toEqual(await found('IT support technician'));
    expect(await found('SW engineer')).toEqual(['10']);
    expect(await found('1st line support')).toEqual(await found('help desk technician'));
    // More than the role is asked for, or no such role.
    expect(await found('help desk technician Boeing')).toEqual([]);
    expect(await found('network technician')).toEqual(['4']);
  });

  it('finds an employer however its name is typed (#835)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Software Engineer', companyName: 'CoreWeave' }),
          line('2', { title: 'Product Manager', companyName: 'CoreWeave' }),
          line('3', { title: 'Data Engineer', companyName: 'Oscar Health' }),
          line('4', { title: 'Core Engineer, Weave', companyName: 'Acme' }),
          line('5', { title: 'Head of Data', companyName: 'OpenAI' }),
          line('6', { title: 'Software Engineer', companyName: 'Oscar' }),
          line('7', { title: 'Data Analyst', companyName: 'DoorDash USA' }),
          line('8', { title: 'Software Engineer', companyName: 'Check Point Software' }),
          line('9', { title: 'Sales Engineer', companyName: 'Check Point Software' }),
          line('10', { title: 'PLC Technician', companyName: 'Acme' }),
          line('11', { title: 'Platform Engineer', companyName: 'AST SpaceMobile' }),
          line('12', { title: 'Data Analyst', companyName: 'The Home Depot' }),
        ],
      }),
    );
    const found = async (query: string) => ids(await search({ country: 'US', query })).sort();
    expect(await found('core weave')).toEqual(['1', '2', '4']);
    for (const query of ['CoreWeave', 'coreweave careers', 'CoreWeave Inc', 'CoreWeave, Inc.'])
      expect(await found(query), query).toEqual(['1', '2']);
    for (const query of ['software developer at Core Weave', 'Core Weave software engineers'])
      expect(await found(query), query).toEqual(['1']);
    expect(await found('oscarhealth')).toEqual(['3']);
    // "Core Engineer, Weave" has all three words itself.
    expect(await found('Core Weave developer')).toEqual(['1', '4']);
    for (const query of ['AST Space Mobile', 'platform engineer at AST Space Mobile'])
      expect(await found(query), query).toEqual(['11']);
    expect(await found('checkpoint software engineer')).toEqual(['8']);
    expect(await found('checkpoint software')).toEqual(['8', '9']);
    expect(await found('plc jobs')).toEqual(['10']);
    expect(await found('oscarhealth data engineer')).toEqual(['3']);
    for (const query of ['homedepot', 'thehomedepot careers', 'homedepot data analyst'])
      expect(await found(query), query).toEqual(['12']);
    expect(await found('Core Weave, Inc.')).toEqual(['1', '2', '4']);
    for (const query of [
      'Door Dash USA jobs',
      'Door Dash USA data analyst',
      'Door Dash Inc analyst',
    ])
      expect(await found(query), query).toEqual(['7']);
    // Not every "Head of ...".
    for (const query of ['head of careers', 'Head of Careers jobs'])
      expect(await found(query), query).toEqual([]);
    for (const query of ['door dash usa', 'Data Analyst, Door Dash USA'])
      expect(await found(query), query).toEqual(['7']);
    expect(await found('open ai')).toEqual(['5']);
    expect(await found('open ai engineer')).toEqual([]);
  });

  it('finds a technology, a tester and a grade however they are written (#827)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Backend Engineer (Go)' }),
          line('2', { title: 'Go-to-Market Engineer' }),
          line('3', { title: 'Senior .NET Developer' }),
          line('4', { title: 'Backend Engineer, Node.js' }),
          line('5', { title: 'Penetration Tester' }),
          line('6', { title: 'Developer Relations Manager' }),
          line('7', { title: 'Data Scientist II' }),
          line('8', { title: 'Data Scientist 2' }),
          line('9', { title: 'Data Scientist III' }),
          line('10', { title: 'Golang Developer' }),
          line('11', { title: 'Network Engineer' }),
        ],
      }),
    );
    const found = async (query: string) => ids(await search({ country: 'US', query })).sort();
    for (const query of [
      'golang developer',
      'golang engineer',
      'Golang Developers',
      'go lang developer',
    ])
      expect(await found(query), query).toEqual(['1', '10']);
    for (const query of ['dot net developer', 'dotnet developer', '.net engineer'])
      expect(await found(query), query).toEqual(['3']);
    for (const query of ['node js developer', 'nodejs engineer', 'node.js developer'])
      expect(await found(query), query).toEqual(['4']);
    for (const query of ['pentester', 'pen tester', 'penetration tester'])
      expect(await found(query), query).toEqual(['5']);
    expect(await found('devrel')).toEqual(['6']);
    for (const query of ['data scientist 2', 'data scientist ii'])
      expect(await found(query), query).toEqual(['7', '8']);
    expect(await found('data scientist 3')).toEqual(['9']);
  });

  it('adds no other work when it reads the words another way (#809)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Senior Mechanical Engineer' }),
          line('2', { title: 'Senior Software Developer' }),
          line('3', { title: 'Software Engineer, Payment System' }),
          line('4', { title: 'Systems Engineer' }),
          line('5', { title: 'Internal Finance Manager' }),
          line('6', { title: 'Finance Intern' }),
          line('7', { title: 'Job Developer' }),
          line('8', { title: 'Agile Coach' }),
          line('9', { title: 'Mechanical Engineer II' }),
          line('10', { title: 'Associate Mechanical Engineer, New Grad' }),
          line('11', { title: 'Civil Engineer (Remote)' }),
          line('12', { title: 'Fullstack Engineer' }),
        ],
      }),
    );
    const found = async (query: string) => ids(await search({ country: 'US', query })).sort();
    for (const query of [
      'senior developer',
      'senior developers',
      'snr developer',
      'sr developer jobs',
    ])
      expect(await found(query), query).toEqual(['2']);
    for (const query of ['systems engineer', 'systems engineers'])
      expect(await found(query), query).toEqual(['4']);
    expect(await found('finance internship')).toEqual(['6']);
    expect(await found('finance internships')).toEqual(['6']);
    expect(await found('internship')).toEqual(['6']);
    for (const query of [
      'developer ii',
      'associate developer',
      'remote developer',
      'new grad developer',
    ])
      expect(await found(query), query).toEqual([]);
    expect(await found('full stack developer')).toEqual(['12']);
    expect(await found('job developer')).toEqual(['7']);
    expect(await found('job coach')).toEqual([]);
  });

  it('reads a developer with no field named as a software developer too (#969)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Junior Software Engineer', postedAt: '2026-12-05' }),
          line('2', { title: 'Junior Developer, Tools', postedAt: '2026-12-01' }),
          line('3', { title: 'Junior Data Engineer' }),
          line('4', { title: 'Junior Network Engineer' }),
          line('5', { title: 'Software Engineer' }),
          line('6', { title: 'Developer Advocate' }),
          line('7', { title: 'Junior Software Engineer, Search', companyName: 'Databricks' }),
        ],
      }),
    );
    const found = async (query: string) => ids(await search({ country: 'US', query }));
    // The title with the word itself first.
    for (const query of [
      'junior developer',
      'junior dev',
      'junior developers',
      'jr developer jobs',
    ])
      expect([(await found(query))[0], (await found(query)).sort()], query).toEqual([
        '2',
        ['1', '2', '7'],
      ]);
    expect(await found('junior developer at Databricks')).toEqual(['7']);
    // A field named, or other work: as before.
    expect(await found('junior java developer')).toEqual([]);
    expect(await found('developer advocate')).toEqual(['6']);
  });

  it('shows the employer named after "at" first (#970)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Databricks Engineer', companyName: 'Credence' }),
          line('2', { title: 'Software Engineer', companyName: 'Databricks' }),
          line('3', { title: 'Product Manager', companyName: 'Databricks' }),
          line('4', { title: 'Engineer, Databricks', companyName: 'Other' }),
        ],
      }),
    );
    const found = async (query: string) => ids(await search({ country: 'US', query }));
    for (const query of [
      'jobs at Databricks',
      'openings at databricks',
      'jobs at Databricks Inc',
    ]) {
      const all = await found(query);
      expect(all.slice(0, 2).sort(), query).toEqual(['2', '3']);
      expect(all, query).toHaveLength(4);
    }
    expect((await found('engineer at Databricks'))[0]).toBe('2');
    // However the name is written.
    const names = searcher(
      published({
        software: [
          line('1', { title: 'CoreWeave Engineer', companyName: 'Other' }),
          line('2', { title: 'Engineer', companyName: 'CoreWeave' }),
          line('3', { title: 'Engineer, Home Depot', companyName: 'Other' }),
          line('4', { title: 'Engineer', companyName: 'The Home Depot' }),
          line('5', { title: 'Engineer, Insight Architects', companyName: 'Other' }),
          line('6', { title: 'Engineer', companyName: 'Insight Architects' }),
        ],
      }),
    );
    for (const [query, first] of [
      ['engineer at Core Weave', '2'],
      ['engineer at coreweave', '2'],
      ['engineer at CoreWeave, Inc.', '2'],
      ['engineer at Home Depot', '4'],
      ['engineer at the Home Depot', '4'],
      ['engineer at Insight Architects', '6'],
    ] as const)
      expect(ids(await names.search({ country: 'US', query }))[0], query).toBe(first);
    // Without "at" it may be the skill: the titles that say it first, as before.
    expect((await found('databricks')).slice(0, 2).sort()).toEqual(['1', '4']);
  });

  it('puts the titles that state the year first, and keeps those that state none (#976)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Software Engineer, New Grad', postedAt: '2026-12-06' }),
          line('2', { title: 'Software Engineer, New Grad 2027', postedAt: '2026-12-01' }),
          line('3', { title: 'Software Engineer, New Grad 2026', postedAt: '2026-12-06' }),
          line('4', { title: 'Software Engineer Intern', postedAt: '2026-12-06' }),
          line('5', { title: 'Software Engineer Intern, Summer 2027', postedAt: '2026-12-01' }),
          line('6', { title: 'Software Engineer Intern, Fall 2027', postedAt: '2026-12-01' }),
          line('7', { title: 'Software Engineer Intern, Summer 2026', postedAt: '2026-12-06' }),
          line('8', { title: 'Software Engineer' }),
        ],
      }),
    );
    const found = async (query: string) => ids(await search({ country: 'US', query }));
    for (const query of ['new grad 2027', '2027 new grad jobs', 'new grad software engineer 2027'])
      expect(await found(query), query).toEqual(['2', '1']);
    expect(await found('summer 2027 internship')).toEqual(['5', '4']);
    expect(await found('software engineer intern autumn 2027')).toEqual(['6', '4']);
    expect((await found('2027 internship')).at(-1)).toBe('4');
    expect(await found('2027 internship')).toHaveLength(3);
    // Either season will do, and punctuation hides nothing.
    expect((await found('summer fall 2027 internship')).sort()).toEqual(['4', '5', '6']);
    expect((await found('summer fall 2027 internship')).at(-1)).toBe('4');
    expect(await found('summer 2027, software engineer intern')).toEqual(['5', '4']);
    expect(await found('new grad (2027)')).toEqual(['2', '1']);
    expect(await found('new grad 2027-2028')).toEqual(['2', '1']);
    expect(await found('class of 2027 new grad')).toEqual(['2', '1']);
    expect(await found('summer-2027 internship')).toEqual(['5', '4']);
    // No year, or no student's search: as before.
    expect((await found('new grad')).sort()).toEqual(['1', '2', '3']);
    expect(await found('software engineer 2027')).not.toContain('8');
  });

  it('takes a season in a title that states no year for no start date (#976)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Java Spring Boot Intern' }),
          line('2', { title: 'Java Intern, Spring 2027' }),
          line('3', { title: 'Java Intern' }),
          line('4', { title: 'Data Intern', companyName: 'Spring Health' }),
        ],
      }),
    );
    expect(ids(await search({ country: 'US', query: 'java intern summer 2027' }))).toEqual([
      '3',
      '1',
    ]);
    // Nor in the search: here it is the framework, and both state it.
    for (const query of ['java spring intern 2027', 'java spring boot intern 2027'])
      expect(ids(await search({ country: 'US', query })), query).not.toContain('3');
    expect(ids(await search({ country: 'US', query: 'java spring boot intern 2027' }))).toEqual([
      '1',
    ]);
    expect(ids(await search({ country: 'US', query: 'intern at spring health 2027' }))).toEqual([
      '4',
    ]);
    // First in the line it is the season: the job that states it, then those that state no year.
    const spring = ids(await search({ country: 'US', query: 'spring intern 2027' }));
    expect(spring[0]).toBe('2');
    expect(spring).toHaveLength(4);
  });

  it('keeps a framework’s title that states the year, and a junior search’s undated jobs (#976)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Java Spring Boot Intern 2027', level: 'intern' }),
          line('2', { title: 'Java Intern, Spring 2027', level: 'intern' }),
          line('3', { title: 'Software Engineer', level: 'junior' }),
          line('4', { title: 'Software Engineer 2026', level: 'junior' }),
        ],
      }),
    );
    expect(ids(await search({ country: 'US', query: 'java intern summer 2027' }))).toEqual(['1']);
    // "Early career software engineer 2027": the level is read before the search.
    expect(
      ids(await search({ country: 'US', query: 'software engineer 2027', level: 'junior' })),
    ).toEqual(['3']);
  });

  it('finds the season wherever it stands, and drops the words that lead to it (#976)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Software Engineer Intern', companyName: 'Google' }),
          line('2', { title: 'Software Engineer Intern, Google Cloud', companyName: 'Acme' }),
          line('3', { title: 'Software Engineer Co-op', companyName: 'Acme' }),
          line('4', { title: 'Software Engineer Co-op, Fall 2027', companyName: 'Acme' }),
        ],
      }),
    );
    const found = async (query: string) => ids(await search({ country: 'US', query }));
    expect(await found('summer co-op 2027')).toEqual(['3']);
    expect(await found('fall co-op 2027')).toEqual(['4', '3']);
    expect((await found('summer software engineer intern 2027')).sort()).toEqual(['1', '2']);
    for (const query of [
      'intern at Google for summer 2027',
      'intern at Google in the fall of 2027',
    ])
      expect((await found(query))[0], query).toBe('1');
  });

  it('reads a search with a year as the one without it: its order and its skills (#976)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Data Engineer Intern', postedAt: '2026-12-01' }),
          line('2', { title: 'Network Engineer Intern, Data Center', postedAt: '2026-12-06' }),
          line('3', { title: 'Software Engineer Intern', facets: { skills: ['Python'] } }),
          line('4', { title: 'Software Engineer Intern, 2026', facets: { skills: ['Python'] } }),
        ],
      }),
    );
    expect(ids(await search({ country: 'US', query: 'data engineer intern 2027' }))).toEqual([
      '1',
      '2',
    ]);
    expect(
      ids(await search({ country: 'US', query: 'python intern 2027', skillsInText: true })),
    ).toEqual(['3']);
  });

  it('reads a field by who does it: "solutions architecture" (#1048)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Solutions Architect' }),
          line('2', { title: 'Enterprise Architect' }),
          line('3', { title: 'Embedded Software Engineer' }),
          line('4', { title: 'Embedded Systems Engineer' }),
          line('5', { title: 'QA Automation Engineer' }),
          line('6', { title: 'Penetration Tester' }),
          line('7', { title: 'Architect' }),
          line('8', { title: 'Game Designer' }),
          line('9', { title: 'Gaming Analyst' }),
        ],
      }),
    );
    const found = async (query: string) => ids(await search({ country: 'US', query }));
    expect((await found('gaming jobs')).sort()).toEqual(['8', '9']);
    expect(await found('video games')).toEqual(['8']);
    expect(await found('solutions architecture')).toEqual(['1']);
    expect(await found('solution architecture jobs')).toEqual(['1']);
    expect(await found('enterprise architecture')).toEqual(['2']);
    // The title with the words themselves first.
    expect(await found('embedded systems')).toEqual(['4', '3']);
    expect(await found('embedded systems engineer')).toEqual(['4', '3']);
    expect(await found('qa automation')).toEqual(['5']);
    expect(await found('ethical hacking')).toEqual(['6']);
  });

  it('reads the longer names of support work as the jobs they are (#1106)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Helpdesk Technician' }),
          line('2', { title: 'Senior IT Support Specialist' }),
          line('3', { title: 'Technical Support Engineer' }),
          line('4', { title: 'Customer Support Specialist' }),
          line('5', { title: 'Service Desk Support Lead' }),
          line('6', { title: 'IT Support Manager' }),
          line('7', { title: 'Software Engineer' }),
        ],
      }),
    );
    const found = async (query: string) => ids(await search({ country: 'US', query }));
    for (const query of [
      'help desk support',
      'helpdesk support jobs',
      'help desk support specialist',
      'IT help desk support technician',
      'service desk support analyst',
      'help desk engineer',
      'help desk agent',
      'IT support help desk',
      'IT support desk',
      'IT support desk technician',
      'IT support help desk analyst',
      'help desk IT support',
    ])
      expect((await found(query)).sort(), query).toEqual(['1', '2']);
    expect(await found('senior help desk support specialist')).toEqual(['2']);
    // The title with the words themselves stays.
    expect((await found('service desk support')).sort()).toEqual(['1', '2', '5']);
    for (const query of ['technical support specialist', 'tech support analyst'])
      expect(await found(query), query).toEqual(['3']);
    for (const query of ['help desk support manager', 'help desk sales'])
      expect(await found(query), query).toEqual([]);
  });

  it('reads iOS with its languages as iOS jobs (#1113)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Senior iOS Engineer' }),
          line('2', { title: 'Mobile Developer (iOS)' }),
          line('3', { title: 'Android Developer' }),
          line('4', { title: 'Software Engineer' }),
          line('5', { title: 'SWIFT Payments Analyst' }),
        ],
      }),
    );
    const found = async (query: string) => ids(await search({ country: 'US', query }));
    for (const query of [
      'iOS developer Swift',
      'swift ios engineer',
      'iOS Swift jobs',
      'iOS developer Objective-C',
      'objective c developer',
    ])
      expect((await found(query)).sort(), query).toEqual(['1', '2']);
    expect(await found('senior iOS developer Swift')).toEqual(['1']);
    expect(await found('swift payments')).toEqual(['5']);
    expect(await found('iOS Swift designer')).toEqual([]);
  });

  it('reads Microsoft 365 by all its names (#1125)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Principal IT Engineer, Microsoft 365' }),
          line('2', { title: 'Office Administrator' }),
          line('3', { title: 'Microsoft Dynamics 365 Engineer', companyName: 'Accenture' }),
          line('4', { title: 'M365 Administrator' }),
          line('5', { title: 'Office 365 Engineer', companyName: 'Accenture' }),
          line('6', { title: 'Product Manager, Microsoft 365' }),
        ],
      }),
    );
    const found = async (query: string) =>
      ids(await search({ country: 'US', query, skillsInText: true })).sort();
    for (const query of ['Office 365', 'm365 jobs', 'Office365'])
      expect(await found(query), query).toEqual(['1', '4', '5', '6']);
    // Who does the work, not everyone on the product.
    for (const query of ['O365 admin', 'Office 365 engineer'])
      expect(await found(query), query).toEqual(['1', '4', '5']);
    expect(await found('O365 jobs at Accenture')).toEqual(['5']);
  });

  it('reads a certificate or a field by the name its jobs have (#1114)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Senior Network Engineer' }),
          line('2', { title: 'Java Engineer, Security' }),
          line('3', { title: 'Perception Engineer, Autonomous Driving' }),
          line('4', { title: 'Engineer, Autonomous Systems' }),
          line('5', { title: 'JavaScript Developer' }),
          line('6', { title: 'Product Manager, Autonomous Driving' }),
          line('7', { title: 'Software Engineer, Autonomous Vehicles' }),
          line('8', { title: 'Self-Driving Engineer' }),
        ],
      }),
    );
    const found = async (query: string) => ids(await search({ country: 'US', query }));
    for (const query of ['CCNA', 'ccnp jobs']) expect(await found(query), query).toEqual(['1']);
    for (const query of ['java microservices', 'Java microservices developer'])
      expect(await found(query), query).toEqual(['2']);
    // Not every autonomous system is a car.
    for (const query of ['autonomous vehicles', 'self-driving cars', 'autonomous driving'])
      expect((await found(query)).sort(), query).toEqual(['3', '6', '7', '8']);
    for (const query of ['autonomous vehicles engineer', 'self-driving car engineers'])
      expect((await found(query)).sort(), query).toEqual(['3', '7', '8']);
  });

  it('finds the QA engineers for who does the testing (#1161)', async () => {
    const { search } = searcher(
      published({
        qa: [
          line('1', { title: 'QA Engineer', postedAt: '2026-12-20T00:00:00.000Z' }),
          line('2', { title: 'QA Tester', postedAt: '2026-12-01T00:00:00.000Z' }),
          line('3', { title: 'Senior QA Engineer', level: 'senior' }),
          line('5', { title: 'QA Analyst' }),
        ],
        security: [line('4', { title: 'Penetration Tester' })],
      }),
    );
    const found = async (query: string) => ids(await search({ country: 'US', query }));
    // The titles with the word itself first.
    for (const query of ['tester', 'testers', 'tester jobs']) {
      const jobs = await found(query);
      expect([jobs.slice(0, 2).sort(), jobs.slice(2).sort()], query).toEqual([
        ['2', '4'],
        ['1', '3', '5'],
      ]);
    }
    for (const query of ['manual tester', 'software tester', 'test analyst'])
      expect((await found(query)).sort(), query).toEqual(['1', '2', '3', '5']);
    expect(await found('senior tester')).toEqual(['3']);
    // A tester of another kind asks for that.
    expect(await found('penetration tester')).toEqual(['4']);
    expect(await found('game tester')).toEqual([]);
  });

  it('reads a field typed alone as the jobs in it too (#972)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Security Engineer', postedAt: '2026-12-05' }),
          line('2', { title: 'Senior Security Analyst', postedAt: '2026-12-04' }),
          line('3', { title: 'Cybersecurity Lead', postedAt: '2026-12-01' }),
          line('4', { title: 'Security Guard' }),
          line('5', { title: 'Network Engineer', companyName: 'Databricks' }),
          line('6', { title: 'Networking Specialist' }),
          line('7', { title: 'Product Designer' }),
          line('8', { title: 'Android Engineer' }),
          line('9', { title: 'Mobile Marketing Manager' }),
          line('10', { title: 'DevOps Lead' }),
          line('11', { title: 'Site Reliability Engineer' }),
          line('12', { title: 'Software Engineer' }),
          line('13', { title: 'MLOps Lead' }),
          line('14', { title: 'Machine Learning Platform Engineer' }),
          line('15', { title: 'Help Desk Lead' }),
          line('16', { title: 'IT Support Technician' }),
          line('17', { title: 'NOC Engineer' }),
          line('18', { title: 'Network Operations Engineer' }),
          line('19', { title: 'Network Operations Technician' }),
          line('20', { title: 'NOC Technician' }),
          line('21', { title: 'Full Stack Developer' }),
          line('22', { title: 'MERN Developer' }),
        ],
      }),
    );
    const found = async (query: string) => ids(await search({ country: 'US', query }));
    for (const query of ['cybersecurity', 'cyber security jobs', 'information security', 'infosec'])
      expect((await found(query)).sort(), query).toEqual(
        query.startsWith('cyber') ? ['1', '2', '3'] : ['1', '2'],
      );
    // The title with the word itself first.
    expect((await found('cybersecurity'))[0]).toBe('3');
    expect(await found('senior cybersecurity')).toEqual(['2']);
    expect((await found('networking')).sort()).toEqual(['18', '5', '6']);
    expect(await found('ui/ux')).toEqual(['7']);
    expect((await found('mobile')).sort()).toEqual(['8', '9']);
    expect(await found('networking jobs at Databricks')).toEqual(['5']);
    for (const query of ['devops', 'dev ops jobs'])
      expect((await found(query)).sort(), query).toEqual(['10', '11']);
    // #989: the title with the word itself stays, beside the engineers.
    for (const query of ['mlops', 'ML Ops jobs'])
      expect((await found(query)).sort(), query).toEqual(['13', '14']);
    // #1001
    for (const query of ['helpdesk', 'help desk jobs'])
      expect((await found(query)).sort(), query).toEqual(['15', '16']);
    expect(await found('IT help desk')).toEqual(['16']);
    expect(await found('service desk')).toEqual(['16']);
    // #1010: both names of a network operations center.
    for (const query of ['noc', 'NOC jobs', 'network operations', 'network operations center'])
      expect((await found(query)).sort(), query).toEqual(['17', '18', '19', '20']);
    for (const name of ['noc', 'network operations', 'network operations center']) {
      expect((await found(`${name} engineer`)).sort(), name).toEqual(['17', '18']);
      expect((await found(`${name} technician`)).sort(), name).toEqual(['19', '20']);
    }
    // #1012
    for (const query of ['mern', 'mern stack', 'MERN stack jobs', 'mern developer'])
      expect((await found(query)).sort(), query).toEqual(['21', '22']);
    for (const query of ['mean stack', 'MEAN stack developer', 'mean-stack engineer'])
      expect(await found(query), query).toEqual(['21']);
    expect(await found('mean')).toEqual([]);
    // Another word beside it asks for that.
    expect(await found('networking specialist')).toEqual(['6']);
    expect(await found('mobile marketing')).toEqual(['9']);
  });

  it('finds a job by the short form of its title, and the reverse (#762)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Registered Nurse, Operating Room' }),
          line('2', { title: 'Hospice RN' }),
          line('3', { title: 'Senior FP&A Analyst' }),
          line('4', { title: 'Analyst, Financial Planning and Analysis' }),
          line('5', { title: 'Electrical Engineer - SDR Hardware' }),
          line('6', { title: 'Sales Development Representative' }),
          line('7', { title: 'Analyst, Financial Planning & Analysis' }),
          line('8', { title: 'Information Technology Manager' }),
          line('9', { title: 'Technology Manager, Information Security' }),
          line('10', { title: 'Sales Manager', companyName: 'Acme Information Technology' }),
          line('11', { title: 'IT Manager' }),
        ],
      }),
    );
    const ids = async (query: string, wanted?: FilterProfile) =>
      (await search({ country: 'US', query, ...(wanted ? { wanted } : {}) })).jobs
        .map((job) => job.jobUrl.split('/').pop())
        .sort();
    for (const query of ['rn', 'registered nurse']) expect(await ids(query)).toEqual(['1', '2']);
    for (const query of ['fp&a analyst', 'financial planning and analysis analyst'])
      expect(await ids(query)).toEqual(expect.arrayContaining(['3', '4']));
    expect(await ids('fp&a analyst')).toEqual(['3', '4', '7']);
    expect(await ids('and')).toEqual(['4']);
    // Either case, and the written-out words together: not at a company of that name.
    for (const query of ['it manager', 'IT manager']) expect(await ids(query)).toEqual(['11', '8']);
    expect(await ids('sales development representative')).toEqual(['6']);
    // The saved role reads them too.
    expect(await ids('rn', wants({}, ['Registered nurse']))).toEqual(['1', '2']);
  });

  it('finds a job whose word is written another way (#764)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Solution Architect' }),
          line('2', { title: 'Senior Solutions Architect' }),
          line('3', { title: 'Architect, Tax Solutions' }),
          line('4', { title: 'Datacenter Technician' }),
          line('5', { title: 'Technician, Data Center' }),
          line('6', { title: 'Data Technician, Learning Center' }),
          line('7', { title: 'Home Health Care - LPN' }),
          line('8', { title: 'GenAI Architect, Industry Solutions' }),
          line('9', { title: 'Backend Developer', companyName: 'Go Ahead' }),
          line('10', { title: 'Backend Developer (Go)' }),
        ],
      }),
    );
    const ids = async (query: string) =>
      (await search({ country: 'US', query })).jobs
        .map((job) => job.jobUrl.split('/').pop())
        .sort();
    for (const query of ['solution architect', 'solutions architect'])
      expect(await ids(query)).toEqual(['1', '2', '3', '8']);
    expect(await ids('solutions architect generative ai')).toEqual(['8']);
    expect(await ids('datacenter technician')).toEqual(['4', '5']);
    expect(await ids('home care practical nurse')).toEqual(['7']);
    expect(await ids('golang developer')).toEqual(['10']);
  });

  it('finds senior software engineers for "sr sde" with that role saved too', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Senior Software Engineer' }),
          line('2', { title: 'Sr. SDE' }),
          line('3', { title: 'Senior Product Designer' }),
        ],
      }),
    );
    const wanted = wants({}, ['Sr SDE']);
    const ids = async (query?: string) =>
      (await search({ country: 'US', wanted, ...(query ? { query } : {}) })).jobs
        .map((job) => job.jobUrl.split('/').pop())
        .sort();
    expect(await ids('sr sde')).toEqual(['1', '2']);
    expect(await ids()).toEqual(['1', '2']);
  });

  it.each([...SHORT_FORMS])(
    'the relevance filter reads "%s" as the search does, saved as a role or written in a title',
    (short, words) => {
      const long = words.join(' ');
      for (const [role, title] of [
        [short, long],
        [long, short],
      ] as const) {
        expect(jobFilter(wants({}, [role]))({ title, locations: [] }).state).toBe('candidate');
      }
    },
  );

  it.each([
    ['InfoSec', 'Information Security'],
    ['AppSec', 'Application Security'],
    ['UX', 'User Experience'],
    ['MLOps', 'ML Ops'],
    ['QA', 'Quality Assurance'],
    ['Frontend', 'Front End'],
    ['DevOps', 'Dev Ops'],
  ])('leaves out "%s" when "%s" is excluded, and the reverse', async (short, long) => {
    for (const [title, excluded] of [
      [short, long],
      [long, short],
    ] as const) {
      const { search } = searcher(
        published({ software: [line('1', { title: `${title} Engineer` })] }),
      );
      for (const query of [`${short} engineer`, `${long} engineer`]) {
        const found = async (excludeKeywords: string[]) =>
          ids(await search({ country: 'US', query, wanted: wants({ excludeKeywords }) }));
        expect(await found([]), query).toEqual(['1']);
        expect(await found([excluded]), query).toEqual([]);
      }
    }
  });

  it('writes out short forms as whole words only', () => {
    expect(titleWords('Sr. ML/AI Engineer, Fullstack')).toEqual([
      'senior',
      'machine',
      'learning',
      'artificial',
      'intelligence',
      'engineer',
      'full',
      'stack',
    ]);
    expect(titleWords('Email SDEs')).toEqual(['email', 'sdes']);
  });

  it('splits words as they are asked for', () => {
    expect(searchWords('Sr. C#/.NET Engineer (São Paulo)')).toEqual([
      'sr',
      'c#',
      '.net',
      'engineer',
      'sao',
      'paulo',
    ]);
  });

  const wants = (over: object, titles: string[] = []) => ({
    roles: titles.map((title, i) => ({
      roleId: `${i}`,
      title,
      altTitles: [],
      seniority: [],
      exclude: [],
      priority: 50,
    })),
    search: {
      locations: [],
      workplace: [],
      employmentTypes: [],
      seniority: [],
      excludeKeywords: [],
      ...over,
    },
    skills: [],
  });

  it('finds a place however it is written (#772)', async () => {
    const at = (id: string, text: string, over: object = {}) =>
      line(id, { locations: [{ text, country: 'US', ...over }] });
    const { search } = searcher(
      published({
        software: [
          at('1', 'Austin, TX', { city: 'Austin', region: 'TX' }),
          at('2', 'Houston, Texas, United States', { city: 'Houston', region: 'Texas' }),
          at('3', 'New York, NY', { city: 'New York', region: 'NY' }),
          at('4', 'Seattle', { city: 'Seattle', region: 'WA' }),
          at('5', 'Washington, DC', { city: 'Washington', region: 'DC' }),
          at('6', 'Portland, ME', { city: 'Portland', region: 'ME' }),
          at('7', 'Springfield'),
          at('8', 'Ithaca, New York'),
          at('9', 'Ithaca, New York 14850'),
          at('10', 'Kansas City, MO', { city: 'Kansas City', region: 'MO' }),
          at('11', 'Kansas City, KS', { city: 'Kansas City', region: 'KS' }),
        ],
      }),
    );
    const found = async (place: string | string[]) =>
      ids(await search({ country: 'US', place })).sort();
    for (const texas of ['TX', 'Texas', 'texas', 'Texas, USA'])
      expect(await found(texas)).toEqual(['1', '2']);
    for (const city of ['New York City', 'NYC', 'New York City, NY', 'Brooklyn'])
      expect(await found(city)).toEqual(['3']);
    for (const seattle of ['Seattle, WA, USA', 'Seattle, Washington', 'Seattle WA'])
      expect(await found(seattle)).toEqual(['4']);
    expect(await found('Washington state')).toEqual(['4']);
    expect(await found('Washington, D.C.')).toEqual(['5']);
    expect(await found('Portland, OR')).toEqual([]);
    // Which Springfield is not said: a place asked for by name needs to be sure.
    expect(await found('Springfield, IL')).toEqual([]);
    expect(await found(['Houston, TX', 'Seattle, WA'])).toEqual(['2', '4']);
    expect(await found('United States')).toHaveLength(11);
    expect(await found('Kansas City, KS')).toEqual(['11']);
    expect(await found('Kansas City')).toEqual(['10', '11']);
    expect(await found('Austin (TX)')).toEqual(['1']);
    expect(await found('Remote US')).toEqual([]);
  });

  it('finds a job with a remote place among its places (#784)', async () => {
    const at = (id: string, workplace: 'remote' | 'hybrid' | 'onsite', ...places: string[]) =>
      line(id, { workplace, locations: places.map((text) => ({ text })) });
    const { search } = searcher(
      published({
        software: [
          at('1', 'remote', 'United States'),
          at('2', 'hybrid', 'San Francisco, CA', 'Remote (US)'),
          at('3', 'hybrid', 'San Francisco, CA', 'Remote (Canada)'),
          at('4', 'onsite', 'San Francisco, CA'),
        ],
      }),
    );
    expect(ids(await search({ country: 'US', remote: true })).sort()).toEqual(['1', '2']);
    // #1014
    const either = await search({ country: 'US', workplace: 'remote_or_hybrid' });
    expect(ids(either).sort()).toEqual(['1', '2', '3']);
    // In a place: a hybrid job there, or a remote one wherever it is.
    const inAustin = { country: 'US', workplace: 'remote_or_hybrid', place: ['Austin'] } as const;
    expect(ids(await search(inAustin)).sort()).toEqual(['1', '2']);
    const inCity = { ...inAustin, place: ['San Francisco'] };
    expect(ids(await search(inCity)).sort()).toEqual(['1', '2', '3']);
  });

  it('takes several places and levels, any of which may match (#619)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { level: 'senior' }),
          line('2', { level: 'lead', locations: [{ text: 'Austin, TX' }] }),
          line('3', { level: 'mid', locations: [{ text: 'Boston, MA' }] }),
          line('4'),
        ],
      }),
    );
    const found = async (filters: object) =>
      ids(await search({ country: 'US', ...filters })).sort();
    expect(await found({ place: ['WA', 'austin'] })).toEqual(['1', '2', '4']);
    expect(await found({ place: [] })).toEqual(['1', '2', '3', '4']);
    expect(await found({ level: ['senior', 'mid'] })).toEqual(['1', '3']);
    expect(await found({ level: [] })).toEqual(['1', '2', '3', '4']);
    expect(await found({ levelIfKnown: ['senior'] })).toEqual(['1', '4']);
  });

  it('judges a job as the relevance filter does: titles, region, workplace, words (#619)', async () => {
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Sr. Software Engineer' }),
          line('2', { title: 'Data Engineer' }),
          line('3', { title: 'Product Manager' }),
          line('4', { title: 'Data Engineer, Crypto' }),
          line('5', {
            title: 'Data Engineer',
            locations: [{ text: 'Austin, TX', region: 'TX', country: 'US' }],
          }),
          line('6', {
            title: 'Data Engineer',
            workplace: 'remote',
            locations: [{ text: 'London', country: 'GB' }],
            remoteCountries: ['GB', 'US'],
          }),
          line('7', { title: 'Data Engineer', workplace: 'onsite' }),
        ],
      }),
    );
    const wanted = wants(
      {
        locations: [{ region: 'Washington', country: 'US' }],
        workplace: ['remote', 'hybrid'],
        excludeKeywords: ['crypto'],
      },
      ['Software Engineer', 'Data Engineer'],
    );
    expect(ids(await search({ country: 'US', wanted })).sort()).toEqual(['1', '2', '6']);
  });

  it('with a minimum pay, keeps and marks a job that states none, after those that do (#619)', async () => {
    const pay = (max: number, currency = 'USD') => ({ max, currency, period: 'year' });
    const { search } = searcher(
      published({
        software: [
          line('1', { postedAt: '2026-12-09T00:00:00Z' }),
          line('2', { salary: pay(200_000), postedAt: '2026-12-01T00:00:00Z' }),
          line('3', { salary: pay(100_000) }),
          line('4', { salary: pay(90_000, 'EUR'), postedAt: '2026-12-08T00:00:00Z' }),
        ],
      }),
    );
    const wanted = wants({ minSalary: { amount: 150_000, currency: 'USD', period: 'year' } });
    const answer = await search({ country: 'US', wanted });
    expect(ids(answer)).toEqual(['2', '1', '4']);
    expect(answer.jobs.map((job) => job.payNotStated)).toEqual([undefined, true, undefined]);
    // The mark is this answer's, never the kept job's.
    expect((await search({ country: 'US' })).jobs.some((job) => job.payNotStated)).toBe(false);
  });

  it('leaves out companies, older jobs and jobs without pay, and counts what each did (#1036)', async () => {
    const salary = { max: 200_000, currency: 'USD', period: 'year' as const };
    const postedAt = '2026-12-09T00:00:00Z';
    const good = { salary, postedAt };
    const jobs = [
      line('1', good),
      line('2', { ...good, companyName: 'Example, Inc.' }),
      // No name in its listing: its board's.
      line('3', { ...good, companyName: undefined as never, boardKey: 'greenhouse:example' }),
      line('4', { ...good, postedAt: '2026-11-01T00:00:00Z' }),
      line('5', { postedAt }),
      // No date: kept, after those with one, though first seen later.
      line('6', { salary, firstSeenAt: '2026-12-10T00:00:00.000Z' }),
      // Two filters leave it out: neither alone does.
      line('7', { postedAt, companyName: 'Example' }),
      line('8', { ...good, title: 'Office Manager', companyName: 'Example' }),
    ];
    const { search, state } = searcher(published({ software: jobs }));
    state.now = Date.parse('2026-12-10T12:00:00Z');
    const settings = {
      excludeCompanies: ['example corp.'],
      postedWithin: 'week',
      payStatedOnly: true,
    };
    const query = 'backend engineer';
    const answer = await search({ country: 'US', query, wanted: wants(settings) });
    expect(ids(answer)).toEqual(['1', '6']);
    expect(answer.total).toBe(2);
    expect(answer.leftOut).toEqual({ excludeCompanies: 2, postedWithin: 1, payStatedOnly: 1 });
    // The same counts on a later page, and none where nothing was left out.
    const next = await search({ country: 'US', query, wanted: wants(settings), offset: 1 });
    expect(next.leftOut).toEqual(answer.leftOut);
    expect(await search({ country: 'US', query })).not.toHaveProperty('leftOut');
    const all = await search({ country: 'US', query, wanted: wants({ payStatedOnly: false }) });
    expect([all.total, all.leftOut]).toEqual([7, undefined]);
  });

  it('counts what the lowest pay and the words left out did, a job of two countries once (#1036)', async () => {
    const low = line('1', { salary: { max: 90_000, currency: 'USD', period: 'year' } });
    const files = new Map([
      ...published({ software: [low, line('2', { title: 'Backend Engineer, Crypto' })] }),
      ...published({ software: [low, line('3')] }, 'gb'),
    ]);
    const { search } = searcher(files);
    const wanted = wants({
      minSalary: { amount: 150_000, currency: 'USD', period: 'year' },
      excludeKeywords: ['crypto'],
    });
    const answer = await search({ country: ['US', 'GB'], wanted });
    expect(ids(answer)).toEqual(['3']);
    expect(answer.leftOut).toEqual({ minPay: 1, excludeWords: 1 });
  });

  describe('the counts (#1025)', () => {
    const NOW = Date.parse('2026-12-24T15:00:00Z');
    const isAddable = (url: string) => !url.includes('/x');

    it('counts every job that matches and those the link accepts, with no more reads', async () => {
      const jobs = [
        line('1', { facets: { skills: ['Python'] }, firstSeenAt: '2026-12-20T00:00:00.000Z' }),
        line('x2', { facets: { skills: ['Python'] } }),
        line('3', { title: 'Office Manager' }),
      ];
      const plain = searcher(published({ software: jobs }));
      const counting = searcher(published({ software: jobs }));
      plain.state.now = NOW;
      counting.state.now = NOW;
      const asked = { country: 'US', wanted: wants({}, ['Backend Engineer']), link: isAddable };
      const { counts, ...answer } = await counting.search({ ...asked, counts: true });
      // The same answer as without them, from the same files.
      expect(await plain.search(asked)).toEqual(answer);
      expect(counting.get.mock.calls).toEqual(plain.get.mock.calls);
      expect(answer.total).toBe(1);
      expect(searchCountsSchema.parse(counts)).toEqual({
        matching: {
          total: 2,
          addedThisWeek: 1,
          namingSkills: 2,
          topSkills: [{ skill: 'Python', jobs: 2 }],
        },
        addable: {
          total: 1,
          addedThisWeek: 1,
          namingSkills: 1,
          topSkills: [{ skill: 'Python', jobs: 1 }],
        },
        countries: ['US'],
        countedOn: '2026-12-24',
      });
      // A second count, from the container's memory: the manifest alone is read.
      counting.get.mockClear();
      await counting.search({ ...asked, counts: true });
      expect(counting.get).toHaveBeenCalledTimes(1);
    });

    it('counts by the saved filters, the three that leave jobs out too', async () => {
      const salary = { max: 200_000, currency: 'USD', period: 'year' as const };
      const good = { salary, postedAt: '2026-12-22T00:00:00Z' };
      const jobs = [
        line('1', good),
        line('x1', good),
        line('2', { ...good, companyName: 'Example, Inc.' }),
        line('x2', { ...good, companyName: 'Example, Inc.' }),
        line('3', { ...good, postedAt: '2026-11-01T00:00:00Z' }),
        line('4', { postedAt: good.postedAt }),
      ];
      const { search, state } = searcher(published({ software: jobs }));
      state.now = NOW;
      const wanted = wants(
        { excludeCompanies: ['Example'], postedWithin: 'week', payStatedOnly: true },
        ['Backend Engineer'],
      );
      const answer = await search({ country: 'US', wanted, link: isAddable, counts: true });
      expect(answer.counts?.matching.total).toBe(2);
      expect(answer.counts?.addable.total).toBe(answer.total);
      // Still only of the jobs the link accepts.
      expect(answer.leftOut).toEqual({ excludeCompanies: 1, postedWithin: 1, payStatedOnly: 1 });
    });

    it('counts a job of two countries once, and names only the countries with jobs', async () => {
      const both = line('x1', { countries: ['US', 'GB'] });
      const files = new Map([
        ...published({ software: [both] }),
        ...published({ software: [both, line('2')] }, 'gb'),
      ]);
      const asked = { link: isAddable, counts: true as const };
      const two = await searcher(files).search({ country: ['US', 'GB'], ...asked });
      expect(two.counts).toMatchObject({
        matching: { total: 2 },
        addable: { total: 1 },
        countries: ['US', 'GB'],
      });
      const one = await searcher(published({ software: [both] })).search({
        country: ['US', 'GB'],
        ...asked,
      });
      expect(one.counts?.countries).toEqual(['US']);
    });

    it('leaves clearances out of the skills', async () => {
      const facets = { skills: ['Python'], clearances: ['Secret clearance'] };
      const { search } = searcher(published({ software: [line('1', { facets })] }));
      const { counts } = await search({ country: 'US', counts: true });
      expect(counts?.matching.topSkills).toEqual([{ skill: 'Python', jobs: 1 }]);
    });

    it('says when a file could not be read, and nothing when the catalog can’t say', async () => {
      const files = published({ software: [line('1')], data: [line('2')] });
      files.delete(shardKey({ country: 'us', field: 'it', family: 'data' }, '1-0'));
      const { search, state } = searcher(files);
      const asked = { country: 'US', counts: true as const };
      expect((await search(asked)).counts).toMatchObject({ matching: { total: 1 }, partial: true });
      // Nothing published there; not asked for; the catalog off.
      expect(await search({ ...asked, country: 'GB' })).not.toHaveProperty('counts');
      expect(await search({ country: 'US' })).not.toHaveProperty('counts');
      state.switches = catalogSwitches.parse({ ...ON, enabled: false });
      expect(await search(asked)).not.toHaveProperty('counts');
    });
  });

  it('leaves out a board of invitations to paid studies, which are no jobs (#1157)', async () => {
    const title = 'Software Engineer - Research Participants - United Kingdom';
    const { search } = searcher(
      published({
        software: [
          line('1', { title, boardKey: 'greenhouse:prolificacademicltd' }),
          // By the board alone, never by a title's words.
          line('2', { title: 'Software Engineer, Research Participants' }),
        ],
      }),
    );
    const answer = await search({ country: 'US', query: 'software engineer', counts: true });
    expect([ids(answer), answer.total, answer.counts?.matching.total]).toEqual([['2'], 1, 1]);
  });

  it('puts the jobs of an employer typed by its whole name first (#1167)', async () => {
    const old = { postedAt: '2026-12-01T00:00:00.000Z' };
    const now = { postedAt: '2026-12-20T00:00:00.000Z' };
    const { search } = searcher(
      published({
        software: [
          line('1', { title: 'Backend Engineer', companyName: 'Palantir', ...old }),
          line('2', { title: 'Engineer, Palantir Foundry', companyName: 'Acme', ...now }),
          line('3', { title: 'Backend Engineer', companyName: 'Databricks', ...old }),
          line('4', { title: 'Databricks Engineer', companyName: 'Acme', ...now }),
          line('5', { title: 'Backend Engineer', companyName: 'Core Weave', ...old }),
          line('6', { title: 'CoreWeave Engineer', companyName: 'Acme', ...now }),
          line('7', { title: 'Accountant', companyName: 'Salesforce', ...old }),
          line('8', { title: 'Salesforce Developer', companyName: 'Acme', ...now }),
          line('9', { title: 'Backend Engineer', companyName: 'Globex, Inc.', ...old }),
          line('10', { title: 'Globex Engineer', companyName: 'Acme', ...now }),
          line('11', { title: 'Accountant', companyName: 'Security', ...old }),
          line('12', { title: 'Security Engineer', companyName: 'Acme', ...now }),
          line('13', { title: 'Accountant', companyName: 'AI', ...old }),
          line('14', { title: 'Accountant', companyName: 'Data Science', ...old }),
          ...['20', '21', '22', '23', '24', '25'].flatMap((id) => [
            line(id, { title: `Security Analyst ${id}`, companyName: 'Initech', ...now }),
            line(`${id}a`, { title: `AI Engineer ${id}`, companyName: 'Initech', ...now }),
            line(`${id}d`, { title: `Data Science Lead ${id}`, companyName: 'Initech', ...now }),
          ]),
        ],
      }),
    );
    const found = async (query: string) => ids(await search({ country: 'US', query }));
    for (const query of ['palantir', 'Palantir jobs', 'jobs at palantir'])
      expect(await found(query), query).toEqual(['1', '2']);
    expect(await found('coreweave jobs')).toEqual(['5', '6']);
    // Part of a line, or part of the name, is no employer's name; a skill may be meant itself.
    expect((await found('palantir engineer'))[0]).toBe('2');
    expect((await found('databricks'))[0]).toBe('4');
    expect((await found('salesforce jobs'))[0]).toBe('8');
    for (const query of ['globex', 'Globex, Inc.'])
      expect((await found(query))[0], query).toBe('9');
    // A word of many titles is a kind of work.
    expect((await found('security jobs')).at(-1)).toBe('11');
    expect((await found('ai jobs')).at(-1)).toBe('13');
    expect((await found('data science jobs')).at(-1)).toBe('14');
  });

  it('names the company of a board that gives no name, and finds it by that name (#1173)', async () => {
    const { companyName: _, ...unnamed } = line('1', { title: 'Backend Engineer' });
    const { search } = searcher(
      published({
        software: [
          { ...unnamed, boardKey: 'ashby:applied' },
          { ...unnamed, jobId: '2', dupKey: 'two', boardKey: 'lever:eu:acme-robotics' },
          { ...unnamed, jobId: '3', dupKey: 'three', boardKey: 'ashby:horizon3ai' },
          { ...unnamed, jobId: '4', dupKey: 'four', boardKey: 'ashby:current-advisors' },
          { ...unnamed, jobId: '6', dupKey: 'six', boardKey: 'ashby:mistral.ai' },
          { ...unnamed, jobId: '7', dupKey: 'seven', boardKey: 'ashby:hims-and-hers' },
          {
            ...unnamed,
            jobId: '5',
            dupKey: 'five',
            boardKey: 'workday:sample.wd5.myworkdayjobs.com/external',
          },
        ] as SnapshotLine[],
      }),
    );
    const names = async (query: string) =>
      (await search({ country: 'US', query })).jobs.map((job) => job.companyName).sort();
    expect(await names('engineer')).toEqual([
      'Acme Robotics',
      'Applied Intuition',
      'Current',
      'Hims & Hers',
      'Horizon3.ai',
      'Mistral AI',
      'Sample',
    ]);
    expect(await names('applied intuition jobs')).toEqual(['Applied Intuition']);
    expect(await names('engineer at acme robotics')).toEqual(['Acme Robotics']);
    // Its board's address, where the name is written another way.
    expect(await names('horizon3ai engineer')).toEqual(['Horizon3.ai']);
    expect(await names('mistral.ai')).toEqual(['Mistral AI']);
    expect(await names('jobs at hims and hers')).toEqual(['Hims & Hers']);
    expect(await names('jobs at hims & hers')).toEqual(['Hims & Hers']);
    // Not the words of a longer address: a Workday site's, or what the name leaves out.
    expect(await names('external engineer')).toEqual([]);
    expect(await names('advisors engineer')).toEqual([]);
  });

  it('searches several countries, a job of two of them once (#619)', async () => {
    const both = line('1', { countries: ['US', 'GB'] });
    const files = new Map([
      ...published({ software: [both, line('2')] }),
      ...published({ software: [both, line('3')] }, 'gb'),
    ]);
    const { search } = searcher(files);
    const answer = await search({ country: ['US', 'uk', 'IN'] });
    expect([ids(answer).sort(), answer.total]).toEqual([['1', '2', '3'], 3]);
  });
});
