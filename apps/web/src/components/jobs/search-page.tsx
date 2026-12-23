import { BridgeLinks } from '@/components/jobs/bridge-links.tsx';
import { CrawlProgress, ReadFailed } from '@/components/jobs/crawl-progress.tsx';
import { FindBox } from '@/components/jobs/find-box.tsx';
import { useListVersion, useRenderAtDeadline } from '@/components/jobs/latest-crawl.ts';
import { RunHistory } from '@/components/jobs/run-history.tsx';
import { PageIntro } from '@/components/page-intro.tsx';
import { copy } from '@/copy/index.ts';
import { isNews, useLatestCrawl, useRuns } from '@/lib/api/crawls.ts';

const searchText = copy.searchPage;

/**
 * The Find jobs tab (#52, at `/search`; #851): one box for a careers page, a job link, a job's
 * text or a role (FindBox), with the newest search's progress and result under it (for an hour after it ends). The deputy reads
 * a link in the background (the crawl), and the tab follows the newest crawl, so one started
 * before a reload or in another tab is followed too. Below, closed until opened: More places to
 * look (#498: other sites' own search, with the person's filters) and Earlier searches (RunHistory).
 * The jobs found show in Matches.
 */
export function SearchPage({ checkEvery }: { checkEvery?: number }) {
  const latest = useLatestCrawl(checkEvery);
  const crawl = latest.data ?? null;
  // #385: a brought job's run is followed by the box itself; the progress shows the newest search of
  // a link, from the runs the history below has read (no read of its own).
  const runs = useRuns(crawl?.crawlId);
  const search =
    crawl?.kind === 'paste' ? (runs.data?.find((run) => run.kind !== 'paste') ?? null) : crawl;
  // Drawn again when the shown run's time is up (the box draws a brought one's).
  useRenderAtDeadline(search);
  // #498 part 2: what Matches reflects, so More places to look reads it as the Matches tab does.
  const listVersion = useListVersion(latest);
  return (
    <div className="grid w-full max-w-[880px] content-start gap-8">
      <PageIntro
        id="search-title"
        // #121, #851: the tab names the page, and the whole page is in view before anything is pasted.
        compact
        title={searchText.title}
        intro={searchText.intro}
      />
      <FindBox
        latest={crawl}
        listVersion={listVersion}
        checkEvery={checkEvery}
        progress={
          latest.isError && latest.data === undefined ? (
            <ReadFailed
              // A new failure is a new alert, so the same words are read out again.
              key={latest.errorUpdateCount}
              error={latest.error}
              retrying={latest.isFetching}
              onRetry={() => latest.refetch()}
            />
          ) : (
            <CrawlProgress crawl={search && isNews(search) ? search : null} />
          )
        }
      />
      <div className="grid gap-3">
        {/* #498: sites the deputy may not read, searched on the site itself. */}
        <BridgeLinks listVersion={listVersion} listRun={crawl?.list ? crawl.crawlId : undefined} />
        <RunHistory latest={latest.data} />
      </div>
    </div>
  );
}
