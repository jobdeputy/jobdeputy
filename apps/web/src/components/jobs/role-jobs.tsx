import { Fragment, useLayoutEffect, useRef } from 'react';
import { searchRefusal } from '@/components/jobs/find-errors.ts';
import { JobItem, KeepNote, useKeepJob } from '@/components/jobs/first-jobs.tsx';
import {
  leftOutText,
  savedFiltersText,
  savedRolesText,
  understoodParts,
} from '@/components/jobs/saved-filters.ts';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill, plural } from '@/copy/index.ts';
import type { Crawl } from '@/lib/api/crawls.ts';
import type { FirstJob } from '@/lib/api/first-jobs.ts';
import { ApiError } from '@/lib/api/index.ts';
import { type JobSummary, useApplications, useMatches } from '@/lib/api/jobs.ts';
import type { useOpenJobs } from '@/lib/api/open-jobs.ts';
import { followLink } from '@/lib/router.ts';

const text = copy.searchPage.role;
/** Where what was saved is changed on the Profile page: the target roles, and the filters. */
const PREFERENCES = '/profile#preferences';
const SEARCH = '/profile#search';
const TITLE_ID = 'role-jobs-title';

type Search = ReturnType<typeof useOpenJobs>;

const plain = (words: string | undefined) => words?.trim().toLowerCase();

function sameTitle(job: FirstJob, other: JobSummary): boolean {
  return (
    plain(other.title) === plain(job.title) && plain(other.companyName) === plain(job.companyName)
  );
}

/**
 * The same posting: its link, or (a link can be written two ways) its title at its employer in the
 * same place. An employer's postings with one title in other places are other jobs.
 */
function same(job: FirstJob, other: JobSummary): boolean {
  if (other.jobUrl === job.jobUrl) return true;
  const places = new Set(job.locations.map(plain));
  return sameTitle(job, other) && other.locations.some((place) => places.has(plain(place.text)));
}

/**
 * #875: what a search by the words typed found, in the box's live region: how many, what was read
 * out of the words (#890), the target roles (#919) and saved filters it used and where they are changed, and whether some
 * jobs couldn't be read. With the spelling put right (#919), the count names the words searched and
 * a line says so; the box keeps the words typed.
 */
export function RoleAnswer({ words, search }: { words: string; search: Search }) {
  const pages = search.data?.pages;
  const last = pages?.at(-1);
  if (search.isLoading) return <p className="sr-only">{text.searching}</p>;
  if (!pages || !last) return null;
  const roles = savedRolesText(pages[0]?.savedFilters);
  const filters = savedFiltersText(pages[0]?.savedFilters);
  const leftOut = leftOutText(pages[0]?.leftOut);
  const understood = understoodParts(pages[0]?.understood);
  const corrected = pages[0]?.understood?.query;
  const searched = corrected || words;
  const none = pages.every((page) => page.jobs.length === 0);
  return (
    <div className="grid gap-1 [overflow-wrap:anywhere]">
      {none ? (
        <p className="m-0 text-sm text-ink">{fill(text.none, { words: searched })}</p>
      ) : (
        <h2
          id={TITLE_ID}
          tabIndex={-1}
          className="m-0 text-base font-[700] tracking-[-0.01em] outline-none"
        >
          {fill(plural(text.count, last.total), { words: searched })}
        </h2>
      )}
      {corrected && (
        <p className="m-0 text-sm text-muted-foreground">
          {fill(text.corrected, { corrected, words })}
        </p>
      )}
      {understood.length > 0 && <ReadAs parts={understood} />}
      {roles && (
        <p className="m-0 text-sm text-muted-foreground">
          {fill(text.roles, { list: roles })}
          {!filters && <ChangeThem at={PREFERENCES} />}
        </p>
      )}
      {filters && (
        <p className="m-0 text-sm text-muted-foreground">
          {fill(text.filters.line, { list: filters })}
          {/* With roles above, their section, just before the filters' own. */}
          <ChangeThem at={roles ? PREFERENCES : SEARCH} />
        </p>
      )}
      {leftOut && <p className="m-0 text-sm text-muted-foreground">{leftOut}</p>}
      {pages.some((page) => page.partial) && (
        <p className="m-0 text-sm text-muted-foreground">{text.partial}</p>
      )}
    </div>
  );
}

/** After what the person saved: where it is changed. */
function ChangeThem({ at }: { at: string }) {
  return (
    <>
      {' '}
      <a
        href={at}
        onClick={(event) => followLink(event, at)}
        className="inline-block font-[650] text-ink underline decoration-line-strong underline-offset-3 hover:decoration-ink"
      >
        {text.filters.change}
      </a>
    </>
  );
}

