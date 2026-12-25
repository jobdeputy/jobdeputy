import type {
  Applicant,
  AppliedCursor,
  CompanyShown,
  CooldownHold,
  CrawlSettings,
  DailyPicks,
  FollowUpResult,
  Job,
  Profile,
  PutAsideResult,
  Role,
  Search,
  SentResult,
  SkillAnswersItem,
  StageGuard,
  StageResult,
} from '@jobdeputy/db';
import { ConcurrentUpdateError } from '@jobdeputy/db';
import {
  CATALOG_OFF,
  type CatalogSwitches,
  catalogSwitches,
  DEFAULT_CRAWL_LIMITS,
  fitLinesSchema,
  MATCH_SCORE_VERSION,
  MATCHES_MAX,
  picksDay,
} from '@jobdeputy/shared';
import { WEB_SCOPE } from '@jobdeputy/shared/extension';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { describe, expect, it, type Mock, vi } from 'vitest';
import {
  COMPANY_PAGE_READS,
  changeStage,
  extensionJobView,
  type JobsDeps,
  jobSummary,
  jobView,
  route,
} from '../src/jobs.js';

const J1 = 'a'.repeat(32);
const NOW = new Date('2026-10-10T12:00:00.000Z');

/** The web app's token scope by default; `EXTENSION_SCOPE` for the extension's (decision 0020). */
const EXTENSION_SCOPE = 'openid email';

function event(
  routeKey: string,
  extra: Record<string, unknown> = {},
  sub: string | null = 'user-a',
  scope = WEB_SCOPE,
) {
  return {
    routeKey,
    requestContext: {
      requestId: 'req-1',
      ...(sub ? { authorizer: { jwt: { claims: { sub, username: `${sub}-n`, scope } } } } : {}),
    },
    isBase64Encoded: false,
    ...extra,
  } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;
}

const job = (over: Partial<Job> = {}): Job => ({
  userId: 'user-a',
  jobId: J1,
  type: 'job',
  dedupeKey: 'ats:greenhouse:acme:1',
  title: 'Backend Engineer',
  jobUrl: 'https://job-boards.greenhouse.io/acme/jobs/1',
  companyKey: 'greenhouse:acme',
  companyName: 'Acme',
  locations: [{ text: 'Dublin' }],
  contentHash: 'h',
  extraction: { method: 'ats_feed', version: 1 },
  ats: 'greenhouse',
  externalId: '1',
  description: 'Build things.',
  descriptionTruncated: false,
  descriptionHash: 'd',
  sourceIds: new Set(['S2', 'S1']),
  firstCrawlId: 'C1',
  lastCrawlId: 'C2',
  firstSeenAt: '2026-09-29T10:00:00.000Z',
  lastSeenAt: '2026-09-29T11:00:00.000Z',
  status: 'new',
  starred: false,
  createdAt: '2026-09-29T10:00:00.000Z',
  updatedAt: '2026-09-29T11:00:00.000Z',
  schemaVersion: 1,
  ...over,
});

/** #555: a follow-up as kept, its contact another person's details. */
const FOLLOW_UP = {
  on: '2026-10-20',
  contact: { name: 'Robin Recruiter', email: 'robin@example.com' },
  savedAt: '2026-10-10T12:00:00.000Z',
};

function deps(
  over: Partial<JobsDeps['repo']> = {},
  shown: CompanyShown[] = [],
  companyJobsLimit?: number,
) {
  const repo = {
    list: vi.fn(async () => ({ items: [job()], next: J1 })),
    get: vi.fn(async (): Promise<Job | undefined> => job()),
    getSummaries: vi.fn(async (): Promise<Job[]> => []),
    setStage: vi.fn(async (): Promise<StageResult> => ({ kind: 'ok', job: job() })),
    setSentWith: vi.fn(
      async (): Promise<SentResult> => ({
        kind: 'ok',
        job: job({ status: 'applied', appliedResumeId: 'R1' }),
      }),
    ),
    setFollowUp: vi.fn(
      async (): Promise<FollowUpResult> => ({
        kind: 'ok',
        job: job({ status: 'applied', followUp: FOLLOW_UP }),
      }),
    ),
    // #1021: its tests are in application-note.test.ts.
    setNote: vi.fn(async (): Promise<FollowUpResult> => ({ kind: 'not-found' })),
    listApplied: vi.fn(
      async (): Promise<{ items: Job[]; next?: AppliedCursor }> => ({
        items: [],
      }),
    ),
    dropMatchedApply: vi.fn(async () => true),
    // #1037: tests of their own (put-aside.test.ts).
    setPutAside: vi.fn(async (): Promise<PutAsideResult> => ({ kind: 'not-found' })),
    bringBack: vi.fn(async (): Promise<PutAsideResult> => ({ kind: 'not-found' })),
    listPutAside: vi.fn(async (): Promise<{ items: Job[] }> => ({ items: [] })),
    removeCatalogRef: vi.fn(
      async (): Promise<Awaited<ReturnType<JobsDeps['repo']['removeCatalogRef']>>> => ({
        kind: 'ok',
        job: job({ origin: 'pasted' }),
      }),
    ),
    ...over,
  };
  const companies = { listShown: vi.fn(async () => shown), setPlace: vi.fn(async () => undefined) };
  const dailyPicks = { latest: vi.fn(async (): Promise<DailyPicks | undefined> => undefined) };
  const applicants = { get: vi.fn(async (): Promise<Applicant | undefined> => undefined) };
  const fitReads = {
    profiles: { get: vi.fn(async (): Promise<Profile | undefined> => undefined) },
    skillAnswers: { get: vi.fn(async (): Promise<SkillAnswersItem | undefined> => undefined) },
    preferences: {
      getSearch: vi.fn(async (): Promise<Search | undefined> => undefined),
      getRole: vi.fn(async (_u: string, _id: string): Promise<Role | undefined> => undefined),
    },
  };
  const applications = {
    list: vi.fn(
      async () =>
        new Map<string, { applied: Record<string, string>; held: Record<string, CooldownHold> }>(),
    ),
    guard: vi.fn(
      (_userId: string, _rule: () => Promise<unknown>): StageGuard => ({ check: async () => ({}) }),
    ),
    release: vi.fn(async () => []),
  };
  const limits = vi.fn(async () => ({ ...DEFAULT_CRAWL_LIMITS }));
  const settings = {
    get: vi.fn(
      async (): Promise<CrawlSettings | undefined> =>
        companyJobsLimit === undefined
          ? undefined
          : ({ version: 1, companyJobsLimit } as CrawlSettings),
    ),
  };
  return {
    repo,
    companies,
    applicants,
    fitReads,
    dailyPicks,
    applications,
    limits,
    settings,
    isBeingDeleted: vi.fn(async () => false),
    audit: (name, entity, summary, detail) => ({
      table: 'audit',
      entry: { auditId: 'A1', name, entity, actor: 'user', summary, ...(detail ? { detail } : {}) },
    }),
    now: () => NOW,
  } satisfies JobsDeps;
}

describe('GET /me/jobs', () => {
  it("lists the caller's jobs without descriptions or internal fields", async () => {
    const d = deps();
    const res = await route(event('GET /me/jobs', { queryStringParameters: { limit: '5' } }), d);
    expect(res.statusCode).toBe(200);
    // Hidden jobs are left out unless asked for (T08c).
    expect(d.repo.list).toHaveBeenCalledWith('user-a', 5, undefined, 'shown');
    const body = JSON.parse(res.body as string);
    expect(body.nextCursor).toBe(J1);
    expect(body.jobs[0]).toMatchObject({
      jobId: J1,
      title: 'Backend Engineer',
      companyName: 'Acme',
      hasDescription: true,
      status: 'new',
      hidden: false,
    });
    // Not filtered yet (found before T08c): no verdict to show.
    expect(body.jobs[0]).not.toHaveProperty('fit');
    for (const hidden of ['description', 'userId', 'contentHash', 'descriptionHash', 'dedupeKey']) {
      expect(body.jobs[0], hidden).not.toHaveProperty(hidden);
    }
  });

  it('pages with a job-ID cursor, and refuses a bad one (400)', async () => {
    const d = deps();
    await route(event('GET /me/jobs', { queryStringParameters: { cursor: J1 } }), d);
    expect(d.repo.list).toHaveBeenCalledWith('user-a', 20, J1, 'shown');
    for (const query of [
      { cursor: 'not-a-job' },
      { limit: '51' },
      { other: 'x' },
      { view: 'hidden' },
      { sponsor: 'maybe' },
    ]) {
      const res = await route(event('GET /me/jobs', { queryStringParameters: query }), d);
      expect(res.statusCode, JSON.stringify(query)).toBe(400);
    }
  });

  it('#399: gives each job’s sponsorship, and filters a page by it', async () => {
    const sponsorship = { value: 'wont_sponsor' as const, from: 'job_text' as const };
    const d = deps({
      list: vi.fn(async () => ({
        items: [
          job({ jobId: J1, sponsorshipText: 'not_offered' }),
          job({ jobId: 'b'.repeat(32), title: 'Other' }),
        ],
        next: J1,
      })),
    });
    const ask = async (query?: Record<string, string>) =>
      JSON.parse(
        (await route(event('GET /me/jobs', { queryStringParameters: query }), d)).body as string,
      );
    const all = await ask();
    expect(all.jobs.map((j: { sponsorship?: unknown }) => j.sponsorship)).toEqual([
      sponsorship,
      undefined,
    ]);
    const kept = await ask({ sponsor: 'not_wont' });
    expect(kept.jobs.map((j: { title: string }) => j.title)).toEqual(['Other']);
    // The page is filtered, not shortened: its next page is still given.
    expect(kept.nextCursor).toBe(J1);
    expect((await ask({ sponsor: 'sponsors' })).jobs).toEqual([]);
  });
});

describe('GET /me/jobs: fit (T08c)', () => {
  const filter = (state: 'candidate' | 'not_relevant', reasons: string[]) => ({
    state,
    roleIds: state === 'candidate' ? ['R1'] : [],
    reasons,
    priority: 50,
    version: 1,
  });

  it('view=all also lists hidden jobs, each saying why, and when it expires', async () => {
    const d = deps({
      list: vi.fn(async () => ({
        items: [
          job({ filter: filter('candidate', ['title_match']), limitState: 'counted' }),
          job({ filter: filter('not_relevant', ['place', 'seniority']), ttl: 1_790_000_000 }),
          job({
            filter: filter('candidate', ['title_match']),
            limitState: 'over_limit',
            ttl: 1_790_000_000,
          }),
        ],
      })),
    });
    const res = await route(event('GET /me/jobs', { queryStringParameters: { view: 'all' } }), d);
    expect(d.repo.list).toHaveBeenCalledWith('user-a', 20, undefined, 'all');
    const [shown, dropped, over] = JSON.parse(res.body as string).jobs;
    expect(shown).toMatchObject({
      hidden: false,
      fit: { state: 'candidate', roleIds: ['R1'], reasons: ['title_match'], limitState: 'counted' },
    });
    expect(shown).not.toHaveProperty('expiresAt');
    expect(dropped).toMatchObject({
      hidden: true,
      fit: { state: 'not_relevant', reasons: ['place', 'seniority'] },
      expiresAt: '2026-09-21T14:13:20.000Z',
    });
    expect(dropped.fit).not.toHaveProperty('limitState');
    expect(dropped.fit).not.toHaveProperty('priority');
    expect(over).toMatchObject({ hidden: true, fit: { limitState: 'over_limit' } });
  });
});

describe('GET /me/jobs: relevance (T08d)', () => {
  it("shows the LLM's score and reasons, never what it was computed from", async () => {
    const relevance = {
      score: 82,
      bestRoleId: 'R1',
      reasons: ['Same role and stack'],
      model: 'mistral.ministral-3-14b-instruct',
      promptVersion: 'relevance@v1',
      inputsHash: 'h'.repeat(32),
      scoredAt: '2026-10-01T06:00:00.000Z',
    };
    const d = deps({ list: vi.fn(async () => ({ items: [job({ relevance }), job()] })) });
    const [scored, unscored] = JSON.parse(
      (await route(event('GET /me/jobs'), d)).body as string,
    ).jobs;
    expect(scored.relevance).toEqual({
      score: 82,
      bestRoleId: 'R1',
      reasons: ['Same role and stack'],
      scoredAt: '2026-10-01T06:00:00.000Z',
    });
    expect(unscored).not.toHaveProperty('relevance');
  });

  it("#170: caps the score by today's ATS match, with the AI's own score in cap", async () => {
    const relevance = {
      score: 85,
      reasons: ['Same role'],
      model: 'mistral.ministral-3-14b-instruct',
      promptVersion: 'relevance@v2',
      inputsHash: 'h'.repeat(32),
      scoredAt: '2026-11-29T03:05:19.594Z',
    };
    const match = (version: number) => ({
      resumeDocumentId: 'R'.repeat(26),
      score: 4,
      base: 4,
      missing: ['PyTorch'],
      version,
      scoredAt: '2026-11-29T06:07:39.723Z',
    });
    const d = deps({
      list: vi.fn(async () => ({
        items: [
          job({ relevance, match: match(MATCH_SCORE_VERSION) }),
          job({ relevance, match: match(-1) }),
        ],
      })),
    });
    const [today, old] = JSON.parse((await route(event('GET /me/jobs'), d)).body as string).jobs;
    expect(today.relevance).toEqual({
      score: 49,
      cap: { from: 85, match: 4 },
      reasons: ['Same role'],
      scoredAt: '2026-11-29T03:05:19.594Z',
    });
    // A match from other score code is not shown, so it caps nothing.
    expect(old.relevance).toEqual({
      score: 85,
      reasons: ['Same role'],
      scoredAt: '2026-11-29T03:05:19.594Z',
    });
  });
});

