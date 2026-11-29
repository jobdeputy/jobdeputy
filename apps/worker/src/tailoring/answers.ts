import { isHidden } from '@jobdeputy/db';
import { answerDraftsTask, writeAnswerDrafts } from '@jobdeputy/llm';
import { isTailoringStale, type JobKeyword } from '@jobdeputy/shared';
import { letterResume } from './letter.js';
import {
  endAnswers,
  fail,
  issueKinds,
  jobKeywords,
  modelCalls,
  type Run,
  structuredBase,
  TAILORING_MAX_CALLS,
  type TailoringOutcome,
  type TailoringWorkerDeps,
  usableBase,
} from './run.js';

// #160: one drafting run (`kind: answers`): a form's open questions answered from the person's
// résumé (the company's ready tailored version the API chose, else the base, structured once
// per file) and the job: what JobDeputy holds (with its keywords, once per description) for a
// job in the list, else the posting as the page showed it. Then the drafts: one call and at most
// two repairs (writeAnswerDrafts). At most TAILORING_MAX_CALLS task calls in all.

export async function writeAnswers(run: Run, deps: TailoringWorkerDeps): Promise<TailoringOutcome> {
  const { doc } = run;
  const { userId } = doc;
  const jobId = doc.jobIds[0] as string;

  // A message back after the run went stale: it ends here, without another model call.
  // A retry after the answers were kept: end the run with them, without a model call.
  if (doc.answers) return endAnswers(run, deps, { status: 'ready' });
  if (isTailoringStale(doc.createdAt, deps.now())) return fail(run, deps, 'stopped');
  if (run.calls >= TAILORING_MAX_CALLS) return fail(run, deps, 'stopped');
  const questions = (doc.questions ?? []).map(({ id, question, maxChars }) => ({
    id,
    question,
    ...(maxChars !== undefined ? { maxChars } : {}),
  }));
  // Never stored so by the API (at least one question): nothing to draft.
  if (questions.length === 0) return fail(run, deps, 'stopped');

  // The job: the one in the list (open and shown), else the posting as the page showed it.
  const listed = (await deps.jobs.getMany(userId, [jobId])).find(
    (j) => j.closedAt === undefined && !isHidden(j),
  );
  if (!listed && !doc.posting) return fail(run, deps, 'no_jobs');
  const companyName = doc.companyName?.trim() || listed?.companyName?.trim() || undefined;
  if (!companyName) return fail(run, deps, 'no_company');

  const model = await deps.model(userId, doc.aiSource);
  if (typeof model === 'string') return fail(run, deps, model);
  const profile = await deps.profile(userId);
  const calls = modelCalls(run, deps, model);

  // 1. The résumé: the tailored version's, else the base structured (cached per file).
  const base = usableBase(await deps.documents.get(userId, doc.baseDocumentId));
  let resume = (await letterResume(run, deps, base))?.resume;
  if (!resume) {
    if (!base) return fail(run, deps, 'no_resume');
    const structuring = await structuredBase(run, deps, base, profile.name, model, calls);
    if (typeof structuring === 'string') return fail(run, deps, structuring);
    resume = structuring.resume;
  }

  // 2. The job: a listed one with its description, and its keywords (once per description and
  // prompt); otherwise the page's text, without keywords.
  let job: { title: string; description: string; keywords: JobKeyword[] };
  if (listed?.description?.trim()) {
    const keywords = await jobKeywords(run, deps, [listed], model, calls);
    if (typeof keywords === 'string') return fail(run, deps, keywords);
    job = {
      title: listed.title,
      description: listed.description ?? '',
      keywords: keywords.get(jobId) ?? [],
    };
  } else {
    job = {
      title: listed?.title ?? doc.posting?.title ?? '',
      description: doc.posting?.description ?? '',
      keywords: [],
    };
  }

  // 3. The drafts: every question at once, then repairs of the failing ones; each checked.
  const run3 = await calls.asking(() =>
    writeAnswerDrafts(
      {
        company: companyName,
        resume,
        evidence: profile.skills,
        job,
        questions,
        // The person's saved answers (#119) as their voice: a follow-up (the worker then reads
        // `users` QUESTIONS, a grant of its own); the task takes them when given.
        voice: [],
      },
      model,
      {
        canStart: () => calls.canStart(answerDraftsTask.limits.timeoutMs),
        onCall: (attempt) =>
          calls.store(attempt.result, Object.values(attempt.issues).flat().length),
      },
    ),
  );
  if (run3.attempts.length === 0) return fail(run, deps, 'stopped');
  if (!run3.attempts.some((a) => a.result.status === 'ok')) {
    return fail(run, deps, 'model_unavailable', {
      issueKinds: issueKinds(
        run3.attempts.map((a) => ({ issues: Object.values(a.issues).flat() })),
      ),
    });
  }
  // Every answer checked out dishonest or empty: nothing to fill, and the person is told why.
  if (Object.values(run3.answers).every((a) => a === null)) {
    return fail(run, deps, 'no_honest_draft', {
      issueKinds: issueKinds(
        run3.attempts.map((a) => ({ issues: Object.values(a.issues).flat() })),
      ),
    });
  }
  // Kept once before the run ends: a retry from here ends it with them (no model call). A
  // duplicate delivery whose answers come second ends the run with the first's (the other may
  // have died before its end; `end` is false, and this skipped, if it had ended already).
  run.stage = 'files';
  const kept = await deps.answers.save(userId, doc.documentId, run3.answers, run3.status);
  if (kept) run.doc = { ...doc, answers: run3.answers, answersResult: run3.status };
  return endAnswers(run, deps, { status: 'ready' });
}