/**
 * "Read as: Hybrid · Mid-level · Seattle". Each part wraps whole and keeps the dot after it, so no
 * line starts with one (#919); it is one sentence of plain text to a screen reader.
 */
function ReadAs({ parts }: { parts: string[] }) {
  const [before, after] = text.understood.split('{list}');
  return (
    <p className="m-0 text-sm text-muted-foreground">
      {before}
      {parts.map((part, at) => (
        <Fragment key={part}>
          {at > 0 && ' '}
          <span className="inline-block">
            {part}
            {at < parts.length - 1 && '\u00a0·'}
          </span>
        </Fragment>
      ))}
      {after}
    </p>
  );
}

/**
 * #875: the jobs found, 20 at a time, each with Keep this job: the same search of one job as on an
 * empty Matches, whose progress shows under the box as any search's. One the person has in Matches
 * already, or applied to, says so instead.
 */
export function RoleJobs({
  search,
  latest,
  listVersion,
}: {
  search: Search;
  latest: Crawl | null;
  listVersion: string | undefined;
}) {
  const matches = useMatches(listVersion);
  const applications = useApplications();
  const upToDate = matches.isSuccess && !matches.isFetching;
  const keeping = useKeepJob(latest, upToDate);
  const { sending, asked, working, keep } = keeping;
  const list = useRef<HTMLUListElement>(null);
  // After More: where the focus goes once that read ends, however it ended; never later.
  const firstNew = useRef<number | null>(null);
  const { isFetchingNextPage, hasNextPage } = search;
  // Two pages may share a job when the jobs held changed between them.
  const jobs = [
    ...new Map(
      (search.data?.pages ?? []).flatMap((page) => page.jobs).map((job) => [job.jobUrl, job]),
    ).values(),
  ];
  const count = jobs.length;
  useLayoutEffect(() => {
    if (isFetchingNextPage || firstNew.current === null) return;
    const at = firstNew.current;
    if (count > at) list.current?.querySelectorAll<HTMLElement>('li a')[at]?.focus();
    // Nothing more came, and its button went with the focus.
    else if (!hasNextPage) document.getElementById(TITLE_ID)?.focus();
    firstNew.current = null;
  }, [count, isFetchingNextPage, hasNextPage]);
  // Until both have answered (read or failed), a job the person has could be offered.
  if (count === 0 || matches.isPending || applications.isPending) return null;

  const matched = matches.data?.jobs ?? [];
  const applied = applications.data ?? [];
  function haveOf(job: FirstJob): 'kept' | 'applied' | undefined {
    if (applied.some((other) => same(job, other))) return 'applied';
    // The one just kept is known by its title alone: it is the one that came.
    const mine = asked?.job.jobUrl === job.jobUrl && !working ? sameTitle : same;
    return matched.some((other) => mine(job, other) || same(job, other)) ? 'kept' : undefined;
  }
  const moreFailed = search.isFetchNextPageError && !isFetchingNextPage;
  const shown = fill(text.shown, {
    count: String(count),
    total: String(search.data?.pages.at(-1)?.total ?? count),
  });
  return (
    <section aria-labelledby={TITLE_ID} className="grid gap-4">
      <ul ref={list} className="m-0 grid list-none gap-0 p-0">
        {jobs.map((job) => {
          const have = haveOf(job);
          return (
            <JobItem
              key={job.jobUrl}
              job={job}
              sending={sending === job.jobUrl}
              blocked={working || (sending !== null && sending !== job.jobUrl)}
              have={have}
              note={
                <KeepNote
                  keeping={keeping}
                  job={job}
                  have={have !== undefined}
                  readingText={text.reading}
                />
              }
              onAdd={() => void keep(job)}
            />
          );
        })}
      </ul>
      {(hasNextPage || (search.data?.pages.length ?? 0) > 1) && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {hasNextPage && (
            <Button
              variant="outline"
              aria-label={text.moreLabel}
              pending={isFetchingNextPage}
              pendingLabel={text.loadingMore}
              onClick={() => {
                firstNew.current = count;
                void search.fetchNextPage({ cancelRefetch: false });
              }}
            >
              {text.more}
            </Button>
          )}
          <p role="status" className="m-0 text-sm text-muted-foreground">
            {shown}
          </p>
        </div>
      )}
      {/* Always there, so a failed More is read out when it comes. */}
      <p
        key={search.errorUpdateCount}
        role="alert"
        className="m-0 text-sm font-[650] text-danger-ink empty:hidden"
      >
        {moreFailed ? moreRefusal(search.error) : null}
      </p>
    </section>
  );
}

/** Why More brought nothing: a limit in its own words, else that they didn't load. */
function moreRefusal(failure: unknown): string {
  const limit = failure instanceof ApiError && failure.kind === 'too-many';
  return limit ? searchRefusal(failure) : text.moreFailed;
}