describe('a brought job’s catalog match (#385)', () => {
  const REF = { boardKey: 'greenhouse:acme', jobId: '11' };
  const get = (d: JobsDeps) =>
    route(event('GET /me/jobs/{jobId}', { pathParameters: { jobId: J1 } }), d);
  const body = (res: { body?: string }) => JSON.parse(res.body as string);
  const SWITCHES: CatalogSwitches = {
    ...CATALOG_OFF,
    enabled: true,
    answers: true,
    adapters: { greenhouse: { enabled: true } },
  };
  const ON = {
    catalogSwitches: vi.fn(async () => SWITCHES),
    catalogBoardStatus: vi.fn(async () => ({ status: 'ok', adapter: 'greenhouse' })),
  };

  it('shows the matched posting’s title, employer and closing, read now', async () => {
    const d: JobsDeps = {
      ...deps({ get: vi.fn(async () => job({ origin: 'pasted', catalogRef: REF })) }),
      ...ON,
      catalogJob: vi.fn(async () => ({
        title: 'Backend Engineer',
        companyName: 'Acme',
        closedAt: '2026-12-09T00:00:00Z',
      })) as unknown as NonNullable<JobsDeps['catalogJob']>,
    };
    expect(body(await get(d)).catalogMatch).toEqual({
      title: 'Backend Engineer',
      companyName: 'Acme',
      closedAt: '2026-12-09T00:00:00Z',
    });
    expect(d.catalogJob).toHaveBeenCalledWith('greenhouse:acme', '11');
  });

  it('says a match is gone; a job a search found has none', async () => {
    const gone: JobsDeps = {
      ...deps({ get: vi.fn(async () => job({ origin: 'agent', catalogRef: REF })) }),
      ...ON,
      catalogJob: vi.fn(async () => undefined),
    };
    expect(body(await get(gone)).catalogMatch).toEqual({ gone: true });
    // An employer who opted out: nothing of theirs is shown.
    const optedOut: JobsDeps = {
      ...deps({ get: vi.fn(async () => job({ origin: 'pasted', catalogRef: REF })) }),
      ...ON,
      catalogJob: vi.fn(async () => ({
        title: 'Backend Engineer',
        closedAt: '2026-12-09T00:00:00Z',
        closedReason: 'board_opted_out',
      })) as unknown as NonNullable<JobsDeps['catalogJob']>,
    };
    expect(body(await get(optedOut)).catalogMatch).toEqual({ gone: true });
    // A board paused (or opted out before its closing visit): withheld too.
    const paused: JobsDeps = {
      ...deps({ get: vi.fn(async () => job({ origin: 'pasted', catalogRef: REF })) }),
      ...ON,
      catalogJob: vi.fn(async () => ({ title: 'Backend Engineer' })) as unknown as NonNullable<
        JobsDeps['catalogJob']
      >,
      catalogBoardStatus: vi.fn(async () => ({ status: 'paused', adapter: 'greenhouse' })),
    };
    expect(body(await get(paused)).catalogMatch).toEqual({ gone: true });
    // Unreadable now: the match is still said to be there (and can be removed).
    const down: JobsDeps = {
      ...deps({ get: vi.fn(async () => job({ origin: 'pasted', catalogRef: REF })) }),
      ...ON,
      catalogJob: vi.fn(async () => {
        throw new Error('throttled');
      }),
    };
    expect(body(await get(down)).catalogMatch).toEqual({ unread: true });
    const found: JobsDeps = {
      ...deps({ get: vi.fn(async () => job({ catalogRef: REF })) }),
      ...ON,
      catalogJob: vi.fn(async () => undefined),
    };
    expect(body(await get(found)).catalogMatch).toBeUndefined();
  });

  describe('a found job’s facts, read as it opens (#1020)', () => {
    const POSTING = {
      title: 'Backend Engineer',
      level: 'senior',
      employmentType: 'contract',
      workplace: 'remote',
      salary: { min: 2_500_000, max: 3_500_000, currency: 'INR', period: 'year', basis: 'ctc' },
      facets: { skills: ['Java', 'AWS'] },
    };
    const facts = (own: Partial<Job> = {}, over: Partial<JobsDeps> = {}): JobsDeps => ({
      ...deps({ get: vi.fn(async () => job({ origin: 'catalog', catalogRef: REF, ...own })) }),
      ...ON,
      catalogJob: vi.fn(async () => POSTING) as unknown as NonNullable<JobsDeps['catalogJob']>,
      ...over,
    });
    it('adds its level and skills, and what the feed left out', async () => {
      expect(body(await get(facts()))).toMatchObject({
        level: 'senior',
        skills: ['Java', 'AWS'],
        salary: POSTING.salary,
        employmentType: 'contract',
        workplace: 'remote',
      });
    });

    it('never replaces what the job itself says', async () => {
      const own = {
        salary: { min: 100_000, currency: 'USD', period: 'year' },
        employmentType: 'full_time',
        workplace: 'hybrid',
      };
      expect(body(await get(facts(own)))).toMatchObject(own);
    });

    it('answers without them when the catalog can’t say, or gives nothing out', async () => {
      const silent: Partial<JobsDeps>[] = [
        { catalogJob: vi.fn(async () => undefined) },
        {
          catalogJob: vi.fn(async () => {
            throw new Error('throttled');
          }),
        },
        { catalogSwitches: vi.fn(async () => ({ ...SWITCHES, answers: false })) },
        { catalogBoardStatus: vi.fn(async () => ({ status: 'opted_out', adapter: 'greenhouse' })) },
      ];
      for (const over of silent) {
        const d = facts({}, over);
        const res = await get(d);
        expect(res.statusCode).toBe(200);
        for (const fact of ['level', 'skills', 'salary', 'catalogMatch']) {
          expect(body(res)).not.toHaveProperty(fact);
        }
        // Only a brought job's match is ever taken off it.
        expect(d.repo.dropMatchedApply).not.toHaveBeenCalled();
      }
    });

    it('never takes them from a brought job’s match, which may be wrong', async () => {
      const res = body(await get(facts({ origin: 'pasted' })));
      expect(res.catalogMatch).toEqual({ title: 'Backend Engineer' });
      expect(res).not.toHaveProperty('level');
      expect(res).not.toHaveProperty('salary');
    });

    it('reads no catalog job for a list', async () => {
      const d = facts();
      await route(event('GET /me/matches'), d);
      expect(d.catalogJob).not.toHaveBeenCalled();
    });
  });

  describe('one job’s fit lines (#1023)', () => {
    const POSTING = {
      title: 'Backend Engineer',
      level: 'senior',
      facets: { skills: ['Go', 'Kubernetes', 'Kafka', 'Terraform', 'PHP'] },
    };
    const TEXT = 'Services in Python on Kubernetes and AWS, with PostgreSQL.';
    const catalogOn = {
      ...ON,
      catalogJob: vi.fn(async () => POSTING) as unknown as NonNullable<JobsDeps['catalogJob']>,
    };
    /** A made-up person: three skills, two answers, the levels their search asks for. */
    const setUp = (own: Partial<Job>, over: Partial<Omit<JobsDeps, 'fitReads'>> = {}) => {
      const d = deps({ get: vi.fn(async () => job(own)) });
      d.fitReads.profiles.get.mockResolvedValue({
        skills: ['Golang', 'K8s', 'Postgres'],
      } as unknown as Profile);
      d.fitReads.skillAnswers.get.mockResolvedValue({
        entries: [
          { skill: 'Terraform', answer: 'learning', at: 'a' },
          { skill: 'php', answer: 'not_for_me', at: 'a' },
        ],
      } as unknown as SkillAnswersItem);
      d.fitReads.preferences.getSearch.mockResolvedValue({
        seniority: ['mid', 'senior'],
      } as unknown as Search);
      return { ...d, ...over };
    };
    const FOUND: Partial<Job> = { origin: 'catalog', catalogRef: REF };
    const role = (seniority: string[], active = true) => ({ seniority, active }) as Role;

    it('says which of a found job’s skills the person has, and its level against those asked for', async () => {
      const d = setUp(FOUND, catalogOn);
      const lines = body(await get(d)).fitLines;
      expect(lines).toEqual({
        skills: {
          have: ['Go', 'Kubernetes'],
          notInProfile: ['Kafka'],
          learning: ['Terraform'],
          notForMe: ['PHP'],
          count: { have: 2, of: 5 },
        },
        level: { job: 'senior', askedFor: ['mid', 'senior'], isAskedFor: true },
      });
      expect(fitLinesSchema.safeParse(lines).success).toBe(true);
      // The caller's own items only, one read each.
      expect(d.fitReads.profiles.get.mock.calls).toEqual([['user-a']]);
      expect(d.fitReads.skillAnswers.get.mock.calls).toEqual([['user-a']]);
      expect(d.fitReads.preferences.getSearch.mock.calls).toEqual([['user-a']]);
      expect(d.fitReads.preferences.getRole).not.toHaveBeenCalled();
    });

    it('uses the levels of the role the job fits best, before the search’s', async () => {
      const best = setUp(
        {
          ...FOUND,
          relevance: {
            score: 80,
            reasons: [],
            bestRoleId: 'R2',
            scoredAt: 's',
          } as unknown as NonNullable<Job['relevance']>,
        },
        catalogOn,
      );
      best.fitReads.preferences.getRole.mockResolvedValue(role(['lead']));
      expect(body(await get(best)).fitLines.level).toEqual({
        job: 'senior',
        askedFor: ['lead'],
        isAskedFor: false,
      });
      expect(best.fitReads.preferences.getRole.mock.calls).toEqual([['user-a', 'R2']]);
    });

    it('without a best role, uses every role its title matched; one switched off or gone, none', async () => {
      const d = setUp(
        {
          ...FOUND,
          filter: {
            state: 'shown',
            roleIds: ['R1', 'R2', 'R3'],
            reasons: [],
          } as unknown as NonNullable<Job['filter']>,
        },
        catalogOn,
      );
      const roles: Record<string, Role> = { R1: role(['lead']), R2: role(['intern'], false) };
      d.fitReads.preferences.getRole.mockImplementation(async (_u, id) => roles[id]);
      expect(body(await get(d)).fitLines.level.askedFor).toEqual(['lead']);
    });

    it('reads a crawled or brought job’s skills from its own text, and no level', async () => {
      for (const own of [{}, { origin: 'pasted' as const }, { origin: 'agent' as const }]) {
        const d = setUp({ ...own, description: TEXT });
        const res = body(await get(d));
        expect(res.skills).toEqual(['Python', 'PostgreSQL', 'AWS', 'Kubernetes']);
        expect(res.fitLines).toEqual({
          skills: {
            have: ['PostgreSQL', 'Kubernetes'],
            notInProfile: ['Python', 'AWS'],
            learning: [],
            notForMe: [],
            count: { have: 2, of: 4 },
          },
        });
        expect(d.fitReads.preferences.getSearch).not.toHaveBeenCalled();
      }
    });

    it('takes nothing for them from a brought job’s match, which may be wrong', async () => {
      const d = setUp({ origin: 'pasted', catalogRef: REF, description: TEXT }, catalogOn);
      const res = body(await get(d));
      expect(res.catalogMatch).toEqual({ title: 'Backend Engineer' });
      expect(res.skills).not.toContain('Kafka');
      expect(res.fitLines).not.toHaveProperty('level');
    });

    it('with the catalog off, uses the job’s own text, else says nothing', async () => {
      const off = { ...catalogOn, catalogSwitches: vi.fn(async () => CATALOG_OFF) };
      const text = body(await get(setUp({ ...FOUND, description: TEXT }, off)));
      expect(text.fitLines.skills.count).toEqual({ have: 2, of: 4 });
      expect(text.fitLines).not.toHaveProperty('level');
      const none = body(await get(setUp(FOUND, off)));
      expect(none).not.toHaveProperty('skills');
      expect(none).not.toHaveProperty('fitLines');
    });

    it('answers without lines when any of the person’s side can’t be read', async () => {
      const failed = async () => {
        throw new Error('throttled');
      };
      const breaks: ((d: ReturnType<typeof setUp>) => void)[] = [
        (d) => d.fitReads.profiles.get.mockImplementation(failed),
        (d) => d.fitReads.skillAnswers.get.mockImplementation(failed),
        (d) => d.fitReads.preferences.getSearch.mockImplementation(failed),
      ];
      for (const fail of breaks) {
        const d = setUp(FOUND, catalogOn);
        fail(d);
        const res = await get(d);
        expect(res.statusCode).toBe(200);
        expect(body(res)).not.toHaveProperty('fitLines');
        // The posting's own facts still show.
        expect(body(res)).toMatchObject({ level: 'senior', skills: POSTING.facets.skills });
      }
    });

    it('reads nothing of the person for a job that names no skill, for a list, or for the extension', async () => {
      const calls = (d: ReturnType<typeof setUp>) =>
        [
          d.fitReads.profiles.get,
          d.fitReads.skillAnswers.get,
          d.fitReads.preferences.getSearch,
        ].flatMap((read) => read.mock.calls);
      const plain = setUp({ description: 'Build things.' });
      expect(body(await get(plain))).not.toHaveProperty('fitLines');
      expect(calls(plain)).toEqual([]);
      const list = setUp(FOUND, catalogOn);
      await route(event('GET /me/jobs'), list);
      expect(calls(list)).toEqual([]);
      // #1036: Matches reads the search settings, once for the whole list, and no more.
      await route(event('GET /me/matches'), list);
      expect(calls(list)).toEqual([['user-a']]);
      expect(list.fitReads.preferences.getSearch).toHaveBeenCalledOnce();
      expect(list.fitReads.preferences.getRole).not.toHaveBeenCalled();
      const extension = setUp({ ...FOUND, description: TEXT }, catalogOn);
      const res = await route(
        event('GET /me/jobs/{jobId}', { pathParameters: { jobId: J1 } }, 'user-a', EXTENSION_SCOPE),
        extension,
      );
      expect(body(res)).not.toHaveProperty('fitLines');
      expect(body(res)).not.toHaveProperty('skills');
      expect(calls(extension)).toEqual([]);
    });
  });

  it('shows nothing of the match while the catalog does not answer people', async () => {
    const posting = vi.fn(async () => ({ title: 'Backend Engineer' })) as unknown as NonNullable<
      JobsDeps['catalogJob']
    >;
    const with_ = (over: Partial<JobsDeps>) => ({
      ...deps({ get: vi.fn(async () => job({ origin: 'pasted', catalogRef: REF })) }),
      catalogJob: posting,
      catalogBoardStatus: vi.fn(async () => ({ status: 'ok', adapter: 'greenhouse' })),
      ...over,
    });
    for (const switches of [
      { ...SWITCHES, answers: false },
      { ...SWITCHES, enabled: false },
      { ...SWITCHES, adapters: {} },
    ]) {
      const off = with_({ catalogSwitches: vi.fn(async () => switches) });
      expect(body(await get(off)).catalogMatch).toEqual({ unread: true });
    }
    // Switches unknown (no parameter): nothing given out either.
    expect(body(await get(with_({}))).catalogMatch).toEqual({ unread: true });
    expect(posting).not.toHaveBeenCalled();
    // A board removed from the catalog: gone.
    const removed = with_({
      ...ON,
      catalogBoardStatus: vi.fn(async () => ({ status: 'removed', adapter: 'greenhouse' })),
    });
    expect(body(await get(removed)).catalogMatch).toEqual({ gone: true });
    // No board row any more: gone too.
    const noBoard = with_({ ...ON, catalogBoardStatus: vi.fn(async () => undefined) });
    expect(body(await get(noBoard)).catalogMatch).toEqual({ gone: true });
  });

  it('hides the apply page a gone match gave, and a match past its ttl is gone (#497)', async () => {
    const matched = (catalogJob: NonNullable<JobsDeps['catalogJob']>) => ({
      ...deps({
        get: vi.fn(async () =>
          job({
            origin: 'pasted',
            catalogRef: REF,
            applyUrl: 'https://boards.greenhouse.io/acme/jobs/11',
          }),
        ),
      }),
      ...ON,
      catalogJob,
    });
    const expired = matched(
      vi.fn(async () => ({ title: 'Backend Engineer', ttl: 1 })) as unknown as NonNullable<
        JobsDeps['catalogJob']
      >,
    );
    const res = body(await get(expired));
    expect(res.catalogMatch).toEqual({ gone: true });
    expect(res.applyUrl).toBeUndefined();
    // And removed from the job, so the lists show it without too.
    expect(expired.repo.dropMatchedApply).toHaveBeenCalledWith('user-a', expect.any(String), REF);
    // A live match keeps it.
    const live = matched(
      vi.fn(async () => ({ title: 'Backend Engineer' })) as unknown as NonNullable<
        JobsDeps['catalogJob']
      >,
    );
    expect(body(await get(live)).applyUrl).toBe('https://boards.greenhouse.io/acme/jobs/11');
    // A board paused for now: hidden, never removed.
    const paused = {
      ...live,
      catalogBoardStatus: vi.fn(async () => ({ status: 'paused', adapter: 'greenhouse' })),
    };
    const held = body(await get(paused));
    expect(held.catalogMatch).toEqual({ gone: true });
    expect(held.applyUrl).toBeUndefined();
    expect(paused.repo.dropMatchedApply).not.toHaveBeenCalled();
    // No board row read: hidden, never removed.
    const missing = { ...live, catalogBoardStatus: vi.fn(async () => undefined) };
    expect(body(await get(missing)).applyUrl).toBeUndefined();
    expect(missing.repo.dropMatchedApply).not.toHaveBeenCalled();
    // Not checkable now (answers off): hidden too, never removed.
    const off = {
      ...live,
      catalogSwitches: vi.fn(async () => ({ ...SWITCHES, answers: false })),
    };
    const offBody = body(await get(off));
    expect(offBody.catalogMatch).toEqual({ unread: true });
    expect(offBody.applyUrl).toBeUndefined();
    expect(off.repo.dropMatchedApply).not.toHaveBeenCalled();
  });

  it('removes a wrong match, with an audit entry; 409 when there is none', async () => {
    const d = deps();
    const del = (dd: JobsDeps, scope = WEB_SCOPE) =>
      route(
        event(
          'DELETE /me/jobs/{jobId}/catalog-ref',
          { pathParameters: { jobId: J1 } },
          'user-a',
          scope,
        ),
        dd,
      );
    const res = await del(d);
    expect(res.statusCode).toBe(200);
    expect(d.repo.removeCatalogRef).toHaveBeenCalledWith(
      'user-a',
      J1,
      expect.objectContaining({ entry: expect.objectContaining({ name: 'job.match_removed' }) }),
      // #518: with the cooldown, so an apply made under the match leaves its board's item.
      d.applications,
    );
    const none = deps({
      removeCatalogRef: vi.fn(async () => ({ kind: 'no-match' as const, job: job() })),
    });
    const conflict = await del(none);
    expect(conflict.statusCode).toBe(409);
    expect(body(conflict).code).toBe('no-match');
    const missing = deps({ removeCatalogRef: vi.fn(async () => ({ kind: 'not-found' as const })) });
    expect((await del(missing)).statusCode).toBe(404);
    expect((await del(deps(), EXTENSION_SCOPE)).statusCode).toBe(403);
  });
});

