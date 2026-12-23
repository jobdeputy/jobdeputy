import { useRef, useState } from 'react';
import { Spinner } from '@/components/ui/spinner.tsx';
import { copy, fill } from '@/copy/index.ts';
import { useApi } from '@/lib/api/index.ts';
import {
  APPLIED_STAGES,
  type AppliedStage,
  companyName,
  type JobSummary,
  setStage,
} from '@/lib/api/jobs.ts';
import { useDelayedPending } from '@/lib/use-delayed-pending.ts';
import { cn } from '@/lib/utils.ts';

const text = copy.applicationsPage.stage;

/** The stages that end an application, from any step. */
const ENDED: readonly AppliedStage[] = ['rejected', 'withdrawn'];
/** The path an application moves along, in order. */
const STEPS = APPLIED_STAGES.filter((stage) => !ENDED.includes(stage));

const FOCUS =
  'outline-none focus-visible:outline-2 focus-visible:outline-green focus-visible:outline-solid';

/**
 * An applied job's stage as steps, set in its card with one press (#850): Applied, Interviewing,
 * Offer, then the two ways it can end. A choice saves at once, from the stage saved before it
 * (`from`), so a job changed in another tab is refused, never overwritten.
 *
 * The newest choice always shows, and saves are one at a time: one made while another saves waits
 * for it, then saves from the stage it saved, and only the newest waiting one is sent. A failure
 * stops there: the stage saved shows again. The list keeps each save (`onSaved`) and says how the
 * choice ended, once (`onDone`, with the stage it was at before, for Undo; `onFailed`).
 */
export function StageSteps({
  job,
  locked = false,
  onStart,
  onSaved,
  onDone,
  onFailed,
}: {
  job: JobSummary;
  /** Its Undo is on its way: no choice until that ends. */
  locked?: boolean;
  onStart: () => void;
  onSaved: (job: JobSummary) => void;
  onDone: (job: JobSummary, from: AppliedStage) => void;
  onFailed: (job: JobSummary, error: unknown) => void;
}) {
  const api = useApi();
  // The choice shown until its save ends (null: the stage saved).
  const [wanted, setWanted] = useState<AppliedStage | null>(null);
  const wantedNow = useRef<AppliedStage | null>(null);
  const saving = useRef(false);
  const showSaving = useDelayedPending(wanted !== null);
  const saved = job.status;
  if (!isAppliedStage(saved)) return null;
  const shown = wanted ?? saved;
  async function save(from: AppliedStage) {
    saving.current = true;
    onStart();
    let at = from;
    let last: JobSummary | null = null;
    try {
      // The newest choice, until the stage saved is it.
      for (let next = wantedNow.current; next !== null && next !== at; next = wantedNow.current) {
        last = await setStage(api, job.jobId, next, at);
        onSaved(last);
        if (!isAppliedStage(last.status)) break;
        at = last.status;
      }
      if (last) onDone(last, from);
    } catch (error) {
      onFailed(job, error);
    } finally {
      saving.current = false;
      wantedNow.current = null;
      setWanted(null);
    }
  }
  function choose(next: AppliedStage) {
    if (locked || next === shown) return;
    wantedNow.current = next;
    setWanted(next);
    if (!saving.current && isAppliedStage(saved)) void save(saved);
  }
  const named = { title: job.title, company: companyName(job) };
  const button = (stage: AppliedStage) => ({
    type: 'button' as const,
    'aria-label': fill(text.set, { ...named, stage: text.names[stage] }),
    'aria-current': stage === shown ? ('step' as const) : undefined,
    'aria-disabled': locked || undefined,
    onClick: () => choose(stage),
  });
  const ended = ENDED.includes(shown);
  // An ended one was applied to; how far it got isn't kept, so nothing more is claimed.
  const reached = ended ? 0 : STEPS.indexOf(shown);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for a form's fields; these are buttons that save at once.
    <div
      role="group"
      aria-label={fill(text.label, named)}
      data-stage-of={job.jobId}
      // Scrolled to, they stop above the bar with Undo, four lines of it on a 320px phone.
      className="flex min-w-0 scroll-mb-40 flex-wrap items-center justify-between gap-x-8 gap-y-1"
    >
      <ol className="m-0 grid w-full max-w-[420px] list-none grid-cols-3 p-0">
        {STEPS.map((stage, index) => {
          const isCurrent = stage === shown;
          const isDone = index < reached || (ended && index === 0);
          return (
            <li key={stage} className="relative min-w-0">
              {/* The line on to the next step's dot. */}
              {index < STEPS.length - 1 && (
                <span
                  aria-hidden="true"
                  className={cn(
                    'absolute start-[26px] end-[6px] top-[17px] h-0.5 rounded-full',
                    index < reached ? 'bg-green' : 'bg-line',
                  )}
                />
              )}
              <button
                {...button(stage)}
                className={cn(
                  'group/step grid min-h-14 w-full cursor-pointer content-start justify-items-start gap-1 rounded-[11px] border-0 bg-transparent px-0 pt-2 pb-1 text-start text-xs/tight text-muted-foreground transition-colors duration-180 hover:text-ink aria-disabled:cursor-progress motion-reduce:transition-none',
                  FOCUS,
                  isCurrent && 'font-[750] text-ink',
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'grid size-5 place-items-center rounded-full border-2 border-line-strong bg-paper text-[0.6875rem]/none font-[800] text-green-ink group-hover/step:border-green',
                    isDone && 'border-green bg-green-soft',
                    isCurrent && 'border-green bg-paper',
                  )}
                >
                  {isDone && '✓'}
                  {/* A border, so it survives forced colours. */}
                  {isCurrent && <span className="size-0 rounded-full border-5 border-green" />}
                </span>
                <span className="max-w-full [overflow-wrap:anywhere]">{text.names[stage]}</span>
              </button>
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap items-center gap-x-1 text-sm text-muted-foreground">
        <span className="me-1">{ended ? text.ended : text.orEnded}</span>
        {ENDED.map((stage) => (
          <button
            key={stage}
            {...button(stage)}
            className={cn(
              'min-h-11 cursor-pointer rounded-full border border-transparent bg-transparent px-2.5 text-sm font-[650] text-ink-soft underline decoration-line-strong underline-offset-3 transition-colors duration-180 hover:text-ink hover:decoration-green aria-disabled:cursor-progress motion-reduce:transition-none',
              FOCUS,
              stage === shown &&
                'border-line-strong bg-paper-deep font-[750] text-ink no-underline',
            )}
          >
            {text.names[stage]}
          </button>
        ))}
        {/* Seen only: the list says the outcome out loud. */}
        {showSaving && (
          <span aria-hidden="true" className="inline-flex items-center gap-1.5 text-xs">
            <Spinner />
            {text.saving}
          </span>
        )}
      </div>
    </div>
  );
}

export function isAppliedStage(stage: string | undefined): stage is AppliedStage {
  return (APPLIED_STAGES as readonly string[]).includes(stage ?? '');
}
