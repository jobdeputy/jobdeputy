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
  type AgentScope,
  isAgentPlatform,
  platformShare,
  SCOPE_LABELS,
} from '@jobdeputy/shared/grants';
import { refuseWritesWhileDeleting } from './account-guard.js';
import { type AgentWrite, consentUrl } from './authorize.js';
import { pageUrl } from './mcp-overview.js';

/**
 * #273 (application_packet, manual mode): what an assistant needs to help the person apply to
 * one job, read in one go and recorded as issued. JobDeputy never submits: the person reviews the
 * filled form and clicks Submit (0013), then the assistant records it (set_application_stage).
 * It has no dependency on the self-ID answers (`VOLUNTARY`): it can't read them.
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
  /** The web app's origin, for links (none where the stack has no site). */
  site?: string;
  newId: () => string;
  now: () => Date;
}

/**
 * What the assistant is told to do with it (0013: the person submits, never JobDeputy). Until
 * record_application ships (#273), the apply is recorded with set_application_stage.
 */
export const PACKET_INSTRUCTIONS =
  'Help the person fill in the application at the apply link with these materials and answers. ' +
  'The person reviews the filled form and clicks Submit themselves: never submit it for them, and JobDeputy never does. ' +
  'Once the person says they submitted it, record it with set_application_stage (from new to applied), which records this résumé and cover letter. ' +
  'The packetId is kept for the record.';

/** The parts of a packet beyond the job, and the scope each needs (its own read tool's). */
const PART_SCOPES = {
  documents: 'documents:read',
  answers: 'profile:read',
} as const satisfies Record<string, AgentScope>;

/** #273: a packet's audit entry, naming the assistant and the company (never what was in it). */
export function agentPacketAudit(
  table: string,
  agent: { grantId: string; platform: string },
  issued: {
    jobId: string;
    packetId: string;
    resumeDocumentId?: string;
    coverLetterDocumentId?: string;
    answers: boolean;
  },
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
      entity: { type: 'job', id: issued.jobId },
      actor: 'user',
      summary: `${name} prepared an application packet for ${company}`,
      detail: {
        client: 'mcp',
        platform: agent.platform,
        grantId: agent.grantId,
        jobId: issued.jobId,
        packetId: issued.packetId,
        ...(issued.resumeDocumentId ? { resumeDocumentId: issued.resumeDocumentId } : {}),
        ...(issued.coverLetterDocumentId
          ? { coverLetterDocumentId: issued.coverLetterDocumentId }
          : {}),
        answers: issued.answers,
      },
    },
  };
}

/**
 * The packet for one of the person's jobs still at New: the job, and as far as the grant's
 * scopes reach (each part needs what its own read tool needs): the résumé and cover letter
 * applying would record (`appliedVersions`, as `changeStage` records them) with their 5-minute
 * downloads (`documents:read`), and the everyday applicant answers and saved question answers
 * (`profile:read`). A part left out is named in `missingScopes`. Never the voluntary
 * self-identification answers. Counted per grant (20 a day).
 */
export async function applicationPacket(
  userId: string,
  jobId: string,
  deps: PacketDeps,
  requestId: string,
  agent: AgentWrite,
  /** The grant's scopes. */
  scopes: ReadonlySet<string>,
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
  const withDocuments = scopes.has(PART_SCOPES.documents);
  const withAnswers = scopes.has(PART_SCOPES.answers);
  const { resume: resumeId, letter: letterId } = withDocuments ? appliedVersions(job) : {};
  const [resume, letter, applicant, questions] = await Promise.all([
    resumeId ? deps.versions.get(userId, resumeId) : undefined,
    letterId ? deps.versions.get(userId, letterId) : undefined,
    withAnswers ? deps.applicants.get(userId) : undefined,
    withAnswers ? deps.questions.get(userId) : undefined,
  ]);
  // A version pruned meanwhile (or not of its kind) is left out, as applying leaves it out.
  const resumeDoc = resume?.kind === 'resume' ? resume : undefined;
  const letterDoc = letter?.kind === 'cover_letter' ? letter : undefined;
  const [resumeView, letterView] = await Promise.all([
    resumeDoc ? documentView(userId, resumeDoc, deps) : undefined,
    letterDoc ? documentView(userId, letterDoc, deps) : undefined,
  ]);
  const packetId = deps.newId();
  const company = job.companyName ?? job.companyKey;
  const platform = isAgentPlatform(agent.platform) ? agent.platform : 'generic';
  const issued = {
    ...(resumeDoc
      ? { resumeDocumentId: resumeDoc.documentId, resumeReady: isReady(resumeDoc) }
      : {}),
    ...(letterDoc
      ? { coverLetterDocumentId: letterDoc.documentId, letterReady: isReady(letterDoc) }
      : {}),
    ...(withAnswers
      ? { questionsVersion: questions?.version ?? 0, applicantVersion: applicant?.version ?? 0 }
      : {}),
  };
  await deps.issue({
    userId,
    grantId: agent.grantId,
    platform: agent.platform,
    packetId,
    jobId,
    at: deps.now(),
    ...issued,
    perDay: platformShare(AGENT_PACKETS_PER_DAY, platform),
    audit: agentPacketAudit(
      deps.auditTable,
      agent,
      {
        jobId,
        packetId,
        ...(resumeDoc ? { resumeDocumentId: resumeDoc.documentId } : {}),
        ...(letterDoc ? { coverLetterDocumentId: letterDoc.documentId } : {}),
        answers: withAnswers,
      },
      company,
      deps.newId(),
    ),
    guard: agent.guard,
  });
  const missingScopes = Object.values(PART_SCOPES).filter((scope) => !scopes.has(scope));
  const consent = missingScopes.length
    ? consentUrl(deps.site, platform, missingScopes, userId)
    : undefined;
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
    // No tailored résumé to send: say what the person can do (the base résumé is never put in).
    ...(withDocuments && !(resumeDoc && isReady(resumeDoc))
      ? { resumeNote: noResumeNote(deps.site) }
      : {}),
    ...(withAnswers
      ? {
          applicant: applicantAnswers(applicant),
          questions: (questions?.entries ?? []).map((q) => ({
            question: q.question,
            answer: q.answer,
          })),
        }
      : {}),
    ...(missingScopes.length
      ? {
          missingScopes,
          missingNote: `Left out because this assistant isn't allowed to: ${missingScopes
            .map(
              (s) =>
                `${s === PART_SCOPES.documents ? 'the résumé and cover letter' : 'the application answers'} ("${SCOPE_LABELS[s]}")`,
            )
            .join(
              '; ',
            )}. Tell the person; they can allow it${consent ? ` at ${consent}` : ' in the JobDeputy app'}.`,
        }
      : {}),
    instructions: PACKET_INSTRUCTIONS,
  });
}

/** Its files exist: it has downloads. */
function isReady(v: GeneratedDocument): boolean {
  return v.status === 'ready' && Boolean(v.fileName);
}

function noResumeNote(site: string | undefined): string {
  const matches = pageUrl(site, 'matches');
  return `No tailored résumé is ready for this job. The person can tailor one in JobDeputy${
    matches ? ` (${matches})` : ''
  } and ask again, or send their default résumé (list_resumes shows it).`;
}

/** A version with its downloads, as get_tailoring gives them (only once its files exist). */
async function documentView(userId: string, v: GeneratedDocument, deps: PacketDeps) {
  if (!isReady(v) || !v.fileName) return { documentId: v.documentId, status: v.status };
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
