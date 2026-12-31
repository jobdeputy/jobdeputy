import type { DocumentRepository, Job, JobRepository, ProfileRepository } from '@jobdeputy/db';
import {
  type ModelSource,
  type PracticeJob,
  practiceReader,
  practiceRun,
  type runChat,
} from '@jobdeputy/llm';
import {
  type CrawlLimitsConfig,
  type HttpResponse,
  problem,
  type StructuredResume,
  structuredResume,
  TAILORING_ERRORS,
  tailoringKeys,
} from '@jobdeputy/shared';
import { boardCompanyName } from '@jobdeputy/shared/board-name';
import {
  LOW_COST_PRACTICE_STEPS_PER_DAY,
  PRACTICE_PATH,
  PRACTICE_QUESTIONS,
  PRACTICE_STEPS_PER_DAY,
  type PracticeOutput,
  type PracticeRequest,
  practiceRequest,
} from '@jobdeputy/shared/practice';
import type { APIGatewayProxyEvent } from 'aws-lambda';
import {
  type Accepted,
  type AnswerDeps,
  type AnswerEvent,
  type AnswerKind,
  answerStream,
  type Open,
} from './answer-stream.js';
import { type ChatReplyDeps, countTokens, tokens } from './chat-reply.js';
import { structuredOf } from './documents.js';
import { defaultResume } from './generation.js';
import { isAppliedTo } from './interview-packet.js';
import {
  type PracticeFailure,
  practiceFailureProblem,
  practiceKeyProblem,
  tooMuchPractice,
} from './practice-problems.js';

/**
 * #1213 (decision 0038): `POST /chat/practice`, one step of an interview practice for a job the
 * person applied to (docs/flows/practice.md): the questions, the feedback on an answer, or the
 * summary, streamed on their own key. Never logged or stored: the questions, the answers, the
 * feedback.
 */
export interface PracticeDeps extends AnswerDeps {
  jobs: Pick<JobRepository, 'getMany'>;
  documents: Pick<DocumentRepository, 'list'>;
  profiles: Pick<ProfileRepository, 'get'>;
  /** A résumé's sections (JSON): a tailored version's, or the default one's structured copy. */
  readJson: (key: string) => Promise<unknown>;
  model: (key: Accepted<unknown>['key'], step: PracticeRequest['step']) => Promise<ModelSource>;
  run: typeof runChat;
  recordMetrics: ChatReplyDeps['recordMetrics'];
  recordUsage: ChatReplyDeps['recordUsage'];
  logger: ChatReplyDeps['logger'];
}

type Ready = Accepted<PracticeRequest> & { job: PracticeJob };

export const answerPractice = (
  event: APIGatewayProxyEvent,
  open: Open,
  deps: PracticeDeps,
): Promise<void> => answerStream(event, open, deps, practiceKind(deps));

const practiceKind = (
  deps: PracticeDeps,
): AnswerKind<PracticeRequest, Ready, PracticeOutput, PracticeFailure> => ({
  name: 'Practice step',
  path: PRACTICE_PATH,
  schema: practiceRequest,
  perDay: practiceStepsPerDay,
  keyProblem: practiceKeyProblem,
  tooMany: tooMuchPractice,
  ready: async (accepted) => {
    const { userId, request, requestId } = accepted;
    const found = await practiceJob(userId, request.jobId, deps, requestId);
    return 'refused' in found ? found : { ready: { ...accepted, job: found } };
  },
  reply: (ready, signal) => practiceReply(ready, signal, deps),
  failureProblem: practiceFailureProblem,
});

export const practiceStepsPerDay = ({ costMode }: Pick<CrawlLimitsConfig, 'costMode'>): number =>
  costMode === 'normal' ? PRACTICE_STEPS_PER_DAY : LOW_COST_PRACTICE_STEPS_PER_DAY;

/**
 * The job and the résumé to practise with: the one the job was applied to with, else (none was
 * recorded, or it is gone) the default one. Each field of the job is picked by name: never its
 * contact or note, which no model may read. A job never applied to answers as one that isn't theirs.
 */
