import type { Applicant, GeneratedDocument, IssueAgentPacket, Job, Questions } from '@jobdeputy/db';
import { AGENT_PACKETS_PER_DAY } from '@jobdeputy/shared/grants';
import { describe, expect, it, vi } from 'vitest';
import {
  agentPacketAudit,
  applicationPacket,
  PACKET_INSTRUCTIONS,
  type PacketDeps,
} from '../src/application-packet.js';
import type { AgentWrite } from '../src/authorize.js';

const JOB = 'a'.repeat(32);
const ALL: ReadonlySet<string> = new Set(['applications:write', 'documents:read', 'profile:read']);
const AT = new Date('2026-12-03T10:00:00.000Z');
const agent: AgentWrite = {
  grantId: 'G1',
  platform: 'claude',
  guard: { ConditionCheck: { TableName: 'Grants', Key: {}, ConditionExpression: 'x' } },
};
const job = (over: Partial<Job> = {}) =>
  ({
    userId: 'u1',
    jobId: JOB,
    title: 'Backend Engineer',
    companyKey: 'greenhouse:acme',
    companyName: 'Acme',
    locations: [{ city: 'Austin', country: 'US' }],
    jobUrl: 'https://boards.greenhouse.io/acme/jobs/1',
    applyUrl: 'https://boards.greenhouse.io/acme/jobs/1#app',
    status: 'new',
    materials: { resumeDocumentId: 'R1', coverLetterDocumentId: 'L1' },
    ...over,
  }) as Job;
const version = (documentId: string, kind: 'resume' | 'cover_letter', over = {}) =>
  ({
    documentId,
    kind,
    status: 'ready',
    fileName: `Sam – Acme${kind === 'resume' ? '' : ' letter'}.pdf`,
    ...over,
  }) as GeneratedDocument;
const applicant = {
  userId: 'u1',
  sk: 'APPLICANT',
  type: 'applicant',
  version: 3,
  createdAt: 'c',
  updatedAt: 'u',
  schemaVersion: 1,
  workAuthorization: [{ country: 'US', authorized: true, needsSponsorship: false }],
  workSetups: ['remote'],
  noticePeriodDays: 14,
} as unknown as Applicant;
const questions = {
  userId: 'u1',
  sk: 'QUESTIONS',
  type: 'questions',
  version: 5,
  entries: [{ id: 'Q1', question: 'Why us?', answer: 'Your API work.', savedAt: 's' }],
} as unknown as Questions;

function deps(over: Partial<PacketDeps> = {}) {
  const issue = vi.fn(async (input: IssueAgentPacket) => ({ ...input }) as never);
  const d: PacketDeps = {
    jobs: { get: vi.fn(async () => job()) },
    versions: {
      get: vi.fn(async (_u: string, id: string) =>
        id === 'R1'
          ? version('R1', 'resume')
          : id === 'L1'
            ? version('L1', 'cover_letter')
            : undefined,
      ),
    },
    applicants: { get: vi.fn(async () => applicant) },
    questions: { get: vi.fn(async () => questions) },
    presignDownload: vi.fn(async (key: string) => `https://s3.example/${key}?signed`),
    isBeingDeleted: vi.fn(async () => false),
    issue,
    auditTable: 'Audit',
    site: 'https://app.example',
    newId: vi.fn(() => 'P1'),
    now: () => AT,
    ...over,
  };
  return { d, issue };
}

