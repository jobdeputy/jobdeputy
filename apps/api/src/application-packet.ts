import {
  type AgentPacket,
  type Applicant,
  type ApplicantRepository,
  type AuditWrite,
  appliedVersions,
  type GeneratedDocument,
  type IssueAgentPacket,
  type JobRepository,
  type QuestionsRepository,
  type TailoringRepository,
} from '@jobdeputy/db';
import {
  type ApplicantAnswers,
  applicantInput,
  coverLetterKeys,
  type HttpResponse,
  json,
  problem,
  tailoringKeys,
} from '@jobdeputy/shared';
import {
  AGENT_PACKETS_PER_DAY,
  AGENT_PLATFORMS,
  isAgentPlatform,
  platformShare,
} from '@jobdeputy/shared/grants';
import { refuseWritesWhileDeleting } from './account-guard.js';
import type { AgentWrite } from './authorize.js';

/**
 * #273 (application_packet, manual mode): what an assistant needs to help the person apply to
 * one job, read in one go and recorded as issued. JobDeputy never submits: the person reviews the
 * filled form and clicks Submit (0013), then the assistant records it (record_application).
 */
export interface PacketDeps {
  jobs: Pick<JobRepository, 'get'>;
  /** The tailored résumé and cover letter versions (a pruned one reads as gone). */
  versions: Pick<TailoringRepository, 'get'>;
  applicants: Pick<ApplicantRepository, 'get'>;
  questions: Pick<QuestionsRepository, 'get'>;
  presignDownload: (key: string, fileName: string) => Promise<string>;
  isBeingDeleted: (userId: string) => Promise<boolean>;
  /** The packet's record, the grant's day count, the audit entry and the guard (one transaction). */
  issue: (input: IssueAgentPacket) => Promise<AgentPacket>;
  auditTable: string;
  newId: () => string;
  now: () => Date;
}

/** What the assistant is told to do with it (0013: the person submits, never JobDeputy). */
export const PACKET_INSTRUCTIONS =
  'Help the person fill in the application at the apply link with these materials and answers. ' +
  'The person reviews the filled form and clicks Submit themselves: never submit it for them, and JobDeputy never does. ' +
  'Once they say they submitted it, call record_application with this packetId.';

/** #273: a packet's audit entry, naming the assistant and the company (never what was in it). */
export function agentPacketAudit(
  table: string,
  agent: { grantId: string; platform: string },
  ids: { jobId: string; packetId: string },
  company: string,
  auditId: string,
): AuditWrite {
  const name = isAgentPlatform(agent.platform)
    ? AGENT_PLATFORMS[agent.platform].name
    : 'An assistant';
  return {
    table,
    entry: {
      auditId,
      name: 'agent.packet',
      entity: { type: 'job', id: ids.jobId },
      actor: 'user',
      summary: `${name} prepared an application packet for ${company}`,
      detail: {
        client: 'mcp',
        platform: agent.platform,
        grantId: agent.grantId,
        jobId: ids.jobId,
        packetId: ids.packetId,
      },
    },
  };
}

/**
 * The packet for one of the person's jobs still at New: the job, the résumé and cover letter
 * applying would record (`appliedVersions`, as `changeStage` records them) with their 5-minute
 * downloads, the everyday applicant answers and the saved question answers. Never the voluntary
 * self-identification answers: nothing here reads them. Counted per grant (20 a day).
 */
