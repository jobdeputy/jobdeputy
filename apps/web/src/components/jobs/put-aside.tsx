import {
  PUT_ASIDE_REASONS,
  type PutAside,
  type PutAsideReason,
} from '@jobdeputy/shared/applications';
import { useQueryClient } from '@tanstack/react-query';
import { type MouseEvent, type Ref, useEffect, useRef, useState } from 'react';
import { ExternalIcon } from '@/components/icons.tsx';
import { type Fact, FactLine, factOf, whereFacts } from '@/components/jobs/fact-line.tsx';
import { focusFreed } from '@/components/jobs/job-sheet-focus.ts';
import { dayHere } from '@/components/jobs/job-text.ts';
import { JOBS_TABLE_SKELETON, TableEmpty } from '@/components/jobs/jobs-table.tsx';
import { SettingOffer, useSettingOffer } from '@/components/jobs/setting-offer.tsx';
import { QUIET_BUTTON } from '@/components/jobs/tailor-section.tsx';
import { LoadFailed } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy, fill } from '@/copy/index.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';
import {
  asideGone,
  bringBackAndLook,
  bringJobBack,
  companyName,
  type JobSummary,
  putJobAside,
  useAsideJobs,
} from '@/lib/api/jobs.ts';
import { cn } from '@/lib/utils.ts';

/** #1037: "Not for me": a job put aside, why, its undo, and the list of the jobs put aside. */

const text = copy.matchesPage.aside;
const applyText = copy.matchesPage.apply;

const named = (words: string, job: JobSummary) =>
  fill(words, { title: job.title, company: companyName(job) });

const isOffline = (error: unknown) => error instanceof ApiError && error.kind === 'offline';

/**
 * A press gives its button the focus in every browser (Safari's doesn't): what takes the button's
 * place then takes the focus from it, unless the person has moved on.
 */
const holdFocus = (event: MouseEvent<HTMLButtonElement>) => event.currentTarget.focus();

/** What went wrong, read out when it comes: its region is there before it, a new one each time. */
function Problem({ words, tries }: { words: string | null; tries: number }) {
  return (
    <p
      key={tries}
      role="alert"
      className={words ? 'm-0 basis-full text-sm font-[650] text-danger-ink' : 'sr-only'}
    >
      {words ?? ''}
    </p>
  );
}

/** A failed press: what is said of it, and how many there were (each is read out). */
function useProblem() {
  const [problem, setProblem] = useState<{ words: string | null; tries: number }>({
    words: null,
    tries: 0,
  });
  return {
    problem,
    say: (words: string) => setProblem((was) => ({ words, tries: was.tries + 1 })),
    clear: () => setProblem((was) => ({ ...was, words: null })),
  };
}

/**
 * Not for me, on a job in Jobs for you (its row, and its pane): one press puts it aside, and
 * `onAside` shows it so (`AsideLine`). `onGone`: it was applied to elsewhere, or is gone.
 */
