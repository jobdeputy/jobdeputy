import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { AI_MODEL_PATH } from '@/components/app-shell.tsx';
import {
  AppliedButton,
  ApplyFailure,
  type Applying,
  ApplyLink,
  ApplyNotes,
  ApplyQuestion,
  FillForm,
  useApplying,
} from '@/components/jobs/apply-actions.tsx';
import { useChooseDraft } from '@/components/jobs/assistant-draft.tsx';
import { momentHere } from '@/components/jobs/cooldown.ts';
import {
  type JobFacts,
  type JobStage,
  jobNextStep,
  type MainAction,
} from '@/components/jobs/job-next-step.ts';
import { focusFreed } from '@/components/jobs/job-sheet-focus.ts';
import { useLookedAt } from '@/components/jobs/resume-preview.tsx';
import type { TailorRun } from '@/components/jobs/tailor-run.ts';
import {
  Alert,
  QUIET_BUTTON,
  QuickDownload,
  ResumeReview,
  RunNotes,
} from '@/components/jobs/tailor-section.tsx';
import { refusalText } from '@/components/setup/parts.tsx';
import { Button, buttonVariants } from '@/components/ui/button.tsx';
import { Spinner } from '@/components/ui/spinner.tsx';
import { copy, fill } from '@/copy/index.ts';
import { aiModelQuery } from '@/lib/api/ai.ts';
import { draftedByName } from '@/lib/api/drafts.ts';
import { ApiError, isFinal, useApi } from '@/lib/api/index.ts';
import { fitOf, type JobSummary, useJob } from '@/lib/api/jobs.ts';
import { READY_SCORE } from '@/lib/api/tailorings.ts';
import { followLink } from '@/lib/router.ts';
import { cn } from '@/lib/utils.ts';

const text = copy.matchesPage.next;
const tailorText = copy.matchesPage.tailor;
const draftText = copy.matchesPage.draft;
const applyText = copy.matchesPage.apply;

const MAIN_LINK = cn(buttonVariants({ size: 'lg' }), 'no-underline');
const QUIET_LINK = cn(buttonVariants({ variant: 'outline' }), QUIET_BUTTON);

/**
 * #854: the top of a job's pane in Matches: where the job stands, in words, and one main button
 * for the next step (`jobNextStep`, a fixed rule); then, quieter, the other ways on: applying
 * without tailoring, the résumé's download, the form filled. Nothing here applies for the
 * person, and a résumé is tailored only on their click.
 *
 * The words are a status region, so a new stage is read out. The focus is never dropped: when the
 * main button goes with its stage, the words that replace it take it; a closed Preview hands it to
 * the main button of the stage it left.
 */