describe('applicationPacket (#273)', () => {
  it('gives the job, the versions applying records with downloads, and the answers', async () => {
    const { d, issue } = deps();
    const res = await applicationPacket('u1', JOB, d, 'req-1', agent, ALL);
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({
      packetId: 'P1',
      job: {
        jobId: JOB,
        title: 'Backend Engineer',
        company: 'Acme',
        locations: [{ city: 'Austin', country: 'US' }],
        jobUrl: 'https://boards.greenhouse.io/acme/jobs/1',
        applyUrl: 'https://boards.greenhouse.io/acme/jobs/1#app',
      },
      resume: {
        documentId: 'R1',
        fileName: 'Sam – Acme.pdf',
        downloads: {
          pdf: 'https://s3.example/derived/users/u1/documents/R1/resume.pdf?signed',
          docx: 'https://s3.example/derived/users/u1/documents/R1/resume.docx?signed',
        },
      },
      coverLetter: {
        documentId: 'L1',
        fileName: 'Sam – Acme letter.pdf',
        downloads: {
          pdf: 'https://s3.example/derived/users/u1/documents/L1/letter.pdf?signed',
          docx: 'https://s3.example/derived/users/u1/documents/L1/letter.docx?signed',
        },
      },
      applicant: {
        workAuthorization: [{ country: 'US', authorized: true, needsSponsorship: false }],
        workSetups: ['remote'],
        noticePeriodDays: 14,
      },
      questions: [{ question: 'Why us?', answer: 'Your API work.' }],
      instructions: PACKET_INSTRUCTIONS,
    });
    expect(d.presignDownload).toHaveBeenCalledWith(
      'derived/users/u1/documents/R1/resume.docx',
      'Sam – Acme.docx',
    );
    expect(issue).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'u1',
        grantId: 'G1',
        platform: 'claude',
        packetId: 'P1',
        jobId: JOB,
        at: AT,
        resumeDocumentId: 'R1',
        resumeReady: true,
        coverLetterDocumentId: 'L1',
        letterReady: true,
        questionsVersion: 5,
        applicantVersion: 3,
        perDay: AGENT_PACKETS_PER_DAY,
        guard: agent.guard,
      }),
    );
    expect(issue.mock.calls[0]?.[0].audit.entry).toMatchObject({
      name: 'agent.packet',
      summary: 'Claude prepared an application packet for Acme',
      detail: { resumeDocumentId: 'R1', coverLetterDocumentId: 'L1', answers: true },
    });
  });

  it('tells the assistant the person submits, and to record it with the packet', () => {
    expect(PACKET_INSTRUCTIONS).toContain('clicks Submit themselves');
    expect(PACKET_INSTRUCTIONS).toContain('call record_application with this jobId and packetId');
  });

  it('never carries the self-ID answers, nor stored fields', async () => {
    const { d } = deps({
      // Nothing here reads VOLUNTARY; an attribute the form doesn't name is never passed on.
      applicants: {
        get: vi.fn(async () => ({ ...applicant, gender: 'female', veteran: 'no' }) as Applicant),
      },
    });
    const res = await applicationPacket('u1', JOB, d, 'req-1', agent, ALL);
    const body = JSON.parse(res.body);
    expect(Object.keys(body.applicant).sort()).toEqual([
      'noticePeriodDays',
      'workAuthorization',
      'workSetups',
    ]);
    expect(res.body).not.toMatch(/VOLUNTARY|voluntary|gender|race|veteran|disability/i);
  });

  it('has no way to reach the self-ID answers: no such dependency', () => {
    expect(Object.keys(deps().d).sort()).toEqual([
      'applicants',
      'auditTable',
      'isBeingDeleted',
      'issue',
      'jobs',
      'newId',
      'now',
      'presignDownload',
      'questions',
      'site',
      'versions',
    ]);
  });

  it('refuses a job no longer new, issuing nothing', async () => {
    for (const status of ['applied', 'interviewing', 'withdrawn'] as const) {
      const { d, issue } = deps({ jobs: { get: vi.fn(async () => job({ status })) } });
      const res = await applicationPacket('u1', JOB, d, 'req-1', agent, ALL);
      expect(res.statusCode).toBe(409);
      expect(JSON.parse(res.body)).toMatchObject({ code: 'not-new' });
      expect(issue).not.toHaveBeenCalled();
    }
  });

  it('a job not found is a 404, issuing nothing', async () => {
    const { d, issue } = deps({ jobs: { get: vi.fn(async () => undefined) } });
    expect((await applicationPacket('u1', JOB, d, 'req-1', agent, ALL)).statusCode).toBe(404);
    expect(issue).not.toHaveBeenCalled();
  });

  it('issues nothing while the account is being deleted', async () => {
    const { d, issue } = deps({ isBeingDeleted: vi.fn(async () => true) });
    expect((await applicationPacket('u1', JOB, d, 'req-1', agent, ALL)).statusCode).toBe(410);
    expect(issue).not.toHaveBeenCalled();
    expect(d.jobs.get).not.toHaveBeenCalled();
  });

  it('leaves out versions the job has none of, or that are gone, and records none', async () => {
    const { d, issue } = deps({
      jobs: { get: vi.fn(async () => job({ materials: { resumeDocumentId: 'R9' } })) },
      applicants: { get: vi.fn(async () => undefined) },
      questions: { get: vi.fn(async () => undefined) },
    });
    const body = JSON.parse((await applicationPacket('u1', JOB, d, 'req-1', agent, ALL)).body);
    expect(body.resume).toBeUndefined();
    expect(body.coverLetter).toBeUndefined();
    expect(body.applicant).toEqual({ workAuthorization: [], workSetups: [] });
    expect(body.questions).toEqual([]);
    const input = issue.mock.calls[0]?.[0];
    expect(input).not.toHaveProperty('resumeDocumentId');
    expect(input).not.toHaveProperty('coverLetterDocumentId');
    expect(input).toMatchObject({ questionsVersion: 0, applicantVersion: 0 });
    // No tailored résumé: what the person can do, never the base résumé.
    expect(body.resumeNote).toContain('https://app.example/matches');
    expect(body.resumeNote).toContain('list_resumes');
  });

  it('leaves out a version of the wrong kind, recording no IDs', async () => {
    const { d, issue } = deps({
      versions: { get: vi.fn(async (_u: string, id: string) => version(id, 'cover_letter')) },
      jobs: { get: vi.fn(async () => job({ materials: { resumeDocumentId: 'R1' } })) },
    });
    const body = JSON.parse((await applicationPacket('u1', JOB, d, 'req-1', agent, ALL)).body);
    expect(body.resume).toBeUndefined();
    expect(body.coverLetter).toBeUndefined();
    const input = issue.mock.calls[0]?.[0];
    expect(input).not.toHaveProperty('resumeDocumentId');
    expect(input).not.toHaveProperty('coverLetterDocumentId');
  });

  it('a ready version with no file name has no downloads, recorded as not ready', async () => {
    const { d, issue } = deps({
      versions: {
        get: vi.fn(async (_u: string, id: string) =>
          version(id, id === 'R1' ? 'resume' : 'cover_letter', { fileName: undefined }),
        ),
      },
    });
    const body = JSON.parse((await applicationPacket('u1', JOB, d, 'req-1', agent, ALL)).body);
    expect(body.resume).toEqual({ documentId: 'R1', status: 'ready' });
    expect(body.resumeNote).toBeDefined();
    expect(d.presignDownload).not.toHaveBeenCalled();
    expect(issue.mock.calls[0]?.[0]).toMatchObject({ resumeReady: false, letterReady: false });
  });

  describe('as far as the grant’s scopes reach', () => {
    const run = async (scopes: string[]) => {
      const { d, issue } = deps();
      const body = JSON.parse(
        (await applicationPacket('u1', JOB, d, 'req-1', agent, new Set(scopes))).body,
      );
      return { d, body, input: issue.mock.calls[0]?.[0] };
    };

    it('applications:write alone: the job only, naming both scopes it lacks', async () => {
      const { d, body, input } = await run(['applications:write']);
      expect(body.job.jobId).toBe(JOB);
      for (const part of ['resume', 'coverLetter', 'resumeNote', 'applicant', 'questions']) {
        expect(body).not.toHaveProperty(part);
      }
      expect(body.missingScopes).toEqual(['documents:read', 'profile:read']);
      expect(body.missingNote).toContain('See my résumés and tailored versions');
      expect(body.missingNote).toContain('See my profile and search settings');
      expect(body.missingNote).toContain('https://app.example/connect?platform=claude');
      // Nothing read that isn't issued, nothing recorded that wasn't.
      expect(d.versions.get).not.toHaveBeenCalled();
      expect(d.applicants.get).not.toHaveBeenCalled();
      expect(d.questions.get).not.toHaveBeenCalled();
      for (const key of [
        'resumeDocumentId',
        'coverLetterDocumentId',
        'questionsVersion',
        'applicantVersion',
      ]) {
        expect(input).not.toHaveProperty(key);
      }
      expect(input?.audit.entry.detail).toMatchObject({ answers: false });
      expect(input?.audit.entry.detail).not.toHaveProperty('resumeDocumentId');
    });

    it('with documents:read: the résumé and letter, not the answers', async () => {
      const { body, input } = await run(['applications:write', 'documents:read']);
      expect(body.resume.documentId).toBe('R1');
      expect(body.coverLetter.documentId).toBe('L1');
      expect(body).not.toHaveProperty('applicant');
      expect(body).not.toHaveProperty('questions');
      expect(body.missingScopes).toEqual(['profile:read']);
      expect(input).toMatchObject({ resumeDocumentId: 'R1', coverLetterDocumentId: 'L1' });
      expect(input).not.toHaveProperty('questionsVersion');
    });

    it('with profile:read: the answers, not the résumé and letter', async () => {
      const { body, input } = await run(['applications:write', 'profile:read']);
      expect(body.applicant.noticePeriodDays).toBe(14);
      expect(body.questions).toHaveLength(1);
      expect(body).not.toHaveProperty('resume');
      expect(body).not.toHaveProperty('resumeNote');
      expect(body.missingScopes).toEqual(['documents:read']);
      expect(input).toMatchObject({ questionsVersion: 5, applicantVersion: 3 });
      expect(input).not.toHaveProperty('resumeDocumentId');
    });

    it('with all of them: everything, and nothing named missing', async () => {
      const { body } = await run([...ALL]);
      expect(body).not.toHaveProperty('missingScopes');
      expect(body).not.toHaveProperty('missingNote');
      expect(body.resume.downloads.pdf).toContain('resume.pdf');
      expect(body.applicant).toBeDefined();
    });
  });

  it('gives a version not ready yet without downloads', async () => {
    const { d } = deps({
      versions: {
        get: vi.fn(async (_u: string, id: string) =>
          version(id, id === 'R1' ? 'resume' : 'cover_letter', {
            status: 'processing',
            fileName: undefined,
          }),
        ),
      },
    });
    const body = JSON.parse((await applicationPacket('u1', JOB, d, 'req-1', agent, ALL)).body);
    expect(body.resume).toEqual({ documentId: 'R1', status: 'processing' });
    expect(d.presignDownload).not.toHaveBeenCalled();
  });

  it('gives other MCP apps half the day’s packets', async () => {
    const { d, issue } = deps();
    await applicationPacket('u1', JOB, d, 'req-1', { ...agent, platform: 'generic' }, ALL);
    expect(issue.mock.calls[0]?.[0].perDay).toBe(AGENT_PACKETS_PER_DAY / 2);
  });

  it('audits the packet naming the assistant and the company', () => {
    expect(
      agentPacketAudit(
        'Audit',
        agent,
        { jobId: JOB, packetId: 'P1', resumeDocumentId: 'R1', answers: true },
        'Acme',
        'A1',
      ),
    ).toEqual({
      table: 'Audit',
      entry: {
        auditId: 'A1',
        name: 'agent.packet',
        entity: { type: 'job', id: JOB },
        actor: 'user',
        summary: 'Claude prepared an application packet for Acme',
        detail: {
          client: 'mcp',
          platform: 'claude',
          grantId: 'G1',
          jobId: JOB,
          packetId: 'P1',
          resumeDocumentId: 'R1',
          answers: true,
        },
      },
    });
    expect(
      agentPacketAudit(
        'Audit',
        { grantId: 'G2', platform: 'elsewhere' },
        { jobId: JOB, packetId: 'P1', answers: false },
        'Acme',
        'A1',
      ).entry.summary,
    ).toBe('An assistant prepared an application packet for Acme');
  });
});

