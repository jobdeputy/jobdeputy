import type { CallCount } from '@jobdeputy/db';
import { type SearchCounts, searchCountsSchema } from '@jobdeputy/shared';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import {
  type CatalogSearch,
  type CatalogSearchAnswer,
  CatalogUnavailableError,
  type FoundJob,
} from '../src/catalog-search.js';
import { addable, FIRST_JOBS, type FirstJobsDeps, route, spread } from '../src/first-jobs.js';

const found = (id: string, companyName = `Company ${id}`): FoundJob => ({
  title: 'Backend Engineer',
  companyName,
  jobUrl: `https://boards.greenhouse.io/acme/jobs/${id}`,
  locations: ['Seattle, WA'],
  firstSeenAt: '2026-12-01T00:00:00.000Z',
});

const ROLE = {
  roleId: 'r1',
  title: 'Backend engineer',
  altTitles: [],
  seniority: [],
  exclude: [],
  priority: 50,
  active: true,
};

/** A person, in parts: what each read gives. */
function person({
  roles = [ROLE] as object[],
  settings = undefined as object | undefined,
  country = 'US',
  needsSponsorship = [] as string[],
  jobs = [found('1')],
  count = { ok: true } as CallCount,
  counts = undefined as SearchCounts | undefined,
  skills = [] as string[],
} = {}) {
  const search = vi.fn(
    async (_: CatalogSearch): Promise<CatalogSearchAnswer> => ({
      jobs,
      total: jobs.length,
      countries: ['US'],
      ...(counts ? { counts } : {}),
    }),
  );
  const countSearch = vi.fn(async () => count);
  const deps = {
    preferences: { getSearch: async () => settings, listRoles: async () => roles },
    profiles: { get: async () => (country ? { location: { country }, skills } : undefined) },
    applicants: {
      get: async () => ({
        workAuthorization: needsSponsorship.map((c) => ({ country: c, needsSponsorship: true })),
      }),
    },
    search,
    countSearch,
  } as unknown as FirstJobsDeps;
  return { deps, search, countSearch };
}

const event = (routeKey = 'GET /me/first-jobs', sub: string | undefined = 'user-1') =>
  ({
    routeKey,
    requestContext: {
      requestId: 'req-1',
      authorizer: { jwt: { claims: sub ? { sub, username: sub } : {}, scopes: null } },
    },
  }) as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;

const jobsOf = (res: { body?: string | undefined }) =>
  (JSON.parse(res.body ?? '{}') as { jobs: FoundJob[] }).jobs;