export function NextStep({
  run,
  onClose,
  ...applying
}: Applying & {
  run: TailorRun;
  /** Closes the pane: what is left to do with a closed job. */
  onClose: () => void;
}) {
  const { job } = applying;
  const { ready, offer } = run;
  const apply = useApplying(applying);
  const facts = useJobFacts(job, run, apply.asking, apply.until !== undefined);
  const { stage, main } = jobNextStep(facts);
  const titleId = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  // What the Preview opened here shows: it stays with its résumé while its stage moves on.
  const [reviewing, setReviewing] = useState<'resume' | 'draft'>('resume');
  const [open, setOpen] = useState(false);
  const review = reviewing === 'draft' ? (offer.ready ?? ready) : ready;
  // The main button goes with its stage: whether it had the focus, read before the change is drawn.
  const [drawn, setDrawn] = useState(stage);
  const hadFocus = useRef(false);
  if (drawn !== stage) {
    setDrawn(stage);
    hadFocus.current = slot.current?.contains(document.activeElement) ?? false;
  }
  useLayoutEffect(() => {
    if (!hadFocus.current) return;
    hadFocus.current = false;
    if (focusFreed()) title.current?.focus();
  });
  // A start refused from the résumé's section, further down: why is said here, so it is shown.
  const box = useRef<HTMLElement>(null);
  const refused = run.refusal?.count;
  useEffect(() => {
    if (refused !== undefined) box.current?.scrollIntoView({ block: 'nearest' });
  }, [refused]);
  const asking = stage === 'asking';
  // Without a résumé of theirs; not said until that is known.
  const untailored = facts.resumes === 'read' && !ready;
  const draftName = draftedByName(offer.ready?.draftedBy, draftText.someone);
  return (
    <section
      ref={box}
      aria-labelledby={titleId}
      data-stage={stage}
      className="grid gap-3 rounded-[18px] border border-green-line bg-green-wash p-4"
    >
      {asking && <ApplyQuestion apply={apply} titleId={titleId} />}
      {/* One element for every stage, so a new one is read out as its words change. */}
      <div
        id={run.statusId}
        role="status"
        className={
          asking && !run.working && !run.failed && !run.startingSaid ? 'sr-only' : 'grid gap-1'
        }
      >
        {asking ? (
          run.working && <p className="m-0 text-sm text-ink-soft">{workingTitle(run)}</p>
        ) : (
          <>
            <h3
              id={titleId}
              ref={title}
              tabIndex={-1}
              className="m-0 flex items-center gap-2 text-lg/snug font-[700] text-ink outline-none [overflow-wrap:anywhere]"
            >
              {stage === 'tailoring' && <Spinner />}
              {titleOf(stage, job, run)}
            </h3>
            <StageLine stage={stage} job={job} run={run} facts={facts} />
          </>
        )}
        {stage !== 'failed' && <RunNotes run={run} />}
        {run.usedSaid && <p className="m-0 text-sm text-ink-soft">{run.usedSaid}</p>}
      </div>
      {main && !asking && (
        <div ref={slot} className="grid justify-items-start max-sm:justify-items-stretch">
          {main === 'apply' ? (
            <ApplyLink apply={apply} className={MAIN_LINK}>
              {applyText.manual}
            </ApplyLink>
          ) : main === 'applied' ? (
            <AppliedButton apply={apply} />
          ) : main === 'use-draft' ? (
            <UseDraft run={run} name={draftName} />
          ) : (
            <MainButton
              main={main}
              run={run}
              onReview={(what) => {
                setReviewing(what);
                setOpen(true);
              }}
              onClose={onClose}
            />
          )}
        </div>
      )}
      <Alert said={run.refusal} />
      <ApplyFailure apply={apply} />
      <div className="grid gap-1">
        <div className="flex flex-wrap items-center gap-x-5">
          {main !== 'apply' && stage !== 'no-link' && (
            <ApplyLink apply={apply} className={QUIET_LINK}>
              {untailored ? text.withoutTailoring : applyText.manual}
            </ApplyLink>
          )}
          {ready && <QuickDownload version={ready} />}
          <FillForm apply={apply} className={QUIET_BUTTON} />
        </div>
        <ApplyNotes apply={apply} />
      </div>
      {review && (
        <ResumeReview
          version={review}
          company={run.company}
          {...(review.documentId === offer.ready?.documentId
            ? { title: fill(draftText.previewTitle, { name: draftName, company: run.company }) }
            : {})}
          open={open}
          onOpenChange={setOpen}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            (slot.current?.querySelector<HTMLElement>('a, button') ?? title.current)?.focus();
          }}
        />
      )}
    </section>
  );
}

/** What the pane has, as the rule asks for it. Nothing is read that it doesn't read already, but
 * the person's AI setting once the month's free résumés are used. */
function useJobFacts(job: JobSummary, run: TailorRun, asking: boolean, cooling: boolean): JobFacts {
  const { list, ready, offer } = run;
  const api = useApi();
  // The posting, as the pane reads it (one request): gone, or closed by the employer (#385).
  const full = useJob(job.hasDescription === false ? null : job.jobId);
  const match = full.data?.catalogMatch;
  const looked = useLookedAt(ready?.documentId);
  const draftLooked = useLookedAt(offer.ready?.documentId);
  const score = ready?.scores?.find((s) => s.jobId === job.jobId);
  const allowance = list.data?.allowance;
  const usedUp = allowance !== undefined && allowance.used >= allowance.perMonth;
  // Used up counts only for the free model: a run with their own key still starts.
  const asksAi = usedUp && !ready && !offer.ready;
  const ai = useQuery({ ...aiModelQuery(api), enabled: asksAi, retry: false });
  const source = ai.data?.settings.defaultSource;
  return {
    applied: job.status !== undefined && job.status !== 'new',
    asking,
    closed:
      (full.error instanceof ApiError && full.error.kind === 'not-found') ||
      (match !== undefined && 'title' in match && match.closedAt !== undefined),
    hasLink: (job.applyUrl ?? job.jobUrl) !== undefined,
    cooling,
    resumes: list.isPending || (asksAi && ai.isPending) ? 'loading' : list.data ? 'read' : 'unread',
    working: run.working,
    failed: run.failed !== undefined,
    resume: ready && {
      // Their own edit, or one they approved, they have read.
      looked: looked || ready.editedFrom !== undefined || ready.approvedAt !== undefined,
      // #611: a skills score is never held to the 80% line; nor is a job with no score.
      below:
        score !== undefined &&
        score.tailored !== null &&
        score.keywordSource !== 'word_list' &&
        score.tailored < READY_SCORE,
    },
    draft: offer.ready && { looked: draftLooked },
    canTailor: !usedUp || (source !== 'platform' && source !== 'none'),
  };
}