describe('GET /me/jobs/{jobId}', () => {
  it('shows one job in full, only to its owner', async () => {
    const d = deps();
    const res = await route(event('GET /me/jobs/{jobId}', { pathParameters: { jobId: J1 } }), d);
    expect(res.statusCode).toBe(200);
    expect(d.repo.get).toHaveBeenCalledWith('user-a', J1);
    expect(JSON.parse(res.body as string)).toMatchObject({
      description: 'Build things.',
      descriptionTruncated: false,
      sourceIds: ['S1', 'S2'],
      firstCrawlId: 'C1',
      lastCrawlId: 'C2',
    });
  });

  it('404 for a job the caller does not have; 400 for a bad ID', async () => {
    const d = deps({ get: vi.fn(async () => undefined) });
    expect(
      (await route(event('GET /me/jobs/{jobId}', { pathParameters: { jobId: J1 } }), d)).statusCode,
    ).toBe(404);
    expect(
      (await route(event('GET /me/jobs/{jobId}', { pathParameters: { jobId: '../x' } }), d))
        .statusCode,
    ).toBe(400);
  });
});

describe('#273: the packet an application was recorded with stays out of every view', () => {
  const recorded = job({
    status: 'applied',
    appliedAt: '2026-12-03T00:00:00.000Z',
    appliedPacket: {
      packetId: 'P1',
      issuedAt: 'i',
      grantId: 'G1',
      platform: 'claude',
      confirmedBy: 'person',
      recordedAt: 'r',
      recordedGrantId: 'G1',
      recordedPlatform: 'claude',
    },
  });

  it('jobView, extensionJobView and jobSummary leave it out', () => {
    for (const view of [jobView(recorded), extensionJobView(recorded), jobSummary(recorded)]) {
      expect(view).not.toHaveProperty('appliedPacket');
    }
  });

  it('GET /me/jobs/{jobId} and GET /me/applications leave it out', async () => {
    const d = deps({
      get: vi.fn(async () => recorded),
      listApplied: vi.fn(async () => ({ items: [recorded] })),
    });
    const one = await route(event('GET /me/jobs/{jobId}', { pathParameters: { jobId: J1 } }), d);
    expect(JSON.parse(one.body as string)).not.toHaveProperty('appliedPacket');
    const list = await route(event('GET /me/applications'), d);
    const body = JSON.parse(list.body as string);
    expect(body.jobs).toHaveLength(1);
    expect(body.jobs[0]).not.toHaveProperty('appliedPacket');
    expect(list.body).not.toContain('P1');
  });
});