export function NotForMe({
  job,
  onAside,
  onGone,
  className,
}: {
  job: JobSummary;
  onAside: (job: JobSummary) => void;
  onGone: (job: JobSummary) => void;
  className?: string;
}) {
  const api = useApi();
  const [saving, setSaving] = useState(false);
  const { problem, say, clear } = useProblem();
  async function press() {
    setSaving(true);
    clear();
    try {
      await putJobAside(api, job.jobId);
      onAside(job);
    } catch (error) {
      if (asideGone(error)) onGone(job);
      else say(isOffline(error) ? applyText.offline : applyText.failed);
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <Button
        variant="outline"
        // Underlined, as an application's Rejected and Withdrawn: under a job's facts, plain words
        // would read as one more of them.
        className={cn(
          QUIET_BUTTON,
          'justify-self-start text-ink-soft underline decoration-line-strong underline-offset-3 hover:text-ink hover:decoration-green',
          className,
        )}
        aria-label={named(text.actionLabel, job)}
        pending={saving}
        pendingLabel={text.saving}
        onClick={(event) => {
          holdFocus(event);
          void press();
        }}
      >
        {text.action}
      </Button>
      <Problem {...problem} />
    </>
  );
}

/**
 * In the place of the job just put aside: Undo, and why, for whoever wants to say. A press on a
 * reason saves it, another changes it, the same one again takes it off. Under them, the one change
 * to the search settings the reason may ask for (`SettingOffer`), made only by its own button.
 */
export function AsideLine({
  job,
  line,
  onUndone,
  onGone,
}: {
  job: JobSummary;
  /** Takes the focus as the job goes, so it is read out. */
  line: Ref<HTMLParagraphElement>;
  /** `isLeftOut`: put aside no more, but not in Jobs for you all the same. */
  onUndone: (job: JobSummary, isLeftOut: boolean) => void;
  onGone: (job: JobSummary) => void;
}) {
  const api = useApi();
  const [reason, setReason] = useState<PutAsideReason | undefined>();
  const [undoing, setUndoing] = useState(false);
  const { problem, say, clear } = useProblem();
  // One save after another, in the order pressed: the last one is the one kept.
  const saves = useRef<Promise<unknown>>(Promise.resolve());
  const last = useRef(0);
  const saved = useRef<PutAsideReason | undefined>(undefined);
  const queries = useQueryClient();
  const setting = useSettingOffer(job, reason);
  const isBusy = undoing || setting.busy !== null;
  // On a phone the other choices make room for what the chosen one leads to.
  const isFolded = reason !== undefined && setting.shows;
  function choose(next: PutAsideReason | undefined) {
    setReason(next);
    setting.reasonChanged();
    clear();
    last.current += 1;
    const mine = last.current;
    saves.current = saves.current.then(async () => {
      try {
        await putJobAside(api, job.jobId, next);
        saved.current = next;
      } catch (error) {
        if (mine !== last.current) return;
        if (asideGone(error)) return onGone(job);
        setReason(saved.current);
        say(isOffline(error) ? applyText.offline : text.reasonFailed);
      }
    });
  }
  async function undo() {
    setUndoing(true);
    clear();
    try {
      await saves.current;
      // A setting changed from here may leave the job out now: said, not shown and gone again.
      const isLeftOut = setting.isChanged && (await bringBackAndLook(api, queries, job.jobId));
      if (!setting.isChanged) await bringJobBack(api, job.jobId);
      onUndone(job, isLeftOut);
    } catch (error) {
      if (asideGone(error)) onGone(job);
      else say(isOffline(error) ? applyText.offline : applyText.undoFailed);
    } finally {
      setUndoing(false);
    }
  }
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {/* No live region: it takes the focus, and would be read twice. */}
        <p
          ref={line}
          tabIndex={-1}
          className="m-0 min-w-0 flex-1 basis-60 text-sm font-[650] text-ink [overflow-wrap:anywhere] outline-none"
        >
          {named(text.done, job)}
        </p>
        <Button
          variant="outline"
          pending={undoing}
          pendingLabel={applyText.undoing}
          aria-disabled={setting.busy !== null || undefined}
          onClick={(event) => {
            holdFocus(event);
            void undo();
          }}
        >
          {applyText.undo}
        </Button>
      </div>
      <fieldset
        aria-labelledby="aside-why"
        className="m-0 flex min-w-0 flex-wrap items-center gap-2 border-0 p-0"
      >
        {/* Not a legend: it would sit on the choices' edge where they wrap. */}
        <span id="aside-why" className="me-1 text-[0.8125rem] text-ink-soft max-sm:basis-full">
          {text.why}
        </span>
        {PUT_ASIDE_REASONS.map((each) => (
          <button
            key={each}
            type="button"
            aria-pressed={reason === each}
            aria-disabled={isBusy || undefined}
            onClick={() => {
              if (!isBusy) choose(reason === each ? undefined : each);
            }}
            className={cn(
              'inline-flex min-h-11 cursor-pointer items-center rounded-full border px-3 text-[0.8125rem] font-[650] transition-colors outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none sm:min-h-9',
              reason === each
                ? 'border-green-ink bg-green-soft text-ink'
                : 'border-line-strong bg-white text-ink hover:bg-paper-deep',
              isFolded && reason !== each && 'max-sm:hidden',
            )}
          >
            {text.reasons[each]}
            {isFolded && reason === each && (
              <span aria-hidden="true" className="ms-1.5 sm:hidden">
                {text.unchoose}
              </span>
            )}
          </button>
        ))}
      </fieldset>
      <Problem {...problem} />
      <SettingOffer setting={setting} disabled={undoing} />
    </div>
  );
}

/** What came of bringing a job back, said in its place. */
type Returned = 'listed' | 'notListed' | 'gone';

/**
 * The jobs put aside, the last one first, in the place of Jobs for you: each can be brought back
 * while its posting is open. One brought back says so where it stood.
 */