const workingTitle = (run: TailorRun) =>
  run.newest?.editedFrom
    ? fill(tailorText.editing, { company: run.company })
    : text.titles.tailoring;

function titleOf(stage: Exclude<JobStage, 'asking'>, job: JobSummary, run: TailorRun): string {
  if (stage === 'new') return text.fits[fitOf(job)];
  if (stage === 'tailoring') return workingTitle(run);
  if (stage === 'draft' || stage === 'draft-read') {
    return fill(text.titles.draft, {
      name: draftedByName(run.offer.ready?.draftedBy, draftText.someoneStart),
    });
  }
  return text.titles[stage];
}

/** One line under where it stands: what the next step is for. */
function StageLine({
  stage,
  job,
  run,
  facts,
}: {
  stage: JobStage;
  job: JobSummary;
  run: TailorRun;
  facts: JobFacts;
}) {
  const line = lineOf(stage, job, run, facts);
  return line ? <p className="m-0 text-sm text-ink-soft">{line}</p> : null;
}

function lineOf(
  stage: JobStage,
  job: JobSummary,
  run: TailorRun,
  facts: JobFacts,
): string | undefined {
  switch (stage) {
    case 'new':
      return text.lines.new;
    case 'tailoring':
      return run.newest?.editedFrom ? tailorText.editingLine : tailorText.workingLine;
    case 'review': {
      const score = run.ready?.scores?.find((s) => s.jobId === job.jobId)?.tailored;
      return facts.resume?.below && facts.resume.looked
        ? fill(text.lines.below, { score: String(score) })
        : text.lines.review;
    }
    case 'ready':
      return text.lines.ready;
    case 'no-link':
      return text.lines.noLink;
    case 'draft':
      return text.lines.draft;
    case 'draft-read':
      return fill(text.lines.draftRead, { company: run.company });
    case 'no-allowance':
      return fill(text.lines.noAllowance, {
        date: momentHere(run.list.data?.allowance.nextAt ?? ''),
      });
    case 'failed':
      return run.failed?.message;
    case 'closed':
      return text.lines.closed;
    case 'unread':
      return isFinal(run.list.error) ? refusalText(run.list.error) : text.lines.unread;
  }
  return undefined;
}

/** The main buttons that need nothing of applying, or of a draft. */
function MainButton({
  main,
  run,
  onReview,
  onClose,
}: {
  main: Exclude<MainAction, 'apply' | 'applied' | 'use-draft'>;
  run: TailorRun;
  onReview: (what: 'resume' | 'draft') => void;
  onClose: () => void;
}): ReactNode {
  switch (main) {
    // One button for both: a run that failed is asked for again the same way.
    case 'tailor':
    case 'try-again':
      return (
        <Button
          size="lg"
          pending={run.starting}
          pendingLabel={tailorText.starting}
          onClick={() => void run.start()}
        >
          {main === 'tailor' ? text.start : tailorText.retry}
        </Button>
      );
    case 'review':
    case 'review-draft':
      return (
        <Button
          size="lg"
          aria-haspopup="dialog"
          onClick={() => onReview(main === 'review' ? 'resume' : 'draft')}
        >
          {main === 'review' ? text.review : text.reviewDraft}
        </Button>
      );
    case 'own-key':
      return (
        <a
          href={AI_MODEL_PATH}
          onClick={(event) => followLink(event, AI_MODEL_PATH)}
          className={MAIN_LINK}
        >
          {text.ownKey}
        </a>
      );
    case 'read-again':
      // Signed out, or the account closed: reading again can't help.
      return isFinal(run.list.error) ? null : (
        <Button size="lg" pending={run.list.isFetching} onClick={() => void run.list.refetch()}>
          {tailorText.retry}
        </Button>
      );
    case 'other-jobs':
      return (
        <Button size="lg" onClick={onClose}>
          {text.otherJobs}
        </Button>
      );
  }
}

/** #287: Use this draft, as its card's: the draft becomes the company's résumé. */
function UseDraft({ run, name }: { run: TailorRun; name: string }) {
  const documentId = run.offer.ready?.documentId;
  const choose = useChooseDraft({
    letter: false,
    name,
    onUsed: (used) => 'jobIds' in used && run.draftUsed(used),
    onRefused: (words) => run.refuse({ words }),
    onSettled: run.draftSettled,
  });
  return (
    <Button
      size="lg"
      pending={choose.using}
      pendingLabel={draftText.using}
      onClick={() => documentId !== undefined && void choose.use(documentId)}
    >
      {draftText.use}
    </Button>
  );
}
