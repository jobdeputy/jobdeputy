import { type BridgeLink, employerBridgesFor } from '@jobdeputy/shared/bridges';
import { parseCrawlUrl } from '@jobdeputy/shared/crawl';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useRef, useState } from 'react';
import { Field } from '@/components/auth/fields.tsx';
import { DeputyWorking } from '@/components/deputy/deputy-working.tsx';
import { ClipboardIcon, LinkIcon } from '@/components/icons.tsx';
import { BridgeItem, BridgeLinks, useBridgeFilters } from '@/components/jobs/bridge-links.tsx';
import { BringJob } from '@/components/jobs/bring-job.tsx';
import { useListVersion, useRenderAtDeadline } from '@/components/jobs/latest-crawl.ts';
import { RunHistory } from '@/components/jobs/run-history.tsx';
import { HOME_TAB } from '@/components/jobs/tabs.ts';
import { PageIntro } from '@/components/page-intro.tsx';
import { Section } from '@/components/section.tsx';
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
  latestCrawlQuery,
  listProgress,
  startCrawl,
  useLatestCrawl,
  useRuns,
} from '@/lib/api/crawls.ts';
import { ApiError, isFinal, useApi } from '@/lib/api/index.ts';
import { followLink } from '@/lib/router.ts';

const text = copy.jobsPage;
const searchText = copy.searchPage;

/**
 * The Search tab (#52; Find jobs came from #49's Job matches page): a link in. Find jobs takes one
 * careers page or GitHub list; the deputy reads it in the background (the crawl), and the tab
 * follows the newest crawl, so one started before a reload or in another tab is followed too.
 * Then Add a job you found, More places to look (#498: other sites' own search, with the person's filters),
 * and the runs so far (RunHistory). The jobs found show in Matches.
 */
export function SearchPage({ checkEvery }: { checkEvery?: number }) {
  const latest = useLatestCrawl(checkEvery);
  const crawl = latest.data ?? null;
  // #385: a brought job's run is followed in Add a job you found; the link form shows the newest search
  // of a link, from the runs the history below has read (no read of its own).
  const runs = useRuns(crawl?.crawlId);
  const search =
    crawl?.kind === 'paste' ? (runs.data?.find((run) => run.kind !== 'paste') ?? null) : crawl;
  // Drawn again when the shown run's time is up (a brought one has its own, in Add a job you found).
  useRenderAtDeadline(search);
  // #498 part 2: what Matches reflects, so More places to look reads it as the Matches tab does.
  const listVersion = useListVersion(latest);
  // #121: the large header welcomes a first search only. Compact until a fresh read says no run
  // was made (a list read elsewhere may be behind; a failed read says nothing), then decided
  // once for the visit: no jump on the first Find jobs. A return visit (the usual case) draws
  // compact at once and stays so; a first visit grows once, as its first read answers. The page
  // never waits for it: Find jobs is there at once, offline too.
  const [welcome, setWelcome] = useState<boolean>();
  if (welcome === undefined) {
    if (latest.data || latest.isError) setWelcome(false);
    else if (latest.data === null && latest.isFetchedAfterMount) setWelcome(true);
  }
  return (
    <div className="grid w-full max-w-[880px] content-start gap-8">
      <PageIntro
        id="search-title"
        {...(welcome === true ? { eyebrow: searchText.eyebrow } : { compact: true })}
        title={searchText.title}
        intro={searchText.intro}
      />
      <Section id="find-jobs" icon={<LinkIcon className="size-[22px]" />} title={text.find.title}>
        <div className="mt-6 grid gap-6">
          <FindJobs />
          {latest.isError && latest.data === undefined ? (
            <ReadFailed
              // A new failure is a new alert, so the same words are read out again.
              key={latest.errorUpdateCount}
              error={latest.error}
              retrying={latest.isFetching}
              onRetry={() => latest.refetch()}
            />
          ) : (
            <CrawlProgress crawl={search} />
          )}
        </div>
      </Section>
      {/* #385: a job the deputy can't read, brought as its text. */}
      <Section
        id="bring-job"
        icon={<ClipboardIcon className="size-[22px]" />}
        title={searchText.bring.title}
        line={searchText.bring.intro}
      >
        <div className="mt-6">
          <BringJob {...(checkEvery === undefined ? {} : { checkEvery })} />
        </div>
      </Section>
      {/* #498: sites the deputy may not read, searched on the site itself. */}
      <BridgeLinks listVersion={listVersion} listRun={crawl?.list ? crawl.crawlId : undefined} />
      <RunHistory latest={latest.data} />
    </div>
  );
}

/**
 * The link form: one careers page. The address is checked here as the API checks it (the same
 * rules, packages/shared/src/crawl.ts), so a typo is caught at once, beside the field; a link
 * without its `https://` gets one. Everything else (links at work, the daily limit, the free AI
 * runs) is the API's to decide, and is said under the buttons, not as a wrong field. When the free
 * AI runs are used up, the same link can be sent to be ranked by keywords only.
 */
