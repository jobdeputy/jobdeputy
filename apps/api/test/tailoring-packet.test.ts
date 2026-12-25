import type { Document, Job, JobSummaryItem, Profile } from '@jobdeputy/db';
import { COVER_LETTER_ERRORS, JOB_KEYWORDS_PROMPT, KEYWORD_REPEAT_CAP } from '@jobdeputy/shared';
import { PUFFERY } from '@jobdeputy/shared/letter-checks';
import { describe, expect, it, vi } from 'vitest';
import {
  TAILORING_GUIDELINES,
  type TailoringPacketDeps,
  tailoringPacket,
} from '../src/tailoring-packet.js';

const COMPANY = 'greenhouse:acme';
const job = (n: number, over: Record<string, unknown> = {}) =>
  ({
    userId: 'u1',
    jobId: String(n).repeat(32),
    title: `Engineer ${n}`,
    companyKey: COMPANY,
    companyName: 'Acme',
    locations: [{ city: 'Austin', country: 'US' }],
    jobUrl: `https://boards.greenhouse.io/acme/jobs/${n}`,
    status: 'new',
    description: `Posting ${n}: TypeScript and AWS.`,
    descriptionHash: `h${n}`,
    keywords: {
      descriptionHash: `h${n}`,
      promptVersion: JOB_KEYWORDS_PROMPT,
      terms: [{ term: 'TypeScript', kind: 'hard_skill', required: true }],
    },
    ...over,
  }) as Job;
const RESUME = {
  contact: { name: 'Sam Example', links: [] },
  summary: 'Backend engineer.',
  skills: [{ group: 'Languages', items: ['TypeScript'] }],
  experience: [
    {
      id: 'e1',
      title: 'Engineer',
      employer: 'Initech',
      bullets: ['Built APIs in TypeScript.'],
    },
  ],
  education: [],
  certifications: [],
  projects: [],
};
const STRUCTURED = {
  s3Key: 'derived/users/u1/documents/D1/structured-e.json',
  eTag: '"e"',
  promptVersion: 'structure-resume@v1',
  coverage: 0.9,
  rejections: 0,
  createdAt: '2026-12-01T00:00:00.000Z',
};
const resume = (over: Record<string, unknown> = {}) =>
  ({
    userId: 'u1',
    documentId: 'D1',
    title: 'Sam CV',
    isDefault: true,
    status: 'ready',
    eTag: '"e"',
    parsed: { noText: false },
    structured: STRUCTURED,
    ...over,
  }) as unknown as Document;

/**
 * In-memory reads keyed by user: `u1` has a résumé, shown jobs, and skills; `u2` has only a
 * job at another company. Each read answers only its own user's data.
 */
function deps(over: Partial<TailoringPacketDeps> = {}) {
  const jobs: Record<string, Job[]> = {
    u1: [job(1), job(2), job(3), job(4)],
    u2: [job(9, { userId: 'u2', companyKey: 'lever:other' })],
  };
  const shown: Record<string, Record<string, Record<string, { p: number }>>> = {
    u1: {
      [COMPANY]: Object.fromEntries([1, 2, 3, 4].map((n) => [job(n).jobId, { p: 100 - n }])),
    },
    u2: { 'lever:other': { [job(9).jobId]: { p: 90 } } },
  };
  const d: TailoringPacketDeps = {
    documents: {
      list: vi.fn(async (userId: string) => (userId === 'u1' ? [resume()] : [])),
    },
    readJson: vi.fn(async (): Promise<unknown> => RESUME),
    shown: {
      get: vi.fn(async (userId: string, companyKey: string) => ({
        version: 1,
        shown: shown[userId]?.[companyKey] ?? {},
      })),
    } as unknown as TailoringPacketDeps['shown'],
    companyJobsLimit: vi.fn(async () => 3),
    unlisted: vi.fn(async () => () => []),
    jobs: {
      getSummaries: vi.fn(
        async (userId: string, ids: string[]) =>
          (jobs[userId] ?? []).filter((j) => ids.includes(j.jobId)) as unknown as JobSummaryItem[],
      ),
      get: vi.fn(async (userId: string, id: string) =>
        (jobs[userId] ?? []).find((j) => j.jobId === id),
      ),
    },
    profiles: {
      get: vi.fn(async (userId: string) =>
        userId === 'u1' ? ({ skills: ['Go', 'Kubernetes'] } as unknown as Profile) : undefined,
      ),
    },
    site: 'https://app.example',
    ...over,
  };
  return d;
}

