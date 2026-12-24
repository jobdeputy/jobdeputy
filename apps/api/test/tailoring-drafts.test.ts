import {
  AgentDayLimitError,
  type Document,
  type GeneratedDocument,
  GrantGuardError,
  type Job,
  type JobSummaryItem,
  type Profile,
  TailoringBusyError,
} from '@jobdeputy/db';
import { JOB_KEYWORDS_PROMPT } from '@jobdeputy/shared';
import { describe, expect, it, vi } from 'vitest';
import type { AgentWrite } from '../src/authorize.js';
import { addSkillAnswers } from '../src/skill-answers.js';
import {
  type ResumeDraftDeps,
  type ResumeDraftInput,
  saveResumeDraft,
} from '../src/tailoring-drafts.js';

const COMPANY = 'greenhouse:acme';
const NOW = new Date('2026-12-03T12:00:00.000Z');
const job = (n: number, over: Record<string, unknown> = {}) =>
  ({
    userId: 'u1',
    jobId: String(n).repeat(32),
    title: `Engineer ${n}`,
    companyKey: COMPANY,
    companyName: 'Acme',
    locations: [],
    jobUrl: `https://boards.greenhouse.io/acme/jobs/${n}`,
    status: 'new',
    description: `Posting ${n}`,
    descriptionHash: `h${n}`,
    keywords: {
      descriptionHash: `h${n}`,
      promptVersion: JOB_KEYWORDS_PROMPT,
      terms: [
        { term: 'TypeScript', kind: 'hard_skill', required: true },
        { term: 'Rust', kind: 'hard_skill', required: true },
      ],
    },
    ...over,
  }) as unknown as Job;
const RESUME = {
  contact: { name: 'Sam Example', links: [] },
  summary: 'Backend engineer.',
  skills: [{ group: 'Languages', items: ['TypeScript'] }],
  experience: [
    {
      id: 'e1',
      title: 'Engineer',
      employer: 'Initech',
      start: '2020',
      bullets: ['Built APIs in TypeScript for 3 teams.'],
    },
  ],
  education: [],
  certifications: [],
  projects: [],
};
const SAVED_AT = '2026-12-01T00:00:00.000Z';
const resume = (over: Record<string, unknown> = {}) =>
  ({
    userId: 'u1',
    documentId: 'D1',
    title: 'Sam CV',
    isDefault: true,
    status: 'ready',
    eTag: '"e"',
    parsed: { noText: false },
    structured: {
      s3Key: 'derived/users/u1/documents/D1/structured-e.json',
      eTag: '"e"',
      createdAt: SAVED_AT,
    },
    ...over,
  }) as unknown as Document;
const AGENT: AgentWrite = {
  grantId: 'G1',
  platform: 'claude',
  guard: { ConditionCheck: { TableName: 'grants', Key: {}, ConditionExpression: 'x' } },
};
/** A draft from the résumé's own words: a new summary, the bullet as it was. */
const DRAFT: ResumeDraftInput = {
  companyKey: COMPANY,
  savedAt: SAVED_AT,
  summary: 'Backend engineer who built APIs in TypeScript.',
  skills: [{ group: 'Languages', items: ['TypeScript', 'Go'] }],
  experience: [{ id: 'e1', bullets: ['Built APIs in TypeScript for 3 teams.'] }],
  projects: [],
};

const U2_KEY = 'derived/users/u2/documents/D2/structured-e.json';
const u2Resume = () =>
  resume({
    userId: 'u2',
    documentId: 'D2',
    structured: { s3Key: U2_KEY, eTag: '"e"', createdAt: SAVED_AT },
  });

/**
 * In-memory reads keyed by user: `u1` has the résumé, two shown jobs and the skill Go; `u2` a
 * résumé of its own and a job at another company, no skills.
 */