function FindJobs() {
  const api = useApi();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [aiUsedUp, setAiUsedUp] = useState(false);
  const [pending, setPending] = useState(false);
  // #498 part 2: a Workday link not read until #503: its employer's own search instead.
  const [held, setHeld] = useState<BridgeLink | null>(null);
  const filters = useBridgeFilters();
  const input = useRef<HTMLInputElement>(null);

  function clear() {
    setFieldError(null);
    setNotice(null);
    setAiUsedUp(false);
    setHeld(null);
  }

  async function send({ withoutAi = false }: { withoutAi?: boolean } = {}) {
    if (pending) return;
    const typed = draft.trim();
    const problem = typed ? checkLink(typed) : text.find.errors.empty;
    // The keywords-only button stays while its link is on its way (it may hold the focus).
    setFieldError(null);
    setNotice(null);
    setHeld(null);
    if (problem) {
      setAiUsedUp(false);
      setFieldError(problem);
      input.current?.focus();
      return;
    }
    const latestKey = latestCrawlQuery(api).queryKey;
    setPending(true);
    try {
      const crawl = await startCrawl(api, withScheme(typed), { withoutAi });
      // A read of the newest crawl still on its way would put the one before back.
      await queryClient.cancelQueries({ queryKey: latestKey });
      queryClient.setQueryData(latestKey, crawl);
      setDraft('');
      setAiUsedUp(false);
      // Ready for the next link (the keywords-only button, if pressed, is gone).
      input.current?.focus();
    } catch (failure) {
      const usedUp = failure instanceof ApiError && failure.code === 'platform-ai-limit-reached';
      setAiUsedUp(usedUp);
      if (usedUp) {
        setNotice(text.find.errors.aiUsedUp);
      } else if (failure instanceof ApiError && failure.kind === 'invalid') {
        // The address: the API's reason, beside the field.
        setFieldError(linkError(failure.code));
        // #498 part 2: a Workday link held until #503 (`never_read`): its employer's search.
        if (failure.code === 'never_read') {
          const [link] = employerBridgesFor([], filters ?? {}, { first: withScheme(typed) });
          setHeld(link ?? null);
        }
      } else {
        setNotice(refusal(failure));
      }
      // Back to the link, to change it or send it again (and off a button that may be gone).
      if (!usedUp) input.current?.focus();
      // Another tab's link, or one whose answer was lost, may be at work: follow it.
      if (
        failure instanceof ApiError &&
        (failure.code === 'too-many-active-crawls' || failure.kind === 'unsure')
      ) {
        void queryClient.invalidateQueries({ queryKey: latestKey });
      }
    } finally {
      setPending(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void send();
  }

  return (
    <form noValidate onSubmit={submit} aria-labelledby="find-jobs-title" className="grid gap-5">
      <Field
        ref={input}
        name="url"
        type="url"
        inputMode="url"
        autoComplete="url"
        autoCapitalize="none"
        spellCheck={false}
        enterKeyHint="go"
        label={text.find.label}
        hint={text.find.hint}
        placeholder={text.find.placeholder}
        error={fieldError}
        value={draft}
        readOnly={pending}
        className={pending ? '[&_input]:opacity-60' : undefined}
        onChange={(event) => {
          setDraft(event.target.value);
          clear();
        }}
      />
      <div className="flex flex-wrap gap-3">
        <Button type="submit" pending={pending} pendingLabel={text.find.sending}>
          {text.find.submit}
        </Button>
        {aiUsedUp && (
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => void send({ withoutAi: true })}
          >
            {text.find.withoutAi}
          </Button>
        )}
      </div>
      {held && (
        <ul className="m-0 grid list-none p-0">
          <BridgeItem
            bridge={held}
            label={fill(copy.searchPage.bridges.employers.link, {
              company: held.company ?? held.site,
            })}
          />
        </ul>
      )}
      {/* Always there, so a notice is read out when it comes. */}
      <p role="alert" className={notice ? 'm-0 text-sm font-[650] text-danger-ink' : 'sr-only'}>
        {notice}
      </p>
    </form>
  );
}

/** A link as typed, with `https://` when it has no scheme of its own. */
export function withScheme(typed: string): string {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`;
}

/** Why this link can't be read, by the API's own rules, in the page's words; null when it can. */
function checkLink(typed: string): string | null {
  const checked = parseCrawlUrl(withScheme(typed));
  return checked.ok ? null : linkError(checked.code);
}

/** A reason the API gives for a link (CRAWL_ERRORS), in the page's words. */
export function linkError(code: string | undefined): string {
  return (code && (text.linkErrors as Record<string, string>)[code]) || text.find.errors.refused;
}

/** Why the API turned the link away (not its address), in the page's words. */
export function refusal(failure: unknown): string {
  if (failure instanceof ApiError) {
    if (failure.code === 'too-many-active-crawls') return text.find.errors.busy;
    if (failure.code === 'daily-limit-reached') return text.find.errors.daily;
    if (failure.code === 'daily-list-limit-reached') return text.find.errors.dailyLists;
    if (failure.code === 'lists-turned-off') return text.find.errors.listsOff;
    if (failure.code === 'cost-paused') return text.find.errors.paused;
    // #374: the catalog does not read this board, or has not seen this job on it.
    if (failure.code === 'not_read' || failure.code === 'not_seen') return linkError(failure.code);
    if (failure.kind === 'offline' || failure.kind === 'server' || failure.kind === 'unsure') {
      return text.find.errors.tryLater;
    }
  }
  return refusalText(failure);
}

/** The newest crawl couldn't be read: say so, and try again where that can help. */
function ReadFailed({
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
function CrawlProgress({ crawl }: { crawl: Crawl | null }) {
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
          <a href={HOME_TAB.path} onClick={(event) => followLink(event, HOME_TAB.path)}>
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