describe('GET /me/first-jobs (#548)', () => {
  it('searches the profile’s whole country for the saved roles when no place is saved', async () => {
    const { deps, search } = person();
    const res = await route(event(), deps);
    expect(res.statusCode).toBe(200);
    expect(jobsOf(res)).toEqual([found('1')]);
    expect(search).toHaveBeenCalledTimes(1);
    expect(search.mock.calls[0]?.[0]).toMatchObject({
      country: 'US',
      wanted: {
        roles: [{ title: 'Backend engineer' }],
        search: { locations: [{ country: 'US' }] },
      },
    });
  });

  it('searches the country too for a role whose own list of places is empty', async () => {
    const { deps, search } = person({ roles: [{ ...ROLE, locations: [] }] });
    expect(jobsOf(await route(event(), deps))).toHaveLength(1);
    expect(search.mock.calls[0]?.[0]).toMatchObject({ country: 'US' });
  });

  it('keeps to the saved places and settings when there are some', async () => {
    const { deps, search } = person({
      settings: {
        locations: [{ city: 'London', country: 'GB' }],
        workplace: ['remote'],
        employmentTypes: [],
        seniority: ['senior'],
        excludeKeywords: ['crypto'],
      },
    });
    await route(event(), deps);
    expect(search.mock.calls[0]?.[0]).toMatchObject({
      country: 'GB',
      wanted: {
        search: {
          locations: [{ city: 'London', country: 'GB' }],
          workplace: ['remote'],
          seniority: ['senior'],
          excludeKeywords: ['crypto'],
        },
      },
    });
  });

  it.each([
    ['no target role', { roles: [] }],
    ['only roles turned off', { roles: [{ ...ROLE, active: false }] }],
    ['no country known', { country: '' }],
  ])('gives nothing, and searches nothing, with %s', async (_, parts) => {
    const { deps, search } = person(parts);
    const res = await route(event(), deps);
    expect(res.statusCode).toBe(200);
    expect(jobsOf(res)).toEqual([]);
    expect(search).not.toHaveBeenCalled();
  });

  it('says where the person needs sponsorship, for the search to judge job by job', async () => {
    const { deps, search } = person({ needsSponsorship: ['GB'] });
    await route(event(), deps);
    expect(search.mock.calls[0]?.[0]).toMatchObject({ needsSponsorshipIn: ['GB'] });
    expect(search.mock.calls[0]?.[0].sponsor).toBeUndefined();
  });

  it.each([
    ['https://boards.greenhouse.io/acme/jobs/4001002', true],
    ['https://boards.greenhouse.io/acme/jobs/4001002?gh_jid=4001002', true],
    ['https://jobs.lever.co/acme/b57f08e9-546c-4b9b-8d21-db0ebbc11363', true],
    ['https://jobs.ashbyhq.com/acme/1affe023-3da8-4ad4-bddc-584e15cf74a8', true],
    // A whole board, or an employer's page that may embed one.
    ['https://boards.greenhouse.io/acme', false],
    ['https://acme.example/careers?gh_jid=4001002', false],
    // Read by the catalog alone; held until its adapter is on (#503).
    ['https://acme.teamtailor.com/jobs/123-engineer', false],
    ['https://acme.wd5.myworkdayjobs.com/Careers/job/Seattle/Engineer_JR1', false],
    ['not a link', false],
  ])('offers only jobs Add to Matches brings in: %s is %s', async (link, offered) => {
    expect(addable(link)).toBe(offered);
    const { deps, search } = person();
    await route(event(), deps);
    expect(search.mock.calls[0]?.[0].link?.(link)).toBe(offered);
  });

  describe('how many open jobs match (#1025)', () => {
    const jobs = {
      total: 2,
      addedThisWeek: 1,
      namingSkills: 2,
      topSkills: [
        { skill: 'Kubernetes', jobs: 2 },
        { skill: 'Rust', jobs: 1 },
      ],
    };
    const counts: SearchCounts = {
      matching: { ...jobs, total: 9 },
      addable: jobs,
      countries: ['US'],
      countedOn: '2026-12-24',
    };
    const countsOf = (res: { body?: string | undefined }) => JSON.parse(res.body ?? '{}').counts;
    const settings = { locations: [{ city: 'Seattle', country: 'US' }] };

    it('asks for the counts in the one search, and says which skills the profile has', async () => {
      const { deps, search } = person({ counts, skills: ['K8s'] });
      const got = searchCountsSchema.parse(countsOf(await route(event(), deps)));
      expect(search).toHaveBeenCalledTimes(1);
      expect(search.mock.calls[0]?.[0].counts).toBe(true);
      const marked = [
        { skill: 'Kubernetes', jobs: 2, inProfile: true },
        { skill: 'Rust', jobs: 1, inProfile: false },
      ];
      expect(got).toEqual({
        ...counts,
        matching: { ...counts.matching, topSkills: marked },
        addable: { ...counts.addable, topSkills: marked },
      });
    });

    it('answers as before while the catalog can’t say, and with no saved search', async () => {
      const off = JSON.parse((await route(event(), person().deps)).body ?? '{}');
      expect(off).toEqual({ jobs: [found('1')] });
      const none = await route(event(), person({ counts, roles: [] }).deps);
      expect(JSON.parse(none.body ?? '{}')).toEqual({ jobs: [] });
    });

    it('drops only what the profile says when it can’t be read', async () => {
      const { deps } = person({ counts, settings });
      const get = vi.fn().mockRejectedValue(new Error('throttled'));
      const res = await route(event(), { ...deps, profiles: { get } });
      expect(jobsOf(res)).toEqual([found('1')]);
      expect(countsOf(res)).toEqual(counts);
      expect(get).toHaveBeenCalledTimes(1);
    });

    it('fails when the unread profile’s country was needed, never as "no jobs"', async () => {
      const { deps, search } = person({ counts });
      const get = vi.fn().mockRejectedValue(new Error('throttled'));
      await expect(route(event(), { ...deps, profiles: { get } })).rejects.toThrow('throttled');
      expect(search).not.toHaveBeenCalled();
    });

    it('counts nothing for typed words', async () => {
      const { deps, search } = person();
      const typed = event('GET /me/open-jobs');
      await route(Object.assign(typed, { queryStringParameters: { query: 'engineer' } }), deps);
      expect(search.mock.calls[0]?.[0].counts).toBeUndefined();
    });
  });

  it('counts no search: nothing was typed', async () => {
    const { deps, countSearch } = person();
    await route(event(), deps);
    expect(countSearch).not.toHaveBeenCalled();
  });

  it('answers with a few jobs, from different companies first', async () => {
    const jobs = [
      ...['1', '2', '3'].map((id) => found(id, 'Acme')),
      ...['4', '5', '6', '7'].map((id) => found(id)),
    ];
    const res = await route(event(), person({ jobs }).deps);
    expect(jobsOf(res).map((job) => job.jobUrl.split('/').pop())).toEqual([
      '1',
      '4',
      '5',
      '6',
      '7',
    ]);
    expect(jobsOf(res)).toHaveLength(FIRST_JOBS);
    expect(spread(jobs.slice(0, 4), 5).map((job) => job.jobUrl.split('/').pop())).toEqual([
      '1',
      '4',
      '2',
      '3',
    ]);
  });

  it('says to try again while the catalog’s switches can’t be read, and passes a fault on', async () => {
    const { deps, search } = person();
    search.mockRejectedValueOnce(new CatalogUnavailableError('unread'));
    expect((await route(event(), deps)).statusCode).toBe(503);
    search.mockRejectedValueOnce(new Error('S3 down'));
    await expect(route(event(), deps)).rejects.toThrow('S3 down');
  });

  it('refuses a call without a person, or to another route', async () => {
    const { deps } = person();
    const nobody = { ...event(), requestContext: { requestId: 'r' } } as never;
    expect((await route(nobody, deps)).statusCode).toBe(401);
    expect((await route(event('GET /me/jobs'), deps)).statusCode).toBe(404);
  });
});