function deps(over: Partial<ResumeDraftDeps> = {}) {
  const jobs: Record<string, Job[]> = {
    u1: [job(1), job(2)],
    u2: [job(9, { userId: 'u2', companyKey: 'lever:other' })],
  };
  const shown: Record<string, Record<string, Record<string, { p: number }>>> = {
    u1: { [COMPANY]: { [job(1).jobId]: { p: 90 }, [job(2).jobId]: { p: 80 } } },
    u2: { 'lever:other': { [job(9).jobId]: { p: 90 } } },
  };
  const d: ResumeDraftDeps = {
    documents: {
      list: vi.fn(async (u: string) => (u === 'u1' ? [resume()] : u === 'u2' ? [u2Resume()] : [])),
    },
    readJson: vi.fn(async (): Promise<unknown> => RESUME),
    shown: {
      get: vi.fn(async (u: string, key: string) => ({
        version: 1,
        shown: shown[u]?.[key] ?? {},
      })),
    } as unknown as ResumeDraftDeps['shown'],
    companyJobsLimit: vi.fn(async () => 3),
    unlisted: vi.fn(async () => () => []),
    jobs: {
      getSummaries: vi.fn(
        async (u: string, ids: string[]) =>
          (jobs[u] ?? []).filter((j) => ids.includes(j.jobId)) as unknown as JobSummaryItem[],
      ),
      get: vi.fn(async (u: string, id: string) => (jobs[u] ?? []).find((j) => j.jobId === id)),
    },
    profiles: {
      get: vi.fn(async (u: string) =>
        u === 'u1' ? ({ skills: ['Go'] } as unknown as Profile) : undefined,
      ),
    },
    skillAnswers: { get: vi.fn(async () => undefined) },
    runs: {
      request: vi.fn(
        async (doc, _audit, _limits, start) =>
          ({
            ...doc,
            type: 'document',
            origin: 'generated',
            status: 'queued',
            tailoring: { calls: 0, attempts: 0, ...start },
            createdAt: NOW.toISOString(),
            updatedAt: NOW.toISOString(),
            schemaVersion: 1,
          }) as GeneratedDocument,
      ),
    },
    perDay: vi.fn(() => 30),
    isBeingDeleted: vi.fn(async () => false),
    audit: vi.fn((name, entity, summary, detail) => ({
      table: 'audit',
      entry: { auditId: 'A1', name, entity, actor: 'user' as const, summary, detail },
    })),
    newId: () => 'NEWDOC',
    now: () => NOW,
    site: 'https://app.example',
    ...over,
  };
  return d;
}

const body = (res: { body: string }) => JSON.parse(res.body);

