import type {
  Document,
  DocumentRepository,
  GeneratedDocument,
  Generation,
  JobRepository,
  StructuredCache,
  TailoringRepository,
} from '@jobdeputy/db';
import { type AnswerDraftsRepository, runLock } from '@jobdeputy/db';
import {
  extractJobKeywords,
  jobKeywordsTask,
  type ModelSource,
  promptVersion,
  type recordTaskMetrics,
  structureResume,
  structureResumeTask,
  type TaskResult,
} from '@jobdeputy/llm';
import {
  type AiSource,
  ANSWER_DRAFT_ERRORS,
  COVER_LETTER_ERRORS,
  cachedKeywords,
  createLogger,
  type JobKeyword,
  type OwnWordsJob,
  type StructuredResume,
  structuredKey,
  structuredResume,
  TAILORING_ERRORS,
  type TailoringError,
} from '@jobdeputy/shared';
import type { SQSRecord } from 'aws-lambda';
import type { ModelProblem } from '../ai-source.js';
import type { renderLetterDocx, renderResumeDocx } from './render-docx.js';
import type { renderLetterPdf, renderResumePdf } from './render-pdf.js';

// #51: what both kinds of generated version share in the tailoring worker: the run's
// bookkeeping (each task call stored before the next, decision 0002), how a run ends, and the
// cached steps (the base résumé structured once per file, a job's keywords once per
// description). The résumé path is tailoring-worker.ts; the cover letter's is letter.ts.

export const logger = createLogger('tailoring-worker');

/** Structure 1 + keywords 1 + tailoring (or the letter) 3 (decision 0015). */
export const TAILORING_MAX_CALLS = 5;
/** Stop starting task calls this long before Lambda's own timeout: room to render and store. */
export const SAFETY_MARGIN_MS = 20_000;

export const PDF = 'application/pdf';
export const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export interface TailoringFiles {
  /** A text file (the résumé's extracted text). */
  readText(key: string): Promise<string>;
  readJson(key: string): Promise<unknown>;
  put(key: string, body: Uint8Array | string, contentType: string): Promise<void>;
  remove(keys: string[]): Promise<void>;
}

export interface TailoringWorkerDeps {
  isBeingDeleted: (userId: string) => Promise<boolean>;
  runs: Pick<
    TailoringRepository,
    | 'claim'
    | 'get'
    | 'saveCall'
    | 'saveDraft'
    | 'saveLetterDraft'
    | 'finish'
    | 'saveKeywords'
    | 'saveMatches'
    | 'saveCoverLetter'
    | 'list'
    | 'listLetters'
    | 'deleteVersions'
    | 'claimForPruning'
  >;
  /** #160: answer-drafting runs (kept answers, the end). */
  answers: Pick<AnswerDraftsRepository, 'save' | 'end'>;
  /** Shows the message again after `seconds` (instead of the queue's visibility timeout). */
  delayRetry: (record: SQSRecord, seconds: number) => Promise<void>;
  documents: Pick<DocumentRepository, 'get' | 'saveStructured'>;
  jobs: Pick<JobRepository, 'getMany' | 'getSummaries'>;
  /** The profile's name (the résumé's fallback) and skills (evidence the user confirmed). */
  /** `email`: #479, to know a test account (`isTestAccount`). */
  profile: (userId: string) => Promise<{ name: string; skills: string[]; email?: string }>;
  /** #1267: the person's jobs in their own words, which a résumé is written from first (none
   * when the run's key was saved without agreeing to send them: `ownWordsLoader`). */
  ownWords: (userId: string, source: AiSource) => Promise<readonly OwnWordsJob[]>;
  model: (userId: string, source: AiSource) => Promise<ModelSource | ModelProblem>;
  /**
   * #479: a dev or PR stack, where the test stub is allowed (`ALLOW_TEST_AI_PROVIDER`): its test
   * accounts never reach the paid model to read an upload. Never true in prod.
   */
  allowTestProvider?: boolean;
  files: TailoringFiles;
  render: {
    pdf: typeof renderResumePdf;
    docx: typeof renderResumeDocx;
    letterPdf: typeof renderLetterPdf;
    letterDocx: typeof renderLetterDocx;
  };
  recordMetrics: typeof recordTaskMetrics;
  auditTable: string;
  newId: () => string;
  now: () => Date;
  remainingMs: () => number;
}

