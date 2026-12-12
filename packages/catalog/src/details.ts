import type { CatalogJob } from '@jobdeputy/shared';
import { hasFacets, readFacets } from './facets.js';
import { descriptionHash, JOB_LIMITS } from './job.js';
import { scrubPersonalData } from './scrub.js';
import { truncate } from './text.js';

/**
 * #381 (docs/flows/catalog.md, "Descriptions"; data-model section 20): step 6 of a visit, the
 * rules only (no AWS). Which jobs of a board get their description now, the job as it is once
 * its text is stored, and what the board's `detailsRequested` and `counts.detailsWanted` become.
 *
 * - Only open jobs are fetched and counted as waiting. A closed job keeps its `detail` as it was.
 * - A job is wanted when its `detail` says so (a launched field, new or changed), or when a
 *   person's search asked for it (`detailsRequested`) and it has no text yet, whatever its field.
 * - The text is stored with recruiters' personal data removed (`scrubPersonalData`), and the
 *   field's facts read from that text. `descriptionHash` is the hash of the text as the site
 *   gave it, so a list that carries the text compares equal at the next visit.
 */

/**
 * Postings read for their description in one visit, on a board whose list carries none (#392's
 * note: one Rippling board lists about 430 jobs, each its own request). The jobs it does not
 * reach stay wanted for the board's next visit, as the sitemap adapter's page cap leaves its
 * pages; only a person's requests left over queue a `details` visit at once. The same number a
 * person's crawl reads (`DESCRIPTION_LIMITS.maxRequests`), and below what a run's time allows
 * at the host's one request a second, so a visit's length does not depend on the board's size.
 */
export const DETAILS_PER_VISIT = 50;

/** Whether an open job's description is to be fetched now. */
export function wantsText(job: CatalogJob, requested: ReadonlySet<string>): boolean {
  if (job.closedAt !== undefined) return false;
  // A request asks again even for a text fetched before: the API asks only when it found none
  // (and the publisher's repair, when the file is missing).
  // #517: not one wanted again only for its facts (`kept`): those are read from its stored file
  // (`factsToRead`), and its posting only once the file is found missing.
  return (job.detail.state === 'wanted' && job.detail.kept !== true) || requested.has(job.jobId);
}

/**
 * Whether a job's stored text is served (`hasDescription`): a fetched one, and (#517) one wanted
 * again while that text stays the job's: for a new field's facts (`kept`), or after a revision
 * alone of its posting (`stale`).
 */
export function servesText(detail: CatalogJob['detail']): boolean {
  return detail.state === 'fetched' || detail.kept === true || detail.stale === true;
}

/**
 * #517: stored files read for a new field's facts in one run of a visit. A read is one S3 GET,
 * no request to the board's host, so it takes none of `DETAILS_PER_VISIT`; the jobs past it stay
 * wanted (`kept`) for the next visit.
 */
export const FACTS_PER_RUN = 200;

/**
 * #517 (c): the board's open jobs wanted again only for a new field's facts (`kept`), whose facts
 * are read from the text already stored (`CatalogDescriptions.read`) rather than their postings,
 * oldest change first.
 */
export function factsToRead(jobs: Iterable<CatalogJob>): CatalogJob[] {
  return [...jobs]
    .filter(
      (job) =>
        job.closedAt === undefined && job.detail.state === 'wanted' && job.detail.kept === true,
    )
    .sort(
      (a, b) =>
        (a.changedAt < b.changedAt ? -1 : a.changedAt > b.changedAt ? 1 : 0) ||
        (a.jobId < b.jobId ? -1 : a.jobId > b.jobId ? 1 : 0),
    );
}

/**
 * #517 (c): a job wanted again only for its facts (`kept`), once its stored file is read. With
 * the file's text (as stored: scrubbed and plain), its new field's facts, `fetched` again (its
 * tries kept: a posting that failed is not given more), `descriptionHash` as it was. With none
 * (`undefined`: the file is missing), no text is served: wanted as any other, so its posting is
 * read.
 */