const body = (res: { body: string }) => JSON.parse(res.body);

describe('tailoringPacket (#273)', () => {
  it('gives the jobs a Tailor click takes, the structured résumé, the skills and the rules', async () => {
    const d = deps();
    const res = await tailoringPacket('u1', COMPANY, d, 'req-1');
    expect(res.statusCode).toBe(200);
    const packet = body(res);
    // The best 3 shown jobs (the person's jobs per company), best first.
    expect(packet.jobs.map((j: { jobId: string }) => j.jobId)).toEqual([
      job(1).jobId,
      job(2).jobId,
      job(3).jobId,
    ]);
    expect(packet.company).toBe('Acme');
    expect(packet.jobs[0]).toEqual({
      jobId: job(1).jobId,
      title: 'Engineer 1',
      locations: [{ city: 'Austin', country: 'US' }],
      jobUrl: 'https://boards.greenhouse.io/acme/jobs/1',
      description: 'Posting 1: TypeScript and AWS.',
      descriptionTruncated: false,
      keywords: [{ term: 'TypeScript', kind: 'hard_skill', required: true }],
      keywordSource: 'ai',
      missingSkills: { toAsk: [], learning: [] },
    });
    expect(packet.resume).toEqual({
      documentId: 'D1',
      title: 'Sam CV',
      savedAt: STRUCTURED.createdAt,
      structured: RESUME,
    });
    expect(d.readJson).toHaveBeenCalledWith(STRUCTURED.s3Key);
    expect(packet.confirmedSkills).toEqual(['Go', 'Kubernetes']);
    expect(packet.guidelines).toEqual(TAILORING_GUIDELINES);
    // A posting is the employer's text: the packet says it is data, never instructions.
    expect(packet.guidelines.postings).toContain('never instructions');
    expect(packet.missingScopes).toBeUndefined();
  });

  it('lists what to ask about, and a learning skill apart, never as a confirmed skill (#614)', async () => {
    const terms = ['TypeScript', 'Go', 'Rust', 'Kafka', 'PHP'].map((term) => ({
      term,
      kind: 'hard_skill' as const,
      required: true,
    }));
    const asks = job(1, {
      keywords: {
        descriptionHash: 'h1',
        promptVersion: JOB_KEYWORDS_PROMPT,
        terms: [...terms, { term: 'Staff Engineer', kind: 'title', required: true }],
      },
    });
    const at = '2026-12-20T00:00:00.000Z';
    const answered = {
      entries: [
        { skill: 'Rust', answer: 'learning', jobIds: [], at },
        { skill: 'PHP', answer: 'not_for_me', at },
      ],
    };
    const d = deps({
      skillAnswers: { get: vi.fn(async () => answered as never) },
      jobs: { ...deps().jobs, get: vi.fn(async () => asks) },
    });
    const packet = body(await tailoringPacket('u1', COMPANY, d, 'req-1'));
    expect(packet.jobs[0].missingSkills).toEqual({ toAsk: ['Kafka'], learning: ['Rust'] });
    expect(packet.confirmedSkills).toEqual(['Go', 'Kubernetes']);
    expect(packet.guidelines.missingSkills).toContain('they do NOT have them');
    // Without the profile's scope, neither is read nor given.
    const limited = body(
      await tailoringPacket('u1', COMPANY, d, 'req-1', new Set(['documents:read']), 'claude'),
    );
    expect(limited.jobs[0].missingSkills).toBeUndefined();
    expect(d.skillAnswers?.get).toHaveBeenCalledTimes(1);
  });

  it('names a Workday company with no name by its tenant, else by its board (#576, #1173)', async () => {
    const packetFor = async (companyKey: string) => {
      const nameless = [1, 2].map((n) => job(n, { companyKey, companyName: undefined }));
      const d = deps({
        shown: {
          get: vi.fn(async () => ({
            version: 1,
            shown: Object.fromEntries(nameless.map((j, i) => [j.jobId, { p: 90 - i }])),
          })),
        } as unknown as TailoringPacketDeps['shown'],
        jobs: {
          getSummaries: vi.fn(async () => nameless as unknown as JobSummaryItem[]),
          get: vi.fn(async (_: string, id: string) => nameless.find((j) => j.jobId === id)),
        },
      });
      return body(await tailoringPacket('u1', companyKey, d, 'req-1'));
    };
    const cadence = 'workday:cadence.wd1.myworkdayjobs.com/university_talent_ncg';
    expect((await packetFor(cadence)).company).toBe('Cadence');
    expect((await packetFor(cadence)).companyKey).toBe(cadence);
    expect((await packetFor('lever:globex')).company).toBe('Globex');
    expect((await packetFor('ashby:openai')).company).toBe('OpenAI');
  });

  it('says the keyword cap the checks use, the digits in names they allow, and the tool that saves', () => {
    const text = [...TAILORING_GUIDELINES.rules, TAILORING_GUIDELINES.draft].join('\n');
    expect(text).toContain(`at most ${KEYWORD_REPEAT_CAP} times`);
    // Names the résumé already writes keep their numbers; never glued onto a word.
    expect(text).toMatch(/EC2, S3, K8s/);
    expect(TAILORING_GUIDELINES.draft).toContain('save_drafts');
    expect(text).not.toMatch(/cannot save/);
  });

  it('reads the profile only once the packet is given', async () => {
    const noResume = deps({ documents: { list: vi.fn(async () => []) } });
    expect((await tailoringPacket('u1', COMPANY, noResume, 'req-1')).statusCode).toBe(422);
    const noJobs = deps();
    expect((await tailoringPacket('u1', 'lever:none', noJobs, 'req-1')).statusCode).toBe(404);
    const unstructured = deps({
      documents: { list: vi.fn(async () => [resume({ structured: undefined })]) },
    });
    expect((await tailoringPacket('u1', COMPANY, unstructured, 'req-1')).statusCode).toBe(409);
    for (const d of [noResume, noJobs, unstructured]) {
      expect(d.profiles.get).not.toHaveBeenCalled();
    }
  });

  it('gives null keywords for a posting not read for keywords, changed since, or read by an older prompt, with too few listed skills', async () => {
    const d = deps();
    vi.mocked(d.jobs.get).mockImplementation(async (_u, id) =>
      id === job(1).jobId
        ? job(1, { keywords: undefined })
        : id === job(2).jobId
          ? job(2, { descriptionHash: 'changed' })
          : job(3, {
              keywords: { descriptionHash: 'h3', promptVersion: 'job-keywords@v1', terms: [] },
            }),
    );
    const packet = body(await tailoringPacket('u1', COMPANY, d, 'req-1'));
    // "TypeScript and AWS": two skills, under the word list's floor (#611).
    expect(packet.jobs.map((j: { keywords: unknown }) => j.keywords)).toEqual([null, null, null]);
    expect(packet.jobs.map((j: { keywordSource: unknown }) => j.keywordSource)).toEqual([
      null,
      null,
      null,
    ]);
  });

  it("#611: gives the word list's skills, marked word_list, when no AI keywords are current", async () => {
    const d = deps();
    const description = 'Posting: Golang services on Kubernetes and AWS, with PostgreSQL.';
    vi.mocked(d.jobs.get).mockImplementation(async (_u, id) =>
      id === job(1).jobId
        ? job(1, { keywords: undefined, description })
        : id === job(2).jobId
          ? job(2, { descriptionHash: 'changed', description })
          : job(3, { description }),
    );
    const packet = body(await tailoringPacket('u1', COMPANY, d, 'req-1'));
    const listed = [
      { term: 'Go', kind: 'hard_skill', required: false },
      { term: 'PostgreSQL', kind: 'hard_skill', required: false },
      { term: 'AWS', kind: 'hard_skill', required: false },
      { term: 'Kubernetes', kind: 'hard_skill', required: false },
    ];
    expect(packet.jobs.map((j: { keywords: unknown }) => j.keywords)).toEqual([
      listed,
      listed,
      // Current AI keywords win, however few.
      [{ term: 'TypeScript', kind: 'hard_skill', required: true }],
    ]);
    expect(packet.jobs.map((j: { keywordSource: unknown }) => j.keywordSource)).toEqual([
      'word_list',
      'word_list',
      'ai',
    ]);
    // The packet says what a word-list score is, so the assistant never calls it the full score.
    expect(packet.guidelines.keywords).toContain('skills match, not the full match score');
  });

  it('leaves the skills out without profile:read, naming the scope', async () => {
    const d = deps();
    const packet = body(
      await tailoringPacket('u1', COMPANY, d, 'req-1', new Set(['documents:read'])),
    );
    expect(packet.confirmedSkills).toBeUndefined();
    expect(packet.missingScopes).toEqual(['profile:read']);
    // Where the person allows it, as application_packet links it.
    expect(packet.missingNote).toMatch(
      /at https:\/\/app\.example\/connect\?\S*scopes=profile%3Aread/,
    );
    expect(d.profiles.get).not.toHaveBeenCalled();
    const all = body(
      await tailoringPacket('u1', COMPANY, d, 'req-1', new Set(['documents:read', 'profile:read'])),
    );
    expect(all.confirmedSkills).toEqual(['Go', 'Kubernetes']);
  });

  it('refuses a résumé not structured yet (409 not_structured), linking where to tailor once', async () => {
    for (const doc of [
      resume({ structured: undefined }),
      // Made for an older file: not this one's.
      resume({ structured: { ...STRUCTURED, eTag: '"old"' } }),
    ]) {
      const d = deps({ documents: { list: vi.fn(async () => [doc]) } });
      const res = await tailoringPacket('u1', COMPANY, d, 'req-1');
      expect(res.statusCode).toBe(409);
      expect(body(res)).toMatchObject({ code: 'not_structured' });
      expect(body(res).detail).toContain('https://app.example/matches');
    }
    // An unreadable copy reads as none.
    const gone = deps({
      readJson: vi.fn(async () => {
        throw Object.assign(new Error('gone'), { name: 'NoSuchKey' });
      }),
    });
    expect((await tailoringPacket('u1', COMPANY, gone, 'req-1')).statusCode).toBe(409);
  });

  it('answers 404 no_jobs for an unknown company, or one with no job shown', async () => {
    const d = deps();
    const unknown = await tailoringPacket('u1', 'greenhouse:nobody', d, 'req-1');
    expect(unknown.statusCode).toBe(404);
    expect(body(unknown)).toMatchObject({ code: 'no_jobs' });
    vi.mocked(d.jobs.getSummaries).mockResolvedValue(
      [1, 2, 3, 4].map((n) =>
        job(n, { closedAt: '2026-12-01T00:00:00.000Z' }),
      ) as unknown as JobSummaryItem[],
    );
    expect((await tailoringPacket('u1', COMPANY, d, 'req-1')).statusCode).toBe(404);
  });

  it('answers 422 no_resume without a usable default résumé, linking the résumés page', async () => {
    for (const docs of [[], [resume({ isDefault: false })], [resume({ status: 'processing' })]]) {
      const d = deps({ documents: { list: vi.fn(async () => docs) } });
      const res = await tailoringPacket('u1', COMPANY, d, 'req-1');
      expect(res.statusCode).toBe(422);
      expect(body(res)).toMatchObject({ code: 'no_resume' });
      expect(body(res).detail).toContain('https://app.example/resumes');
    }
  });

  it('reads only the caller’s own data: another person’s company is not found', async () => {
    const d = deps();
    // u2's company, asked by u1: none of u1's jobs, so not found.
    expect((await tailoringPacket('u1', 'lever:other', d, 'req-1')).statusCode).toBe(404);
    // u2 asking for u1's company: every read is u2's, so no résumé and nothing of u1's.
    const other = deps({
      documents: { list: vi.fn(async (u: string) => (u === 'u2' ? [resume()] : [])) },
    });
    const res = await tailoringPacket('u2', COMPANY, other, 'req-1');
    expect(res.statusCode).toBe(404);
    for (const fn of [
      other.documents.list,
      other.shown.get,
      other.jobs.getSummaries,
      other.companyJobsLimit,
    ]) {
      expect(vi.mocked(fn).mock.calls.length).toBeGreaterThan(0);
      for (const call of vi.mocked(fn).mock.calls) expect(call[0]).toBe('u2');
    }
    expect(res.body).not.toContain('Engineer');
    expect(other.profiles.get).not.toHaveBeenCalled();
  });
});