export type TailoringOutcome = 'skipped' | 'ready' | 'failed';

export interface Run {
  doc: GeneratedDocument;
  /** Task calls stored so far (on the version, across retries). */
  calls: number;
  generation: Generation | undefined;
  /** True while a call is being stored: an error then is ours, not the model's. */
  storing: boolean;
  /** What the run is doing: an error while the model works is the model's. */
  stage: 'setup' | 'model' | 'files';
}

type FinishOutcome = Parameters<TailoringWorkerDeps['runs']['finish']>[0]['outcome'];

const letter = (run: Run) => run.doc.kind === 'cover_letter';

/**
 * Added to the "Run ended" log line (#117): issue kinds and counts only, never an issue's
 * message, which names résumé and job terms.
 */
type RunEndedExtra = {
  issueKinds?: Record<string, number>[];
  /**
   * #165: how many of a ready tailored version's jobs have no Résumé match (copy
   * `matchesPage.tailor.scoreNone`): an upper bound on postings with nothing to score, since a
   * job whose keywords the model didn't return counts too. A count only, logged only by the
   * delivery that ended the run, so a retry or duplicate never counts a version twice.
   */
  jobsUnscored?: number;
};

/** Ends the run; false when it had ended already (another delivery ended it). */
export async function finish(
  run: Run,
  deps: TailoringWorkerDeps,
  outcome: FinishOutcome,
  summary: string,
  logged: RunEndedExtra = {},
): Promise<boolean> {
  const { doc } = run;
  const prefix = letter(run) ? 'cover_letter' : 'tailoring';
  const ended = await deps.runs.finish({
    userId: doc.userId,
    documentId: doc.documentId,
    lock: runLock(doc),
    outcome,
    audit: {
      table: deps.auditTable,
      entry: {
        auditId: deps.newId(),
        name: `${prefix}.${outcome.status === 'ready' ? 'ready' : 'failed'}`,
        entity: { type: 'document', id: doc.documentId },
        actor: 'system',
        summary,
        detail: {
          companyKey: doc.companyKey,
          ...(letter(run) ? { jobId: doc.jobIds[0] } : {}),
          calls: run.calls,
          ...(outcome.status === 'failed' ? { error: outcome.error } : {}),
        },
      },
    },
  });
  const { jobsUnscored, ...extras } = logged;
  logger.info('Run ended', {
    // Extras first: they never replace the run's own fields below.
    ...extras,
    ...(ended && jobsUnscored !== undefined ? { jobsUnscored } : {}),
    documentId: doc.documentId,
    kind: doc.kind,
    status: outcome.status,
    // #117: why a run failed, so it can be told from the logs alone.
    ...(outcome.status === 'failed' ? { error: outcome.error } : {}),
    calls: run.calls,
    ended,
  });
  return ended;
}

/**
 * Each draft's issue kinds and how many of each ({ "unsupported-keyword": 2 }), for the log of a
 * run that kept no draft (#117). Kinds only: an issue's message names résumé and job terms.
 */
export function issueKinds(attempts: readonly { issues: readonly { kind: string }[] }[]) {
  return attempts.map((a) => {
    const counts: Record<string, number> = {};
    for (const { kind } of a.issues) counts[kind] = (counts[kind] ?? 0) + 1;
    return counts;
  });
}

/** A free platform run is given back only when no model call was made. */
export async function fail(
  run: Run,
  deps: TailoringWorkerDeps,
  error: TailoringError,
  logged?: RunEndedExtra,
): Promise<TailoringOutcome> {
  // #160: a drafting run ends its own way (its AI run given back to the week and month); one
  // whose answers were kept ends ready with them, whatever stopped it after.
  if (run.doc.kind === 'answers') {
    return endAnswers(
      run,
      deps,
      run.doc.answers ? { status: 'ready' } : { status: 'failed', error },
      logged,
    );
  }
  const summary = letter(run)
    ? `Cover letter not written: ${COVER_LETTER_ERRORS[error]}`
    : `Tailored résumé not made: ${TAILORING_ERRORS[error]}`;
  const ended = await finish(
    run,
    deps,
    {
      status: 'failed',
      error,
      // A free or own-key run (#212) that made no model call. Never an edit or an assistant's
      // draft (no `platformRun`): neither is counted there.
      giveBack:
        run.calls === 0 &&
        run.doc.platformRun !== undefined &&
        run.doc.tailoring?.edit === undefined,
    },
    summary,
    logged,
  );
  return ended ? 'failed' : 'skipped';
}

