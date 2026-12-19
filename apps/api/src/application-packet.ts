import {
  type AgentPacket,
  type Applicant,
  type ApplicantRepository,
  type AuditWrite,
  AutoApplyCapError,
  type AutoApplyRepository,
  appliedVersions,
  type CompanyApplicationsRepository,
  CooldownChangedError,
  type CooldownRead,
  type CooldownRule,
  cooldownKeys,
  cooldownTimes,
  type GeneratedDocument,
  type Grant,
  heldForJob,
  type IssueAgentPacket,
  type Job,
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
import { cooldownUntil } from '@jobdeputy/shared/applications';
import {
  type AutoApplyPauseReason,
  type AutoApplyRefusal,
  autoApplyEligible,
  autoApplyRefusals,
  autoApplyStatus,
  rulesOf,
} from '@jobdeputy/shared/auto-apply';
import {
  AGENT_PACKETS_PER_DAY,
  AGENT_PLATFORMS,
  type AgentScope,
  isAgentPlatform,
  platformShare,
  SCOPE_LABELS,
} from '@jobdeputy/shared/grants';
import { workdayCompanyName } from '@jobdeputy/shared/workday-board';
import { refuseWritesWhileDeleting } from './account-guard.js';
import { type AgentWrite, consentUrl } from './authorize.js';
import { pageUrl } from './mcp-overview.js';

/**
 * #273 (application_packet, manual mode): what an assistant needs to help the person apply to
 * one job, read in one go and recorded as issued. JobDeputy never submits: the person reviews the
 * filled form and clicks Submit (0013), then the assistant records it (record_application).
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
  /** #249: what an automatic packet also reads and reserves (none: auto mode is refused). */
  auto?: AutoPacketDeps;
}

/** #249 (0028): an automatic packet's own reads and its reservation. */
export interface AutoPacketDeps {
  autoApply: Pick<AutoApplyRepository, 'read' | 'sweepExpired' | 'usedToday' | 'reserveItems'>;
  /** #529: the cooldown items read for the job, and the hold written with its reservation. */
  companyApplied: Pick<CompanyApplicationsRepository, 'readFor' | 'holdItems'>;
  /** 0013's company cooldown (the admin's limits). */
  cooldown: () => Promise<CooldownRule>;
  /** The sites that allow automated submits (`AUTO_SUBMIT_SITES`; tests pass their own). */
  sites: readonly string[];
  /** A pause's audit entry (an expired reservation found). */
  pauseAudit: (agent: AgentWrite, reason: AutoApplyPauseReason) => AuditWrite;
}

/** #249: an automatic packet asked for: the questions the form asks, and the grant as allowed. */
export interface AutoMode {
  questions: string[];
  grant: Grant;
}

/** What the assistant is told with an automatic packet (0028: it submits; JobDeputy never does). */
export const AUTO_PACKET_INSTRUCTIONS =
  'Auto-apply is on for you: you may submit this application at the apply link without asking the person, using exactly these materials and the saved answers. ' +
  'Once it is submitted, call record_application with this jobId, packetId and autoApplyId within the hour. ' +
  'If submitting fails, call report_auto_apply_failure with the autoApplyId: auto-apply then pauses until the person turns it on again.';

/** What the assistant is told to do with it (0013: the person submits, never JobDeputy). */
export const PACKET_INSTRUCTIONS =
  'Help the person fill in the application at the apply link with these materials and answers. ' +
  'The person reviews the filled form and clicks Submit themselves: never submit it for them, and JobDeputy never does. ' +
  'Once the person says they submitted it, call record_application with this jobId and packetId: it records the application with this résumé and cover letter, and keeps the packet with it.';