describe('saveResumeDraft (#273, save_drafts)', () => {
  it('checks the draft, then asks for a version as an edit does, by the grant', async () => {
    const d = deps();
    const res = await saveResumeDraft('u1', DRAFT, d, 'req-1', AGENT);
    expect(res.statusCode).toBe(202);
    expect(body(res)).toMatchObject({
      documentId: 'NEWDOC',
      status: 'queued',
      companyKey: COMPANY,
      companyName: 'Acme',
    });
    expect(body(res).next).toContain('get_tailoring');
    expect(body(res).next).toContain('https://app.example/matches');
    // Saved for the person to review: JobDeputy doesn't use it for applying.
    expect(body(res).next).toContain('review');
    expect(body(res).next).toContain('download it from the link');
    const [doc, audit, limits, start, grant] = vi.mocked(d.runs.request).mock.calls[0] ?? [];
    expect(doc).toEqual({
      userId: 'u1',
      documentId: 'NEWDOC',
      kind: 'resume',
      title: 'Résumé for Acme (drafted by Claude)',
      companyKey: COMPANY,
      companyName: 'Acme',
      jobIds: [job(1).jobId, job(2).jobId],
      baseDocumentId: 'D1',
    });
    // Never a model or a free run: the MCP server's role can't even set them.
    expect(doc).not.toHaveProperty('aiSource');
    expect(doc).not.toHaveProperty('platformRun');
    expect(audit?.entry).toMatchObject({
      name: 'tailoring.agent_draft',
      summary: 'Résumé for Acme drafted by Claude',
      detail: { client: 'mcp', platform: 'claude', grantId: 'G1', companyKey: COMPANY },
    });
    // Neither a free run nor one of the person's monthly edits: the grant's day count bounds it.
    expect(limits).toEqual({ perMonth: 0, staleMs: expect.any(Number) });
    expect(start).toEqual({
      agent: { grantId: 'G1', platform: 'claude' },
      // The base with the draft's parts in place: contact, dates and employers the base's.
      draftResume: { ...RESUME, summary: DRAFT.summary, skills: DRAFT.skills },
      baseETag: '"e"',
      baseAt: SAVED_AT,
    });
    expect(grant).toEqual({ perDay: 30, guard: AGENT.guard });
    expect(d.perDay).toHaveBeenCalledWith('claude');
  });

  it('refuses a skill the person only said they will learn, wherever it is claimed (#614)', async () => {
    const d = deps();
    const save = vi.fn(async (_userId: string, entries: unknown) => ({ version: 1, entries }));
    // The same profile the checks read: recording the answer must leave its skills as they were.
    const recorded = await addSkillAnswers(
      'u1',
      { answers: [{ skill: 'Rust', answer: 'learning' }] },
      {
        skillAnswers: { get: async () => undefined, save: save as never },
        profiles: d.profiles,
        audit: (() => ({})) as never,
        now: () => NOW,
        isBeingDeleted: async () => false,
      },
      'req-1',
      AGENT,
    );
    expect(body(recorded).recorded).toEqual([{ skill: 'Rust', answer: 'learning' }]);
    for (const claim of [
      { skills: [{ group: 'Languages', items: ['TypeScript', 'Rust'] }] },
      { skills: [{ group: 'Currently learning', items: ['Rust'] }] },
      { summary: 'Backend engineer who built APIs in TypeScript, learning Rust.' },
    ]) {
      const res = await saveResumeDraft('u1', { ...DRAFT, ...claim }, d, 'req-1', AGENT);
      expect(res.statusCode).toBe(422);
      expect(body(res).issues.join()).toMatch(/"Rust" is not shown to be true/);
    }
    expect(d.runs.request).not.toHaveBeenCalled();
  });

  describe('the "Currently learning" line (#635)', () => {
    const answered = (...entries: { skill: string; answer: 'learning' | 'not_for_me' }[]) => ({
      get: vi.fn(async () => ({ version: 1, entries }) as never),
    });
    const issuesOf = async (
      learning: string[],
      skillAnswers: ResumeDraftDeps['skillAnswers'],
      scopes?: ReadonlySet<string>,
    ) => {
      const d = deps({ skillAnswers });
      // Without the profile, "Go" (a confirmed skill) can't be shown either: left out of the draft.
      const skills = [{ group: 'Languages', items: ['TypeScript'] }];
      const res = await saveResumeDraft(
        'u1',
        { ...DRAFT, skills, learning },
        d,
        'r',
        AGENT,
        scopes,
      );
      expect(res.statusCode).toBe(422);
      expect(d.runs.request).not.toHaveBeenCalled();
      return body(res).issues as string[];
    };

    it('keeps the skills apart, once each, as the person’s list writes them', async () => {
      const d = deps({
        skillAnswers: answered(
          { skill: 'Rust', answer: 'learning' },
          { skill: 'Kubernetes', answer: 'learning' },
        ),
      });
      const input = { ...DRAFT, learning: ['rust', 'K8s', 'Rust'] };
      expect((await saveResumeDraft('u1', input, d, 'r', AGENT)).statusCode).toBe(202);
      const draft = vi.mocked(d.runs.request).mock.calls[0]?.[3]?.draftResume;
      expect(draft).toMatchObject({ learning: ['Rust', 'Kubernetes'], skills: DRAFT.skills });
    });

    it('is not there when none was sent, and the answers are not read', async () => {
      const d = deps();
      await saveResumeDraft('u1', DRAFT, d, 'r', AGENT);
      expect(vi.mocked(d.runs.request).mock.calls[0]?.[3]?.draftResume).not.toHaveProperty(
        'learning',
      );
      expect(d.skillAnswers.get).not.toHaveBeenCalled();
    });

    it('refuses a skill they never said they will learn, or said is not for them', async () => {
      const issues = await issuesOf(
        ['Rust', 'Scala'],
        answered({ skill: 'Rust', answer: 'not_for_me' }),
      );
      expect(issues).toEqual([
        '"Rust" is not one of the skills the person said they will learn',
        '"Scala" is not one of the skills the person said they will learn',
      ]);
    });

    it('refuses a skill they have since confirmed', async () => {
      const issues = await issuesOf(['Go'], answered({ skill: 'Go', answer: 'learning' }));
      expect(issues).toEqual([expect.stringContaining('the person has "Go" now')]);
    });

    it('refuses any without the permission to read the profile, telling nothing of the list', async () => {
      const skillAnswers = answered({ skill: 'Rust', answer: 'learning' });
      const issues = await issuesOf(['Rust'], skillAnswers, new Set(['drafts:write']));
      expect(issues).toEqual(['"Rust" is not one of the skills the person said they will learn']);
      expect(skillAnswers.get).not.toHaveBeenCalled();
    });
  });

  it('refuses a draft with issues, listing each, and writes nothing', async () => {
    const d = deps();
    const res = await saveResumeDraft(
      'u1',
      {
        ...DRAFT,
        summary: 'Backend engineer with 12 years of Rust. See example.com.',
        skills: [{ group: 'Languages', items: ['TypeScript', 'Haskell'] }],
        experience: [{ id: 'e9', bullets: ['Made things.'] }],
      },
      d,
      'req-1',
      AGENT,
    );
    expect(res.statusCode).toBe(422);
    const problem = body(res);
    expect(problem.code).toBe('draft_issues');
    expect(problem.issues).toEqual(
      expect.arrayContaining([
        'experience id e9 is not in the résumé',
        'the number 12 is not in the résumé',
        'remove "example.com": no links or contact details',
        'the skill "Haskell" is not shown to be true',
        // A job's cached keyword the résumé doesn't show.
        '"Rust" is not shown to be true: remove it',
      ]),
    );
    expect(problem.detail).toContain('the number 12 is not in the résumé');
    expect(d.runs.request).not.toHaveBeenCalled();
  });

  it("#611: checks against the word list's skills when no AI run has read the jobs", async () => {
    const listed = (n: number) =>
      job(n, { keywords: undefined, description: 'Systems in Rust, with Kafka on AWS.' });
    const d = deps();
    vi.mocked(d.jobs.get).mockImplementation(async (_u, id) =>
      id === job(1).jobId ? listed(1) : id === job(2).jobId ? listed(2) : undefined,
    );
    const res = await saveResumeDraft(
      'u1',
      { ...DRAFT, summary: 'Backend engineer who built APIs in TypeScript and Rust.' },
      d,
      'req-1',
      AGENT,
    );
    expect(res.statusCode).toBe(422);
    // As the packet gave it: a listed skill the résumé doesn't show is refused as an AI one is.
    expect(body(res).issues).toContain('"Rust" is not shown to be true: remove it');
    expect(d.runs.request).not.toHaveBeenCalled();
  });

  it('allows digits inside a name, as the checks do (the base writes no 2 or 8)', async () => {
    const d = deps();
    const res = await saveResumeDraft(
      'u1',
      { ...DRAFT, summary: 'Backend engineer who built APIs in TypeScript on EC2 and K8s.' },
      d,
      'req-1',
      AGENT,
    );
    expect(res.statusCode).toBe(202);
    // A number that starts a word is one.
    const twice = await saveResumeDraft(
      'u1',
      { ...DRAFT, summary: 'Backend engineer who made APIs 2x faster.' },
      deps(),
      'req-1',
      AGENT,
    );
    expect(JSON.parse(twice.body).issues).toEqual(['the number 2 is not in the résumé']);
  });

  it('refuses a draft from a structured copy that changed since the packet', async () => {
    const d = deps();
    const res = await saveResumeDraft(
      'u1',
      { ...DRAFT, savedAt: '2026-11-01T00:00:00.000Z' },
      d,
      'req-1',
      AGENT,
    );
    expect(res.statusCode).toBe(409);
    expect(body(res).code).toBe('structured_changed');
    expect(d.runs.request).not.toHaveBeenCalled();
    // A new upload (its copy is of the old file): not structured, nothing written.
    const reuploaded = deps({
      documents: { list: vi.fn(async () => [resume({ eTag: '"new"' })]) },
    });
    const again = await saveResumeDraft('u1', DRAFT, reuploaded, 'req-1', AGENT);
    expect(body(again).code).toBe('not_structured');
    expect(reuploaded.runs.request).not.toHaveBeenCalled();
  });

  it('refuses while the account is being deleted, reading nothing', async () => {
    const d = deps({ isBeingDeleted: vi.fn(async () => true) });
    const res = await saveResumeDraft('u1', DRAFT, d, 'req-1', AGENT);
    expect(res.statusCode).toBe(410);
    expect(d.documents.list).not.toHaveBeenCalled();
    expect(d.runs.request).not.toHaveBeenCalled();
  });

  it('passes the day’s limit and a changed grant on (the MCP server answers them)', async () => {
    for (const error of [
      new AgentDayLimitError('drafts_per_day', '2026-12-04T00:00:00.000Z'),
      new GrantGuardError('changed'),
    ]) {
      const d = deps();
      vi.mocked(d.runs.request).mockRejectedValueOnce(error);
      await expect(saveResumeDraft('u1', DRAFT, d, 'req-1', AGENT)).rejects.toBe(error);
    }
  });

  it('answers a run in progress as the edit path does', async () => {
    const busy = deps();
    vi.mocked(busy.runs.request).mockRejectedValueOnce(new TailoringBusyError('X'));
    expect(body(await saveResumeDraft('u1', DRAFT, busy, 'req-1', AGENT)).code).toBe(
      'tailoring_busy',
    );
  });

  it('works only on the caller’s own résumé and company', async () => {
    const d = deps();
    // u1 naming u2's company: none of u1's jobs, so nothing to tailor for.
    const other = await saveResumeDraft(
      'u1',
      { ...DRAFT, companyKey: 'lever:other' },
      d,
      'req-1',
      AGENT,
    );
    expect(other.statusCode).toBe(404);
    // u2 sending a draft for u1's company: none of u2's jobs.
    const u2 = deps();
    expect((await saveResumeDraft('u2', DRAFT, u2, 'req-1', AGENT)).statusCode).toBe(404);
    // u2's own company: every read is u2's (its résumé's copy, its job, its profile), so u1's
    // confirmed Go is no evidence for u2's draft.
    const res = await saveResumeDraft(
      'u2',
      { ...DRAFT, companyKey: 'lever:other' },
      u2,
      'req-1',
      AGENT,
    );
    expect(body(res).issues).toEqual(['the skill "Go" is not shown to be true']);
    for (const fn of [
      u2.documents.list,
      u2.shown.get,
      u2.companyJobsLimit,
      u2.isBeingDeleted,
      u2.jobs.get,
      u2.profiles.get,
    ]) {
      expect(vi.mocked(fn).mock.calls.length).toBeGreaterThan(0);
      for (const call of vi.mocked(fn).mock.calls) expect(call[0]).toBe('u2');
    }
    expect(vi.mocked(u2.jobs.get).mock.calls).toEqual([['u2', job(9).jobId]]);
    expect(vi.mocked(u2.readJson).mock.calls).toEqual([[U2_KEY]]);
    expect(u2.runs.request).not.toHaveBeenCalled();
    expect(d.runs.request).not.toHaveBeenCalled();
  });

  it('uses the confirmed skills only where the grant may read the profile', async () => {
    // Without profile:read: the résumé alone, the profile never read, so Go is not shown.
    const without = deps();
    const res = await saveResumeDraft(
      'u1',
      DRAFT,
      without,
      'req-1',
      AGENT,
      new Set(['documents:read', 'drafts:write']),
    );
    expect(body(res).issues).toEqual(['the skill "Go" is not shown to be true']);
    expect(without.profiles.get).not.toHaveBeenCalled();
    expect(without.runs.request).not.toHaveBeenCalled();
    // With it: the confirmed Go counts.
    const withSkills = deps();
    const ok = await saveResumeDraft(
      'u1',
      DRAFT,
      withSkills,
      'req-1',
      AGENT,
      new Set(['documents:read', 'drafts:write', 'profile:read']),
    );
    expect(ok.statusCode).toBe(202);
    expect(withSkills.profiles.get).toHaveBeenCalledWith('u1');
  });

  it('cleans formatting as our runs do, and refuses a summary left empty', async () => {
    const d = deps();
    const res = await saveResumeDraft('u1', { ...DRAFT, summary: '**' }, d, 'req-1', AGENT);
    expect(res.statusCode).toBe(422);
    expect(body(res).issues).toEqual(['the summary is empty once formatting is removed']);
    const bold = deps();
    await saveResumeDraft(
      'u1',
      { ...DRAFT, summary: '**Backend** engineer who built APIs.' },
      bold,
      'req-1',
      AGENT,
    );
    const start = vi.mocked(bold.runs.request).mock.calls[0]?.[3];
    expect(start?.draftResume?.summary).toBe('Backend engineer who built APIs.');
  });
});
