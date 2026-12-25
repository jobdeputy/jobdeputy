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
import {
  type LetterDraftDeps,
  type LetterDraftInput,
  saveLetterDraft,
} from '../src/letter-drafts.js';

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
const P1 =
  'At Initech I built APIs in TypeScript for teams that relied on them every day, and I would like to bring the same care to the work at Acme. I enjoy careful design, clear code and steady delivery, and I learn quickly from the people around me while keeping the whole team informed.';
/** A letter from the résumé's own words (and the job's), about 210 words: it passes. */
const PARAGRAPHS = [P1, P1, P1, P1];
const LETTER: LetterDraftInput = {
  jobId: job(1).jobId,
  savedAt: SAVED_AT,
  paragraphs: PARAGRAPHS,
};
/** The person's tailored résumé for Acme, made from today's default. */
const VERSION = {
  userId: 'u1',
  documentId: 'V1',
  kind: 'resume',
  status: 'ready',
  companyKey: COMPANY,
  baseDocumentId: 'D1',
  jobIds: [job(1).jobId],
  tailoring: { calls: 1, attempts: 1, baseETag: '"e"' },
  createdAt: '2026-12-02T00:00:00.000Z',
} as unknown as GeneratedDocument;

/**
 * In-memory reads keyed by user: `u1` has the résumé, two shown jobs (and one closed, one
 * hidden, one with no company name), the tailored version V1 and the skill Go; `u2` a résumé of
 * its own and a job at another company, no skills.
 */