describe('GET /me/companies (#49)', () => {
  const id = (c: string) => c.repeat(32);
  // Acme's best is scored 90; Globex's best 95; Initech has no score (scored jobs first).
  const shown: CompanyShown[] = [
    {
      companyKey: 'greenhouse:acme',
      shown: { [id('a')]: { p: 50, s: 70 }, [id('b')]: { p: 50, s: 90 } },
    },
    { companyKey: 'lever:globex', shown: { [id('c')]: { p: 10, s: 95 } } },
    { companyKey: 'ashby:initech', shown: { [id('d')]: { p: 100, t: '2026-11-01' } } },
  ];
  const stored = [
    job({ jobId: id('a'), title: 'A', companyKey: 'greenhouse:acme' }),
    job({ jobId: id('b'), title: 'B', companyKey: 'greenhouse:acme' }),
    job({ jobId: id('c'), title: 'C', companyKey: 'lever:globex', companyName: 'Globex' }),
    (({ companyName: _, ...rest }) => rest)(
      job({ jobId: id('d'), title: 'D', companyKey: 'ashby:initech' }),
    ),
  ];
  // As the projected read returns them: no description, only its hash (D has none).
  const getSummaries = vi.fn(async (_u: string, ids: string[]) =>
    stored
      .filter((j) => ids.includes(j.jobId))
      .map(({ description: _, ...j }) =>
        j.jobId === id('d') ? (({ descriptionHash: __, ...rest }) => rest)(j) : j,
      ),
  );
  const call = async (query?: Record<string, string>, d = deps({ getSummaries }, shown)) => {
    const res = await route(event('GET /me/companies', { queryStringParameters: query }), d);
    return { status: res.statusCode, body: JSON.parse(res.body as string), d };
  };
  const view = (body: {
    companies: { companyKey: string; companyName?: string; jobs: { title: string }[] }[];
  }) =>
    body.companies.map(
      (c) => `${c.companyKey} ${c.companyName ?? '-'}: ${c.jobs.map((j) => j.title).join(',')}`,
    );

  it("lists the caller's companies by their best job, each with its jobs ranked", async () => {
    const { status, body, d } = await call();
    expect(status).toBe(200);
    expect(view(body)).toEqual([
      'lever:globex Globex: C',
      'greenhouse:acme Acme: B,A',
      'ashby:initech -: D',
    ]);
    expect(body).not.toHaveProperty('nextCursor');
    // Summaries only: no descriptions or internal fields.
    expect(body.companies[0].jobs[0]).not.toHaveProperty('description');
    expect(body.companies[0].jobs[0].hasDescription).toBe(true);
    expect(body.companies[2].jobs[0].hasDescription).toBe(false);
    expect(body.companies[0].jobs[0]).not.toHaveProperty('dedupeKey');
    expect(d.companies.listShown).toHaveBeenCalledWith('user-a');
    expect(getSummaries).toHaveBeenCalledWith('user-a', [id('c'), id('b'), id('a'), id('d')]);
  });

  it("pages with an opaque cursor, reading only the page's jobs", async () => {
    const first = await call({ limit: '2' });
    expect(view(first.body)).toEqual(['lever:globex Globex: C', 'greenhouse:acme Acme: B,A']);
    expect(typeof first.body.nextCursor).toBe('string');
    getSummaries.mockClear();
    const second = await call({ limit: '2', cursor: first.body.nextCursor });
    expect(view(second.body)).toEqual(['ashby:initech -: D']);
    expect(second.body).not.toHaveProperty('nextCursor');
    expect(getSummaries).toHaveBeenCalledWith('user-a', [id('d')]);
  });

  it('leaves out jobs hidden, closed or deleted since, and companies left with none', async () => {
    const gone = vi.fn(async () => [
      job({
        jobId: id('a'),
        title: 'A',
        filter: {
          state: 'not_relevant',
          roleIds: [],
          reasons: ['llm_low_score'],
          priority: 0,
          version: 1,
        },
      }),
      job({ jobId: id('b'), title: 'B', closedAt: '2026-11-20T00:00:00.000Z' }),
      job({
        jobId: id('c'),
        title: 'C',
        companyKey: 'lever:globex',
        limitState: 'over_limit',
      }),
    ]);
    const { body } = await call({}, deps({ getSummaries: gone }, shown));
    expect(body.companies).toEqual([]);
  });

  it("caps each company at the user's jobs per company now, after leaving out hidden ones", async () => {
    const { body } = await call({}, deps({ getSummaries }, shown, 1));
    expect(view(body)).toEqual([
      'lever:globex Globex: C',
      'greenhouse:acme Acme: B',
      'ashby:initech -: D',
    ]);
    // A hidden best job lets the next one in.
    const hiddenBest = vi.fn(async (_u: string, ids: string[]) =>
      stored
        .filter((j) => ids.includes(j.jobId))
        .map((j) => (j.jobId === id('b') ? { ...j, limitState: 'over_limit' as const } : j)),
    );
    const capped = await call({}, deps({ getSummaries: hiddenBest }, shown, 1));
    expect(view(capped.body)).toContain('greenhouse:acme Acme: A');
  });

  it("uses the admin's default when the user chose none, or their setting can't be read", async () => {
    // A company ranked under the old default (10) still has 4 shown: 3 are listed.
    const four: CompanyShown[] = [
      {
        companyKey: 'greenhouse:acme',
        shown: Object.fromEntries(
          ['1', '2', '3', '4'].map((c, i) => [id(c), { p: 50, s: 90 - i }]),
        ),
      },
    ];
    const all = vi.fn(async (_u: string, ids: string[]) =>
      ids.map((jobId) => job({ jobId, title: jobId[0] ?? '' })),
    );
    const titles = async (d: ReturnType<typeof deps>) =>
      view((await call({}, d)).body as Parameters<typeof view>[0]);
    expect(await titles(deps({ getSummaries: all }, four))).toEqual([
      'greenhouse:acme Acme: 1,2,3',
    ]);
    const broken = deps({ getSummaries: all }, four, 1);
    broken.settings.get.mockRejectedValue(new Error('throttled'));
    expect(await titles(broken)).toEqual(['greenhouse:acme Acme: 1,2,3']);
  });

  it('fills a page with the next companies when hidden jobs leave some empty', async () => {
    // Globex (the best) and Acme have nothing shown any more: Initech fills the page of 1.
    const onlyD = vi.fn(async (_u: string, ids: string[]) =>
      stored.filter((j) => ids.includes(j.jobId) && j.jobId === id('d')),
    );
    const { body } = await call({ limit: '1' }, deps({ getSummaries: onlyD }, shown));
    expect(view(body)).toEqual(['ashby:initech -: D']);
    expect(body).not.toHaveProperty('nextCursor');
    expect(onlyD).toHaveBeenCalledTimes(3); // one per company, all within COMPANY_PAGE_READS
  });

  it('stops filling after a few reads, with a cursor past what it read', async () => {
    const many: CompanyShown[] = Array.from({ length: 5 }, (_, i) => ({
      companyKey: `co:${i}`,
      shown: { [String(i).repeat(32)]: { p: 50, s: 90 - i } },
    }));
    const none = vi.fn(async () => []);
    const first = await call({ limit: '1' }, deps({ getSummaries: none }, many));
    expect(first.body.companies).toEqual([]);
    expect(none).toHaveBeenCalledTimes(COMPANY_PAGE_READS);
    // The next page starts after the last company read.
    const fourth = vi.fn(async (_u: string, ids: string[]) =>
      ids.map((jobId) => job({ jobId, title: jobId[0] ?? '', companyKey: `co:${jobId[0]}` })),
    );
    const next = await call(
      { limit: '1', cursor: first.body.nextCursor },
      deps({ getSummaries: fourth }, many),
    );
    const n = COMPANY_PAGE_READS;
    expect(view(next.body)).toEqual([`co:${n} Acme: ${n}`]);
  });

  it('is empty before any crawl', async () => {
    const { body } = await call({}, deps({}, []));
    expect(body).toEqual({ companies: [] });
  });

  it('refuses a bad limit or cursor (400)', async () => {
    for (const query of [
      { limit: '0' },
      { limit: '11' },
      { cursor: 'not-base64-json' },
      { cursor: Buffer.from('{"jobId":"x","p":1}').toString('base64url') },
      { other: '1' },
    ]) {
      expect((await call(query)).status, JSON.stringify(query)).toBe(400);
    }
  });
});