export function AsideJobs() {
  const jobs = useAsideJobs(true);
  // Afresh each time it opens: a job put aside a moment ago is not in what was read before.
  const data = jobs.isFetchedAfterMount && !jobs.isError ? jobs.data : undefined;
  return (
    <div className="grid gap-3">
      <p className="m-0 text-sm text-ink-soft">{text.line}</p>
      <QueryRegion
        query={{
          data,
          isLoading: data === undefined && !jobs.isError,
          isFetching: jobs.isFetching,
          isPending: data === undefined && !jobs.isError,
          isPaused: jobs.isPaused,
          isError: jobs.isError,
        }}
        skeleton={JOBS_TABLE_SKELETON}
        label={text.loading}
        error={
          <LoadFailed
            key={jobs.errorUpdateCount}
            retrying={jobs.isFetching}
            error={jobs.error}
            message={text.loadFailed}
            retry={copy.matchesPage.list.retry}
            onRetry={() => jobs.refetch()}
          />
        }
      >
        {(shown) => (
          <div className="rounded-[22px] border border-line bg-paper px-[17px]">
            {shown.length === 0 ? (
              <div className="py-2 text-center text-sm text-muted-foreground">
                <TableEmpty title={text.emptyTitle} line={text.emptyLine} />
              </div>
            ) : (
              <ul aria-label={text.title} className="m-0 grid list-none p-0">
                {shown.map((job) => (
                  <AsideItem key={job.jobId} job={job} />
                ))}
              </ul>
            )}
          </div>
        )}
      </QueryRegion>
    </div>
  );
}

/** When it was put aside, and why in the person's own words: theirs, not a fact of the job. */
function asideWords({ at, reason }: PutAside): string {
  const on = fill(text.on, { date: dayHere(at) ?? '' });
  if (!reason) return on;
  const said = text.reasons[reason].toLocaleLowerCase(copy.locale);
  return `${on} ${fill(text.said, { reason: said })}`;
}

function AsideItem({ job }: { job: JobSummary }) {
  const api = useApi();
  const queries = useQueryClient();
  const [pending, setPending] = useState(false);
  const [returned, setReturned] = useState<Returned | null>(null);
  const { problem, say, clear } = useProblem();
  const item = useRef<HTMLLIElement>(null);
  const line = useRef<HTMLParagraphElement>(null);
  const takesFocus = useRef(false);
  useEffect(() => {
    if (!returned || !takesFocus.current) return;
    takesFocus.current = false;
    line.current?.focus();
  }, [returned]);
  function done(how: Returned) {
    takesFocus.current = focusFreed(item.current);
    setReturned(how);
  }
  async function bringBack() {
    setPending(true);
    clear();
    try {
      const isLeftOut = await bringBackAndLook(api, queries, job.jobId);
      done(isLeftOut ? 'notListed' : 'listed');
    } catch (error) {
      if (asideGone(error)) done('gone');
      else say(isOffline(error) ? applyText.offline : applyText.failed);
    } finally {
      setPending(false);
    }
  }
  const { putAside } = job;
  const facts: Fact[] = [
    ...factOf('company', companyName(job)),
    ...whereFacts(job),
    ...factOf('closed', job.closedAt ? text.closed : null),
  ];
  return (
    <li
      ref={item}
      className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-line py-4 first:border-t-0"
    >
      {returned ? (
        <p
          ref={line}
          tabIndex={-1}
          className="m-0 text-sm font-[650] text-ink [overflow-wrap:anywhere] outline-none"
        >
          {named(
            returned === 'listed'
              ? applyText.undone
              : returned === 'notListed'
                ? text.notListed
                : text.gone,
            job,
          )}
        </p>
      ) : (
        <>
          <div className="grid min-w-0 flex-[1_1_260px] gap-1">
            {job.jobUrl ? (
              <a
                href={job.jobUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-6 items-center gap-1.5 justify-self-start text-base font-[650] text-ink [overflow-wrap:anywhere]"
              >
                {job.title}
                <ExternalIcon className="size-4 shrink-0" />
                <span className="sr-only">{text.newTab}</span>
              </a>
            ) : (
              <p className="m-0 text-base font-[650] text-ink [overflow-wrap:anywhere]">
                {job.title}
              </p>
            )}
            <p className="m-0 text-sm text-ink-soft [overflow-wrap:anywhere]">
              <FactLine facts={facts} />
            </p>
            {putAside && (
              <p className="m-0 text-[0.8125rem] text-muted-foreground">{asideWords(putAside)}</p>
            )}
          </div>
          {!job.closedAt && (
            <Button
              variant="outline"
              aria-label={named(text.bringBackLabel, job)}
              pending={pending}
              pendingLabel={text.bringing}
              onClick={(event) => {
                holdFocus(event);
                void bringBack();
              }}
            >
              {text.bringBack}
            </Button>
          )}
          <Problem {...problem} />
        </>
      )}
    </li>
  );
}