describe('applicationPacket in auto mode (#249, decision 0028)', () => {
  const SITE = 'boards.greenhouse.io';
  const grant = (over: Record<string, unknown> = {}) =>
    ({
      userId: 'u1',
      platform: 'claude',
      grantId: 'G1',
      version: 4,
      autoApply: {
        state: 'on',
        enabledAt: '2026-12-01T00:00:00.000Z',
        changedAt: '2026-12-01T00:00:00.000Z',
      },
      ...over,
    }) as never;
  const ready = job({
    agentRating: { score: 92, reasons: [], platform: 'claude', ratedAt: 'r' },
    match: {
      resumeDocumentId: 'R1',
      score: 86,
      base: 60,
      missing: [],
      version: 1,
      scoredAt: 's',
    },
  });
  const RESERVE = [
    { Put: { TableName: 'usage', Item: { sk: 'RES' } } },
    { Update: { TableName: 'usage', Key: {}, UpdateExpression: 'ADD #r :n' } },
  ] as const;

  function autoDeps(over: Partial<PacketDeps> = {}, auto: Record<string, unknown> = {}) {
    let n = 0;
    const autoApply = {
      read: vi.fn(async () => ({})),
      sweepExpired: vi.fn(async () => 0),
      usedToday: vi.fn(async () => 0),
      reserveItems: vi.fn((input: { autoApplyId: string; dailyCap: number }) => ({
        items: [...RESERVE] as never,
        reservation: {
          autoApplyId: input.autoApplyId,
          expiresAt: '2026-12-03T11:00:00.000Z',
        } as never,
      })),
    };
    const companyApplied = { getFor: vi.fn(async (): Promise<Record<string, string>> => ({})) };
    const made = deps({
      jobs: { get: vi.fn(async () => ready) },
      versions: {
        get: vi.fn(async (_u: string, id: string) =>
          id === 'R1'
            ? version('R1', 'resume', { approvedAt: '2026-12-02T00:00:00.000Z' })
            : id === 'L1'
              ? version('L1', 'cover_letter')
              : undefined,
        ),
      },
      newId: vi.fn(() => (n++ === 0 ? 'P1' : 'A1')),
      auto: {
        autoApply,
        companyApplied,
        cooldown: async () => ({ limit: 3, days: 30 }),
        sites: [SITE],
        pauseAudit: vi.fn(() => ({ table: 'Audit', entry: {} }) as never),
        ...auto,
      },
      ...over,
    });
    return { ...made, autoApply, companyApplied };
  }

  const ask = (d: PacketDeps, scopes = ALL, g = grant(), questionsAsked = ['Why us?']) =>
    applicationPacket('u1', JOB, d, 'req-1', agent, scopes, {
      questions: questionsAsked,
      grant: g,
    });

  it('passes every check: one transaction issues the packet and reserves a slot', async () => {
    const { d, issue, autoApply } = autoDeps();
    const res = await ask(d);
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body).toMatchObject({
      packetId: 'P1',
      autoApplyId: 'A1',
      expiresAt: '2026-12-03T11:00:00.000Z',
    });
    expect(body.instructions).toContain('submit this application');
    expect(body.instructions).toContain('report_auto_apply_failure');
    expect(autoApply.sweepExpired).toHaveBeenCalledWith(
      'u1',
      { grantId: 'G1', platform: 'claude' },
      '2026-12-01T00:00:00.000Z',
      expect.anything(),
    );
    expect(autoApply.reserveItems).toHaveBeenCalledWith(
      expect.objectContaining({ jobId: JOB, packetId: 'P1', autoApplyId: 'A1', dailyCap: 5 }),
    );
    expect(issue.mock.calls[0]?.[0].reserve).toEqual([...RESERVE]);
  });

  it('a failed check answers confirm_required with every reason, issuing nothing', async () => {
    const { d, issue } = autoDeps({
      jobs: {
        get: vi.fn(async () =>
          job({ applyUrl: 'https://elsewhere.example/apply', jobUrl: 'https://elsewhere.example' }),
        ),
      },
    });
    const res = await ask(d, ALL, grant(), ['What is your favourite colour?']);
    expect(res.statusCode).toBe(409);
    const body = JSON.parse(res.body);
    expect(body.code).toBe('confirm_required');
    expect(body.reasons).toEqual([
      'score_low',
      'ats_low',
      'question_unanswered',
      'site_not_supported',
    ]);
    expect(issue).not.toHaveBeenCalled();

    // A résumé the person hasn't approved (or not ready) fails too.
    const unapproved = autoDeps({
      versions: { get: vi.fn(async () => version('R1', 'resume')) },
    });
    expect(JSON.parse((await ask(unapproved.d)).body).reasons).toEqual(['resume_not_approved']);
  });

  it('a brought job goes only to the person’s own link, never the matched apply page (#385)', async () => {
    const { d, issue } = autoDeps({
      jobs: {
        get: vi.fn(async () =>
          job({
            origin: 'pasted',
            applyUrl: 'https://boards.greenhouse.io/acme/jobs/1',
            jobUrl: 'https://www.linkedin.com/jobs/view/1',
          }),
        ),
      },
    });
    const res = await ask(d);
    expect(JSON.parse(res.body).reasons).toContain('site_not_supported');
    expect(issue).not.toHaveBeenCalled();
    // With the person's own link on a site auto apply sends to, the packet carries that link
    // alone: never the matched page the checks did not see.
    const own = autoDeps({
      jobs: {
        get: vi.fn(async () => ({
          ...ready,
          origin: 'pasted' as const,
          applyUrl: 'https://elsewhere.example/apply',
          jobUrl: 'https://boards.greenhouse.io/acme/jobs/1',
        })),
      },
    });
    const sent = await ask(own.d);
    expect(JSON.parse(sent.body).reasons ?? []).toEqual([]);
    expect(sent.statusCode).toBe(200);
    expect(JSON.parse(sent.body).job.applyUrl).toBeUndefined();
  });

  it('only while on, with all three scopes, for an eligible assistant', async () => {
    const off = autoDeps();
    const paused = await ask(off.d, ALL, grant({ autoApply: undefined }));
    expect(JSON.parse(paused.body).reasons).toEqual(['not_on']);
    const narrow = await ask(autoDeps().d, new Set(['applications:write']));
    expect(JSON.parse(narrow.body).reasons).toContain('scopes_missing');
    const local = await applicationPacket(
      'u1',
      JOB,
      autoDeps().d,
      'r',
      { ...agent, platform: 'claude-code' },
      ALL,
      { questions: [], grant: grant({ platform: 'claude-code' }) },
    );
    expect(JSON.parse(local.body).reasons).toEqual(['not_on']);
  });

  it('a reservation that ran out since turning on reads as paused', async () => {
    const { d, autoApply } = autoDeps();
    autoApply.read.mockResolvedValueOnce({ expiredAt: '2026-12-02T00:00:00.000Z' } as never);
    expect(JSON.parse((await ask(d)).body).reasons).toEqual(['not_on']);
  });

  it('the company cooldown and the day’s cap refuse it', async () => {
    const { d, companyApplied, autoApply } = autoDeps();
    companyApplied.getFor.mockResolvedValueOnce({
      a: '2026-12-01T00:00:00.000Z',
      b: '2026-12-02T00:00:00.000Z',
      c: AT.toISOString(),
    });
    autoApply.usedToday.mockResolvedValueOnce(5);
    expect(JSON.parse((await ask(d)).body).reasons).toEqual(['cooling_down', 'daily_cap']);
  });

  it('#518: counts with the job’s match, so a matched brought job’s board counts too', async () => {
    const ref = { boardKey: 'greenhouse:acme', jobId: 'catalog-1' };
    const { d, companyApplied } = autoDeps({
      jobs: { get: vi.fn(async () => ({ ...ready, companyKey: 'name:acme', catalogRef: ref })) },
    });
    await ask(d);
    expect(companyApplied.getFor).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({ companyKey: 'name:acme', catalogRef: ref }),
    );
  });

  it('the job’s own earlier entry never counts against it (#518: as Matches counts)', async () => {
    const { d, companyApplied } = autoDeps();
    companyApplied.getFor.mockResolvedValueOnce({
      a: '2026-12-01T00:00:00.000Z',
      b: '2026-12-02T00:00:00.000Z',
      [JOB]: AT.toISOString(),
    });
    expect(JSON.parse((await ask(d)).body).reasons ?? []).not.toContain('cooling_down');
  });

  it('the person’s lower cap applies; a slot taken meanwhile is the cap too', async () => {
    const { d, autoApply } = autoDeps();
    autoApply.usedToday.mockResolvedValueOnce(2);
    const capped = grant({
      autoApply: {
        state: 'on',
        enabledAt: '2026-12-01T00:00:00.000Z',
        changedAt: '2026-12-01T00:00:00.000Z',
        rules: { minScore: 85, dailyCap: 2, roles: [], companies: [], locations: [] },
      },
    });
    expect(JSON.parse((await ask(d, ALL, capped)).body).reasons).toEqual(['daily_cap']);

    const { AutoApplyCapError } = await import('@jobdeputy/db');
    const race = autoDeps({
      issue: vi.fn(async () => {
        throw new AutoApplyCapError('cap');
      }),
    });
    const res = await ask(race.d);
    expect(res.statusCode).toBe(409);
    expect(JSON.parse(res.body).reasons).toEqual(['daily_cap']);
  });

  it('an ATS match of another résumé than the one applying doesn’t count', async () => {
    const { d } = autoDeps({
      jobs: {
        get: vi.fn(async () => ({
          ...ready,
          match: { ...(ready.match as NonNullable<Job['match']>), resumeDocumentId: 'R0' },
        })),
      },
    });
    expect(JSON.parse((await ask(d)).body).reasons).toEqual(['ats_low']);
  });

  it('a manual packet is unchanged: no checks, no reservation', async () => {
    const { d, issue, autoApply } = autoDeps();
    const res = await applicationPacket('u1', JOB, d, 'req-1', agent, ALL);
    expect(JSON.parse(res.body).autoApplyId).toBeUndefined();
    expect(JSON.parse(res.body).instructions).toBe(PACKET_INSTRUCTIONS);
    expect(autoApply.sweepExpired).not.toHaveBeenCalled();
    expect(issue.mock.calls[0]?.[0].reserve).toBeUndefined();
  });
});