describe('GET /me/employer-links (#634)', () => {
  const ask = async (query?: Record<string, string>, over: Partial<JobsDeps> = {}) => {
    const d: JobsDeps = { ...deps({}), ...over };
    return route(event('GET /me/employer-links', { queryStringParameters: query }), d);
  };

  it('gives a few employers, and the next few from their offset', async () => {
    const first = JSON.parse((await ask()).body as string);
    expect(first.employers).toHaveLength(6);
    // #653: an employer with its own search says what its address takes; a Workday one doesn't.
    expect(first.employers).toContainEqual(
      expect.objectContaining({
        search: expect.objectContaining({ keywords: expect.any(String) }),
      }),
    );
    expect(first.employers).toContainEqual({
      company: expect.any(String),
      url: expect.stringMatching(/^https:\/\/[a-z0-9.-]+\.(myworkdayjobs|myworkdaysite)\.com\//),
    });
    const next = JSON.parse((await ask({ offset: String(first.nextOffset) })).body as string);
    expect(next.employers).toHaveLength(6);
    expect(next.employers).not.toContainEqual(first.employers[0]);
  });

  it('asks the stage’s own switches and board rows', async () => {
    const on = catalogSwitches.parse({ enabled: true, adapters: { workday: { enabled: true } } });
    const read = await ask(undefined, { catalogSwitches: async () => on });
    const { employers } = JSON.parse(read.body as string);
    expect(employers).toHaveLength(6);
    for (const { url } of employers) expect(url).not.toMatch(/myworkday/);
    const out = await ask(undefined, { catalogBoardStatus: async () => ({ status: 'opted_out' }) });
    expect(JSON.parse(out.body as string)).toEqual({ employers: [], nextOffset: 6 });
  });

  it('refuses a wrong offset', async () => {
    for (const offset of ['-1', 'x', '1.5']) expect((await ask({ offset })).statusCode).toBe(400);
  });

  it('gives the UK’s employers for country GB, India’s for IN, and refuses a country with none (#558, #559)', async () => {
    const gb = JSON.parse((await ask({ country: 'GB' })).body as string);
    // The largest there first, at its UK address (#558).
    expect(gb.employers[0]).toEqual({
      company: 'BT',
      url: 'https://jobs.bt.com/search/',
      search: { keywords: 'q', with: { locationsearch: 'United Kingdom' } },
    });
    // #559: India's, the largest there first, at its India address.
    const india = JSON.parse((await ask({ country: 'IN' })).body as string);
    expect(india.employers[0]).toEqual({
      company: 'Tata Consultancy Services',
      url: 'https://ibegin.tcsapps.com/candidate/next/en-IN/jobs/search',
      search: {
        with: { page: '1', size: '10', regular: 'true', walkin: 'true', sort: 'relevance desc' },
      },
    });
    for (const country of ['FR', 'in', 'gb', 'UK']) {
      expect((await ask({ country })).statusCode).toBe(400);
    }
  });
});

describe('GET /me/matches (#52)', () => {
  const id = (c: string) => c.repeat(32);
  const recent = '2026-10-05T00:00:00.000Z';
  // Acme ranks a (90) over b (70) over e (50); Globex has c (95); Initech d, unscored.
  const shown: CompanyShown[] = [
    {
      companyKey: 'greenhouse:acme',
      shown: {
        [id('a')]: { p: 50, s: 90 },
        [id('b')]: { p: 50, s: 70 },
        [id('e')]: { p: 50, s: 50 },
      },
    },
    { companyKey: 'lever:globex', shown: { [id('c')]: { p: 10, s: 95 } } },
    { companyKey: 'ashby:initech', shown: { [id('d')]: { p: 100 } } },
  ];
  const stored = (over: Record<string, Partial<Job>> = {}) =>
    ['a', 'b', 'c', 'd', 'e'].map((c) =>
      job({ jobId: id(c), title: c.toUpperCase(), lastSeenAt: recent, ...over[c] }),
    );
  /** #539: each job's `coolingDownReason`, by title. */
  const reasons = (body: { jobs: { title: string; coolingDownReason?: string }[] }) =>
    Object.fromEntries(body.jobs.map((j) => [j.title, j.coolingDownReason]));
  const call = async (jobs: Job[], perCompany?: number, query?: Record<string, string>) => {
    const getSummaries = vi.fn(async (_u: string, ids: string[]) =>
      jobs.filter((j) => ids.includes(j.jobId)),
    );
    const d = deps({ getSummaries }, shown, perCompany);
    const res = await route(event('GET /me/matches', { queryStringParameters: query }), d);
    const body = res.statusCode === 200 ? JSON.parse(res.body as string) : undefined;
    return {
      status: res.statusCode,
      titles: body?.jobs.map((j: { title: string }) => j.title),
      truncated: body?.truncated,
      getSummaries,
    };
  };

  describe('a known visa sponsor (#554)', () => {
    const record = (source: 'uscis_h1b' | 'uk_sponsor_register') => ({
      employerSponsor: { source, matchedName: 'ACME INC', asOf: '2026-12-01' },
    });
    // Three employers' jobs of one priority, newest first: a, b, c.
    const three = (score?: Record<string, number>): CompanyShown[] =>
      ['a', 'b', 'c'].map((c, i) => ({
        companyKey: `greenhouse:${c}`,
        shown: {
          [id(c)]: {
            p: 50,
            t: `2026-10-0${3 - i}`,
            ...(score?.[c] !== undefined ? { s: score[c] } : {}),
          },
        },
      }));
    const titles = async (
      needs: string[],
      over: Record<string, Partial<Job>>,
      companies = three(),
      perCompany?: number,
    ) => {
      const jobs = stored(over);
      const d = deps(
        { getSummaries: vi.fn(async (_u, ids) => jobs.filter((j) => ids.includes(j.jobId))) },
        companies,
        perCompany,
      );
      d.applicants.get.mockResolvedValue({
        workAuthorization: [
          ...needs.map((country) => ({ country, authorized: false, needsSponsorship: true })),
          { country: 'CA', authorized: true, needsSponsorship: false },
        ],
      } as unknown as Applicant);
      const res = await route(event('GET /me/matches'), d);
      expect(d.applicants.get).toHaveBeenCalledWith('user-a');
      return JSON.parse(res.body as string).jobs.map((j: { title: string }) => j.title);
    };

    it('comes before newer jobs that say nothing, for a person who needs one', async () => {
      expect(await titles(['US'], { c: record('uscis_h1b') })).toEqual(['C', 'A', 'B']);
      expect(await titles(['US'], { c: { sponsorshipText: 'offered' } })).toEqual(['C', 'A', 'B']);
      expect(await titles(['GB'], { b: record('uk_sponsor_register') })).toEqual(['B', 'A', 'C']);
    });

    it('and after the titles that name the role, which come before newer ones that don’t (#760)', async () => {
      const wordsOnly = {
        filter: {
          state: 'candidate' as const,
          roleIds: ['r1'],
          reasons: ['title_match'],
          priority: 50,
          wordsOnly: true as const,
          version: 6,
        },
      };
      expect(await titles([], { a: wordsOnly })).toEqual(['B', 'C', 'A']);
      expect(await titles(['US'], { a: { ...wordsOnly, ...record('uscis_h1b') } })).toEqual([
        'B',
        'C',
        'A',
      ]);
      // A better AI score still comes first.
      const relevance = (score: number) => ({
        relevance: { score } as NonNullable<Job['relevance']>,
      });
      expect(
        await titles(
          [],
          { a: { ...wordsOnly, ...relevance(90) }, b: relevance(60), c: relevance(50) },
          three({ a: 90, b: 60, c: 50 }),
        ),
      ).toEqual(['A', 'B', 'C']);
    });

    it('needs no country on the job: many feeds give only a place’s words', async () => {
      const place = { locations: [{ text: 'Austin, TX' }] };
      expect(await titles(['US'], { c: { ...record('uscis_h1b'), ...place } })).toEqual([
        'C',
        'A',
        'B',
      ]);
    });

    it('changes nothing without that need, nor for another country’s record or a refusal', async () => {
      const newest = ['A', 'B', 'C'];
      expect(await titles([], { c: record('uscis_h1b') })).toEqual(newest);
      expect(await titles(['CA'], { c: record('uscis_h1b') })).toEqual(newest);
      expect(await titles(['GB'], { c: record('uscis_h1b') })).toEqual(newest);
      expect(
        await titles(['US'], { c: { ...record('uscis_h1b'), sponsorshipText: 'not_offered' } }),
      ).toEqual(newest);
    });

    it('counts a job’s own offer unless all its places are known to be elsewhere', async () => {
      const offer = (...locations: { text: string; country?: string }[]) => ({
        c: { sponsorshipText: 'offered' as const, locations },
      });
      const toronto = { text: 'Toronto, ON', country: 'CA' };
      const newest = ['A', 'B', 'C'];
      const first = ['C', 'A', 'B'];
      expect(await titles(['US'], offer(toronto))).toEqual(newest);
      expect(await titles(['US'], offer(toronto, { text: 'Austin', country: 'US' }))).toEqual(
        first,
      );
      // A place with no country may be there: its words are not guessed from.
      for (const text of ['San Francisco', 'New York, NY; London, UK', 'Atlanta, Georgia']) {
        expect(await titles(['US'], offer({ text }))).toEqual(first);
        expect(await titles(['US'], offer(toronto, { text }))).toEqual(first);
      }
      expect(await titles(['US'], offer())).toEqual(first);
    });

    it('leaves a company’s places as the crawl gave them', async () => {
      const one: CompanyShown[] = [
        {
          companyKey: 'greenhouse:acme',
          shown: { [id('a')]: { p: 50, t: '2026-10-03' }, [id('b')]: { p: 50, t: '2026-10-01' } },
        },
      ];
      const sponsor = { b: { sponsorshipText: 'offered' as const } };
      expect(await titles(['US'], sponsor, one)).toEqual(['B', 'A']);
      expect(await titles(['US'], sponsor, one, 1)).toEqual(['A']);
    });

    it('is only for the web app: an assistant’s list says nothing of the person’s answers', async () => {
      const jobs = stored({ c: record('uscis_h1b') });
      const d = deps(
        { getSummaries: vi.fn(async (_u, ids) => jobs.filter((j) => ids.includes(j.jobId))) },
        three(),
      );
      d.applicants.get.mockRejectedValue(new Error('not read'));
      const res = await route(event('GET /me/matches', {}, 'user-a', 'mcp/jobs'), d);
      const body = JSON.parse(res.body as string);
      expect(body.jobs.map((j: { title: string }) => j.title)).toEqual(['A', 'B', 'C']);
      expect(d.applicants.get).not.toHaveBeenCalled();
    });

    it('never passes a better score', async () => {
      const sponsor = { c: record('uscis_h1b') };
      expect(await titles(['US'], sponsor, three({ a: 81, b: 80, c: 80 }))).toEqual([
        'A',
        'C',
        'B',
      ]);
    });
  });

  it('#498 part 2: says which catalog adapters are on (unreadable switches: none)', async () => {
    const getSummaries = vi.fn(async () => stored());
    const answer = async (switches?: () => Promise<CatalogSwitches>) => {
      const d: JobsDeps = deps({ getSummaries }, shown);
      if (switches) d.catalogSwitches = switches;
      else delete d.catalogSwitches;
      const res = await route(event('GET /me/matches'), d);
      expect(res.statusCode).toBe(200);
      return JSON.parse(res.body as string).adaptersOn;
    };
    const on = catalogSwitches.parse({
      enabled: true,
      adapters: {
        greenhouse: { enabled: true },
        workday: { enabled: true },
        lever: { enabled: false },
      },
    });
    expect(await answer(async () => on)).toEqual(['greenhouse', 'workday']);
    // The catalog off: no adapter is on, whatever its own switch says.
    expect(await answer(async () => ({ ...on, enabled: false }))).toEqual([]);
    expect(await answer(async () => CATALOG_OFF)).toEqual([]);
    // Switches that can't be read, or a stack without them: none on, so the links show.
    expect(
      await answer(async () => {
        throw new Error('SSM down');
      }),
    ).toEqual([]);
    expect(await answer()).toEqual([]);
  });

  it('lists every shown job across companies, best first, in one answer', async () => {
    const r = await call(stored());
    expect(r.titles).toEqual(['C', 'A', 'B', 'E', 'D']);
    expect(r.truncated).toBe(false);
  });

  it('#170: ranks by the fit shown, capped by the ATS match', async () => {
    const scored = (score: number) => ({
      score,
      reasons: [],
      model: 'm',
      promptVersion: 'relevance@v2',
      inputsHash: 'h'.repeat(32),
      scoredAt: recent,
    });
    const low = {
      resumeDocumentId: 'R'.repeat(26),
      score: 4,
      base: 4,
      missing: ['PyTorch'],
      version: MATCH_SCORE_VERSION,
      scoredAt: recent,
    };
    // C (95) has a 4% match: shown as 49, below A (90), B (70) and E (50).
    const r = await call(
      stored({
        a: { relevance: scored(90) },
        b: { relevance: scored(70) },
        c: { relevance: scored(95), match: low },
        e: { relevance: scored(50) },
      }),
    );
    expect(r.titles).toEqual(['A', 'B', 'E', 'C', 'D']);
    // A company's slots go by the fit shown too: Acme's A (90, a 4% match: 49) loses its place
    // to E (50) when Acme shows 2.
    const two = await call(
      stored({
        a: { relevance: scored(90), match: low },
        b: { relevance: scored(70) },
        c: { relevance: scored(95) },
        e: { relevance: scored(50) },
      }),
      2,
    );
    expect(two.titles).toEqual(['C', 'B', 'E', 'D']);
  });

  it("gives each job its tailored résumé's score, only when made by today's score code (#51)", async () => {
    const match = (version: number) => ({
      resumeDocumentId: 'R'.repeat(26),
      score: 82,
      base: 61,
      missing: ['Kafka'],
      version,
      scoredAt: recent,
    });
    const jobs = stored({ a: { match: match(MATCH_SCORE_VERSION) }, b: { match: match(-1) } });
    const getSummaries = vi.fn(async (_u: string, ids: string[]) =>
      jobs.filter((j) => ids.includes(j.jobId)),
    );
    const res = await route(event('GET /me/matches'), deps({ getSummaries }, shown));
    const byTitle = Object.fromEntries(
      JSON.parse(res.body as string).jobs.map((j: { title: string }) => [j.title, j]),
    );
    expect(byTitle.A.match).toEqual({ score: 82, base: 61, resumeDocumentId: 'R'.repeat(26) });
    expect(byTitle.B).not.toHaveProperty('match');
    expect(byTitle.C).not.toHaveProperty('match');
  });

  it('says which job has a ready cover letter, and nothing else of its materials (#188)', async () => {
    const jobs = stored({
      a: { materials: { resumeDocumentId: 'R'.repeat(26), coverLetterDocumentId: 'L'.repeat(26) } },
      b: { materials: { resumeDocumentId: 'R'.repeat(26) } },
    });
    const getSummaries = vi.fn(async (_u: string, ids: string[]) =>
      jobs.filter((j) => ids.includes(j.jobId)),
    );
    const res = await route(event('GET /me/matches'), deps({ getSummaries }, shown));
    const byTitle = Object.fromEntries(
      JSON.parse(res.body as string).jobs.map((j: { title: string }) => [j.title, j]),
    );
    expect(byTitle.A.materials).toEqual({ coverLetterDocumentId: 'L'.repeat(26) });
    expect(byTitle.B).not.toHaveProperty('materials');
    expect(byTitle.C).not.toHaveProperty('materials');
  });

  it('leaves out jobs applied to, closed, hidden, or not seen in 30 days; no refill', async () => {
    const r = await call(
      stored({
        a: { status: 'applied', appliedAt: recent },
        c: { closedAt: recent },
        d: { lastSeenAt: '2026-09-09T11:59:59.000Z' },
        e: { limitState: 'over_limit' },
      }),
      2,
    );
    // Acme's places are a and b (2 per company): a was applied to, so only b is left; e
    // (third, and hidden) does not take a's place.
    expect(r.titles).toEqual(['B']);
  });

  it('marks every job of a company cooling down, until its oldest counted application ages out (PR E)', async () => {
    const getSummaries = vi.fn(async (_u: string, ids: string[]) =>
      stored({ c: { companyKey: 'lever:globex' }, d: { companyKey: 'ashby:initech' } }).filter(
        (j) => ids.includes(j.jobId),
      ),
    );
    const d = deps({ getSummaries }, shown);
    d.applications.list.mockResolvedValue(
      new Map([
        // Acme: 3 within 30 days (the oldest ends the cooldown); one older does not count.
        [
          'greenhouse:acme',
          {
            applied: {
              x1: '2026-09-01T00:00:00.000Z',
              x2: '2026-09-20T08:00:00.000Z',
              x3: '2026-10-01T00:00:00.000Z',
              x4: '2026-10-09T00:00:00.000Z',
            },
            held: {},
          },
        ],
        // Globex: 3, but one is job C's own (undone after a later stage): it never counts
        // against applying to C again, as the stage change counts.
        [
          'lever:globex',
          {
            applied: {
              [id('c')]: '2026-10-03T00:00:00.000Z',
              x5: '2026-10-01T00:00:00.000Z',
              x6: '2026-10-02T00:00:00.000Z',
            },
            held: {},
          },
        ],
      ]),
    );
    const res = await route(event('GET /me/matches'), d);
    const body = JSON.parse(res.body as string);
    const until = Object.fromEntries(
      body.jobs.map((j: { title: string; coolingDownUntil?: string }) => [
        j.title,
        j.coolingDownUntil,
      ]),
    );
    expect(until).toEqual({
      A: '2026-10-20T08:00:00.000Z',
      B: '2026-10-20T08:00:00.000Z',
      E: '2026-10-20T08:00:00.000Z',
      C: undefined,
      D: undefined,
    });
    expect(body.cooldown).toEqual({ limit: 3, days: 30 });
    expect(d.applications.list).toHaveBeenCalledWith('user-a');
    // #539: real applications reach the limit: the reason is the limit.
    expect(reasons(body)).toEqual({
      A: 'limit',
      B: 'limit',
      E: 'limit',
      C: undefined,
      D: undefined,
    });
  });

  it('a brought job matched to a board counts that board’s applications too (#518)', async () => {
    const getSummaries = vi.fn(async (_u: string, ids: string[]) =>
      stored({
        c: { companyKey: 'lever:globex' },
        // D was brought, and matched to Acme's Greenhouse posting.
        d: {
          companyKey: 'name:initech',
          origin: 'pasted',
          catalogRef: { boardKey: 'greenhouse:acme', jobId: 'catalog-1' },
        },
      }).filter((j) => ids.includes(j.jobId)),
    );
    const d = deps({ getSummaries }, shown);
    d.applications.list.mockResolvedValue(
      new Map([
        [
          'greenhouse:acme',
          {
            applied: {
              x1: '2026-09-20T08:00:00.000Z',
              x2: '2026-10-01T00:00:00.000Z',
              // D's own apply, written to the board's item too: never counted against D.
              [id('d')]: '2026-10-09T00:00:00.000Z',
            },
            held: {},
          },
        ],
        [
          'name:initech',
          {
            applied: { x3: '2026-10-02T00:00:00.000Z', [id('d')]: '2026-10-09T00:00:00.000Z' },
            held: {},
          },
        ],
      ]),
    );
    const body = JSON.parse((await route(event('GET /me/matches'), d)).body as string);
    const until = Object.fromEntries(
      body.jobs.map((j: { title: string; coolingDownUntil?: string }) => [
        j.title,
        j.coolingDownUntil,
      ]),
    );
    // D: Acme's two and Initech's one are three (D's own entry, in both, never counts).
    expect(until.D).toBe('2026-10-20T08:00:00.000Z');
    // Acme's own jobs: its two and D's apply are three, so they cool down as well.
    expect(until.A).toBe('2026-10-20T08:00:00.000Z');
    // Globex's C is untouched.
    expect(until.C).toBeUndefined();
  });

  it('#531: an automatic packet still out cools its employer down until its hour ends, never for its own job', async () => {
    const getSummaries = vi.fn(async (_u: string, ids: string[]) =>
      stored({ c: { companyKey: 'lever:globex' }, d: { companyKey: 'ashby:initech' } }).filter(
        (j) => ids.includes(j.jobId),
      ),
    );
    const d = deps({ getSummaries }, shown);
    const hold = (jobId: string, expiresAt: string) => ({
      jobId,
      reservedAt: '2026-10-10T11:30:00.000Z',
      expiresAt,
    });
    d.applications.list.mockResolvedValue(
      new Map([
        // Acme: two applications and job A's packet, out until 12:30.
        [
          'greenhouse:acme',
          {
            applied: { x1: '2026-09-20T08:00:00.000Z', x2: '2026-10-01T00:00:00.000Z' },
            held: { A1: hold(id('a'), '2026-10-10T12:30:00.000Z') },
          },
        ],
        // Globex: two applications and a packet whose hour ended at 11:59: it no longer counts.
        [
          'lever:globex',
          {
            applied: { x5: '2026-10-01T00:00:00.000Z', x6: '2026-10-02T00:00:00.000Z' },
            held: { A2: hold('x7', '2026-10-10T11:59:00.000Z') },
          },
        ],
      ]),
    );
    const body = JSON.parse((await route(event('GET /me/matches'), d)).body as string);
    const until = Object.fromEntries(
      body.jobs.map((j: { title: string; coolingDownUntil?: string }) => [
        j.title,
        j.coolingDownUntil,
      ]),
    );
    // Acme's other jobs: cooling down until the packet's hour ends ("Cooling down until").
    expect(until.B).toBe('2026-10-10T12:30:00.000Z');
    expect(until.E).toBe('2026-10-10T12:30:00.000Z');
    // A holds the packet: it can still be applied to by hand.
    expect(until.A).toBeUndefined();
    expect(until.C).toBeUndefined();
    // #539: only the packet brings Acme to the limit: held, not the limit.
    expect(reasons(body)).toEqual({
      A: undefined,
      B: 'held',
      E: 'held',
      C: undefined,
      D: undefined,
    });
  });

  it('#539: applications at the limit with a packet still out say the limit, not the packet', async () => {
    const getSummaries = vi.fn(async (_u: string, ids: string[]) =>
      stored({ c: { companyKey: 'lever:globex' }, d: { companyKey: 'ashby:initech' } }).filter(
        (j) => ids.includes(j.jobId),
      ),
    );
    const d = deps({ getSummaries }, shown);
    d.applications.list.mockResolvedValue(
      new Map([
        // Acme: three applications, and job A's packet out until 12:30.
        [
          'greenhouse:acme',
          {
            applied: {
              x1: '2026-09-20T08:00:00.000Z',
              x2: '2026-10-01T00:00:00.000Z',
              x3: '2026-10-02T00:00:00.000Z',
            },
            held: {
              A1: {
                jobId: id('a'),
                reservedAt: '2026-10-10T11:30:00.000Z',
                expiresAt: '2026-10-10T12:30:00.000Z',
              },
            },
          },
        ],
      ]),
    );
    const body = JSON.parse((await route(event('GET /me/matches'), d)).body as string);
    // A: the applications alone (its own packet never counts); B and E: both, still the limit.
    expect(reasons(body)).toEqual({
      A: 'limit',
      B: 'limit',
      E: 'limit',
      C: undefined,
      D: undefined,
    });
    const b = body.jobs.find((j: { title: string }) => j.title === 'B');
    // The oldest application leaves the window at 10-20 08:00, while the packet still counts.
    expect(b.coolingDownUntil).toBe('2026-10-20T08:00:00.000Z');
  });

  it('keeps a brought job 90 days after it was brought (#385)', async () => {
    // 60 days ago: kept (90 days for a brought job); 100 days ago: gone.
    const kept = await call(
      stored({ d: { lastSeenAt: '2026-08-11T00:00:00.000Z', origin: 'pasted' } }),
    );
    expect(kept.titles).toContain('D');
    const old = await call(
      stored({ d: { lastSeenAt: '2026-07-02T00:00:00.000Z', origin: 'pasted' } }),
    );
    expect(old.titles).not.toContain('D');
  });

  it('keeps a job last seen exactly 30 days ago', async () => {
    const r = await call(stored({ d: { lastSeenAt: '2026-09-10T12:00:00.000Z' } }));
    expect(r.titles).toContain('D');
  });

  it('returns the best 500 and says more qualified', async () => {
    const many: CompanyShown[] = Array.from({ length: 260 }, (_, i) => ({
      companyKey: `greenhouse:c${i}`,
      shown: {
        [`${i}`.padStart(16, '0').padEnd(32, '1')]: { p: 1 },
        [`${i}`.padStart(16, '0').padEnd(32, '2')]: { p: 1 },
      },
    }));
    const getSummaries = vi.fn(async (_u: string, ids: string[]) =>
      ids.map((jobId) => job({ jobId, lastSeenAt: recent })),
    );
    const res = await route(event('GET /me/matches'), deps({ getSummaries }, many));
    const body = JSON.parse(res.body as string);
    expect(body.jobs).toHaveLength(500);
    expect(body.truncated).toBe(true);
    // Read in batches of at most 100 (DynamoDB's limit for one BatchGetItem).
    expect(getSummaries.mock.calls.map((c) => c[1].length)).toEqual([100, 100, 100, 100, 100, 20]);
  });

  it('an applied job keeps its place even when a later crawl hid it', async () => {
    const r = await call(
      stored({ a: { status: 'applied', appliedAt: recent, limitState: 'over_limit' } }),
      2,
    );
    // Acme's places: a (applied, hidden since) and b; e stays out.
    expect(r.titles).toEqual(['C', 'B', 'D']);
  });

  it('a closed or hidden job takes no place in its company; an applied one does', async () => {
    // Acme's places with 2 per company: a is closed, so b and e; b was applied to: only E.
    const r = await call(
      stored({ a: { closedAt: recent }, b: { status: 'offer', appliedAt: recent } }),
      2,
    );
    expect(r.titles).toEqual(['C', 'E', 'D']);
  });

  it('400 for any query parameter but the sponsor filter, or a value it does not know', async () => {
    expect((await call(stored(), undefined, { limit: '10' })).status).toBe(400);
    expect((await call(stored(), undefined, { sponsor: 'maybe' })).status).toBe(400);
  });

  it('#399: filters by sponsorship after each company’s limit, the text over the employer’s record', async () => {
    const record = { source: 'uscis_h1b' as const, matchedName: 'ACME INC', asOf: '2026-12-11' };
    // Acme shows 2 (A, B, then E). B's text refuses, over its employer's record; E sponsors.
    const jobs = stored({
      a: { sponsorshipText: 'offered' },
      b: { sponsorshipText: 'not_offered', employerSponsor: record },
      e: { employerSponsor: record },
    });
    // Filtered after the company's limit: B is left out, and E (past it) never comes in.
    expect((await call(jobs, 2, { sponsor: 'sponsors' })).titles).toEqual(['A']);
    expect((await call(jobs, 2, { sponsor: 'not_wont' })).titles).toEqual(['C', 'A', 'D']);
    expect((await call(jobs, 2)).titles).toEqual(['C', 'A', 'B', 'D']);
  });

  it('#399: an applied job keeps its place under the filter; no job past it takes the place', async () => {
    const record = { source: 'uscis_h1b' as const, matchedName: 'ACME INC', asOf: '2026-12-11' };
    // Acme's places with 2: A (applied, nothing known) and B; E sponsors but stays out.
    const jobs = stored({
      a: { status: 'applied', appliedAt: recent },
      b: { employerSponsor: record },
      e: { employerSponsor: record },
    });
    expect((await call(jobs, 2, { sponsor: 'sponsors' })).titles).toEqual(['B']);
  });
});

describe('GET /me/applications (#52)', () => {
  const applied = job({
    status: 'interviewing',
    appliedAt: '2026-10-01T00:00:00.000Z',
    appliedResumeId: 'R1',
    appliedCoverLetterId: 'L1',
  });
  const cursorOf = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');

  it('pages the applied jobs newest first, with an opaque cursor', async () => {
    const next = { jobId: J1, appliedAt: '2026-10-01T00:00:00.000Z' };
    const listApplied = vi.fn(async () => ({ items: [applied], next }));
    const d = deps({ listApplied });
    const res = await route(
      event('GET /me/applications', { queryStringParameters: { limit: '2' } }),
      d,
    );
    const body = JSON.parse(res.body as string);
    // #125: and the résumé and cover letter used.
    expect(body.jobs[0]).toMatchObject({
      status: 'interviewing',
      appliedAt: next.appliedAt,
      appliedResumeId: 'R1',
      appliedCoverLetterId: 'L1',
    });
    expect(body.jobs[0].description).toBeUndefined();
    expect(body.nextCursor).toBe(cursorOf(next));
    expect(listApplied).toHaveBeenCalledWith('user-a', 2, undefined);

    await route(
      event('GET /me/applications', { queryStringParameters: { cursor: body.nextCursor } }),
      d,
    );
    expect(listApplied).toHaveBeenLastCalledWith('user-a', 50, next);
  });

  it('400 for a bad limit or cursor', async () => {
    for (const query of [
      { limit: '51' },
      { cursor: 'not-json' },
      { cursor: cursorOf({ jobId: 'x', appliedAt: '2026-10-01T00:00:00.000Z' }) },
      { cursor: cursorOf({ jobId: J1 }) },
      { other: '1' },
    ]) {
      const res = await route(
        event('GET /me/applications', { queryStringParameters: query }),
        deps(),
      );
      expect(res.statusCode, JSON.stringify(query)).toBe(400);
    }
  });
});

describe('PUT /me/jobs/{jobId}/follow-up (#555)', () => {
  const body = { on: '2026-10-20', contact: FOLLOW_UP.contact, savedAt: null };
  const put = (value: unknown, d = deps(), scope = WEB_SCOPE) =>
    route(
      event(
        'PUT /me/jobs/{jobId}/follow-up',
        { pathParameters: { jobId: J1 }, body: JSON.stringify(value) },
        'user-a',
        scope,
      ),
      d,
    );

  it('saves the date and the contact, audited without the contact', async () => {
    const d = deps();
    const res = await put(body, d);
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body as string)).toMatchObject({ followUp: FOLLOW_UP });
    expect(d.repo.setFollowUp).toHaveBeenCalledWith('user-a', J1, body, expect.anything());
    const audit = (d.repo.setFollowUp as Mock).mock.calls[0]?.[3];
    expect(audit.entry).toMatchObject({
      name: 'job.follow_up_changed',
      detail: { on: '2026-10-20' },
    });
    expect(JSON.stringify(audit)).not.toMatch(/robin/i);
    // The date as it was, and no reminder at all.
    expect((await put({ ...body, on: null, contact: null })).statusCode).toBe(200);
    expect((await put({ ...body, on: 'none' })).statusCode).toBe(200);
  });

  it('400 for a date, an address or a link that isn’t one, or anything else', async () => {
    for (const bad of [
      {},
      { ...body, on: '20 October' },
      { ...body, on: '2026-02-31' },
      { ...body, contact: { email: 'robin' } },
      { ...body, contact: { link: 'javascript:alert(1)' } },
      { ...body, contact: { link: 'http://example.com' } },
      { ...body, contact: { phone: '1' } },
      { ...body, savedAt: 'yesterday' },
    ]) {
      const d = deps();
      expect((await put(bad, d)).statusCode, JSON.stringify(bad)).toBe(400);
      expect(d.repo.setFollowUp).not.toHaveBeenCalled();
    }
  });

  it('says why a change is refused, with the job as it is now', async () => {
    const now = job({ status: 'applied', followUp: FOLLOW_UP });
    const answers: [FollowUpResult, number, string | undefined][] = [
      [{ kind: 'not-found' }, 404, undefined],
      [{ kind: 'not-applied', job: job() }, 409, 'not-applied'],
      [{ kind: 'conflict', job: now }, 409, 'follow-up-changed'],
    ];
    for (const [answer, status, code] of answers) {
      const res = await put(body, deps({ setFollowUp: vi.fn(async () => answer) }));
      expect(res.statusCode).toBe(status);
      if (code) expect(JSON.parse(res.body as string).code).toBe(code);
    }
  });

  it('only the web app reads or changes it: never the extension or an assistant', async () => {
    const kept = job({ status: 'applied', followUp: FOLLOW_UP });
    const d = deps({
      get: vi.fn(async () => kept),
      list: vi.fn(async () => ({ items: [kept] })),
      listApplied: vi.fn(async () => ({ items: [kept] })),
    });
    const read = async (routeKey: string, scope: string) =>
      (await route(event(routeKey, { pathParameters: { jobId: J1 } }, 'user-a', scope), d))
        .body as string;
    for (const routeKey of ['GET /me/applications', 'GET /me/jobs/{jobId}']) {
      expect(await read(routeKey, WEB_SCOPE), routeKey).toContain('robin@example.com');
      for (const scope of [EXTENSION_SCOPE, 'openid email']) {
        expect(await read(routeKey, scope), `${routeKey} ${scope}`).not.toMatch(/robin|followUp/i);
      }
    }
    expect(await read('GET /me/jobs', 'openid email')).not.toMatch(/robin|followUp/i);
    for (const scope of [EXTENSION_SCOPE, 'openid email']) {
      expect((await put(body, d, scope)).statusCode).toBe(403);
    }
    expect(d.repo.setFollowUp).not.toHaveBeenCalled();
  });
});

