import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ExternalIcon, SearchIcon } from '@/components/icons.tsx';
import { postedDay, whereText } from '@/components/jobs/job-text.ts';
import { linkError, refusal } from '@/components/jobs/search-page.tsx';
import { Section } from '@/components/section.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import { type Crawl, isCrawling, latestCrawlQuery, startCrawl } from '@/lib/api/crawls.ts';
import { type FirstJob, useFirstJobs } from '@/lib/api/first-jobs.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';

const text = copy.matchesPage.firstJobs;

/**
 * #548: under "Your deputy is looking for", on an empty Matches tab: a few open jobs JobDeputy
 * already holds that fit the job titles, each a link to the employer's posting. Add to Matches
 * starts Search's own search for that one job (one of the day's searches), followed as `latest`,
 * and Matches takes this section's place once it has the job. Nothing shows while there is none:
 * no job titles, a country the catalog doesn't cover, or a read that failed.
 */
export function FirstJobs({ latest }: { latest: Crawl | null }) {
  const api = useApi();
  const queries = useQueryClient();
  const jobs = useFirstJobs().data ?? [];
  const [sending, setSending] = useState<string | null>(null);
  /** The job asked for last, and its search. */
  const [asked, setAsked] = useState<{ job: FirstJob; crawlId: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  if (jobs.length === 0) return null;

  const working = latest !== null && isCrawling(latest);
  const mine = asked !== null && asked.crawlId === latest?.crawlId ? asked.job : null;
  // Its search ended and this is still here: Matches has no job.
  const ended =
    mine && !working ? (latest?.status === 'failed' ? text.failed : text.notKept) : null;

  async function add(job: FirstJob) {
    if (sending !== null || working) return;
    const { queryKey } = latestCrawlQuery(api);
    setSending(job.jobUrl);
    setProblem(null);
    setAsked(null);
    try {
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

  return (
    <Section
      id="first-jobs"
      icon={<SearchIcon className="size-[22px]" />}
      title={text.title}
      line={text.line}
    >
      <ul className="m-0 mt-5 grid list-none gap-0 p-0">
        {jobs.map((job) => (
          <JobItem
            key={job.jobUrl}
            job={job}
            sending={sending === job.jobUrl}
            blocked={working || (sending !== null && sending !== job.jobUrl)}
            onAdd={() => void add(job)}
          />
        ))}
      </ul>
      <p role="status" className="m-0 mt-4 text-sm text-ink-soft empty:hidden">
        {mine && working ? fill(text.reading, { title: mine.title }) : null}
      </p>
      <p role="alert" className="m-0 mt-4 text-sm font-[650] text-danger-ink empty:hidden">
        {problem ?? (ended && mine ? fill(ended, { title: mine.title }) : null)}
      </p>
    </Section>
  );
}

function JobItem({
  job,
  sending,
  blocked,
  onAdd,
}: {
  job: FirstJob;
  sending: boolean;
  blocked: boolean;
  onAdd: () => void;
}) {
  const posted = postedDay(job);
  const where = whereText({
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
          {[job.companyName, where, posted && fill(text.posted, { date: posted })]
            .filter(Boolean)
            .join(' · ')}
        </p>
        {job.credit && <p className="m-0 text-xs text-ink-soft">{job.credit}</p>}
      </div>
      <Button
        variant="outline"
        pending={sending}
        pendingLabel={text.adding}
        disabled={blocked}
        aria-label={fill(text.addLabel, { title: job.title, company: job.companyName })}
        onClick={onAdd}
      >
        {text.add}
      </Button>
    </li>
  );
}