export function factsFromFile(job: CatalogJob, text: string | undefined): CatalogJob {
  const { facets: _, ...rest } = job;
  const { triedAt, tries } = job.detail;
  const kept = {
    ...(triedAt !== undefined ? { triedAt } : {}),
    ...(tries !== undefined ? { tries } : {}),
  };
  if (text === undefined) {
    return { ...rest, detail: { state: 'wanted', ...kept }, rev: job.rev + 1 };
  }
  // As `describedJob` reads them: `{}` when the text states none, so a launch does not ask again.
  const facets = readFacets(job.field, text) ?? (hasFacets(job.field) ? {} : undefined);
  return {
    ...rest,
    ...(facets !== undefined ? { facets } : {}),
    detail: { state: 'fetched', ...kept },
    rev: job.rev + 1,
  };
}

/**
 * The board's open jobs whose description is to be fetched, a person's requests first (someone
 * is waiting for those), then the rest by when they changed, oldest first, so a board with more
 * than a run can fetch gets through all of them across runs.
 */
export function textsToFetch(
  jobs: Iterable<CatalogJob>,
  requested: ReadonlySet<string>,
): CatalogJob[] {
  return [...jobs]
    .filter((job) => wantsText(job, requested))
    .sort(
      (a, b) =>
        // A person's requests first; then, among each, one that failed before goes after every
        // one not tried, so it cannot hold them back (and gives up after `TEXT_TRIES`).
        Number(requested.has(b.jobId)) - Number(requested.has(a.jobId)) ||
        Number(a.detail.triedAt !== undefined) - Number(b.detail.triedAt !== undefined) ||
        (a.detail.triedAt ?? '').localeCompare(b.detail.triedAt ?? '') ||
        (a.changedAt < b.changedAt ? -1 : a.changedAt > b.changedAt ? 1 : 0) ||
        (a.jobId < b.jobId ? -1 : a.jobId > b.jobId ? 1 : 0),
    );
}

/** The text as the catalog stores it: plain, at most 32,000 characters, no personal data. */
export function storedText(description: string): string {
  const text = scrubPersonalData(description);
  // A cut text carries its "…" past the limit (`truncate`): cut once more to fit.
  return text.length <= JOB_LIMITS.descriptionChars
    ? text
    : truncate(text, JOB_LIMITS.descriptionChars - 1).text;
}

/**
 * The job once its description is stored. `description` is the text as the adapter read it
 * (plain, already cut to 32,000 characters); `stored`, that text as stored (`storedText`), which
 * the facts are read from. `rev`: the job's next one; a job this same visit is already writing
 * keeps the rev it was given (pass `job.rev`).
 *
 * A text is no change of the listing: `changedAt` stays (a visit reads a job carrying its own
 * time as a change of the board it made before, on a message delivered again). So for the
 * job's other text-only writes, below.
 */
export function describedJob(
  job: CatalogJob,
  description: string,
  stored: string,
  rev = job.rev + 1,
): CatalogJob {
  const { facets: _, ...rest } = job;
  // A field that reads facts keeps `{}` when the text states none: read, so a launch does not
  // fetch it again for them (`launchedTexts`).
  const facets = readFacets(job.field, stored) ?? (hasFacets(job.field) ? {} : undefined);
  return {
    ...rest,
    descriptionHash: descriptionHash(description),
    ...(facets !== undefined ? { facets } : {}),
    detail: { state: 'fetched' },
    rev,
  };
}

/**
 * A job whose source gives no text while its board still lists it (its posting answered 404 or
 * 410, or the posting or listing has none): no text is waited for any more (it would be asked
 * for at every visit), and a field's launch does not ask again (`goneAt`). A later change of
 * the listing wants it again, as for any job.
 */
export function goneTextJob(job: CatalogJob, now: Date): CatalogJob {
  return {
    ...job,
    detail: { state: 'not_needed', goneAt: now.toISOString() },
    rev: job.rev + 1,
  };
}

/** Visits whose fetch of one text failed before it is waited for no more (until its listing changes). */
export const TEXT_TRIES = 3;

