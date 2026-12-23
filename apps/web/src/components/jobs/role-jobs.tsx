import { JobItem, useKeepJob } from '@/components/jobs/first-jobs.tsx';
import { copy, fill } from '@/copy/index.ts';
import type { Crawl } from '@/lib/api/crawls.ts';
import { type FirstJob, useFirstJobs } from '@/lib/api/first-jobs.ts';
import { type JobSummary, useApplications, useMatches } from '@/lib/api/jobs.ts';

const text = copy.matchesPage.firstJobs;
const findText = copy.searchPage.role;

/** The same posting: its link, or its title at its employer (a link can be written two ways). */
function same(job: FirstJob, other: JobSummary): boolean {
  if (other.jobUrl === job.jobUrl) return true;
  const plain = (words: string | undefined) => words?.trim().toLowerCase();
  return (
    plain(other.title) === plain(job.title) && plain(other.companyName) === plain(job.companyName)
  );
}

/**
 * #851: under Find jobs' box, once a role is typed: the open jobs JobDeputy already holds that fit
 * the person's saved job titles (`GET /me/first-jobs`, as on an empty Matches; no route the web app
 * may call searches by the words typed). Not the ones they have in Matches or applied to. Keep
 * this job is the same search of one job, whose progress shows under the box as any search's.
 */
export function RoleJobs({
  latest,
  listVersion,
}: {
  latest: Crawl | null;
  listVersion: string | undefined;
}) {
  const first = useFirstJobs(true);
  const matches = useMatches(listVersion);
  const applications = useApplications();
  const { sending, asked, problem, working, keep } = useKeepJob(latest);
  // Until both have answered (read or failed), a job could show and then go.
  if (!first.data || matches.isPending || applications.isPending) return null;
  const matched = matches.data?.jobs ?? [];
  const known = [...matched, ...(applications.data ?? [])];
  const isAsked = (job: FirstJob) => asked?.job.jobUrl === job.jobUrl;
  const jobs = first.data.filter((job) => isAsked(job) || !known.some((other) => same(job, other)));
  if (jobs.length === 0) {
    return <p className="m-0 text-sm text-muted-foreground">{findText.none}</p>;
  }
  const reading = asked !== null && working && asked.crawlId === latest?.crawlId;
  return (
    <section aria-labelledby="role-jobs-title" className="grid">
      <h2 id="role-jobs-title" className="m-0 text-base font-[700] tracking-[-0.01em]">
        {text.title}
      </h2>
      <p className="m-0 mt-1 text-sm text-muted-foreground">{findText.jobsLine}</p>
      <ul className="m-0 mt-5 grid list-none gap-0 p-0">
        {jobs.map((job) => (
          <JobItem
            key={job.jobUrl}
            job={job}
            sending={sending === job.jobUrl}
            blocked={working || (sending !== null && sending !== job.jobUrl)}
            kept={isAsked(job) && !working && matched.some((other) => same(job, other))}
            onAdd={() => void keep(job)}
          />
        ))}
      </ul>
      <p role="status" className="m-0 mt-4 text-sm text-ink-soft empty:hidden">
        {reading ? fill(findText.reading, { title: asked.job.title }) : null}
      </p>
      <p role="alert" className="m-0 mt-4 text-sm font-[650] text-danger-ink empty:hidden">
        {problem}
      </p>
    </section>
  );
}
