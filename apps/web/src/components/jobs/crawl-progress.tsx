import { DeputyWorking } from '@/components/deputy/deputy-working.tsx';
import { linkError } from '@/components/jobs/find-errors.ts';
import { MATCHES_TAB } from '@/components/jobs/tabs.ts';
import { refusalText } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Progress } from '@/components/ui/progress.tsx';
import { copy, fill, plural } from '@/copy/index.ts';
import {
  type Crawl,
  crawlName,
  crawlStage,
  isCrawling,
  isStalled,
  listProgress,
} from '@/lib/api/crawls.ts';
import { isFinal } from '@/lib/api/index.ts';
import { followLink } from '@/lib/router.ts';

const text = copy.jobsPage;

/** The newest crawl couldn't be read: say so, and try again where that can help. */
export function ReadFailed({
  error,
  retrying,
  onRetry,
}: {
  error: unknown;
  retrying: boolean;
  onRetry: () => void;
}) {
  const final = isFinal(error);
  return (
    <div className="grid justify-items-start gap-3">
      <p role="alert" className="m-0 text-sm font-[650] text-danger-ink">
        {final ? refusalText(error) : text.find.readFailed}
      </p>
      {!final && (
        <Button
          variant="outline"
          pending={retrying}
          pendingLabel={text.find.retrying}
          onClick={onRetry}
        >
          {text.find.retry}
        </Button>
      )}
    </div>
  );
}

/**
 * The newest crawl: the deputy at work while it runs (waiting its turn, reading, scoring), then
 * how it went. The result line is a status region, so it is read out when the work ends. #50: a
 * GitHub list is read, then its companies, with a bar of how many are read.
 */
export function CrawlProgress({ crawl }: { crawl: Crawl | null }) {
  if (!crawl) return null;
  const host = crawlName(crawl);
  const working = isCrawling(crawl);
  const stage = crawlStage(crawl);
  const progress = crawl.list ? listProgress(crawl.list) : undefined;
  return (
    <div className="grid">
      <DeputyWorking
        active={working}
        background
        status={text.working.status}
        speech={text.working.speech}
        step={fill(text.working[stage], { host })}
        // Space under the deputy only while he shows (his live regions stay, empty, after).
        className="data-shown:mb-3"
      />
      {working && stage === 'companies' && progress && progress.total > 0 && (
        <Progress
          className="mb-3"
          label={fill(plural(text.working.companiesBar, progress.total), {
            done: String(progress.done),
          })}
          value={(progress.done / progress.total) * 100}
        />
      )}
      <div role="status" className="grid gap-1">
        {!working && <Outcome crawl={crawl} host={host} />}
      </div>
      {/* #52: the jobs found are in the Matches tab. */}
      {!working && foundJobs(crawl) && (
        <Button asChild variant="outline" className="mt-4 justify-self-start">
          <a href={MATCHES_TAB.path} onClick={(event) => followLink(event, MATCHES_TAB.path)}>
            {text.result.toMatches}
          </a>
        </Button>
      )}
    </div>
  );
}

/**
 * A run read with jobs that fit, or not scored yet (its scoring may have stalled): they show in
 * Matches.
 */
function foundJobs(crawl: Crawl): boolean {
  return (
    crawl.status === 'succeeded' &&
    (crawl.stats?.jobsFound ?? 0) > 0 &&
    crawl.stats?.jobsRelevant !== 0
  );
}