/**
 * A wanted job whose text failed this visit: still wanted, tried after the others next time;
 * `undefined` once its posting has failed `TEXT_TRIES` times (the caller then waits for it no
 * more). `counted`: false for a failure that is not the posting's (our own storage, the host
 * saying "not now"), which only moves it behind the others.
 */
export function triedTextJob(
  job: CatalogJob,
  now: Date,
  counted = true,
  ours = false,
): CatalogJob | undefined {
  // A counted try is marked at this visit's time, an uncounted one a millisecond before it (it
  // sorts the same): a counted try already at this time (a delivery again of the same visit)
  // is one try, not two, and an uncounted one before it never hides a counted one. One our own
  // storage failed (`ours`, never counted) two milliseconds before, so a delivery again of the
  // visit can tell it apart and ask it again.
  const again = job.detail.triedAt === now.toISOString();
  const tries = (job.detail.tries ?? 0) + (counted && !again ? 1 : 0);
  // Given up only by a try that counts: an outage never retires a job.
  if (tries >= TEXT_TRIES && counted) return undefined;
  const triedAt = counted || again ? now : new Date(now.getTime() - (ours ? 2 : 1));
  return {
    ...job,
    detail: { ...job.detail, triedAt: triedAt.toISOString(), ...(tries > 0 ? { tries } : {}) },
    rev: job.rev + 1,
  };
}

/**
 * A `details` visit after a field is launched: the board's open jobs of a launched field that
 * never wanted their text are marked as wanting it (and are then fetched like any other), so
 * one that a run does not reach is still waited for. Not one whose posting was found gone, or
 * given up after its tries.
 */
export function launchedTexts(
  jobs: Iterable<CatalogJob>,
  launched: (field: string, countries: readonly string[]) => boolean,
): CatalogJob[] {
  const marked: CatalogJob[] = [];
  for (const job of jobs) {
    if (job.closedAt !== undefined) continue;
    // A text fetched with no facts read for its field (it moved into the field while that was
    // not launched, and lost the old field's facts): its facts read again (#517: from its stored file).
    if (
      job.detail.state === 'fetched' &&
      // Not one given up on a fetch again (it keeps its text, and its tries).
      (job.detail.tries ?? 0) < TEXT_TRIES &&
      job.facets === undefined &&
      hasFacets(job.field) &&
      launched(job.field, job.countries ?? [])
    ) {
      // Its tries from a person's requests go with it: a posting that failed is not given more.
      const { triedAt, tries } = job.detail;
      marked.push({
        ...job,
        detail: {
          state: 'wanted',
          kept: true,
          ...(triedAt !== undefined ? { triedAt } : {}),
          ...(tries !== undefined ? { tries } : {}),
        },
        rev: job.rev + 1,
      });
      continue;
    }
    if (job.detail.state !== 'not_needed') continue;
    // Nor one given up after its tries: until its listing changes, as for a gone one.
    if (job.detail.goneAt !== undefined || job.detail.tries !== undefined) continue;
    if (!launched(job.field, job.countries ?? [])) continue;
    marked.push({
      ...job,
      detail: { state: 'wanted' },
      rev: job.rev + 1,
    });
  }
  return marked;
}

/** Open jobs still waiting for their description: the board's `counts.detailsWanted`. */
export function textsWanted(jobs: Iterable<CatalogJob>): number {
  let wanted = 0;
  for (const job of jobs) if (job.closedAt === undefined && job.detail.state === 'wanted') wanted++;
  return wanted;
}

/**
 * The requested IDs a visit removes from `detailsRequested`: those it stored a text for or found
 * none for (`settled`), and those whose job is closed or gone from the table. A text fetched by
 * an earlier visit settles nothing: a request asks for it again (the file may be missing). The
 * others wait for the next day's try.
 */
export function requestsDone(
  requested: Iterable<string>,
  jobs: ReadonlyMap<string, CatalogJob>,
  settled: ReadonlySet<string>,
): string[] {
  return [...requested].filter((id) => {
    const job = jobs.get(id);
    return job === undefined || job.closedAt !== undefined || settled.has(id);
  });
}