describe('PUT /me/jobs/{jobId}/sent (#125)', () => {
  const R2 = '01JZZZZZZZZZZZZZZZZZZZZZR2';
  const put = (body: unknown, d = deps(), scope = WEB_SCOPE) =>
    route(
      event(
        'PUT /me/jobs/{jobId}/sent',
        {
          pathParameters: { jobId: J1 },
          body: typeof body === 'string' ? body : JSON.stringify(body),
        },
        'user-a',
        scope,
      ),
      d,
    );

  it('changes what the job was sent with, audited without the files', async () => {
    const d = deps();
    const res = await put({ resumeDocumentId: R2, coverLetterDocumentId: null }, d);
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body as string)).toMatchObject({ appliedResumeId: 'R1' });
    expect(d.repo.setSentWith).toHaveBeenCalledWith(
      'user-a',
      J1,
      { resume: R2, letter: null },
      expect.objectContaining({
        entry: expect.objectContaining({
          name: 'job.sent_changed',
          detail: { resume: R2, letter: 'none' },
        }),
      }),
    );
    // Only the keys given: one left out stays as it is.
    await put({ coverLetterDocumentId: R2 }, d);
    expect(d.repo.setSentWith).toHaveBeenLastCalledWith(
      'user-a',
      J1,
      { letter: R2 },
      expect.anything(),
    );
  });

  it('400 for a body with nothing to change, a bad ID, or extra keys', async () => {
    for (const body of [{}, { resumeDocumentId: 'nope' }, { resumeDocumentId: R2, x: 1 }, 'nope']) {
      const d = deps();
      expect((await put(body, d)).statusCode).toBe(400);
      expect(d.repo.setSentWith).not.toHaveBeenCalled();
    }
  });

  it('says why a change is refused', async () => {
    const answers: [SentResult, number, string | undefined][] = [
      [{ kind: 'not-found' }, 404, undefined],
      [{ kind: 'not-applied', job: job() }, 409, 'not-applied'],
      [{ kind: 'invalid', field: 'resume' }, 400, 'invalid-version'],
      [{ kind: 'conflict', job: job({ status: 'applied' }) }, 409, 'sent-changed'],
    ];
    for (const [answer, status, code] of answers) {
      const res = await put(
        { resumeDocumentId: R2 },
        deps({ setSentWith: vi.fn(async () => answer) }),
      );
      expect(res.statusCode).toBe(status);
      if (code) expect(JSON.parse(res.body as string).code).toBe(code);
    }
    const invalid = await put(
      { coverLetterDocumentId: R2 },
      deps({
        setSentWith: vi.fn(async (): Promise<SentResult> => ({ kind: 'invalid', field: 'letter' })),
      }),
    );
    expect(JSON.parse(invalid.body as string)).toMatchObject({ field: 'coverLetterDocumentId' });
  });

  it('409 try again when the job stays busy past the retries', async () => {
    const res = await put(
      { resumeDocumentId: null },
      deps({
        setSentWith: vi.fn(async () => {
          throw new ConcurrentUpdateError('busy');
        }),
      }),
    );
    expect(res.statusCode).toBe(409);
  });

  it("403 for the extension's token: the web app's change only", async () => {
    const d = deps();
    expect((await put({ resumeDocumentId: null }, d, EXTENSION_SCOPE)).statusCode).toBe(403);
    expect(d.repo.setSentWith).not.toHaveBeenCalled();
  });
});