/** #160: ends a drafting run, ready with its answers or failed (its audit entry and log). */
export async function endAnswers(
  run: Run,
  deps: TailoringWorkerDeps,
  outcome: { status: 'ready' } | { status: 'failed'; error: TailoringError },
  logged: RunEndedExtra = {},
): Promise<TailoringOutcome> {
  const { doc } = run;
  const ready = outcome.status === 'ready';
  const ended = await deps.answers.end({
    userId: doc.userId,
    documentId: doc.documentId,
    jobId: doc.jobIds[0] as string,
    ...(doc.aiRun ? { aiRun: doc.aiRun } : {}),
    outcome: ready
      ? outcome
      : { ...outcome, giveBack: doc.platformRun === true && run.calls === 0 },
    audit: {
      table: deps.auditTable,
      entry: {
        auditId: deps.newId(),
        name: `answers.${ready ? 'ready' : 'failed'}`,
        entity: { type: 'document', id: doc.documentId },
        actor: 'system',
        summary: ready
          ? 'Answers drafted'
          : `Answers not drafted: ${ANSWER_DRAFT_ERRORS[outcome.error]}`,
        detail: {
          jobId: doc.jobIds[0] as string,
          calls: run.calls,
          ...(ready ? {} : { error: outcome.error }),
        },
      },
    },
  });
  logger.info('Run ended', {
    ...logged,
    documentId: doc.documentId,
    kind: doc.kind,
    status: outcome.status,
    ...(ready ? {} : { error: outcome.error }),
    calls: run.calls,
    ended,
  });
  if (!ended) return 'skipped';
  return ready ? 'ready' : 'failed';
}

/** How a run makes its task calls: each stored with its tokens before the next starts. */
export function modelCalls(run: Run, deps: TailoringWorkerDeps, model: ModelSource) {
  const { userId, documentId } = run.doc;
  /** A model call: an error inside it is the model's (storing a call sets `storing`). */
  const asking = async <T>(work: () => Promise<T>): Promise<T> => {
    run.stage = 'model';
    // Left at `model` when it throws: the handler then knows whose failure it was.
    const result = await work();
    run.stage = 'setup';
    return result;
  };
  const canStart = (timeoutMs: number) =>
    run.calls < TAILORING_MAX_CALLS && deps.remainingMs() > timeoutMs + SAFETY_MARGIN_MS;
  /** Stores a task call (its tokens) before anything else happens. */
  const store = async (result: TaskResult<unknown>, groundingRejections: number) => {
    deps.recordMetrics(result, { groundingRejections });
    const { usage } = result;
    run.generation = {
      keySource: model.keySource,
      provider: model.provider,
      model: model.modelId,
      calls: (run.generation?.calls ?? 0) + usage.calls,
      inputTokens: (run.generation?.inputTokens ?? 0) + usage.inputTokens,
      outputTokens: (run.generation?.outputTokens ?? 0) + usage.outputTokens,
    };
    run.storing = true;
    await deps.runs.saveCall({
      userId,
      documentId,
      callsBefore: run.calls,
      generation: run.generation,
      usage: {
        keySource: model.keySource,
        provider: model.provider,
        modelId: model.modelId,
        task: result.task,
        ...usage,
        runs: run.calls === 0 ? 1 : 0,
      },
    });
    run.storing = false;
    run.calls += 1;
  };
  return { asking, canStart, store };
}

export type ModelCalls = ReturnType<typeof modelCalls>;

/**
 * Step 1: the base résumé as structured data, once per uploaded file (its ETag) and prompt.
 * A TailoringError when the run must end.
 */
