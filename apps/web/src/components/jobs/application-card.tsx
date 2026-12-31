import { type ReactNode, useId } from 'react';
import { nextThing } from '@/components/jobs/application-next.ts';
import { FactLine, factOf } from '@/components/jobs/fact-line.tsx';
import { dayHere } from '@/components/jobs/job-text.ts';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import { companyName, type JobSummary } from '@/lib/api/jobs.ts';
import { cn } from '@/lib/utils.ts';

const text = copy.applicationsPage.list;

/**
 * #850: one application: the job (it opens the pane), its company and when it was applied to, the
 * one next thing (`nextThing`), the start of its note (#1021), its stage as steps (`stage`), and what was sent (`sent`), quietly.
 * One layout from a 320px phone to a desktop: its rows wrap.
 */
export function ApplicationCard({
  job,
  open,
  onOpen,
  note,
  stage,
  sent,
  practise,
}: {
  job: JobSummary;
  /** Its job is open in the pane. */
  open: boolean;
  /** Opens the job; at its follow-up when that is what was pressed. */
  onOpen: (at?: 'follow-up') => void;
  /** #1021: the person's note, its start shown on one line (absent: none, or the site has none). */
  note?: string | undefined;
  stage: ReactNode;
  sent: ReactNode;
  /** #1213: practise its interview (absent: it has ended). */
  practise?: ReactNode;
}) {
  const heading = useId();
  const day = dayHere(job.appliedAt);
  const next = nextThing(job);
  const nextName = next && fill(text.next.name, { ...named(job), next: next.words });
  return (
    <article
      aria-labelledby={heading}
      data-open={open ? '' : undefined}
      // Focused by keyboard, a control stops above the bar at the page's end (its Undo).
      className={cn(
        'grid min-w-0 gap-3 rounded-[22px] border border-line bg-surface px-[17px] pt-3 pb-2 data-open:border-green data-open:bg-green-wash sm:px-[21px] [&_button]:scroll-mb-40',
        next?.kind === 'due' && 'border-green-line',
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-60">
          <h4 id={heading} className="m-0 text-base font-[680]">
            <button
              type="button"
              data-job-id={job.jobId}
              aria-haspopup="dialog"
              aria-expanded={open}
              onClick={() => onOpen()}
              className="inline-grid min-h-11 max-w-full cursor-pointer content-center rounded-[4px] border-0 bg-transparent p-0 text-start font-[inherit] text-[length:inherit] [overflow-wrap:anywhere] text-ink outline-none hover:underline hover:decoration-green-line hover:underline-offset-3 focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-green focus-visible:outline-solid"
            >
              {job.title}
            </button>
          </h4>
          <p className="mx-0 mt-1.5 mb-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">
            <FactLine
              facts={[
                ...factOf('company', companyName(job)),
                ...factOf(
                  'applied',
                  day && (
                    <>
                      {text.applied} <time dateTime={job.appliedAt}>{day}</time>
                    </>
                  ),
                ),
              ]}
            />
          </p>
        </div>
        {next?.kind === 'line' && <p className="m-0 text-sm font-[650] text-ink">{next.words}</p>}
        {next && next.kind !== 'line' && nextName && (
          <Button
            variant={next.kind === 'due' ? 'default' : 'outline'}
            data-follow-up-of={job.jobId}
            aria-haspopup="dialog"
            aria-label={nextName}
            className="min-h-11"
            onClick={() => onOpen('follow-up')}
          >
            {next.words}
          </Button>
        )}
      </div>
      {note && (
        <p className="m-0 truncate text-sm text-ink-soft">
          <span className="font-[650]">{text.note.onCard}</span> {note}
        </p>
      )}
      {stage}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-line-soft pt-1">
        <div className="min-w-0">{sent}</div>
        {practise}
      </div>
    </article>
  );
}

function named(job: JobSummary) {
  return { title: job.title, company: companyName(job) };
}
