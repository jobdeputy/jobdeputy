import { useState } from 'react';
import { FirstJobs } from '@/components/jobs/first-jobs.tsx';
import { useListVersion, useRenderAtDeadline } from '@/components/jobs/latest-crawl.ts';
import { LookingForLine } from '@/components/jobs/looking-for.tsx';
import { MatchesList } from '@/components/jobs/matches-list.tsx';
import { PageIntro } from '@/components/page-intro.tsx';
import { copy } from '@/copy/index.ts';
import { listProgressKey, useLatestCrawl } from '@/lib/api/crawls.ts';
import { useMatches } from '@/lib/api/jobs.ts';

const text = copy.matchesPage;

/**
 * The Matches tab (#52): the jobs not applied to yet (MatchesList), read
 * again whenever a crawl's work ends, and in place as a list run's companies are read, so a link
 * given in Search shows here as it is read. #548: while it has no jobs (as right after the set-up),
 * What the deputy looks for, in one line (LookingForLine), comes first, then a few open jobs that fit (FirstJobs).
 * #1037: once a job was put aside here they come after the list, so the line in the job's place, with
 * its Undo, is not pushed out of sight when the last job goes.
 */
export function MatchesPage({ checkEvery }: { checkEvery?: number }) {
  const latest = useLatestCrawl(checkEvery);
  const crawl = latest.data ?? null;
  useRenderAtDeadline(crawl);
  const listVersion = useListVersion(latest);
  // The list's own read (the same query): no second request.
  const matches = useMatches(listVersion);
  const empty = matches.data?.jobs.length === 0;
  const [hasPutAside, setHasPutAside] = useState(false);
  const whileEmpty = empty && (
    // The intro's measure: a few facts and tags, not a table.
    <div className="grid max-w-[880px] gap-8">
      <LookingForLine />
      <FirstJobs latest={crawl} upToDate={matches.isSuccess && !matches.isFetching} />
    </div>
  );
  return (
    // Wide enough for the table beside a job's pane; the intro keeps its measure.
    <div className="grid w-full max-w-[1240px] content-start gap-8">
      <div className="max-w-[880px]">
        <PageIntro
          id="matches-title"
          // #121: the tab names the page; the list starts higher.
          compact
          title={text.title}
          intro={text.intro}
        />
      </div>
      {!hasPutAside && whileEmpty}
      <MatchesList
        version={listVersion}
        progress={listProgressKey(crawl)}
        offline={latest.isPaused}
        onPutAside={() => setHasPutAside(true)}
      />
      {hasPutAside && whileEmpty}
    </div>
  );
}