function deps(over: Partial<LetterDraftDeps> = {}) {
  const jobs: Record<string, Job[]> = {
    u1: [
      job(1),
      job(2),
      job(3, { closedAt: '2026-12-01T00:00:00.000Z' }),
      job(4, { filter: { state: 'not_relevant' } }),
      job(5, { companyName: undefined }),
      job(6, { title: '  ' }),
    ],
    u2: [job(9, { userId: 'u2', companyKey: 'lever:other', companyName: 'Other' })],
  };
  const versions: Record<string, GeneratedDocument[]> = { u1: [VERSION] };
  const d: LetterDraftDeps = {
    documents: {
      list: vi.fn(async (u: string) =>
        u === 'u1' ? [resume()] : u === 'u2' ? [resume({ userId: 'u2', documentId: 'D2' })] : [],
      ),
    },
    readJson: vi.fn(async (): Promise<unknown> => RESUME),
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
    runs: {
      get: vi.fn(async (u: string, id: string) =>
        (versions[u] ?? []).find((v) => v.documentId === id),
      ),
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

describe('saveLetterDraft (#273, save_letter_draft)', () => {
  it('checks the letter, then asks for a letter as the letter path does, by the grant', async () => {
    const d = deps();
    const res = await saveLetterDraft('u1', LETTER, d, 'req-1', AGENT);
    expect(res.statusCode).toBe(202);
    expect(body(res)).toMatchObject({
      documentId: 'NEWDOC',
      status: 'queued',
      jobId: job(1).jobId,
      companyName: 'Acme',
    });
    expect(body(res).next).toContain('get_cover_letter');
    expect(body(res).next).toContain('https://app.example/matches');
    expect(body(res).next).toContain('automatic checks');
    expect(body(res).next).toContain('review');
    const [doc, audit, limits, start, grant] = vi.mocked(d.runs.request).mock.calls[0] ?? [];
    expect(doc).toEqual({
      userId: 'u1',
      documentId: 'NEWDOC',
      kind: 'cover_letter',
      title: 'Cover letter for Engineer 1 at Acme (drafted by Claude)',
      companyKey: COMPANY,
      companyName: 'Acme',
      jobIds: [job(1).jobId],
      baseDocumentId: 'D1',
    });
    // Never a model or a free run: the MCP server's role can't even set them.
    expect(doc).not.toHaveProperty('aiSource');
    expect(doc).not.toHaveProperty('platformRun');
    expect(audit?.entry).toMatchObject({
      name: 'cover_letter.agent_draft',
      summary: 'Cover letter for Engineer 1 at Acme drafted by Claude',
      detail: { client: 'mcp', platform: 'claude', grantId: 'G1', jobId: job(1).jobId },
    });
    // Never a free run: the grant's day count bounds it.
    expect(limits).toEqual({ perMonth: 0, staleMs: expect.any(Number) });
    // The letter as our letters are kept: the résumé's header, the job's names, the body.
    expect(start).toEqual({
      agent: { grantId: 'G1', platform: 'claude' },
      draftLetter: {
        contact: RESUME.contact,
        company: 'Acme',
        jobTitle: 'Engineer 1',
        paragraphs: PARAGRAPHS,
        from: 'base',
      },
      // #287: the base it was checked against (using it after a change is refused).
      baseETag: '"e"',
      baseAt: SAVED_AT,
    });
    expect(grant).toEqual({ perDay: 30, guard: AGENT.guard });
    expect(d.perDay).toHaveBeenCalledWith('claude');
  });

  it('refuses a letter with issues, listing each, and writes nothing', async () => {
    const d = deps();
    const res = await saveLetterDraft(
      'u1',
      {
        ...LETTER,
        paragraphs: [
          'I have 12 years of Rust at Globex. See example.com.',
          'I am an expert engineer.',
        ],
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
        'the number 12 is not in the résumé',
        'remove "example.com": no links or contact details',
        // The job's cached keyword the résumé doesn't show.
        '"Rust" is not shown to be true: remove every mention of it, even as something to learn',
        '"Globex" is not in the résumé or the job: remove it',
        'remove "expert": the résumé does not say so',
        'name the company, Acme, at least once',
        expect.stringMatching(/^the letter has \d+ words/),
      ]),
    );
    expect(problem.detail).toContain('the number 12 is not in the résumé');
    expect(d.runs.request).not.toHaveBeenCalled();
  });

  it("#611: checks against the word list's skills when no AI run has read the job", async () => {
    const d = deps();
    const listed = job(1, {
      keywords: undefined,
      description: 'Systems in Rust, with Kafka on AWS.',
    });
    vi.mocked(d.jobs.get).mockImplementation(async (u, id) =>
      u === 'u1' && id === listed.jobId ? listed : undefined,
    );
    const res = await saveLetterDraft(
      'u1',
      {
        ...LETTER,
        paragraphs: [...PARAGRAPHS.slice(0, -1), `${PARAGRAPHS.at(-1)} I also know Rust.`],
      },
      d,
      'req-1',
      AGENT,
    );
    expect(res.statusCode).toBe(422);
    // A keyword the résumé doesn't show, as the packet gave it: not only a name from nowhere.
    expect(body(res).issues).toContain(
      '"Rust" is not shown to be true: remove every mention of it, even as something to learn',
    );
    expect(d.runs.request).not.toHaveBeenCalled();
  });

  it('removes a greeting, sign-off and formatting as our letters do, and refuses one left empty', async () => {
    const d = deps();
    const res = await saveLetterDraft(
      'u1',
      {
        ...LETTER,
        paragraphs: [
          `Dear Hiring Manager,\n**${P1}**`,
          P1,
          P1,
          `${P1}\n\nBest regards,\nSam Example`,
        ],
      },
      d,
      'req-1',
      AGENT,
    );
    expect(res.statusCode).toBe(202);
    const start = vi.mocked(d.runs.request).mock.calls[0]?.[3];
    expect(start?.draftLetter?.paragraphs).toEqual(PARAGRAPHS);
    const empty = deps();
    const none = await saveLetterDraft(
      'u1',
      { ...LETTER, paragraphs: ['**', 'Sincerely, Sam Example'] },
      empty,
      'req-1',
      AGENT,
    );
    expect(none.statusCode).toBe(422);
    expect(body(none).issues).toEqual([
      'the letter is empty once formatting, the greeting and the sign-off are removed',
    ]);
    expect(empty.runs.request).not.toHaveBeenCalled();
  });

  it('refuses a letter from a structured copy that changed since the packet', async () => {
    const d = deps();
    const res = await saveLetterDraft(
      'u1',
      { ...LETTER, savedAt: '2026-11-01T00:00:00.000Z' },
      d,
      'req-1',
      AGENT,
    );
    expect(res.statusCode).toBe(409);
    expect(body(res).code).toBe('structured_changed');
    // A new upload (its copy is of the old file): not structured, nothing written.
    const reuploaded = deps({
      documents: { list: vi.fn(async () => [resume({ eTag: '"new"' })]) },
    });
    expect(body(await saveLetterDraft('u1', LETTER, reuploaded, 'req-1', AGENT)).code).toBe(
      'not_structured',
    );
    // No usable résumé at all.
    const none = deps({ documents: { list: vi.fn(async () => []) } });
    expect(body(await saveLetterDraft('u1', LETTER, none, 'req-1', AGENT)).code).toBe('no_resume');
    expect(d.runs.request).not.toHaveBeenCalled();
    expect(reuploaded.runs.request).not.toHaveBeenCalled();
  });

  it('refuses a résumé without its file’s ETag, as save_drafts does (#287: never usable)', async () => {
    const noTag = deps({
      documents: { list: vi.fn(async () => [resume({ eTag: undefined })]) },
    });
    const res = await saveLetterDraft('u1', LETTER, noTag, 'req-1', AGENT);
    expect([res.statusCode, body(res).code]).toEqual([409, 'not_structured']);
    expect(noTag.runs.request).not.toHaveBeenCalled();
  });

  it('checks and saves a letter by the board’s checked name when the job has none (#1175)', async () => {
    const nameless = job(1, { companyKey: 'ashby:openai', companyName: undefined });
    const d = deps({
      jobs: {
        getSummaries: vi.fn(async () => [nameless as unknown as JobSummaryItem]),
        get: vi.fn(async () => nameless),
      },
    });
    const paragraphs = PARAGRAPHS.map((text) => text.replaceAll('Acme', 'OpenAI'));
    const res = await saveLetterDraft('u1', { ...LETTER, paragraphs }, d, 'req-1', AGENT);
    expect([res.statusCode, body(res).companyName]).toEqual([202, 'OpenAI']);
    // The letter must name it: one naming another company is refused.
    const wrong = await saveLetterDraft('u1', LETTER, d, 'req-1', AGENT);
    expect(wrong.statusCode).toBe(422);
    expect(body(wrong).code).not.toBe('no_company');
  });

  it('writes only for a job the person can see, as POST /me/cover-letters does', async () => {
    const cases: [number, number, string | undefined][] = [
      [3, 422, 'no_jobs'],
      [4, 422, 'no_jobs'],
      [5, 422, 'no_company'],
      [6, 422, 'no_jobs'],
      // u2's job: not u1's.
      [9, 404, undefined],
    ];
    for (const [n, status, code] of cases) {
      const d = deps();
      const res = await saveLetterDraft(
        'u1',
        { ...LETTER, jobId: job(n).jobId },
        d,
        'req-1',
        AGENT,
      );
      expect(res.statusCode, String(n)).toBe(status);
      expect(body(res).code).toBe(code);
      expect(d.runs.request).not.toHaveBeenCalled();
    }
    // A job with no title is answered as POST /me/cover-letters answers it.
    const untitled = await saveLetterDraft(
      'u1',
      { ...LETTER, jobId: job(6).jobId },
      deps(),
      'req-1',
      AGENT,
    );
    expect(body(untitled)).toMatchObject({
      title: 'No job title',
      detail: 'This job has no title, so a letter could not be written for it.',
    });
  });

  it('names the tailored résumé it was written from, only the person’s own for this company', async () => {
    const d = deps();
    const res = await saveLetterDraft(
      'u1',
      { ...LETTER, resumeDocumentId: 'V1' },
      d,
      'req-1',
      AGENT,
    );
    expect(res.statusCode).toBe(202);
    const [doc, , , start] = vi.mocked(d.runs.request).mock.calls[0] ?? [];
    expect(doc?.resumeDocumentId).toBe('V1');
    expect(start?.draftLetter?.from).toBe('tailored');
    // Unknown, another company's, not ready, from an older file, not a résumé, or an
    // assistant's draft: refused.
    const others: [string, GeneratedDocument | undefined][] = [
      ['unknown', undefined],
      ['company', { ...VERSION, companyKey: 'lever:other' }],
      ['queued', { ...VERSION, status: 'queued' }],
      ['old file', { ...VERSION, tailoring: { calls: 1, attempts: 1, baseETag: '"old"' } }],
      ['letter', { ...VERSION, kind: 'cover_letter' }],
      // An assistant's draft: the person's to review, not a résumé they asked for.
      [
        'draft',
        {
          ...VERSION,
          tailoring: { ...VERSION.tailoring, agent: { grantId: 'G1', platform: 'claude' } },
        },
      ],
    ];
    for (const [why, version] of others) {
      const refused = deps();
      vi.mocked(refused.runs.get).mockResolvedValueOnce(version);
      const r = await saveLetterDraft(
        'u1',
        { ...LETTER, resumeDocumentId: 'V1' },
        refused,
        'req-1',
        AGENT,
      );
      expect(r.statusCode, why).toBe(422);
      expect(body(r).code).toBe('invalid_resume');
      expect(refused.runs.request).not.toHaveBeenCalled();
    }
    // Another person's version is never read: every read is the caller's.
    const u2 = deps();
    await saveLetterDraft(
      'u2',
      { ...LETTER, jobId: job(9).jobId, resumeDocumentId: 'V1' },
      u2,
      'req-1',
      AGENT,
    );
    expect(vi.mocked(u2.runs.get).mock.calls).toEqual([['u2', 'V1']]);
    expect(u2.runs.request).not.toHaveBeenCalled();
  });

  it('refuses while the account is being deleted, reading nothing', async () => {
    const d = deps({ isBeingDeleted: vi.fn(async () => true) });
    const res = await saveLetterDraft('u1', LETTER, d, 'req-1', AGENT);
    expect(res.statusCode).toBe(410);
    expect(d.documents.list).not.toHaveBeenCalled();
    expect(d.jobs.getSummaries).not.toHaveBeenCalled();
    expect(d.runs.request).not.toHaveBeenCalled();
  });

  it('passes the day’s limit and a changed grant on (the MCP server answers them)', async () => {
    for (const error of [
      new AgentDayLimitError('drafts_per_day', '2026-12-04T00:00:00.000Z'),
      new GrantGuardError('changed'),
    ]) {
      const d = deps();
      vi.mocked(d.runs.request).mockRejectedValueOnce(error);
      await expect(saveLetterDraft('u1', LETTER, d, 'req-1', AGENT)).rejects.toBe(error);
    }
  });

  it('answers a letter in progress for the job as the letter path does', async () => {
    const busy = deps();
    vi.mocked(busy.runs.request).mockRejectedValueOnce(new TailoringBusyError('X'));
    expect(body(await saveLetterDraft('u1', LETTER, busy, 'req-1', AGENT)).code).toBe(
      'cover_letter_busy',
    );
  });

  it('works only on the caller’s own reads', async () => {
    const u2 = deps();
    const res = await saveLetterDraft(
      'u2',
      {
        ...LETTER,
        jobId: job(9).jobId,
        paragraphs: PARAGRAPHS.map((p) => p.replace('Acme', 'Other')),
      },
      u2,
      'req-1',
      AGENT,
    );
    expect(res.statusCode).toBe(202);
    for (const fn of [
      u2.documents.list,
      u2.isBeingDeleted,
      u2.jobs.getSummaries,
      u2.jobs.get,
      u2.profiles.get,
    ]) {
      expect(vi.mocked(fn).mock.calls.length).toBeGreaterThan(0);
      for (const call of vi.mocked(fn).mock.calls) expect(call[0]).toBe('u2');
    }
  });

  it('uses the confirmed skills only where the grant may read the profile', async () => {
    const withGo = {
      ...LETTER,
      paragraphs: [...PARAGRAPHS.slice(0, 3), `${P1} I also write Go.`],
    };
    // Without profile:read: the résumé alone, the profile never read, so Go is not shown.
    const without = deps();
    const res = await saveLetterDraft(
      'u1',
      withGo,
      without,
      'req-1',
      AGENT,
      new Set(['documents:read', 'drafts:write']),
    );
    expect(body(res).issues).toEqual(['"Go" is not in the résumé or the job: remove it']);
    expect(without.profiles.get).not.toHaveBeenCalled();
    // With it: the confirmed Go counts.
    const withSkills = deps();
    const ok = await saveLetterDraft(
      'u1',
      withGo,
      withSkills,
      'req-1',
      AGENT,
      new Set(['documents:read', 'drafts:write', 'profile:read']),
    );
    expect(ok.statusCode).toBe(202);
    expect(withSkills.profiles.get).toHaveBeenCalledWith('u1');
  });
});