/** #385: how a brought job reached the person (its matched apply page is the deputy's guess). */
const BROUGHT: ReadonlySet<string> = new Set(['pasted', 'agent']);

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
  /** #249: an automatic packet (every 0028 check, a reservation), else a manual one. */
  auto?: AutoMode,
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
  const checked = auto ? await autoChecks(userId, job, deps, agent, scopes, auto) : undefined;
  if (checked && 'refusals' in checked) return confirmRequired(checked.refusals, requestId);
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
  const at = deps.now();
  const reserved =
    checked && deps.auto
      ? deps.auto.autoApply.reserveItems({
          userId,
          grant: { grantId: agent.grantId, platform: agent.platform },
          autoApplyId: deps.newId(),
          jobId,
          packetId,
          dailyCap: checked.dailyCap,
          at,
          // #529: the companies its hold is on (#518: a matched brought job's board too).
          companyKeys: cooldownKeys(job),
        })
      : undefined;
  // The approved résumé checked is the one issued: one pruned since the check isn't sent.
  if (checked && resumeDoc?.documentId !== checked.resumeId) {
    return confirmRequired(['resume_not_approved'], requestId);
  }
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
  // #529: the reservation holds the company's cooldown in its own transaction, at the versions
  // the check read: another application or reservation for this employer meanwhile fails it, and
  // the cooldown is read and checked again (at most HOLD_TRIES reads in all).
  let cooldownRead = checked?.cooldown;
  for (let tries = 1; ; tries++) {
    const hold =
      reserved && deps.auto && cooldownRead
        ? deps.auto.companyApplied.holdItems(
            userId,
            cooldownRead,
            reserved.reservation.autoApplyId,
            {
              jobId,
              reservedAt: reserved.reservation.reservedAt,
              expiresAt: reserved.reservation.expiresAt,
            },
            at,
          )
        : undefined;
    try {
      await issue(hold);
      break;
    } catch (error) {
      // Taken meanwhile by another automatic packet: the day's cap, as the check would say.
      if (error instanceof AutoApplyCapError) return confirmRequired(['daily_cap'], requestId);
      if (!(error instanceof CooldownChangedError) || !deps.auto || !checked) throw error;
      if (tries >= HOLD_TRIES) return confirmRequired(['cooling_down'], requestId);
      cooldownRead = await deps.auto.companyApplied.readFor(userId, job);
      // The same checks as autoChecks' on the items read again: another packet for this job that
      // won the race is already_reserved; another job's, the cooldown.
      const again: AutoApplyRefusal[] = [
        ...(coolingDown(cooldownRead, job.jobId, checked.rule, at)
          ? ['cooling_down' as const]
          : []),
        ...(heldForJob(cooldownRead, job.jobId, at) ? ['already_reserved' as const] : []),
      ];
      if (again.length) return confirmRequired(again, requestId);
    }
  }
  async function issue(hold: IssueAgentPacket['hold']) {
    await deps.issue({
      userId,
      grantId: agent.grantId,
      platform: agent.platform,
      packetId,
      jobId,
      at,
      ...(reserved ? { reserve: reserved.items } : {}),
      ...(hold ? { hold } : {}),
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
  }
  const missingScopes = Object.values(PART_SCOPES).filter((scope) => !scopes.has(scope));
  const consent = missingScopes.length
    ? consentUrl(deps.site, platform, missingScopes, userId)
    : undefined;
  return json(200, {
    packetId,
    job: {
      jobId,
      title: job.title,
      // #576: a Workday job with no name is named by its tenant here (the audit keeps the key).
      company: job.companyName ?? workdayCompanyName(job.companyKey) ?? company,
      locations: job.locations,
      // #385: absent on a job the person brought without a link.
      ...(job.jobUrl !== undefined ? { jobUrl: job.jobUrl } : {}),
      // #385: an automatic packet for a brought job goes only to the person's own link (the one
      // the checks saw), never to the deputy's matched apply page.
      ...(job.applyUrl && !(checked && job.origin !== undefined && BROUGHT.has(job.origin))
        ? { applyUrl: job.applyUrl }
        : {}),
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
    ...(reserved
      ? {
          autoApplyId: reserved.reservation.autoApplyId,
          expiresAt: reserved.reservation.expiresAt,
          instructions: AUTO_PACKET_INSTRUCTIONS,
        }
      : { instructions: PACKET_INSTRUCTIONS }),
  });
}

/** #249: the tool error an automatic packet that failed a check answers with (no packet issued). */
function confirmRequired(reasons: AutoApplyRefusal[], requestId: string): HttpResponse {
  return problem(409, 'Ask the person', {
    detail:
      'This application can’t go automatically. Ask the person, and use application_packet without mode for them to review and submit it.',
    code: 'confirm_required',
    reasons,
    requestId,
  });
}

/**
 * #249 (0028): every check an automatic packet must pass, read for this job: expired reservations
 * swept first (their slots freed, auto-apply paused), then the state, scopes, scores, the
 * person's lists, the form's questions against the saved answers, the site, the approved résumé,
 * the company cooldown and the day's cap. The reasons that failed, or what the reservation needs.
 */
async function autoChecks(
  userId: string,
  job: Job,
  deps: PacketDeps,
  agent: AgentWrite,
  scopes: ReadonlySet<string>,
  auto: AutoMode,
): Promise<
  | { refusals: AutoApplyRefusal[] }
  | {
      dailyCap: number;
      resumeId: string | undefined;
      /** #529: the cooldown items as checked: their versions go in the reservation's transaction. */
      cooldown: CooldownRead[];
      rule: CooldownRule;
    }
> {
  const grant = auto.grant;
  if (!deps.auto || !autoApplyEligible(agent.platform)) return { refusals: ['not_on'] };
  const own = { grantId: agent.grantId, platform: agent.platform };
  await deps.auto.autoApply.sweepExpired(
    userId,
    own,
    grant.autoApply?.enabledAt,
    deps.auto.pauseAudit(agent, 'reservation_expired'),
  );
  const rule = await deps.auto.cooldown();
  const resumeId = appliedVersions(job).resume;
  const [read, used, applied, questions, resume] = await Promise.all([
    deps.auto.autoApply.read(userId, agent.grantId, { reservations: true }),
    deps.auto.autoApply.usedToday(userId, agent.grantId),
    // #518: a matched brought job's board counts too; #529: and the packets reserved for them.
    deps.auto.companyApplied.readFor(userId, job),
    deps.questions.get(userId),
    resumeId ? deps.versions.get(userId, resumeId) : undefined,
  ]);
  const status = autoApplyStatus({
    platform: agent.platform,
    active: true,
    ...(grant.autoApply ? { setting: grant.autoApply } : {}),
    ...(read.progress ? { progress: read.progress } : {}),
    ...(read.personReset ? { personReset: read.personReset } : {}),
    ...(read.expiredAt ? { expiredAt: read.expiredAt } : {}),
  });
  const rules = rulesOf(grant.autoApply);
  const now = deps.now();
  const refusals = autoApplyRefusals({
    state: status.state,
    scopes,
    rules,
    job: {
      title: job.title,
      companyKey: job.companyKey,
      ...(job.companyName ? { companyName: job.companyName } : {}),
      locations: job.locations,
      // #385: a brought job's matched apply page is the deputy's match, not the person's choice:
      // auto apply goes only to the link they gave (a matched one needs them to apply).
      ...(job.applyUrl && !(job.origin !== undefined && BROUGHT.has(job.origin))
        ? { applyUrl: job.applyUrl }
        : {}),
      ...(job.jobUrl ? { jobUrl: job.jobUrl } : {}),
      ...(job.agentRating ? { agentScore: job.agentRating.score } : {}),
      // The ATS match of the résumé the job applies with, only while it is that one's.
      ...(job.match && job.match.resumeDocumentId === resumeId
        ? { atsScore: job.match.score }
        : {}),
    },
    questions: auto.questions,
    saved: (questions?.entries ?? []).map((q) => q.question),
    sites: deps.auto.sites,
    resume:
      resume?.kind === 'resume'
        ? { ready: isReady(resume), approved: resume.approvedAt !== undefined }
        : undefined,
    // The job's own entry never counts against it. #529, #531: another job's packet still out
    // counts as an application: auto-apply counts holds; the stage change counts applications
    // only.
    coolingDown: coolingDown(applied, job.jobId, rule, now),
    // #529: and another packet for this very job still out (a call repeated after a timeout).
    alreadyReserved: heldForJob(applied, job.jobId, now),
    usedToday: used,
  });
  return refusals.length
    ? { refusals }
    : { dailyCap: rules.dailyCap, resumeId, cooldown: applied, rule };
}

/** #529: tries at holding the cooldown over changes made meanwhile (each one reads again). */
const HOLD_TRIES = 3;

/** #529: the company cools down for this job: applications and running holds of other jobs. */
function coolingDown(reads: CooldownRead[], jobId: string, rule: CooldownRule, now: Date): boolean {
  const times = cooldownTimes(
    reads.map((read) => read.current),
    jobId,
    now,
    rule.days,
  );
  return cooldownUntil(times, now, rule.limit, rule.days) !== undefined;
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
