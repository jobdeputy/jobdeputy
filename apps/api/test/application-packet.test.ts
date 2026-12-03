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
    newId: vi.fn(() => 'P1'),
    now: () => AT,
    ...over,
  };
  return { d, issue };
}

describe('applicationPacket (#273)', () => {
  it('gives the job, the versions applying records with downloads, and the answers', async () => {
    const { d, issue } = deps();
    const res = await applicationPacket('u1', JOB, d, 'req-1', agent);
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
        coverLetterDocumentId: 'L1',
        questionsVersion: 5,
        applicantVersion: 3,
        perDay: AGENT_PACKETS_PER_DAY,
        guard: agent.guard,
      }),
    );
    expect(issue.mock.calls[0]?.[0].audit.entry).toMatchObject({
      name: 'agent.packet',
      summary: 'Claude prepared an application packet for Acme',
    });
  });

  it('tells the assistant the person submits, and to record it with the packet', () => {
    expect(PACKET_INSTRUCTIONS).toContain('clicks Submit themselves');
    expect(PACKET_INSTRUCTIONS).toContain('record_application');
  });

  it('never carries the self-ID answers, nor stored fields', async () => {
    const { d } = deps({
      // Nothing here reads VOLUNTARY; an attribute the form doesn't name is never passed on.
      applicants: {
        get: vi.fn(async () => ({ ...applicant, gender: 'female', veteran: 'no' }) as Applicant),
      },
    });
    const res = await applicationPacket('u1', JOB, d, 'req-1', agent);
    const body = JSON.parse(res.body);
    expect(Object.keys(body.applicant).sort()).toEqual([
      'noticePeriodDays',
      'workAuthorization',
      'workSetups',
    ]);
    expect(res.body).not.toMatch(/VOLUNTARY|voluntary|gender|race|veteran|disability/i);
  });

  it('refuses a job no longer new, issuing nothing', async () => {
    for (const status of ['applied', 'interviewing', 'withdrawn'] as const) {
      const { d, issue } = deps({ jobs: { get: vi.fn(async () => job({ status })) } });
      const res = await applicationPacket('u1', JOB, d, 'req-1', agent);
      expect(res.statusCode).toBe(409);
      expect(JSON.parse(res.body)).toMatchObject({ code: 'not-new' });
      expect(issue).not.toHaveBeenCalled();
    }
  });

  it('a job not found is a 404, issuing nothing', async () => {
    const { d, issue } = deps({ jobs: { get: vi.fn(async () => undefined) } });
    expect((await applicationPacket('u1', JOB, d, 'req-1', agent)).statusCode).toBe(404);
    expect(issue).not.toHaveBeenCalled();
  });

  it('issues nothing while the account is being deleted', async () => {
    const { d, issue } = deps({ isBeingDeleted: vi.fn(async () => true) });
    expect((await applicationPacket('u1', JOB, d, 'req-1', agent)).statusCode).toBe(410);
    expect(issue).not.toHaveBeenCalled();
  });

  it('leaves out versions the job has none of, or that are gone, and records none', async () => {
    const { d, issue } = deps({
      jobs: { get: vi.fn(async () => job({ materials: { resumeDocumentId: 'R9' } })) },
      applicants: { get: vi.fn(async () => undefined) },
      questions: { get: vi.fn(async () => undefined) },
    });
    const body = JSON.parse((await applicationPacket('u1', JOB, d, 'req-1', agent)).body);
    expect(body.resume).toBeUndefined();
    expect(body.coverLetter).toBeUndefined();
    expect(body.applicant).toEqual({ workAuthorization: [], workSetups: [] });
    expect(body.questions).toEqual([]);
    const input = issue.mock.calls[0]?.[0];
    expect(input).not.toHaveProperty('resumeDocumentId');
    expect(input).not.toHaveProperty('coverLetterDocumentId');
    expect(input).toMatchObject({ questionsVersion: 0, applicantVersion: 0 });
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
    const body = JSON.parse((await applicationPacket('u1', JOB, d, 'req-1', agent)).body);
    expect(body.resume).toEqual({ documentId: 'R1', status: 'processing' });
    expect(d.presignDownload).not.toHaveBeenCalled();
  });

  it('gives other MCP apps half the day’s packets', async () => {
    const { d, issue } = deps();
    await applicationPacket('u1', JOB, d, 'req-1', { ...agent, platform: 'generic' });
    expect(issue.mock.calls[0]?.[0].perDay).toBe(AGENT_PACKETS_PER_DAY / 2);
  });

  it('audits the packet naming the assistant and the company', () => {
    expect(agentPacketAudit('Audit', agent, { jobId: JOB, packetId: 'P1' }, 'Acme', 'A1')).toEqual({
      table: 'Audit',
      entry: {
        auditId: 'A1',
        name: 'agent.packet',
        entity: { type: 'job', id: JOB },
        actor: 'user',
        summary: 'Claude prepared an application packet for Acme',
        detail: { client: 'mcp', platform: 'claude', grantId: 'G1', jobId: JOB, packetId: 'P1' },
      },
    });
    expect(
      agentPacketAudit(
        'Audit',
        { grantId: 'G2', platform: 'elsewhere' },
        { jobId: JOB, packetId: 'P1' },
        'Acme',
        'A1',
      ).entry.summary,
    ).toBe('An assistant prepared an application packet for Acme');
  });
});
