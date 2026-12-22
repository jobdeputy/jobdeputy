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
} = {}) {
  const search = vi.fn(
    async (_: CatalogSearch): Promise<CatalogSearchAnswer> => ({
      jobs,
      total: jobs.length,
      countries: ['US'],
    }),
  );
  const deps = {
    preferences: { getSearch: async () => settings, listRoles: async () => roles },
    profiles: { get: async () => (country ? { location: { country } } : undefined) },
    applicants: {
      get: async () => ({
        workAuthorization: needsSponsorship.map((c) => ({ country: c, needsSponsorship: true })),
      }),
    },
    search,
  } as unknown as FirstJobsDeps;
  return { deps, search };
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