describe('PUT /me/jobs/{jobId}/stage (#52)', () => {
  const put = (body: unknown, d = deps(), jobId = J1) =>
    route(
      event('PUT /me/jobs/{jobId}/stage', {
        pathParameters: { jobId },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
      d,
    );

  it('moves the job and records who did what in the audit entry', async () => {
    const d = deps({
      setStage: vi.fn(async () => ({
        kind: 'ok' as const,
        job: job({ status: 'applied', appliedAt: NOW.toISOString(), stageAt: NOW.toISOString() }),
      })),
    });
    const res = await put({ stage: 'applied', from: 'new' }, d);
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body as string)).toMatchObject({
      status: 'applied',
      appliedAt: NOW.toISOString(),
    });
    expect(d.repo.setStage).toHaveBeenCalledWith(
      'user-a',
      J1,
      { stage: 'applied', from: 'new' },
      {
        table: 'audit',
        entry: expect.objectContaining({
          name: 'job.stage_changed',
          entity: { type: 'job', id: J1 },
          detail: { from: 'new', stage: 'applied', client: 'web' },
        }),
      },
      expect.any(Function),
      d.applications.guard.mock.results[0]?.value,
    );
    // The admin's limits are read only when needed: the expiry (7 days from now, an undo on a
    // hidden job) and #52 PR E's cooldown rule (3 in 30 days by default; applying or undoing).
    expect(d.limits).not.toHaveBeenCalled();
    const expiry = vi.mocked(d.repo.setStage).mock.calls[0]?.[4] as () => Promise<number>;
    expect(await expiry()).toBe(NOW.getTime() / 1000 + 7 * 86_400);
    const rule = d.applications.guard.mock.calls[0]?.[1] as () => Promise<unknown>;
    expect(d.applications.guard.mock.calls[0]?.[0]).toBe('user-a');
    expect(await rule()).toEqual({ limit: 3, days: 30 });
  });

  it('#122: an MCP client is refused while the account is being deleted, nothing written', async () => {
    const d = { ...deps(), isBeingDeleted: vi.fn(async () => true) };
    const res = await changeStage(
      'user-a',
      J1,
      { stage: 'applied', from: 'new' },
      'mcp',
      d,
      'req-1',
    );
    expect(res.statusCode).toBe(410);
    expect(d.repo.setStage).not.toHaveBeenCalled();
  });

  it('#122: an MCP client moves any stage the app allows, the audit naming mcp, its narrow view', async () => {
    const d = deps({
      setStage: vi.fn(async () => ({
        kind: 'ok' as const,
        job: job({ status: 'interviewing', stageAt: NOW.toISOString() }),
      })),
    });
    const res = await changeStage(
      'user-a',
      J1,
      { stage: 'interviewing', from: 'applied' },
      'mcp',
      d,
      'req-1',
    );
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body as string)).toMatchObject({ status: 'interviewing' });
    expect(vi.mocked(d.repo.setStage).mock.calls[0]?.[3]).toMatchObject({
      entry: { detail: { from: 'applied', stage: 'interviewing', client: 'mcp' } },
    });
  });

  it('#237: an agent’s change hands its grant guard to the write, and names it in the audit', async () => {
    const d = deps({
      setStage: vi.fn(async () => ({ kind: 'ok' as const, job: job({ status: 'interviewing' }) })),
    });
    const guard = { ConditionCheck: { TableName: 'Grants' } } as never;
    await changeStage('user-a', J1, { stage: 'interviewing', from: 'applied' }, 'mcp', d, 'req-1', {
      guard,
      platform: 'claude',
      grantId: 'G1',
    });
    const call = vi.mocked(d.repo.setStage).mock.calls[0];
    expect(call?.[6]).toBe(guard);
    // Exactly: no packet, so no packetId or confirmedBy.
    expect((call?.[3] as { entry?: { detail?: unknown } } | undefined)?.entry?.detail).toEqual({
      from: 'applied',
      stage: 'interviewing',
      client: 'mcp',
      platform: 'claude',
      grantId: 'G1',
    });
    expect(call).toHaveLength(7);
  });

  it('#273: a recorded application hands its packet to the write, and names it in the audit', async () => {
    const d = deps({
      setStage: vi.fn(async () => ({ kind: 'ok' as const, job: job({ status: 'applied' }) })),
    });
    const guard = { ConditionCheck: { TableName: 'Grants' } } as never;
    const packet = {
      packetId: 'P1',
      issuedAt: 'i',
      grantId: 'G1',
      platform: 'claude',
      confirmedBy: 'person' as const,
      recordedAt: 'r',
      recordedGrantId: 'G1',
      recordedPlatform: 'claude',
    };
    await changeStage(
      'user-a',
      J1,
      { stage: 'applied', from: 'new' },
      'mcp',
      d,
      'req-1',
      { guard, platform: 'claude', grantId: 'G1' },
      packet,
    );
    const call = vi.mocked(d.repo.setStage).mock.calls[0];
    expect(call?.[6]).toBe(guard);
    expect(call?.[7]).toBe(packet);
    expect(call?.[3]).toMatchObject({
      entry: {
        detail: { client: 'mcp', grantId: 'G1', packetId: 'P1', confirmedBy: 'person' },
      },
    });
  });

  it('409 stage-changed when the job moved meanwhile; 404 when it is gone', async () => {
    const conflict = await put(
      { stage: 'offer', from: 'applied' },
      deps({ setStage: vi.fn(async () => ({ kind: 'conflict' as const, job: job() })) }),
    );
    expect(conflict.statusCode).toBe(409);
    expect(JSON.parse(conflict.body as string)).toMatchObject({
      code: 'stage-changed',
      job: { jobId: J1, status: 'new' },
    });
    const gone = await put(
      { stage: 'offer', from: 'applied' },
      deps({ setStage: vi.fn(async () => ({ kind: 'not-found' as const })) }),
    );
    expect(gone.statusCode).toBe(404);
  });

  it('409 cooling-down with when it ends and the job, when the company cools down (PR E)', async () => {
    const until = '2026-10-20T09:00:00.000Z';
    const d = deps({
      setStage: vi.fn(async () => ({
        kind: 'cooling-down' as const,
        job: job(),
        until,
        limit: 2,
        days: 14,
      })),
    });
    const res = await put({ stage: 'applied', from: 'new' }, d);
    expect(res.statusCode).toBe(409);
    const body = JSON.parse(res.body as string);
    expect(body).toMatchObject({ code: 'cooling-down', until, job: { jobId: J1, status: 'new' } });
    expect(body.detail).toBe('You reached the limit of 2 applications to this company in 14 days.');
    const one = await put(
      { stage: 'applied', from: 'new' },
      deps({
        setStage: vi.fn(async () => ({
          kind: 'cooling-down' as const,
          job: job(),
          until,
          limit: 1,
          days: 1,
        })),
      }),
    );
    expect(JSON.parse(one.body as string).detail).toBe(
      'You reached the limit of 1 application to this company in 1 day.',
    );
  });

  it('409 try-again when the write kept colliding', async () => {
    const { ConcurrentUpdateError } = await import('@jobdeputy/db');
    const res = await put(
      { stage: 'applied', from: 'new' },
      deps({ setStage: vi.fn(async () => Promise.reject(new ConcurrentUpdateError('busy'))) }),
    );
    expect(res.statusCode).toBe(409);
    expect(JSON.parse(res.body as string).code).toBe('try-again');
  });

  it('400 for a bad body or job ID, before any write', async () => {
    const d = deps();
    for (const body of [
      '{not json',
      {},
      { stage: 'applied' },
      { stage: 'shortlisted', from: 'new' },
      // Nothing but applied has an applied date: a new job cannot skip to a later stage.
      { stage: 'withdrawn', from: 'new' },
      { stage: 'interviewing', from: 'new' },
      // Undo only from applied: a later stage is history.
      { stage: 'new', from: 'offer' },
      { stage: 'new', from: 'withdrawn' },
      { stage: 'applied', from: 'new', extra: 1 },
    ]) {
      expect((await put(body, d)).statusCode, JSON.stringify(body)).toBe(400);
    }
    expect((await put({ stage: 'applied', from: 'new' }, d, '../x')).statusCode).toBe(400);
    expect(d.repo.setStage).not.toHaveBeenCalled();
  });

  it("records an application from the extension's token (#54 PR D, decision 0020)", async () => {
    const d = deps({
      setStage: vi.fn(async () => ({ kind: 'ok' as const, job: job({ status: 'applied' }) })),
    });
    const res = await route(
      event(
        'PUT /me/jobs/{jobId}/stage',
        { pathParameters: { jobId: J1 }, body: JSON.stringify({ stage: 'applied', from: 'new' }) },
        'user-a',
        EXTENSION_SCOPE,
      ),
      d,
    );
    expect(res.statusCode).toBe(200);
    expect(d.repo.setStage).toHaveBeenCalledWith(
      'user-a',
      J1,
      { stage: 'applied', from: 'new' },
      {
        table: 'audit',
        entry: expect.objectContaining({
          detail: { from: 'new', stage: 'applied', client: 'extension' },
        }),
      },
      expect.any(Function),
      expect.anything(),
    );
    // It sees only what the confirmation page needs of the job.
    expect(JSON.parse(res.body as string)).toEqual({
      jobId: J1,
      title: 'Backend Engineer',
      companyName: 'Acme',
      status: 'applied',
    });
  });

  it.each([
    ['an undo', { stage: 'new', from: 'applied' }],
    ['a later stage', { stage: 'interviewing', from: 'applied' }],
    ['a withdrawal', { stage: 'withdrawn', from: 'applied' }],
    ['new to new', { stage: 'new', from: 'new' }],
  ])("403 for any other change from the extension's token: %s", async (_, body) => {
    for (const scope of [EXTENSION_SCOPE, '']) {
      const d = deps();
      const res = await route(
        event(
          'PUT /me/jobs/{jobId}/stage',
          { pathParameters: { jobId: J1 }, body: JSON.stringify(body) },
          'user-a',
          scope,
        ),
        d,
      );
      expect(res.statusCode).toBe(403);
      expect(JSON.parse(res.body as string)).toMatchObject({ code: 'extension-stage' });
      expect(d.repo.setStage).not.toHaveBeenCalled();
    }
    // The web app's token makes the same change (the rule is the extension's alone).
    const web = deps({ setStage: vi.fn(async () => ({ kind: 'ok' as const, job: job() })) });
    expect((await put(body, web)).statusCode).toBe(200);
  });

  it("reads a job for the extension's token (the confirmation page's check)", async () => {
    const d = deps({ get: vi.fn(async () => job()) });
    const res = await route(
      event('GET /me/jobs/{jobId}', { pathParameters: { jobId: J1 } }, 'user-a', EXTENSION_SCOPE),
      d,
    );
    expect(res.statusCode).toBe(200);
    // Not the description, notes, crawls, or match data: only what the check needs.
    expect(Object.keys(JSON.parse(res.body as string)).sort()).toEqual(
      ['companyName', 'jobId', 'status', 'title'].sort(),
    );
    expect(JSON.parse(res.body as string)).toMatchObject({ jobId: J1, status: 'new' });
  });

  it('410 while the account is being deleted; reads still work', async () => {
    const d = { ...deps(), isBeingDeleted: vi.fn(async () => true) };
    expect((await put({ stage: 'applied', from: 'new' }, d)).statusCode).toBe(410);
    expect(d.repo.setStage).not.toHaveBeenCalled();
    expect((await route(event('GET /me/matches'), d)).statusCode).toBe(200);
  });
});