export async function applicationPacket(
  userId: string,
  jobId: string,
  deps: PacketDeps,
  requestId: string,
  agent: AgentWrite,
): Promise<HttpResponse> {
  // Issuing one writes (its record, the count, the audit): refused while the account is deleted.
  const blocked = await refuseWritesWhileDeleting(
    'POST /mcp',
    userId,
    deps.isBeingDeleted,
    requestId,
  );
  if (blocked) return blocked;
  const job = await deps.jobs.get(userId, jobId);
  if (!job) return problem(404, 'Not found', { requestId });
  if (job.status !== 'new') {
    return problem(409, 'Not a new job', {
      detail: `This job is ${job.status}: a packet is only for a job not applied to yet.`,
      code: 'not-new',
      requestId,
    });
  }
  const { resume: resumeId, letter: letterId } = appliedVersions(job);
  const [resume, letter, applicant, questions] = await Promise.all([
    resumeId ? deps.versions.get(userId, resumeId) : undefined,
    letterId ? deps.versions.get(userId, letterId) : undefined,
    deps.applicants.get(userId),
    deps.questions.get(userId),
  ]);
  // A version pruned meanwhile is left out, as applying leaves it out.
  const resumeDoc = resume?.kind === 'resume' ? resume : undefined;
  const letterDoc = letter?.kind === 'cover_letter' ? letter : undefined;
  const [resumeView, letterView] = await Promise.all([
    resumeDoc ? documentView(userId, resumeDoc, deps) : undefined,
    letterDoc ? documentView(userId, letterDoc, deps) : undefined,
  ]);
  const packetId = deps.newId();
  const company = job.companyName ?? job.companyKey;
  const platform = isAgentPlatform(agent.platform) ? agent.platform : 'generic';
  await deps.issue({
    userId,
    grantId: agent.grantId,
    platform: agent.platform,
    packetId,
    jobId,
    at: deps.now(),
    ...(resumeDoc ? { resumeDocumentId: resumeDoc.documentId } : {}),
    ...(letterDoc ? { coverLetterDocumentId: letterDoc.documentId } : {}),
    questionsVersion: questions?.version ?? 0,
    applicantVersion: applicant?.version ?? 0,
    perDay: platformShare(AGENT_PACKETS_PER_DAY, platform),
    audit: agentPacketAudit(deps.auditTable, agent, { jobId, packetId }, company, deps.newId()),
    guard: agent.guard,
  });
  return json(200, {
    packetId,
    job: {
      jobId,
      title: job.title,
      company,
      locations: job.locations,
      jobUrl: job.jobUrl,
      ...(job.applyUrl ? { applyUrl: job.applyUrl } : {}),
    },
    ...(resumeView ? { resume: resumeView } : {}),
    ...(letterView ? { coverLetter: letterView } : {}),
    applicant: applicantAnswers(applicant),
    questions: (questions?.entries ?? []).map((q) => ({ question: q.question, answer: q.answer })),
    instructions: PACKET_INSTRUCTIONS,
  });
}

/** A version with its downloads, as get_tailoring gives them (only once its files exist). */
async function documentView(userId: string, v: GeneratedDocument, deps: PacketDeps) {
  if (v.status !== 'ready' || !v.fileName) return { documentId: v.documentId, status: v.status };
  const keys =
    v.kind === 'resume'
      ? tailoringKeys(userId, v.documentId)
      : coverLetterKeys(userId, v.documentId);
  const [pdf, docx] = await Promise.all([
    deps.presignDownload(keys.pdf, v.fileName),
    deps.presignDownload(keys.docx, v.fileName.replace(/\.pdf$/, '.docx')),
  ]);
  return { documentId: v.documentId, fileName: v.fileName, downloads: { pdf, docx } };
}

/**
 * The everyday answers alone (`APPLICANT`'s own fields, by the form's schema): an attribute it
 * doesn't name is never passed on. None saved: the empty ones, as `GET /me/applicant` shows.
 */
function applicantAnswers(applicant: Applicant | undefined): Partial<ApplicantAnswers> {
  if (!applicant) return { workAuthorization: [], workSetups: [] };
  return Object.fromEntries(
    APPLICANT_FIELDS.filter((key) => applicant[key] !== undefined).map((key) => [
      key,
      applicant[key],
    ]),
  );
}

const APPLICANT_FIELDS = Object.keys(applicantInput.shape).filter(
  (key): key is keyof ApplicantAnswers => key !== 'version',
);