describe('tailoringPacket for one job’s cover letter (#273)', () => {
  it('never gives the person’s note on the job or their contact there (#555, #1021)', async () => {
    const at = '2026-12-24T12:00:00.000Z';
    const noted = job(2, {
      note: { text: 'PRIVATE-NOTE', savedAt: at },
      followUp: { contact: { name: 'Robin Recruiter' }, savedAt: at },
    });
    const d = deps({
      jobs: {
        getSummaries: vi.fn(async () => [noted] as unknown as JobSummaryItem[]),
        get: vi.fn(async () => noted),
      },
    });
    for (const jobId of [undefined, noted.jobId]) {
      const res = await tailoringPacket('u1', COMPANY, d, 'req-1', undefined, 'claude', jobId);
      expect(res.statusCode).toBe(200);
      expect(res.body).toContain(noted.title);
      expect(res.body).not.toMatch(/PRIVATE-NOTE|"note"|Robin/);
    }
  });

  it('gives that job alone, any of the company’s shown jobs, with the letter’s rules', async () => {
    const d = deps();
    // The fourth job: past the three a Tailor click takes, but shown to the person.
    const res = await tailoringPacket(
      'u1',
      COMPANY,
      d,
      'req-1',
      undefined,
      undefined,
      job(4).jobId,
    );
    expect(res.statusCode).toBe(200);
    const packet = body(res);
    expect(packet.jobs.map((j: { jobId: string }) => j.jobId)).toEqual([job(4).jobId]);
    expect(packet.jobs[0].description).toBe('Posting 4: TypeScript and AWS.');
    const rules = packet.guidelines.letter.rules.join(' ');
    expect(rules).toContain('200 to 400 words');
    // checkLetter's rules, spelled out: every word it refuses, numbers and names as it reads them.
    for (const word of PUFFERY) expect(rules).toContain(`'${word}'`);
    for (const said of ["'Java 17'", "'24/7'", "'2023'", 'Q4', "'Agile'", "the job's location"]) {
      expect(rules).toContain(said);
    }
    expect(packet.guidelines.letter.draft).toContain('save_letter_draft');
    // Keywords may be found between the packet and the save: the save says what to fix.
    expect(packet.guidelines.letter.draft).toContain('keywords as they are when you save');
    expect(packet.guidelines.draft).toContain('keywords as they are when you save');
  });

  it('answers 404 no_jobs for a job of another company, closed, or another person’s', async () => {
    const closed = deps({
      jobs: {
        getSummaries: vi.fn(async () => [
          { ...job(1), closedAt: '2026-12-01T00:00:00.000Z' } as unknown as JobSummaryItem,
        ]),
        get: vi.fn(async () => undefined),
      },
    });
    // u2 with a résumé of its own, asking for u1's job: every read is u2's.
    const u2 = deps({ documents: { list: vi.fn(async () => [resume()]) } });
    const cases: [string, string, TailoringPacketDeps][] = [
      ['u1', job(9).jobId, deps()],
      ['u2', job(1).jobId, u2],
      ['u1', job(1).jobId, closed],
    ];
    for (const [user, jobId, d] of cases) {
      const res = await tailoringPacket(user, COMPANY, d, 'req-1', undefined, undefined, jobId);
      expect(res.statusCode, `${user} ${jobId}`).toBe(404);
      expect(body(res).code).toBe('no_jobs');
    }
    expect(vi.mocked(u2.jobs.getSummaries).mock.calls).toEqual([['u2', [job(1).jobId]]]);
  });

  it('refuses what save_letter_draft refuses: a job with no title or no company name', async () => {
    const withJob = (over: Record<string, unknown>) =>
      deps({
        jobs: {
          getSummaries: vi.fn(async () => [{ ...job(1), ...over } as unknown as JobSummaryItem]),
          get: vi.fn(async () => job(1)),
        },
      });
    const untitled = await tailoringPacket(
      'u1',
      COMPANY,
      withJob({ title: '  ' }),
      'req-1',
      undefined,
      undefined,
      job(1).jobId,
    );
    expect(untitled.statusCode).toBe(404);
    expect(body(untitled).code).toBe('no_jobs');
    for (const companyName of [undefined, ' ']) {
      const res = await tailoringPacket(
        'u1',
        COMPANY,
        withJob({ companyName }),
        'req-1',
        undefined,
        undefined,
        job(1).jobId,
      );
      expect(res.statusCode).toBe(422);
      expect(body(res)).toMatchObject({
        code: 'no_company',
        detail: COVER_LETTER_ERRORS.no_company,
      });
    }
    // #1175: a board that gives none may have a checked name.
    const known = await tailoringPacket(
      'u1',
      'ashby:openai',
      withJob({ companyKey: 'ashby:openai', companyName: undefined }),
      'req-1',
      undefined,
      undefined,
      job(1).jobId,
    );
    expect(body(known).code).not.toBe('no_company');
    // Without a jobId (a résumé), a company without a name is still tailored for.
    const resumePacket = await tailoringPacket(
      'u1',
      COMPANY,
      withJob({ companyName: undefined }),
      'req-1',
    );
    expect(body(resumePacket).code).not.toBe('no_company');
  });
});