export async function structuredBase(
  run: Run,
  deps: TailoringWorkerDeps,
  base: Document & { parsed: NonNullable<Document['parsed']> },
  profileName: string,
  model: ModelSource,
  calls: ModelCalls,
): Promise<{ resume: StructuredResume; coverage?: number; at?: string } | TailoringError> {
  const cache = base.structured;
  if (
    cache &&
    cache.eTag === base.eTag &&
    // #124: the user's own edit stays this file's copy, whatever the prompt's version.
    (cache.edited === true || cache.promptVersion === promptVersion(structureResumeTask))
  ) {
    let transient: unknown;
    const read = structuredResume.safeParse(
      await deps.files.readJson(cache.s3Key).catch((error: unknown) => {
        // Gone for good: no such key (403 AccessDenied without s3:ListBucket, as this role
        // is), or not JSON. Anything else may pass.
        if (!GONE_FOR_GOOD.has((error as Error).name)) transient = error;
        return undefined;
      }),
    );
    if (read.success) {
      return {
        resume: read.data,
        ...(cache.coverage !== undefined ? { coverage: cache.coverage } : {}),
        // #124: the copy used: a later edit of the base is seen against it.
        at: cache.createdAt,
      };
    }
    // #124: the user's own edit is never made again over their words while it may still be
    // read: a passing failure is thrown, so the queue tries again. One gone for good (no file,
    // or no longer a résumé this code reads) is replaced by a new structure below.
    if (cache.edited === true && transient !== undefined) throw transient;
  }
  const broken = cache?.edited === true && cache.eTag === base.eTag ? cache.s3Key : undefined;
  if (!calls.canStart(structureResumeTask.limits.timeoutMs)) return 'stopped';
  const text = await deps.files.readText(base.parsed.textS3Key);
  const call = await calls.asking(() => structureResume(text, profileName, model));
  await calls.store(call.result, call.grounded?.rejections ?? 0);
  if (!call.grounded) {
    // #550: the model answered with this résumé's fields, but never in a usable form. Saying it was
    // unavailable would send the person to try the same file again, for the same end. A slow model,
    // or one that wrote plain text instead, may still do better on another try.
    const { result } = call;
    const slow = result.status === 'partial' && result.reason === 'timeout';
    return result.rejectedFields && !slow ? 'resume_unreadable' : 'model_unavailable';
  }
  if (call.grounded.empty) return 'resume_unreadable';
  const at = await cacheStructured(run.doc.userId, base, call.grounded, deps, broken);
  return { resume: call.grounded.resume, coverage: call.grounded.coverage, at };
}

type KeywordJob = {
  jobId: string;
  title: string;
  description?: string;
  descriptionHash?: string;
  keywords?: { descriptionHash: string; promptVersion: string; terms: JobKeyword[] };
};

/**
 * Step 2: each job's keywords, once per description and prompt; the missing ones in one call.
 * A TailoringError when the run must end.
 */
export async function jobKeywords(
  run: Run,
  deps: TailoringWorkerDeps,
  jobs: KeywordJob[],
  model: ModelSource,
  calls: ModelCalls,
): Promise<Map<string, JobKeyword[]> | TailoringError> {
  const keywordsVersion = promptVersion(jobKeywordsTask);
  const keywords = new Map<string, JobKeyword[]>();
  for (const job of jobs) {
    const cached = cachedKeywords(job);
    if (cached) keywords.set(job.jobId, cached);
  }
  const missing = jobs.filter((j) => !keywords.has(j.jobId));
  if (missing.length === 0) return keywords;
  if (!calls.canStart(jobKeywordsTask.limits.timeoutMs)) return 'stopped';
  const call = await calls.asking(() =>
    extractJobKeywords(
      missing.map((j) => ({ title: j.title, description: j.description ?? '' })),
      model,
    ),
  );
  await calls.store(call.result, call.groundingRejections);
  if (call.result.status !== 'ok') return 'model_unavailable';
  for (const [i, job] of missing.entries()) {
    const terms = call.keywords[i];
    keywords.set(job.jobId, terms ?? []);
    // A job the model listed nothing for is asked again next run (extractJobKeywords).
    if (terms) {
      await deps.runs.saveKeywords(run.doc.userId, job.jobId, {
        descriptionHash: job.descriptionHash ?? '',
        promptVersion: keywordsVersion,
        terms,
      });
    }
  }
  return keywords;
}