export async function practiceJob(
  userId: string,
  jobId: string,
  deps: Pick<PracticeDeps, 'jobs' | 'documents' | 'profiles' | 'readJson'>,
  requestId: string,
): Promise<PracticeJob | { refused: HttpResponse }> {
  const refuse = (status: number, title: string, code: string, detail: string) => ({
    refused: problem(status, title, { detail, code, requestId }),
  });
  const [job] = await deps.jobs.getMany(userId, [jobId]);
  if (!job || !isAppliedTo(job)) {
    return refuse(404, 'Not found', 'practice-no-job', "This isn't a job you applied to.");
  }
  if (!job.description?.trim()) {
    return refuse(
      422,
      'No posting text',
      'practice-no-posting',
      "We don't have this job's posting text, so there is nothing to practise from.",
    );
  }
  const [applied, profile] = await Promise.all([
    appliedResume(userId, job, deps),
    deps.profiles.get(userId),
  ]);
  let resume = applied;
  if (!resume) {
    const base = await defaultResume(userId, deps);
    if (!base) {
      const detail = TAILORING_ERRORS.no_resume;
      return refuse(422, 'No résumé to practise with', 'practice-no-resume', detail);
    }
    resume = await structuredOf(base, deps);
  }
  if (!resume) {
    return refuse(
      409,
      'Your résumé isn’t read yet',
      'practice-resume-not-read',
      "Your default résumé hasn't been read into sections yet. Tailor a résumé once in JobDeputy, then practise.",
    );
  }
  return {
    title: job.title,
    company: job.companyName ?? boardCompanyName(job.companyKey) ?? 'the company',
    description: job.description,
    resume,
    confirmedSkills: profile?.skills ?? [],
  };
}

/** The tailored résumé the job records it was sent with, or undefined: none, or it is gone. */
async function appliedResume(
  userId: string,
  job: Pick<Job, 'appliedResumeId'>,
  deps: Pick<PracticeDeps, 'readJson'>,
): Promise<StructuredResume | undefined> {
  if (!job.appliedResumeId) return undefined;
  try {
    const json = await deps.readJson(tailoringKeys(userId, job.appliedResumeId).json);
    return structuredResume.safeParse(json).data;
  } catch (error) {
    // Without a right to list the bucket, S3 answers a file that is gone with a refusal.
    if (['NoSuchKey', 'AccessDenied', 'SyntaxError'].includes((error as Error).name)) {
      return undefined;
    }
    throw error;
  }
}

/** A step's answer by the person's own model, read into what the web app shows as it is written. */
async function* practiceReply(
  { userId, key, request, job }: Ready,
  signal: AbortSignal,
  deps: PracticeDeps,
): AsyncGenerator<AnswerEvent<PracticeOutput, PracticeFailure>> {
  const source = await deps.model(key, request.step);
  const at = deps.now();
  const reader = practiceReader(request.step);
  let given = 0;
  let saidPartial = false;
  const count = (shown: PracticeOutput[]) => {
    given += shown.length;
    return shown;
  };
  for await (const event of deps.run({ ...practiceRun(job, request), signal }, source)) {
    if (event.type === 'text') yield* count(reader.push(event.text));
    else if (event.type === 'notice') {
      saidPartial = true;
      yield event;
    } else if (event.type === 'usage') yield { type: 'usage', usage: tokens(event.usage) };
    else {
      const { result } = event;
      // One that was cut off or broke off ends in half a line, which isn't shown as a whole one.
      if (result.status === 'ok') yield* count(reader.end());
      deps.recordMetrics(result);
      yield { type: 'usage', usage: tokens(result.usage) };
      if (event.type === 'error') yield { type: 'error', reason: event.reason };
      else if (given === 0) yield { type: 'error', reason: 'no-answer' };
      else if (request.step === 'questions' && given < PRACTICE_QUESTIONS && !saidPartial) {
        yield { type: 'notice', notice: 'partial' };
      }
      await countTokens(userId, at, result, deps);
    }
  }
}
