import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { notKept } from '@/components/dashboard/todo-items.ts';
import { ExternalIcon, SearchIcon } from '@/components/icons.tsx';
import { FactLine, factOf, whereFacts } from '@/components/jobs/fact-line.tsx';
import { linkError, refusal } from '@/components/jobs/find-errors.ts';
import { postedDay } from '@/components/jobs/job-text.ts';
import { Section } from '@/components/section.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import {
  type Crawl,
  isCrawling,
  isStalled,
  latestCrawlQuery,
  startCrawl,
} from '@/lib/api/crawls.ts';
import { type FirstJob, useFirstJobs } from '@/lib/api/first-jobs.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';
import { bringBackAndLook, readAsideJobs, useApplications, useAsideJobs } from '@/lib/api/jobs.ts';
import { usePutAside } from '@/lib/put-aside.ts';

const text = copy.matchesPage.firstJobs;

/**
 * Keep this job: starts a search of that one job (one of the day's searches), followed as `latest`.
 * One at a time: none while the deputy is at work. Shared by Matches' first jobs and (#875) the
 * jobs under Find jobs' box. `upToDate`: Matches has been read since `latest` ended, so a job still
 * missing isn't on its way.
 */
export function useKeepJob(latest: Crawl | null, upToDate: boolean) {
  const api = useApi();
  const queries = useQueryClient();
  /** The link of the job being sent. */
  const [sending, setSending] = useState<string | null>(null);
  /** The job asked for last, and its search. */
  const [asked, setAsked] = useState<{ job: FirstJob; crawlId: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** The link of the job kept last: what came of it is said in its row (`KeepNote`). */
  const [pressed, setPressed] = useState<string | null>(null);
  const working = latest !== null && isCrawling(latest);
  const canPutAside = usePutAside();

  async function keep(job: FirstJob) {
    if (sending !== null || working) return;
    const { queryKey } = latestCrawlQuery(api);
    setSending(job.jobUrl);
    setPressed(job.jobUrl);
    setProblem(null);
    setAsked(null);
    try {
      // #1037: one the person put aside: Keep brings it back. A search would leave it aside.
      if (canPutAside) {
        const aside = await readAsideJobs(api).catch(() => []);
        const held = aside.find((each) => each.jobUrl === job.jobUrl && !each.closedAt);
        if (held) {
          if (await bringBackAndLook(api, queries, held.jobId)) {
            setProblem(
              fill(copy.matchesPage.aside.notListed, {
                title: job.title,
                company: job.companyName,
              }),
            );
          }
          return;
        }
      }
      const crawl = await startCrawl(api, job.jobUrl).catch((failure: unknown) => {
        // The free AI runs are used up: the job is added all the same, without a fit score.
        if (failure instanceof ApiError && failure.code === 'platform-ai-limit-reached') {
          return startCrawl(api, job.jobUrl, { withoutAi: true });
        }
        throw failure;
      });
      // As Search does: a read of the newest crawl still on its way would put the one before back.
      await queries.cancelQueries({ queryKey });
      queries.setQueryData(queryKey, crawl);
      setAsked({ job, crawlId: crawl.crawlId });
    } catch (failure) {
      const invalid = failure instanceof ApiError && failure.kind === 'invalid';
      setProblem(invalid ? linkError(failure.code) : refusal(failure));
      if (
        failure instanceof ApiError &&
        (failure.code === 'too-many-active-crawls' || failure.kind === 'unsure')
      ) {
        void queries.invalidateQueries({ queryKey });
      }
    } finally {
      setSending(null);
    }
  }

  const mine = asked !== null && asked.crawlId === latest?.crawlId ? asked.job : null;
  // Its search ended and, Matches read again, it brought no job: why.
  const unread =
    latest !== null &&
    ((latest.status === 'failed' && latest.error?.code !== 'not_found') ||
      isStalled(latest) ||
      latest.extraction?.outcome === 'no_readable_jobs');
  /** The job being read now. */
  const reading = mine && working ? mine : null;
  /** What to say of a job whose search ended, where it isn't in Matches (`{title}`). */
  const ended = mine && !working && upToDate ? (unread ? text.failed : text.notKept) : null;

  return { sending, asked, problem, working, mine, reading, ended, pressed, keep };
}

/**
 * What came of keeping `job`, in its own row: being read, turned away, or not kept. Its two live
 * regions are there from the press on, so the words are read out when they come. Nothing in the
 * other rows.
 */
export function KeepNote({
  keeping: { pressed, reading, problem, ended },
  job,
  have = false,
  readingText = text.reading,
}: {
  keeping: ReturnType<typeof useKeepJob>;
  job: FirstJob;
  /** The person has it now: it was kept after all. */
  have?: boolean;
  readingText?: string;
}) {
  if (pressed !== job.jobUrl) return null;
  const wrong = problem ?? (have ? null : ended);
  return (
    <>
      <p role="status" className="m-0 basis-full text-sm text-ink-soft empty:hidden">
        {reading ? fill(readingText, { title: job.title }) : null}
      </p>
      <p
        role="alert"
        className="m-0 basis-full text-sm font-[650] text-danger-ink empty:hidden [overflow-wrap:anywhere]"
      >
        {wrong ? fill(wrong, { title: job.title }) : null}
      </p>
    </>
  );
}

/**
 * #548: under "What you are looking for", on an empty Matches tab: a few open jobs JobDeputy
 * already holds that fit the job titles, each a link to the employer's posting. Keep this job
 * starts Search's own search for that one job (one of the day's searches), followed as `latest`,
 * and Matches takes this section's place once it has the job. Nothing shows while there is none:
 * no job titles, a country the catalog doesn't cover, or a read that failed. Nor to someone with
 * applications: Matches is empty for them because they applied, and the jobs may be the same.
 * `upToDate`: Matches has been read since `latest` ended, so a job still missing isn't on its way.
 */
export function FirstJobs({ latest, upToDate }: { latest: Crawl | null; upToDate: boolean }) {
  // Read since this came on: a job applied to in Matches a moment ago is not in the list kept.
  const applications = useApplications();
  const none = applications.isFetchedAfterMount && applications.data?.length === 0;
  const first = useFirstJobs(none);
  // #1037: nor one the person put aside, once it is known which those are.
  const canPutAside = usePutAside();
  const aside = useAsideJobs(canPutAside && none);
  const known = canPutAside ? aside.data : [];
  // A query turned off still gives what it last read.
  const jobs = none && known ? notKept(first.data?.jobs ?? [], known) : [];
  const keeping = useKeepJob(latest, upToDate);
  const { sending, working, keep } = keeping;
  const list = useRef<HTMLUListElement>(null);
  const shown = jobs.length > 0;
  // Pressed from the keyboard, Add keeps the focus; when Matches takes this section's place, the
  // focus goes to the page's title, not to nowhere.
  useLayoutEffect(() => {
    const here = list.current;
    if (!shown || !here) return;
    return () => {
      if (!here.contains(document.activeElement)) return;
      requestAnimationFrame(() => document.getElementById('matches-title')?.focus());
    };
  }, [shown]);
  if (!shown) return null;

  return (
    <Section
      id="first-jobs"
      icon={<SearchIcon className="size-[22px]" />}
      title={text.title}
      line={text.line}
    >
      <ul ref={list} className="m-0 mt-5 grid list-none gap-0 p-0">
        {jobs.map((job) => (
          <JobItem
            key={job.jobUrl}
            job={job}
            sending={sending === job.jobUrl}
            blocked={working || (sending !== null && sending !== job.jobUrl)}
            note={<KeepNote keeping={keeping} job={job} />}
            onAdd={() => void keep(job)}
          />
        ))}
      </ul>
    </Section>
  );
}

export function JobItem({
  job,
  sending,
  blocked,
  have,
  note,
  onAdd,
}: {
  job: FirstJob;
  sending: boolean;
  blocked: boolean;
  /** #875: the person has it already: the button says so (it stays, so a focus on it does too). */
  have?: 'kept' | 'applied' | undefined;
  /** #875: what came of keeping it, in its own row (a long list's end is out of sight). */
  note?: ReactNode;
  onAdd: () => void;
}) {
  const posted = postedDay(job);
  const where = whereFacts({
    locations: job.locations.map((place) => ({ text: place })),
    ...(job.workplace ? { workplace: job.workplace } : {}),
  });
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t border-line py-4 first:border-t-0 first:pt-0">
      <div className="grid min-w-0 flex-[1_1_260px] gap-1">
        <a
          href={job.jobUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-6 items-center gap-1.5 justify-self-start text-base font-[650] text-ink [overflow-wrap:anywhere]"
        >
          {job.title}
          <ExternalIcon className="size-4 shrink-0" />
          <span className="sr-only">{text.newTab}</span>
        </a>
        <p className="m-0 text-sm text-ink-soft [overflow-wrap:anywhere]">
          <FactLine
            facts={[
              ...factOf('company', job.companyName),
              ...where,
              ...factOf('posted', posted && fill(text.posted, { date: posted })),
            ]}
          />
        </p>
        {job.credit && <p className="m-0 text-xs text-ink-soft">{job.credit}</p>}
      </div>
      <Button
        variant="outline"
        pending={sending}
        pendingLabel={text.adding}
        aria-disabled={blocked || have !== undefined}
        aria-label={fill(have ? text.haveLabels[have] : text.addLabel, {
          title: job.title,
          company: job.companyName,
        })}
        onClick={have ? undefined : onAdd}
      >
        {have ? text.have[have] : text.add}
      </Button>
      {note}
    </li>
  );
}