/** Stores the structured copy beside the uploaded file and records it on the document. */
async function cacheStructured(
  userId: string,
  base: Document,
  grounded: { resume: StructuredResume; coverage: number; rejections: number },
  deps: TailoringWorkerDeps,
  /** #124: an edit of this file that can never be read again, replaced by this copy. */
  replacing?: string,
): Promise<string> {
  const key = structuredKey(userId, base.documentId, base.eTag as string);
  await deps.files.put(key, JSON.stringify(grounded.resume), 'application/json');
  const cache: StructuredCache = {
    s3Key: key,
    eTag: base.eTag as string,
    promptVersion: promptVersion(structureResumeTask),
    coverage: grounded.coverage,
    rejections: grounded.rejections,
    createdAt: deps.now().toISOString(),
  };
  // False when the file was replaced or deleted meanwhile: this copy (of this file version
  // only) goes too, so a deleted résumé leaves nothing behind. Recorded, it replaces the copy
  // of an earlier upload, which goes.
  const saved = replacing
    ? await deps.documents.saveStructured(userId, base.documentId, cache, replacing)
    : await deps.documents.saveStructured(userId, base.documentId, cache);
  if (!saved) {
    await deps.files.remove([key]);
  } else if (base.structured && base.structured.s3Key !== key) {
    await deps.files.remove([base.structured.s3Key]);
  }
  return cache.createdAt;
}

/** #124: S3 and parse errors that mean a structured copy can never be read (never retried). */
const GONE_FOR_GOOD = new Set(['NoSuchKey', 'AccessDenied', 'NotFound', 'SyntaxError']);

/** The uploaded base résumé, when it can be tailored from (ready, with text, an ETag). */
export function usableBase(
  base: Document | undefined,
): (Document & { parsed: NonNullable<Document['parsed']> }) | undefined {
  if (base?.status !== 'ready' || !base.parsed || base.parsed.noText || !base.eTag)
    return undefined;
  return base as Document & { parsed: NonNullable<Document['parsed']> };
}

/** "Sam Example – Example Cloud.pdf", safe as a download name. */
export function versionFileName(name: string, company: string, what?: string): string {
  const title = what ? `${name} – ${what} – ${company}` : `${name} – ${company}`;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: removing them is the point.
  const safe = title.replace(/[/\\"\u0000-\u001f]/g, '_').replace(/\s+/g, ' ');
  return `${safe.slice(0, 190).trim()}.pdf`;
}

/**
 * Keeps the newest `kept` ended versions in `versions` (newest first) and deletes the rest,
 * except any applied with (#125): one marked (`appliedJobIds`, never counted toward `kept`),
 * or one its job records (`appliedResumeId`, `appliedCoverLetterId`: applied before versions
 * were marked; kept, but counted). Each one is claimed first (only if still unmarked; a stage
 * change then can't mark it), then its files are removed, then its item: a failure leaves the
 * claimed item for the next prune, never files without one. Returns how many were deleted.
 */
export async function pruneVersions(
  userId: string,
  versions: GeneratedDocument[],
  kept: number,
  keysOf: (userId: string, documentId: string) => { json: string; pdf: string; docx: string },
  deps: Pick<TailoringWorkerDeps, 'runs' | 'jobs' | 'files'>,
  /** #287: the drafts' window: a draft used meanwhile is never claimed. */
  { drafts = false }: { drafts?: boolean } = {},
): Promise<number> {
  const old = versions
    .filter((v) => (v.status === 'ready' || v.status === 'failed') && !v.appliedJobIds?.size)
    .slice(kept);
  if (old.length === 0) return 0;
  const jobIds = [...new Set(old.flatMap((v) => v.jobIds))];
  // Their summaries only (no descriptions): enough to see what each recorded.
  const jobs = jobIds.length > 0 ? await deps.jobs.getSummaries(userId, jobIds) : [];
  const recorded = new Set(jobs.flatMap((j) => [j.appliedResumeId, j.appliedCoverLetterId]));
  let deleted = 0;
  for (const { documentId } of old) {
    if (recorded.has(documentId)) continue;
    if (!(await deps.runs.claimForPruning(userId, documentId, { unusedDraft: drafts }))) continue;
    const keys = keysOf(userId, documentId);
    await deps.files.remove([keys.json, keys.pdf, keys.docx]);
    deleted += (await deps.runs.deleteVersions(userId, [documentId])).length;
  }
  return deleted;
}

/**
 * The run's model, as its version names it. #273: a version with no `aiSource` (an assistant's
 * draft, which the MCP server puts without one) or `none` never gets one, whatever else it
 * carries: no model run is started for it (it ends stopped), so a wrong put can't spend.
 */
export async function runModel(
  run: Run,
  deps: Pick<TailoringWorkerDeps, 'model'>,
): Promise<ModelSource | ModelProblem | 'stopped'> {
  const source = run.doc.aiSource;
  if (source === undefined || source === 'none') return 'stopped';
  return deps.model(run.doc.userId, source);
}