function Outcome({ crawl, host }: { crawl: Crawl; host: string }) {
  if (crawl.status === 'failed' || isStalled(crawl)) {
    const reason =
      crawl.status === 'failed'
        ? fill(text.result.failed, { host, reason: linkError(crawl.error?.code) })
        : fill(text.result.stalled, { host });
    return (
      <>
        <p className="m-0 text-sm font-[650] text-danger-ink">{reason}</p>
        {crawl.status === 'failed' && (
          <p className="m-0 text-sm text-muted-foreground">{text.result.tryAnother}</p>
        )}
      </>
    );
  }
  if (crawl.kind === 'list') return <ListOutcome crawl={crawl} host={host} />;
  const found = crawl.stats?.jobsFound ?? 0;
  // A page the deputy couldn't read may still list jobs: say so, and which links it reads.
  const unreadable = found === 0 && crawl.extraction?.outcome === 'no_readable_jobs';
  const line = unreadable
    ? fill(text.result.doneUnreadable, { host })
    : found === 0
      ? fill(text.result.doneEmpty, { host })
      : crawl.stats?.jobsRelevant === 0
        ? fill(text.result.doneNone, { host })
        : fill(plural(text.result.done, found), { host });
  return (
    <>
      <p className="m-0 text-sm font-[650] text-ink">{line}</p>
      {unreadable && (
        <p className="m-0 text-sm text-muted-foreground">{text.result.unreadableHint}</p>
      )}
      <HeldNote crawl={crawl} />
      <NoScore crawl={crawl} />
    </>
  );
}

/** #374: the catalog answered for a board it cannot read now: say the jobs are as of its last read. */
function HeldNote({ crawl }: { crawl: Crawl }) {
  if (!crawl.catalog?.held) return null;
  const at = crawl.catalog.readAt ? new Date(crawl.catalog.readAt) : undefined;
  const line =
    at && !Number.isNaN(at.getTime())
      ? fill(text.result.heldNote, {
          date: at.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
        })
      : text.result.heldNoteUndated;
  return <p className="m-0 text-sm text-muted-foreground">{line}</p>;
}

/** Why the AI didn't score a crawl's jobs, when it didn't: the deputy ranked them by keywords. */
function NoScore({ crawl }: { crawl: Crawl }) {
  const scoring = crawl.relevance?.status === 'failed' ? crawl.relevance.error?.code : undefined;
  if (!scoring) return null;
  return (
    <p className="m-0 text-sm text-muted-foreground">
      {fill(text.result.noScore, {
        reason:
          (text.scoringErrors as Record<string, string>)[scoring] ??
          text.scoringErrors.model_unavailable,
      })}
    </p>
  );
}

/**
 * #50: how a list run went: the jobs read at how many companies, then what it passed over (sites
 * that can't be read yet, companies whose read failed, boards already being read).
 */
function ListOutcome({ crawl, host }: { crawl: Crawl; host: string }) {
  const list = crawl.list;
  const read = crawl.stats?.companies?.succeeded ?? 0;
  const found = crawl.stats?.jobsFound ?? 0;
  const chosen = list?.companies.length ?? 0;
  const skipped = list?.skipped ?? 0;
  const line =
    chosen === 0
      ? fill(skipped > 0 ? text.result.listNoneReadable : text.result.listNoMatch, { host })
      : read === 0
        ? fill(text.result.listNoneRead, { host })
        : crawl.stats?.jobsFound === 0
          ? fill(text.result.listNoJobs, { host, companies: plural(text.result.companies, read) })
          : crawl.stats?.jobsRelevant === 0
            ? fill(text.result.listNoneFit, {
                host,
                companies: plural(text.result.companies, read),
              })
            : fill(plural(text.result.listDone, found), {
                host,
                companies: plural(text.result.companies, read),
              });
  const notes = [
    chosen > 0 && skipped > 0 ? plural(text.result.listSkipped, skipped) : null,
    (crawl.stats?.companies?.failed ?? 0) > 0
      ? plural(text.result.listFailed, crawl.stats?.companies?.failed ?? 0)
      : null,
    (list?.busy ?? 0) > 0 ? plural(text.result.listBusy, list?.busy ?? 0) : null,
  ].filter((note): note is string => note !== null);
  return (
    <>
      <p className="m-0 text-sm font-[650] text-ink">{line}</p>
      {notes.map((note) => (
        <p key={note} className="m-0 text-sm text-muted-foreground">
          {note}
        </p>
      ))}
      <NoScore crawl={crawl} />
    </>
  );
}