describe('GET /me/open-jobs (#875)', () => {
  const typed = (query?: Record<string, string>, groups?: string) => {
    const base = event('GET /me/open-jobs');
    if (groups)
      Object.assign(base.requestContext.authorizer.jwt.claims, { 'cognito:groups': groups });
    return Object.assign(base, query ? { queryStringParameters: query } : {});
  };
  const body = (res: { body?: string | undefined }) => JSON.parse(res.body ?? '{}');

  it('looks for the saved roles when the line names no work, and says so (#916)', async () => {
    const { deps, search } = person();
    const res = await route(typed({ query: 'remote jobs' }), deps);
    const asked = search.mock.calls[0]?.[0];
    expect(asked).toMatchObject({ remote: true, wanted: { roles: [{ title: ROLE.title }] } });
    expect(asked?.query).toBeUndefined();
    expect(body(res)).toMatchObject({
      understood: { remote: true },
      savedFilters: { roles: [{ title: ROLE.title }] },
    });
  });

  it('looks for every job that fits when no role is saved either (#916)', async () => {
    const { deps, search } = person({ roles: [] });
    await route(typed({ query: 'jobs in Seattle' }), deps);
    const asked = search.mock.calls[0]?.[0];
    expect(asked).toMatchObject({ country: 'US' });
    expect(asked?.place).toBeDefined();
    expect(asked?.query).toBeUndefined();
    expect(asked?.wanted?.roles ?? []).toEqual([]);
  });

  it('looks for skills in what the jobs ask for too; the first jobs do not (#909)', async () => {
    const { deps, search } = person();
    await route(typed({ query: 'python developer' }), deps);
    await route(event(), deps);
    expect(search.mock.calls.map(([asked]) => asked.skillsInText)).toEqual([true, undefined]);
  });

  it('looks for either of two jobs, in place of the saved roles (#907)', async () => {
    const { deps, search } = person();
    await route(typed({ query: 'data analyst or data engineer', offset: '20' }), deps);
    const asked = search.mock.calls[0]?.[0];
    expect(asked?.wanted?.roles.map((role) => role.title)).toEqual([
      'data analyst',
      'data engineer',
    ]);
    expect(asked?.query).toBeUndefined();
    expect(asked?.offset).toBe(20);
  });

  it('says which jobs it searched for when one of two was misspelled (#907)', async () => {
    const { deps, search } = person();
    search.mockResolvedValueOnce({ jobs: [], total: 0, countries: ['US'] });
    const res = await route(typed({ query: 'data anlyst or data engineer' }), deps);
    expect(body(res).understood).toEqual({ query: 'data analyst or data engineer' });
  });

  it('reads a misspelled word as the job word it is near, only when nothing is found (#902)', async () => {
    const { deps, search } = person();
    const answer = (jobs: FoundJob[]) => ({ jobs, total: jobs.length, countries: ['US'] });
    search.mockResolvedValueOnce(answer([])).mockResolvedValueOnce(answer([found('1')]));
    const res = await route(typed({ query: 'remote sofware enginer' }), deps);
    expect(search.mock.calls.map(([asked]) => asked.query)).toEqual([
      'sofware enginer',
      'software engineer',
    ]);
    expect(body(res)).toMatchObject({
      total: 1,
      understood: { remote: true, query: 'software engineer' },
    });

    // Jobs found: the words stay as typed. An employer may be called so.
    search.mockClear();
    const kept = await route(typed({ query: 'sofware enginer' }), deps);
    expect(search).toHaveBeenCalledTimes(1);
    expect(body(kept)).not.toHaveProperty('understood');

    // Still nothing: the answer says nothing of other words.
    search.mockResolvedValue(answer([]));
    const none = await route(typed({ query: 'sofware enginer' }), deps);
    expect(body(none)).toMatchObject({ total: 0 });
    expect(body(none)).not.toHaveProperty('understood');
  });

  it('reads a misspelled place, only when nothing is found and no place is known (#1033)', async () => {
    const { deps, search } = person();
    const answer = (jobs: FoundJob[]) => ({ jobs, total: jobs.length, countries: ['US'] });
    search.mockResolvedValueOnce(answer([])).mockResolvedValueOnce(answer([found('1')]));
    const res = await route(typed({ query: 'data engineer in san fransisco' }), deps);
    expect(search.mock.calls[1]?.[0]).toMatchObject({
      query: 'data engineer',
      country: 'US',
      place: ['San Francisco'],
    });
    expect(body(res)).toMatchObject({
      total: 1,
      understood: { query: 'data engineer', place: 'San Francisco' },
    });

    // The job misspelled too.
    search.mockClear();
    search
      .mockResolvedValueOnce(answer([]))
      .mockResolvedValueOnce(answer([]))
      .mockResolvedValueOnce(answer([found('1')]));
    const both = await route(typed({ query: 'sofware enginer in seatle' }), deps);
    expect(body(both).understood).toEqual({ query: 'software engineer', place: 'Seattle' });

    // The country read after it, or the state: the city was not.
    for (const [query, place] of [
      ['data engineer san fransisco usa', 'San Francisco'],
      ['data engineer in seatle, wa', 'Seattle'],
    ] as const) {
      search.mockReset();
      search.mockResolvedValueOnce(answer([])).mockResolvedValueOnce(answer([found('1')]));
      const res = await route(typed({ query }), deps);
      expect(body(res).understood).toMatchObject({ query: 'data engineer', place });
    }

    // With words no job lists, too.
    search.mockReset();
    search.mockImplementation(async (asked) =>
      answer(asked.query === 'java developer' && asked.place ? [found('1')] : []),
    );
    const wide = await route(typed({ query: 'java developer 5 years experience in seatle' }), deps);
    expect(body(wide)).toMatchObject({ total: 1, understood: { place: 'Seattle' } });

    // A wrong guess at a place: the misspelled job word is still put right without it.
    search.mockReset();
    search.mockImplementation(async (asked) =>
      answer(asked.query === 'software engineer bostan' ? [found('1')] : []),
    );
    const wrong = await route(typed({ query: 'sofware engineer bostan' }), deps);
    expect(body(wrong)).toMatchObject({ total: 1 });

    // A place we know stays, whatever city its name is like.
    search.mockClear();
    search.mockResolvedValue(answer([]));
    await route(typed({ query: 'data engineer in Charleston' }), deps);
    expect(search.mock.calls.every(([asked]) => asked.place?.[0] === 'Charleston')).toBe(true);
  });

  it('leaves out the words no job lists, only when nothing is found (#925)', async () => {
    const { deps, search } = person();
    const answer = (jobs: FoundJob[]) => ({ jobs, total: jobs.length, countries: ['US'] });
    search.mockResolvedValueOnce(answer([])).mockResolvedValueOnce(answer([found('1')]));
    const res = await route(typed({ query: 'remote software engineer 5 years experience' }), deps);
    expect(search.mock.calls.map(([asked]) => asked.query)).toEqual([
      'software engineer 5 years experience',
      'software engineer',
    ]);
    expect(body(res)).toMatchObject({
      total: 1,
      understood: { remote: true, query: 'software engineer' },
    });

    // Misspelled too: put right first, then without them.
    search.mockClear();
    search.mockResolvedValueOnce(answer([])).mockResolvedValueOnce(answer([]));
    await route(typed({ query: 'sofware engineer no degree' }), deps);
    expect(search.mock.calls.map(([asked]) => asked.query)).toEqual([
      'sofware engineer no degree',
      'software engineer no degree',
      'software engineer',
    ]);

    // An employer's name read as a misspelling: as typed at last.
    search.mockClear();
    for (let i = 0; i < 3; i++) search.mockResolvedValueOnce(answer([]));
    await route(typed({ query: 'Exxon Mobil software engineer no degree' }), deps);
    expect(search.mock.calls.at(-1)?.[0].query).toBe('Exxon Mobil software engineer');

    // Jobs found: every word stays.
    search.mockClear();
    await route(typed({ query: 'django developer' }), deps);
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('takes a city on no list for a place when its jobs say so (#1171)', async () => {
    const { deps, search } = person();
    const at = (...places: string[]) => ({
      jobs: places.map((place, i) => ({ ...found(String(i)), locations: [place] })),
      total: places.length,
      countries: ['US'],
    });
    const none = at();
    // The city is asked for alone; the answer may have remote jobs of anywhere.
    const city = at('Foster City, California, United States', 'Foster City, CA', 'US-CA-Foster');
    for (const query of [
      'remote engineer in Foster City, CA',
      'remote engineer in Foster City CA',
    ]) {
      search.mockReset();
      search
        .mockResolvedValueOnce(none)
        .mockResolvedValueOnce(city)
        .mockResolvedValueOnce(at('Remote, US'));
      const res = await route(typed({ query }), deps);
      expect(search.mock.calls[1]?.[0]).toMatchObject({ country: 'US', place: 'Foster City, CA' });
      expect(search.mock.calls[1]?.[0].query).toBeUndefined();
      expect(search.mock.calls[2]?.[0]).toMatchObject({ query: 'engineer', remote: true });
      expect(body(res)).toMatchObject({
        total: 1,
        understood: { remote: true, place: 'Foster City, CA' },
      });
    }

    // Jobs by the place asked for: those of the line as typed when none is.
    const read = async (query: string, byPlace: Record<string, string[]>, asTyped: string[]) => {
      search.mockReset();
      search.mockImplementation(async ({ place }) =>
        place === undefined ? at(...asTyped) : at(...(byPlace[String(place)] ?? [])),
      );
      return body(await route(typed({ query }), deps)).understood;
    };
    // Another place with the word, or no jobs there: the line as it was typed.
    const columbia = { Columbiana: ['Columbiana, AL', 'Washington, District of Columbia'] };
    expect(await read('engineer in Columbiana', columbia, ['Austin, TX'])).toBeUndefined();
    expect(await read('engineer in Columbiana', {}, ['Austin, TX'])).toBeUndefined();
    // A word of the work that is a town's name too: the place only when nothing else is found.
    const media = { media: ['Media, PA', 'Media, PA'] };
    expect(await read('jobs in media', media, ['Austin, TX'])).toBeUndefined();
    expect(await read('remote jobs in media', media, ['Remote, US'])).toEqual({ remote: true });
    expect(await read('jobs in media', media, [])).toEqual({ place: 'media' });
    // Or the jobs found are the town's, by its name in a title.
    expect(await read('jobs in media', media, ['Media, PA'])).toEqual({ place: 'media' });
    // A town whose last word is a state's name.
    const fort = { 'Fort Washington': ['Fort Washington, PA'] };
    expect(await read('jobs in Fort Washington', fort, [])).toEqual({ place: 'Fort Washington' });
    // An area the search knows by its cities.
    expect(await read('engineer in Vegas', { Vegas: ['Las Vegas, NV'] }, [])).toEqual({
      place: 'Vegas',
    });
    // Two states are no city in the second.
    await read('engineer in ny nj', {}, ['New York, NY']);
    expect(search.mock.calls.map(([asked]) => asked.place)).toEqual([undefined]);
  });

  it('looks for a city on no list in each country the person looks in (#1171)', async () => {
    const { deps, search } = person({
      settings: { locations: [{ country: 'IN' }, { country: 'US' }] },
    });
    search.mockImplementation(async ({ country }) =>
      country === 'US'
        ? { jobs: [{ ...found('1'), locations: ['Foster City, CA'] }], total: 1, countries: ['US'] }
        : { jobs: [], total: 0, countries: ['IN'] },
    );
    const res = await route(typed({ query: 'engineer in Foster City, CA' }), deps);
    expect(body(res)).toMatchObject({ total: 1, understood: { place: 'Foster City, CA' } });
  });

  it('reads a city after a job without "in" once nothing is found (#1171)', async () => {
    const { deps, search } = person();
    search.mockImplementation(async (asked) =>
      asked.place
        ? { jobs: [found('1')], total: 1, countries: ['US'] }
        : { jobs: [], total: 0, countries: ['US'] },
    );
    for (const query of ['software engineer phoenix', 'engineer phoenix']) {
      search.mockClear();
      const res = await route(typed({ query }), deps);
      expect(search.mock.calls[0]?.[0].place).toBeUndefined();
      expect(body(res), query).toMatchObject({ total: 1, understood: { place: 'Phoenix' } });
    }
    // Not the end of another name, nor a field of work.
    for (const query of [
      'the hartford',
      'engineer at the hartford',
      'firmware engineer mobile',
      'phoenix software engineer platform',
    ])
      expect(body(await route(typed({ query }), deps)).total, query).toBe(0);
  });

  it('looks for the job without its skills last, and says so (#958)', async () => {
    const { deps, search } = person();
    const answer = (jobs: FoundJob[]) => ({ jobs, total: jobs.length, countries: ['US'] });
    search.mockResolvedValueOnce(answer([])).mockResolvedValueOnce(answer([found('1')]));
    const res = await route(typed({ query: 'aws data engineer' }), deps);
    expect(search.mock.calls.map(([asked]) => asked.query)).toEqual([
      'aws data engineer',
      'data engineer',
    ]);
    expect(body(res)).toMatchObject({ total: 1, understood: { query: 'data engineer' } });

    // The other tries come first, each with its skills.
    search.mockClear();
    for (let i = 0; i < 3; i++) search.mockResolvedValueOnce(answer([]));
    await route(typed({ query: 'aws data engineer no degree' }), deps);
    expect(search.mock.calls.map(([asked]) => asked.query)).toEqual([
      'aws data engineer no degree',
      'aws data engineer',
      'data engineer',
    ]);
  });

  it('looks for a support job without its tier after its line, and says so (#1091)', async () => {
    const { deps, search } = person();
    const none = { jobs: [], total: 0, countries: ['US'] };
    search
      .mockResolvedValueOnce(none)
      .mockResolvedValueOnce(none)
      .mockResolvedValueOnce({ jobs: [found('1')], total: 1, countries: ['US'] });
    const res = await route(typed({ query: 'tier 1 help desk' }), deps);
    expect(search.mock.calls.map(([asked]) => asked.query)).toEqual([
      'tier 1 help desk',
      'first line help desk',
      'help desk',
    ]);
    expect(body(res)).toMatchObject({ total: 1, understood: { query: 'help desk' } });
  });

  it('reads "stem opt" alone before it is searched, and as typed when that finds none (#963)', async () => {
    const { deps, search } = person();
    search.mockResolvedValueOnce({ jobs: [found('1')], total: 1, countries: ['US'] });
    const res = await route(typed({ query: 'stem opt' }), deps);
    expect(search).toHaveBeenCalledTimes(1);
    expect(search.mock.calls[0]?.[0]).toMatchObject({ sponsor: 'sponsors' });
    expect(search.mock.calls[0]?.[0].query).toBeUndefined();
    expect(body(res)).toMatchObject({ total: 1, understood: { sponsor: 'sponsors' } });

    search.mockClear();
    search
      .mockResolvedValueOnce({ jobs: [], total: 0, countries: ['US'] })
      .mockResolvedValueOnce({ jobs: [found('1')], total: 1, countries: ['US'] });
    await route(typed({ query: 'programming jobs' }), deps);
    expect(search.mock.calls.map(([asked]) => asked.query)).toEqual([
      'software developer',
      'programming jobs',
    ]);
  });

  it('answers "latest jobs" by the places they saved (#963)', async () => {
    const settings = {
      locations: [
        { city: 'Seattle', country: 'US' },
        { city: 'London', country: 'GB' },
      ],
      workplace: [],
      employmentTypes: [],
      seniority: [],
      excludeKeywords: [],
    };
    const { deps, search } = person({ settings });
    search.mockResolvedValue({ jobs: [found('1')], total: 1, countries: ['US'] });
    const res = await route(typed({ query: 'latest jobs' }), deps);
    expect(search).toHaveBeenCalledTimes(1);
    const [asked] = search.mock.calls[0] ?? [];
    expect(asked?.query).toBeUndefined();
    expect(asked?.place).toBeUndefined();
    expect(asked?.country).toEqual(['US', 'GB']);
    expect(asked?.wanted?.search?.locations).toEqual(settings.locations);
    expect(body(res).total).toBe(1);
    expect(body(res).understood).toBeUndefined();
  });

  it('looks for "L2 support" as typed before "second line support" (#958)', async () => {
    const { deps, search } = person();
    search.mockResolvedValue({ jobs: [], total: 0, countries: ['US'] });
    await route(typed({ query: 'l2 support engineer no degree' }), deps);
    expect(search.mock.calls.map(([asked]) => asked.query)).toEqual([
      'l2 support engineer no degree',
      'l2 support engineer',
      'second line support engineer no degree',
      'second line support engineer',
      // #1091: its tier left out.
      'support engineer',
    ]);
  });

  it('looks for "Azure AD" as typed before "Entra ID" (#1149)', async () => {
    const { deps, search } = person();
    search.mockResolvedValue({ jobs: [], total: 0, countries: ['US'] });
    await route(typed({ query: 'azure ad engineer 5 years experience' }), deps);
    const asked = search.mock.calls.map(([one]) => one.query);
    expect(asked.indexOf('azure ad engineer')).toBeGreaterThan(0);
    expect(asked.indexOf('entra id engineer')).toBeGreaterThan(asked.indexOf('azure ad engineer'));
  });

  it('never looks for a business analyst for "BA graduate jobs" (#1149)', async () => {
    const { deps, search } = person();
    search.mockResolvedValue({ jobs: [], total: 0, countries: ['US'] });
    await route(typed({ query: 'BA graduate jobs in Austin' }), deps);
    expect(JSON.stringify(search.mock.calls)).not.toContain('business analyst');
  });

  it('searches the words in place of the saved roles, with the rest of what was saved', async () => {
    const { deps, search } = person({
      settings: {
        locations: [{ city: 'London', country: 'GB' }],
        workplace: ['remote'],
        employmentTypes: [],
        seniority: [],
        excludeKeywords: ['crypto'],
      },
      needsSponsorship: ['GB'],
    });
    const res = await route(typed({ query: ' site reliability engineer ', offset: '20' }), deps);
    expect(res.statusCode).toBe(200);
    expect(search.mock.calls[0]?.[0]).toMatchObject({
      query: 'site reliability engineer',
      offset: 20,
      limit: 20,
      country: 'GB',
      needsSponsorshipIn: ['GB'],
      wanted: {
        roles: [],
        search: { locations: [{ city: 'London', country: 'GB' }], workplace: ['remote'] },
      },
    });
    // The items of the first jobs, how many there are, and the saved filters the page names.
    expect(body(res)).toEqual({
      jobs: [found('1')],
      total: 1,
      countries: ['US'],
      savedFilters: {
        countries: ['GB'],
        places: ['London, GB'],
        workplace: ['remote'],
        excludeWords: ['crypto'],
      },
    });
  });

  it('needs no saved role, and searches the profile’s country when no place is saved', async () => {
    const { deps, search } = person({ roles: [] });
    expect(jobsOf(await route(typed({ query: 'data engineer' }), deps))).toHaveLength(1);
    expect(search.mock.calls[0]?.[0]).toMatchObject({ country: 'US', query: 'data engineer' });
  });

  it('reads a whole wish typed in one line, in place of what was saved (#890)', async () => {
    const settings = {
      locations: [{ city: 'Austin', region: 'TX', country: 'US' }],
      workplace: ['onsite'],
    };
    const { deps, search } = person({ settings });
    const res = await route(typed({ query: 'remote data engineer in Seattle' }), deps);
    expect(search.mock.calls[0]?.[0]).toMatchObject({
      query: 'data engineer',
      country: 'US',
      remote: true,
      // As a saved place, not `place`: a job open to the whole country fits too.
      wanted: { search: { locations: [{ city: 'Seattle', country: 'US' }], workplace: [] } },
    });
    expect(search.mock.calls[0]?.[0].place).toBeUndefined();
    expect(body(res).understood).toEqual({ remote: true, place: 'Seattle' });
    expect(body(res).savedFilters).toBeUndefined();

    // The whole country, not the saved city in it.
    await route(typed({ query: 'data engineer in the US' }), deps);
    expect(search.mock.calls[1]?.[0]).toMatchObject({ query: 'data engineer', country: 'US' });
    expect(search.mock.calls[1]?.[0].place).toBeUndefined();
    expect(search.mock.calls[1]?.[0].wanted?.search?.locations).toEqual([]);

    // Nothing to read: the saved places, and nothing said.
    const plain = await route(typed({ query: 'data engineer' }), deps);
    expect(search.mock.calls[2]?.[0].wanted?.search?.locations).toEqual(settings.locations);
    expect(body(plain)).not.toHaveProperty('understood');

    // #1014: a remote job open to the whole country fits here too.
    const either = await route(typed({ query: 'data engineer remote or hybrid in Seattle' }), deps);
    expect(search.mock.calls[3]?.[0]).toMatchObject({
      workplace: 'remote_or_hybrid',
      wanted: { search: { locations: [{ city: 'Seattle', country: 'US' }], workplace: [] } },
    });
    expect(search.mock.calls[3]?.[0].place).toEqual(['Seattle']);
    expect(body(either).understood).toEqual({ workplace: 'remote_or_hybrid', place: 'Seattle' });
  });

  it('reads a typed place as one where the person looks: the saved roles’ country', async () => {
    const { deps, search } = person({
      roles: [{ ...ROLE, locations: [{ city: 'London', country: 'GB' }] }],
    });
    await route(typed({ query: 'data engineer in Cambridge' }), deps);
    expect(search.mock.calls[0]?.[0]).toMatchObject({ country: 'GB', place: ['Cambridge'] });
  });

  it('searches the places of the saved roles when the settings have none', async () => {
    const london = { city: 'London', country: 'GB' };
    const { deps, search } = person({
      country: 'IN',
      roles: [
        { ...ROLE, locations: [london] },
        { ...ROLE, roleId: 'r2', locations: [london, { country: 'US' }] },
        { ...ROLE, roleId: 'r3', locations: [{ country: 'CA' }], active: false },
      ],
    });
    const res = await route(typed({ query: 'data engineer' }), deps);
    expect(search.mock.calls[0]?.[0]).toMatchObject({
      country: ['GB', 'US'],
      wanted: { search: { locations: [london, { country: 'US' }] } },
    });
    expect(body(res).savedFilters).toMatchObject({ places: ['London, GB', 'US'] });
  });

  it.each([
    ['no list of places', {}],
    ['an empty list of places', { locations: [] }],
  ])('searches the profile’s country too when one of the roles has %s', async (_, open) => {
    const london = { city: 'London', country: 'GB' };
    const { deps, search } = person({
      roles: [
        { ...ROLE, locations: [london] },
        { ...ROLE, roleId: 'r2', ...open },
      ],
    });
    await route(typed({ query: 'data engineer' }), deps);
    expect(search.mock.calls[0]?.[0]).toMatchObject({
      country: ['GB', 'US'],
      wanted: { search: { locations: [london, { country: 'US' }] } },
    });
  });

  it('offers only jobs that Keep this job can bring in', async () => {
    const { deps, search } = person();
    await route(typed({ query: 'data engineer' }), deps);
    const link = search.mock.calls[0]?.[0].link;
    expect(link?.('https://boards.greenhouse.io/acme/jobs/4001002')).toBe(true);
    expect(link?.('https://boards.greenhouse.io/acme')).toBe(false);
  });

  it('passes on that there are more jobs', async () => {
    const { deps, search } = person();
    search.mockResolvedValueOnce({ jobs: [found('1')], total: 45, nextOffset: 20, countries: [] });
    const res = await route(typed({ query: 'engineer' }), deps);
    expect(body(res)).toMatchObject({ total: 45, nextOffset: 20 });
  });

  it('gives an empty list, not an error, when nothing matches or no country is known', async () => {
    const none = person({ jobs: [] });
    const res = await route(typed({ query: 'nurse' }), none.deps);
    expect([res.statusCode, body(res).jobs, body(res).total]).toEqual([200, [], 0]);
    const nowhere = person({ country: '' });
    const empty = await route(typed({ query: 'data engineer' }), nowhere.deps);
    expect([empty.statusCode, body(empty)]).toEqual([200, { jobs: [], total: 0, countries: [] }]);
    expect(nowhere.search).not.toHaveBeenCalled();
  });

  it('finds nothing for signs alone, rather than every job', async () => {
    const { deps, search, countSearch } = person();
    const res = await route(typed({ query: '?!' }), deps);
    expect([res.statusCode, jobsOf(res)]).toEqual([200, []]);
    expect(search).not.toHaveBeenCalled();
    expect(countSearch).not.toHaveBeenCalled();
  });

  it.each([
    ['no words', undefined],
    ['only spaces', { query: '  ' }],
    ['too many words', { query: 'a'.repeat(201) }],
    ['a wrong offset', { query: 'engineer', offset: '-1' }],
  ])('refuses %s, uncounted', async (_, query) => {
    const { deps, search, countSearch } = person();
    expect((await route(typed(query), deps)).statusCode).toBe(400);
    expect(countSearch).not.toHaveBeenCalled();
    expect(search).not.toHaveBeenCalled();
  });

  it('counts each search once, by the person’s tier', async () => {
    const { deps, countSearch } = person();
    await route(typed({ query: 'engineer' }), deps);
    await route(typed({ query: 'engineer' }, '[premium]'), deps);
    expect(countSearch.mock.calls).toEqual([
      ['user-1', 'free'],
      ['user-1', 'premium'],
    ]);
  });

  it('says when to try again past a limit, and searches nothing', async () => {
    const minute = person({ count: { ok: false, limit: 'calls_per_minute', retryAfter: 12 } });
    const res = await route(typed({ query: 'engineer' }), minute.deps);
    expect(res.statusCode).toBe(429);
    expect(res.headers).toMatchObject({ 'retry-after': '12' });
    expect(body(res)).toMatchObject({ code: 'too-many-searches' });
    expect(minute.search).not.toHaveBeenCalled();

    const resetAt = new Date(Date.now() + 3_600_000).toISOString();
    const day = person({ count: { ok: false, limit: 'calls_per_day', resetAt } });
    const later = await route(typed({ query: 'engineer' }), day.deps);
    expect(body(later)).toMatchObject({ code: 'daily-search-limit-reached' });
    const wait = Number(later.headers?.['retry-after']);
    expect(wait).toBeGreaterThan(3_590);
    expect(wait).toBeLessThanOrEqual(3_600);
    expect(day.search).not.toHaveBeenCalled();
  });

  it('says to try again while the catalog can’t be read', async () => {
    const { deps, search } = person();
    search.mockRejectedValueOnce(new CatalogUnavailableError('unread'));
    expect((await route(typed({ query: 'engineer' }), deps)).statusCode).toBe(503);
  });
});