describe('access', () => {
  it('401 without a caller; 404 for an unknown route', async () => {
    expect((await route(event('GET /me/jobs', {}, null), deps())).statusCode).toBe(401);
    expect((await route(event('GET /me/companies', {}, null), deps())).statusCode).toBe(401);
    expect((await route(event('GET /me/matches', {}, null), deps())).statusCode).toBe(401);
    expect((await route(event('GET /me/applications', {}, null), deps())).statusCode).toBe(401);
    expect((await route(event('PUT /me/jobs/{jobId}/stage', {}, null), deps())).statusCode).toBe(
      401,
    );
    expect((await route(event('DELETE /me/jobs/{jobId}'), deps())).statusCode).toBe(404);
  });
});

describe('jobSummary: an assistant’s rating (#273)', () => {
  const base = { jobId: 'j', title: 'T', companyName: 'C', companyKey: 'k' } as never;
  it('shows its four fields and nothing more, and no key when unrated', () => {
    const rating = {
      score: 70,
      reasons: ['Fits'],
      platform: 'claude',
      ratedAt: '2026-12-03T00:00:00.000Z',
    };
    const rated = jobSummary({
      ...(base as object),
      agentRating: { ...rating, extra: 1 },
    } as never);
    expect(rated.agentRating).toEqual(rating);
    expect('agentRating' in jobSummary(base)).toBe(false);
  });
});

describe('the leave-out settings on jobs already found (#1036)', () => {
  const id = (c: string) => c.repeat(32);
  const PAY = { salary: { min: 90_000, currency: 'USD', period: 'year' as const } };
  const recent = { lastSeenAt: NOW.toISOString(), postedAt: NOW.toISOString() };
  const old = { postedAt: new Date(NOW.getTime() - 40 * 86_400_000).toISOString() };
  const acme = { companyName: 'Acme', companyKey: 'greenhouse:acme' };
  const globex = { companyName: 'Globex, Inc.', companyKey: 'lever:globex' };
  const HELD = [
    job({ jobId: id('a'), title: 'A', ...acme, ...recent, ...PAY }),
    job({ jobId: id('b'), title: 'B', ...acme, ...recent }),
    job({ jobId: id('c'), title: 'C', ...globex, ...recent, ...PAY }),
    job({ jobId: id('d'), title: 'D', ...globex, ...recent, ...PAY, ...old }),
  ];
  const SHOWN: CompanyShown[] = [
    {
      companyKey: 'greenhouse:acme',
      shown: { [id('a')]: { p: 50, s: 80 }, [id('b')]: { p: 50, s: 90 } },
    },
    {
      companyKey: 'lever:globex',
      shown: { [id('c')]: { p: 50, s: 70 }, [id('d')]: { p: 50, s: 60 } },
    },
  ];
  const setup = (search?: Partial<Search>, held = HELD, perCompany?: number) => {
    const d = deps(
      { getSummaries: vi.fn(async (_u, ids) => held.filter((j) => ids.includes(j.jobId))) },
      SHOWN,
      perCompany,
    );
    d.fitReads.preferences.getSearch.mockResolvedValue(search as Search | undefined);
    return d;
  };
  const matches = async (d: JobsDeps, scope?: string) => {
    const res = await route(
      scope ? event('GET /me/matches', {}, 'user-a', scope) : event('GET /me/matches'),
      d,
    );
    expect(res.statusCode).toBe(200);
    const { jobs, leftOut } = JSON.parse(res.body as string);
    return { titles: jobs.map((j: { title: string }) => j.title).join(''), leftOut };
  };

  it.each<[string, Partial<Search> | undefined, string, object | undefined]>([
    ['nothing saved', undefined, 'BACD', undefined],
    ['none set', { excludeCompanies: [] }, 'BACD', undefined],
    ['a company', { excludeCompanies: ['globex'] }, 'BA', { excludeCompanies: 2 }],
    ['the posting time', { postedWithin: 'month' }, 'BAC', { postedWithin: 1 }],
    ['only stated pay', { payStatedOnly: true }, 'ACD', { payStatedOnly: 1 }],
    [
      'two, a job both leave out in neither count',
      { excludeCompanies: ['Globex'], postedWithin: 'month' },
      'BA',
      { excludeCompanies: 1 },
    ],
  ])('Matches with %s', async (_, search, titles, leftOut) => {
    const d = setup(search);
    expect(await matches(d)).toEqual({ titles, leftOut });
    expect(d.fitReads.preferences.getSearch).toHaveBeenCalledExactlyOnceWith('user-a');
  });

  it('leaves title words, level, places and lowest pay to the next search', async () => {
    const search = {
      excludeKeywords: ['A'],
      seniority: ['intern'],
      locations: [{ country: 'IN' }],
      minSalary: { amount: 900_000, currency: 'USD', period: 'year' },
    } as Partial<Search>;
    expect(await matches(setup(search))).toEqual({ titles: 'BACD', leftOut: undefined });
  });

  it('always lists a job brought, or with a tailored résumé or a letter', async () => {
    const kept: Partial<Job>[] = [
      { origin: 'pasted' },
      { origin: 'agent' },
      { materials: { resumeDocumentId: 'R1' } },
      { materials: { coverLetterDocumentId: 'L1' } },
    ];
    for (const over of kept) {
      const held = HELD.map((j) => (j.title === 'D' ? { ...j, ...over } : j));
      const d = setup({ excludeCompanies: ['Globex'] }, held);
      expect(await matches(d), JSON.stringify(over)).toEqual({
        titles: 'BAD',
        leftOut: { excludeCompanies: 1 },
      });
    }
  });

  it('gives the place to the next job the company has, and counts only jobs that would be listed', async () => {
    // One a company: B is left out, so A has its place; D was past the limit anyway.
    expect(await matches(setup({ payStatedOnly: true }, HELD, 1))).toEqual({
      titles: 'AC',
      leftOut: { payStatedOnly: 1 },
    });
    expect(await matches(setup({ excludeCompanies: ['Globex'] }, HELD, 1))).toEqual({
      titles: 'B',
      leftOut: { excludeCompanies: 1 },
    });
    // Not seen in 30 days, or applied to: not listed here whatever the settings.
    const gone = HELD.map((j) => {
      if (j.title === 'C') return { ...j, status: 'applied' as const };
      return j.title === 'D' ? { ...j, lastSeenAt: '2020-01-01T00:00:00.000Z' } : j;
    });
    expect(await matches(setup({ excludeCompanies: ['Globex'] }, gone))).toEqual({
      titles: 'BA',
      leftOut: undefined,
    });
  });

  it('filters the whole list before its cut', async () => {
    const many = Array.from({ length: MATCHES_MAX + 2 }, (_, i) => {
      const jobId = i.toString(16).padStart(32, '0');
      // The best two are at the company left out.
      return job({ jobId, title: `${i}`, ...(i < 2 ? globex : acme), ...recent });
    });
    const companies = many.map((j, i) => ({
      companyKey: `greenhouse:c${i}`,
      shown: { [j.jobId]: { p: 50, s: 1000 - i } },
    }));
    const d = deps(
      { getSummaries: vi.fn(async (_u, ids) => many.filter((j) => ids.includes(j.jobId))) },
      companies,
    );
    d.fitReads.preferences.getSearch.mockResolvedValue({ excludeCompanies: ['Globex'] } as Search);
    const { jobs, truncated } = JSON.parse(
      (await route(event('GET /me/matches'), d)).body as string,
    );
    expect([jobs.length, truncated, jobs[0].title]).toEqual([MATCHES_MAX, false, '2']);
  });

  it('lists everything when the settings can’t be read', async () => {
    const d = setup();
    d.fitReads.preferences.getSearch.mockRejectedValue(new Error('throttled'));
    expect(await matches(d)).toEqual({ titles: 'BACD', leftOut: undefined });
  });

  it('an assistant’s list_matches has the same jobs, without the count', async () => {
    expect(await matches(setup({ excludeCompanies: ['Globex'] }), 'mcp/jobs')).toEqual({
      titles: 'BA',
      leftOut: undefined,
    });
  });

  it('the latest picks stay whole', async () => {
    const d = setup({ excludeCompanies: ['Globex'] });
    d.dailyPicks.latest.mockResolvedValue({
      day: picksDay(NOW),
      jobs: [{ jobId: id('c') }, { jobId: id('b') }],
      createdAt: NOW.toISOString(),
    });
    const res = await route(
      event(
        'GET /me/matches',
        { queryStringParameters: { picks: 'latest' } },
        'user-a',
        'mcp/jobs',
      ),
      d,
    );
    const { jobs } = JSON.parse(res.body as string);
    expect(jobs.map((j: { title: string }) => j.title)).toEqual(['C', 'B']);
  });

  it('GET /me/companies leaves out the same jobs', async () => {
    const res = await route(event('GET /me/companies'), setup({ postedWithin: 'month' }));
    const { companies } = JSON.parse(res.body as string);
    expect(
      companies.map((c: { jobs: { title: string }[] }) => c.jobs.map((j) => j.title).join('')),
    ).toEqual(['BA', 'C']);
  });
});

describe('GET /me/matches?picks=latest (#551)', () => {
  const [A, B, C] = ['a', 'b', 'c'].map((c) => c.repeat(32)) as [string, string, string];
  const DAY = picksDay(NOW);
  const read = async (picks: DailyPicks | undefined, held: Job[], query = {}) => {
    const getSummaries = vi.fn(async (_u: string, ids: string[]) =>
      held.filter((j) => ids.includes(j.jobId)),
    );
    const d = deps({ getSummaries });
    d.dailyPicks.latest.mockResolvedValue(picks);
    const res = await route(
      event('GET /me/matches', { queryStringParameters: { picks: 'latest', ...query } }),
      d,
    );
    expect(res.statusCode).toBe(200);
    expect(d.dailyPicks.latest).toHaveBeenCalledWith('user-a');
    // Never the whole of Matches read for three jobs.
    expect(d.companies.listShown).not.toHaveBeenCalled();
    return { body: JSON.parse(res.body as string), getSummaries };
  };
  const day = (over: Partial<DailyPicks> = {}): DailyPicks => ({
    day: DAY,
    jobs: [{ jobId: B, role: 'Backend Engineer', pay: 'not_stated' }, { jobId: A }],
    createdAt: NOW.toISOString(),
    ...over,
  });
  /** As the worker saves one: no description. */
  const picked = (jobId: string, over: Partial<Job> = {}): Job => {
    const { description: _none, descriptionHash: _hash, ...rest } = job({ jobId, ...over });
    return { ...rest, pickedOn: DAY } as Job;
  };

  it('gives the newest day’s jobs in the order picked, with why, and no description claimed', async () => {
    const { body } = await read(day(), [
      picked(A),
      picked(B, {
        employerSponsor: {
          source: 'uscis_h1b',
          matchedName: 'ACME INC',
          fiscalYear: 2026,
          approvals: 12,
        } as never,
      }),
    ]);
    expect(body.picks).toEqual({ day: DAY, isToday: true, picked: 2 });
    expect(body.jobs.map((j: { jobId: string }) => j.jobId)).toEqual([B, A]);
    expect(body.jobs[0]).toMatchObject({
      title: 'Backend Engineer',
      companyName: 'Acme',
      pickedOn: DAY,
      hasDescription: false,
      pick: { role: 'Backend Engineer', pay: 'not_stated' },
      sponsorship: { from: 'uscis_h1b', fiscalYear: 2026 },
    });
    expect(body.jobs[1].pick).toEqual({});
    expect(JSON.stringify(body)).not.toContain('"description"');
  });

  it('says when they are from an earlier day, and when the search stopped early', async () => {
    const { body } = await read(day({ day: '2026-01-02', stoppedEarly: true }), [picked(A)]);
    // B is no longer held: left out, and still counted as picked.
    expect(body.picks).toEqual({
      day: '2026-01-02',
      isToday: false,
      picked: 2,
      stoppedEarly: true,
    });
    expect(body.jobs.map((j: { jobId: string }) => j.jobId)).toEqual([A]);
  });

  it('tells a day on which none fitted from never having had picks', async () => {
    const none = await read(day({ jobs: [] }), [picked(C)]);
    expect(none.body).toEqual({ picks: { day: DAY, isToday: true, picked: 0 }, jobs: [] });
    expect(none.getSummaries).not.toHaveBeenCalled();
    expect((await read(undefined, [picked(C)])).body).toEqual({ picks: null, jobs: [] });
  });

  it('keeps one applied to since, with its stage, and applies the sponsor filter', async () => {
    const held = [picked(A, { status: 'applied' }), picked(B)];
    expect((await read(day(), held)).body.jobs[1]).toMatchObject({ jobId: A, status: 'applied' });
    expect((await read(day(), held, { sponsor: 'sponsors' })).body.jobs).toEqual([]);
  });

  it('refuses another value', async () => {
    const res = await route(
      event('GET /me/matches', { queryStringParameters: { picks: 'today' } }),
      deps(),
    );
    expect(res.statusCode).toBe(400);
  });
});
