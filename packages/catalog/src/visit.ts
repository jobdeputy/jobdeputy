import type { CatalogJob } from '@jobdeputy/shared';
import { TEXT_TRIES } from './details.js';
import { afterFieldChange } from './facets.js';
import { contentHash, descriptionHash, type ExtractedJob } from './job.js';
import { type BoardTier, boardTier, FAILING_AFTER, nextVisitAt, nextWave } from './plan.js';
import { fromNewerFile, type SponsorFiles } from './sponsors.js';

/**
 * #372 (docs/flows/catalog.md, "Visits"): the rules of one visit to a board, as plain functions.
 * No AWS and no network here: the visit worker reads the board's list and its stored jobs, asks
 * these what to write, and writes it.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** A closed job is kept this long (its `ttl`), then DynamoDB deletes it. */
export const CLOSED_JOB_DAYS = 14;
/** A repost is matched against a job closed at most this long ago: as long as one is kept. */
export const REPOST_WINDOW_MS = CLOSED_JOB_DAYS * DAY_MS;
/**
 * A repost appears as its original goes: it was first seen no more than this long before the
 * original closed. The original closes at the first complete read that misses it, which a held
 * close or a busy host can put a few waves after the new posting was read. Two openings of one
 * role that were listed side by side for longer are two jobs, not a repost.
 */
export const REPOST_OVERLAP_MS = 3 * DAY_MS;
/** A board failing or blocked this long has its jobs closed without a list read... */
export const BOARD_GONE_MS = 30 * DAY_MS;
/**
 * ...once this many visits have failed since it became so (weekly visits make five in 30 days).
 * Days alone would count a pause: a board that failed, then was not visited for six weeks
 * because the catalog or its adapter was off, must not be closed by its first visit back.
 */
export const BOARD_GONE_VISITS = 4;
/**
 * ...and the visit before this one was no longer ago than this (two weekly visits). A pause of
 * ours can come at any point of the 30 days: the first failed visit back never closes a board,
 * the next one a week later may.
 */
export const BOARD_GONE_LAST_TRY_MS = 14 * DAY_MS;
/**
 * This many visits in a row may end "not now" and count nothing: about a week of waves (two on a
 * weekday, one at a weekend). Each one after that counts as a failed visit.
 */
export const NOT_NOW_PATIENCE = 12;
/**
 * A board already failing or blocked is tried weekly or monthly. A try that ends "not now" is
 * made again at the next wave, up to this many times; the one after counts as that try failed.
 * So a host busy with our own traffic at one wave does not cost the board a failed visit, and a
 * host that never answers still does.
 */
export const NOT_NOW_RETRIES = 3;
/**
 * `lastError` of a visit that failed only because the host kept answering "not now". A board
 * whose 30 days end on it has its jobs closed, as nothing has confirmed them for weeks, but is
 * not `removed`: it is tried monthly, like a blocked one, so a host that throttled us for a
 * long time (every board of a platform shares one host) is read again when it stops.
 */
export const NOT_NOW_CODE = 'not_now';
/** A visit works about this long, saves its place and queues itself again. */
export const VISIT_BUDGET_MS = 100_000;

// ---------------------------------------------------------------------------------------------
// The message, and whether it may take the visit
// ---------------------------------------------------------------------------------------------

export interface VisitMessage {
  boardKey: string;
  visitId: string;
  seq: number;
}

/**
 * The visit queue's message. The Pipe copies the stream's number as text, so `seq` arrives as a
 * string of digits (`"1"`, checked on a deployed stack in #371); a number is taken too.
 * `undefined` for anything else: such a message can never take a visit.
 */
export function parseVisitMessage(body: string): VisitMessage | undefined {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return undefined;
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return undefined;
  const { boardKey, visitId, seq: raw } = data as Record<string, unknown>;
  if (typeof boardKey !== 'string' || boardKey === '') return undefined;
  if (typeof visitId !== 'string' || visitId === '') return undefined;
  const seq =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && /^\d{1,15}$/.test(raw)
        ? Number(raw)
        : Number.NaN;
  if (!Number.isSafeInteger(seq) || seq < 1) return undefined;
  return { boardKey, visitId, seq };
}

/**
 * What a message may do with the board's visit as stored:
 * - `take`: its own visit is `queued` (the write to `running` is conditional on the same);
 * - `resume`: its own visit is already `running`. The lane hands out one message at a time, so
 *   this is the same message delivered again after the worker failed: it takes the visit over.
 *   That holds only while a run ends well inside the queue's visibility timeout (15 minutes),
 *   which the worker's budget and its longest wait for the lane must keep;
 * - `drop`: anything else. An older `seq`, another `visitId`, or an `idle` board: a copy, or a
 *   message that is out of date.
 */
export type TakeDecision = 'take' | 'resume' | 'drop';

export function takeDecision(
  visit: { state: string; visitId?: string; seq: number } | undefined,
  message: VisitMessage,
): TakeDecision {
  if (visit === undefined) return 'drop';
  if (visit.visitId !== message.visitId || visit.seq !== message.seq) return 'drop';
  if (visit.state === 'queued') return 'take';
  if (visit.state === 'running') return 'resume';
  return 'drop';
}

// ---------------------------------------------------------------------------------------------
// A listed job as stored
// ---------------------------------------------------------------------------------------------

/** What the classifier says of a job's title (#376 to #380). */
export type Classification = Pick<
  CatalogJob,
  'field' | 'family' | 'occ' | 'level' | 'grade' | 'facets' | 'classifierVersion'
>;

export const UNCLASSIFIED: Classification = Object.freeze({
  field: 'unclassified',
  occ: Object.freeze({ method: 'none', confidence: 0 }),
  classifierVersion: 0,
});

/**
 * #380: everything the classifier reads of one job: its title's classification, and its places,
 * workplace, job type and pay (the feed's own values first). Built by the visit worker's reader
 * (`createJobReaders` in `@jobdeputy/catalog/classify`), which `visit.ts` does not import, so the
 * title table stays out of everything else that uses this package.
 */
export interface JobReading extends Classification {
  locations: CatalogJob['locations'];
  /** Sorted, each once; empty when none is known. */
  countries: string[];
  remoteCountries: string[];
  workplace?: NonNullable<CatalogJob['workplace']>;
  employmentType?: string;
  salary?: NonNullable<CatalogJob['salary']>;
  /** The feed's own values, only when the reading changed one of them. */
  asListed?: NonNullable<CatalogJob['asListed']>;
  /**
   * #399: the employer's record on work visas (`employerSponsor`, from the employer the reader
   * is given and these `countries`). Not the classifier's: no `classifierVersion` of its own, so
   * a refreshed map reaches stored jobs by a `reclassify` run.
   */
  sponsor?: NonNullable<CatalogJob['sponsor']>;
  /**
   * #399: the source that would answer could not be read (a cold container whose S3 read
   * failed). A stored job keeps its `sponsor`; a new one has none until a later visit.
   */
  sponsorUnread?: true;
  /** #399: the sponsor files this reading consulted, so a newer file's record is kept. */
  sponsorFiles?: SponsorFiles;
}

/** The feed's own values of a listed job, as `asListed` keeps them. */
export type ListedValues = Pick<
  ExtractedJob,
  'locations' | 'workplace' | 'employmentType' | 'salary'
>;

/** How the visit reads a listed job: the employer is the board's name (`dupKey`'s). */
export type JobReader = (job: ExtractedJob, employer: string) => JobReading;

/** The countries named by a list of places: sorted, each once. */
export function countriesIn(places: readonly { country?: string | undefined }[]): string[] {
  return [...new Set(places.flatMap((place) => (place.country ? [place.country] : [])))].sort();
}

/**
 * A reading with no classifier: the feed's own values and `UNCLASSIFIED`. What a visit wrote
 * before #380, and what `diffListed` reads with when it is given no reader.
 */
export function feedReading(job: ListedValues): JobReading {
  return {
    ...UNCLASSIFIED,
    locations: job.locations,
    countries: countriesIn(job.locations),
    remoteCountries: [],
    ...(job.workplace ? { workplace: job.workplace } : {}),
    ...(job.employmentType ? { employmentType: job.employmentType } : {}),
    ...(job.salary ? { salary: job.salary } : {}),
  };
}

/**
 * #380: the feed's own values of a stored job: `asListed` where the reading changed them, else
 * the job's own (a job written before #380, or one the packs left as the feed gave it).
 */
export function listedValues(job: CatalogJob): ListedValues & { text?: true } {
  const from = job.asListed ?? job;
  return {
    locations: from.locations,
    ...(from.workplace ? { workplace: from.workplace } : {}),
    ...(from.employmentType
      ? { employmentType: from.employmentType as NonNullable<ExtractedJob['employmentType']> }
      : {}),
    ...(from.salary ? { salary: from.salary as NonNullable<ExtractedJob['salary']> } : {}),
    ...(job.asListed?.text ? { text: true as const } : {}),
  };
}

export interface JobSource {
  boardKey: string;
  /** The adapter that read it. */
  adapter: string;
  /** The board's employer name: most feeds do not carry it. */
  employer?: string;
  /** For a source that requires a visible credit. */
  credit?: string;
}

export interface DiffOptions {
  /**
   * #380: reads each listed job before it is compared (the classifier and the country packs).
   * Without one, the feed's own values and `UNCLASSIFIED` (`feedReading`).
   */
  classify?: JobReader;
  /**
   * #380: reads a stored job again from the feed's own values it keeps, as a `reclassify` visit
   * does (`JobReaders.reread`): for a job listed unchanged without its text whose reading differs.
   */
  reread?: (stored: CatalogJob, employer: string) => JobReading;
  /** Whether a job of this field in these countries gets its description (a launched field). */
  wantsDescription?: (field: string, countries: readonly string[]) => boolean;
}

/**
 * Lowercase letters (with their marks) and digits of any script, single spaces; `+` and `#`
 * stay, so "C++", "C#" and "C" are three titles.
 */
const cleaned = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}+#]+/gu, ' ')
    .trim();

/**
 * What two postings of one job share (data-model section 20): the board's employer name, the
 * cleaned title and the city. A repost shares it with the job it reposts; a snapshot collapses
 * two jobs only when they share it across boards.
 */
export function dupKey(employer: string, title: string, city: string | undefined): string {
  return [cleaned(employer), cleaned(title), cleaned(city ?? '')].join('|');
}

/** The first of these that still says something once cleaned (a name of "" or "-" does not). */
const firstNamed = (...names: (string | undefined)[]) =>
  names.find((name) => name !== undefined && cleaned(name) !== '') ?? '';

/**
 * The employer a job's `dupKey` and its reading name: the board's name, else the listing's
 * company, else the board's key; never nothing. A `reclassify` visit names it the same way.
 */
export const jobEmployer = (source: Pick<JobSource, 'boardKey' | 'employer'>, company?: string) =>
  firstNamed(source.employer, company, source.boardKey);

/**
 * A job's one city for its `dupKey`: of all its places, the first in the alphabet, so the order
 * a feed happens to list them in changes nothing.
 */
function keyCity(job: ExtractedJob): string | undefined {
  return (
    job.locations
      // A city that says nothing once cleaned ("-") gives way to the place's text.
      .map((place) => cleaned(place.city ?? '') || cleaned(place.text))
      .filter((city) => city !== '')
      .sort()[0]
  );
}

/** A job's places by their text, whatever order the feed listed them in. */
const inOrder = (places: ExtractedJob['locations']) =>
  [...places].sort((a, b) => (a.text < b.text ? -1 : a.text > b.text ? 1 : 0));

/** Everything of a stored job that the listing decides (not its lifecycle). */
type Posting = Omit<
  CatalogJob,
  | 'firstSeenAt'
  | 'changedAt'
  | 'rev'
  | 'closedAt'
  | 'closedReason'
  | 'ttl'
  | 'repostOf'
  | 'repostSeenAt'
  | 'detail'
>;

/**
 * A reading as stored attributes: the places, workplace, job type and pay it read, and its
 * classification. An empty list of countries is no attribute at all (DynamoDB has no empty set).
 */
export function readingAttributes(reading: JobReading) {
  const { locations, countries, remoteCountries, workplace, employmentType, salary, asListed } =
    reading;
  return {
    ...(workplace ? { workplace } : {}),
    ...(employmentType ? { employmentType } : {}),
    ...(salary ? { salary } : {}),
    locations,
    ...(asListed ? { asListed } : {}),
    ...(countries.length > 0 ? { countries } : {}),
    ...(remoteCountries.length > 0 ? { remoteCountries } : {}),
    field: reading.field,
    ...(reading.family !== undefined ? { family: reading.family } : {}),
    occ: reading.occ,
    ...(reading.level !== undefined ? { level: reading.level } : {}),
    ...(reading.grade !== undefined ? { grade: reading.grade } : {}),
    ...(reading.facets !== undefined ? { facets: reading.facets } : {}),
    ...(reading.sponsor !== undefined ? { sponsor: reading.sponsor } : {}),
    classifierVersion: reading.classifierVersion,
  };
}

function posting(job: ExtractedJob, source: JobSource, options: DiffOptions): Posting | undefined {
  // The board's name, else the listing's company, else the board's key: never nothing.
  const employer = jobEmployer(source, job.companyName);
  // #380: read before it is compared. What the reading changes (places, workplace, pay) is
  // stored; what decides whether the job changed (`contentHash`, `dupKey`, the feed's
  // countries) is still built from the feed's own values, so a better reading alone is never a
  // change of the job or of the board (see `differs`; it may be a classifier-only rewrite).
  // `undefined`: the readers threw on it (`diffListed` writes nothing of it).
  let reading: JobReading;
  try {
    reading = (options.classify ?? feedReading)(job, employer);
  } catch {
    return undefined;
  }
  const value: Posting = {
    boardKey: source.boardKey,
    jobId: job.jobId,
    title: job.title,
    jobUrl: job.jobUrl,
    ...(job.applyUrl ? { applyUrl: job.applyUrl } : {}),
    ...(job.companyName ? { companyName: job.companyName } : {}),
    ...(job.externalId ? { externalId: job.externalId } : {}),
    ...(job.postedAt ? { postedAt: job.postedAt } : {}),
    ...(job.revisedAt ? { revisedAt: job.revisedAt } : {}),
    // Hashed with the places in one order, so a feed that lists them in another order at the
    // next read has not changed the job. They are stored in the order the feed gave. (A job
    // with more places than are kept, 20, is cut in feed order before it reaches here: on a
    // feed that reorders them, such a job can still read as changed. A known limit.)
    contentHash: contentHash({ ...job, locations: inOrder(job.locations) }),
    ...readingAttributes(reading),
    dupKey: dupKey(employer, job.title, keyCity(job)),
    // The hash only, never the text: it shows a changed description and a repost. The text
    // itself goes to S3 (#381, the worker).
    ...(job.description ? { descriptionHash: descriptionHash(job.description) } : {}),
    source: { adapter: source.adapter, ...(source.credit ? { credit: source.credit } : {}) },
    schemaVersion: 1,
  };
  if (reading.sponsorUnread || reading.sponsorFiles) {
    SPONSOR_READS.set(value, {
      ...(reading.sponsorUnread ? { sponsorUnread: true } : {}),
      ...(reading.sponsorFiles ? { sponsorFiles: reading.sponsorFiles } : {}),
    });
  }
  return value;
}

/**
 * #399: how each posting's sponsor record was read (its source unread, the files consulted).
 * Kept beside the posting, not on it, so none of it is stored.
 */
type SponsorRead = Pick<JobReading, 'sponsorUnread' | 'sponsorFiles'>;
const SPONSOR_READS = new WeakMap<Posting, SponsorRead>();

/** #399: whether a write keeps the stored job's record over what this reading gave. */
function keepsSponsor(stored: CatalogJob, read: SponsorRead | undefined): boolean {
  return (
    stored.sponsor !== undefined &&
    (read?.sponsorUnread === true || fromNewerFile(stored.sponsor, read?.sponsorFiles))
  );
}

/** A stored job the time to live has passed: DynamoDB deletes late, so it reads as gone. */
export const isExpired = (job: Pick<CatalogJob, 'ttl'>, now: Date) =>
  job.ttl !== undefined && job.ttl * 1000 <= now.getTime();

/**
 * Whether the listing differs from the stored job in what a reader sees. `postedAt` alone is
 * not a change: some feeds give it as "3 days ago", which moves every day. A list without
 * descriptions says nothing about the stored description; the posting's own revision, where
 * the feed gives one (Greenhouse, #381), only has its text fetched again (`revised`): it is no
 * change of the listing, since a feed may move it for edits nobody sees. Elsewhere an edit to
 * the text alone, with the same title, places and links, is not seen (a known limit, in
 * catalog.md).
 *
 * #380: only what the feed gave counts, never what the classifier read of it. The countries
 * compared are the feed's own (`listedValues`, as before #380), not the stored `countries`, which
 * the packs may have added to. So a classifier that reads a job better, or a job written before
 * #380, is not a changed job, and does not make its board look changed (the board's
 * `lastChangeAt` and tier). Such a job takes the new reading at its next real change, from a
 * `reclassify` visit, or, on a list that carries its text, from this visit as a classifier-only
 * rewrite (`ListDiff.reclassified`); none of those touches the board's tier.
 */
function differs(stored: CatalogJob, listed: Posting, job: ExtractedJob): boolean {
  return (
    stored.contentHash !== listed.contentHash ||
    stored.jobUrl !== listed.jobUrl ||
    stored.externalId !== listed.externalId ||
    // The board was named since: the job gets the key its later postings will have.
    stored.dupKey !== listed.dupKey ||
    // A credit the source requires, added or corrected since.
    stored.source.adapter !== listed.source.adapter ||
    stored.source.credit !== listed.source.credit ||
    countriesIn(listedValues(stored).locations).join() !== countriesIn(job.locations).join() ||
    (listed.descriptionHash !== undefined && stored.descriptionHash !== listed.descriptionHash)
  );
}

/**
 * The posting was edited since it was stored, by its own revision. A job stored without one was
 * not: it records its revision at its next write (`unrecorded`).
 */
const revised = (stored: Pick<CatalogJob, 'revisedAt'>, listed: Pick<CatalogJob, 'revisedAt'>) =>
  stored.revisedAt !== undefined &&
  listed.revisedAt !== undefined &&
  stored.revisedAt !== listed.revisedAt;

/**
 * The role a `dupKey` names: its title and city, without the employer. Within one board that is
 * what two postings of a job share, even when the board was given its name in between (which
 * changes the employer part of every later key).
 */
const roleOf = (key: string) => key.slice(key.indexOf('|') + 1);

/** The longest chain of reposts that is followed (each link is at least a visit apart). */
const MAX_CHAIN = 32;

/**
 * The job a posting reposts (0018; the window is how long a closed job is kept, decided in
 * #372): a job of the same board, closed within 14 days, with the same title and city and the
 * same description, that the posting appeared in place of: the job was seen first, and the
 * posting no more than three days before the job closed. Without both description hashes
 * nothing is called a repost. Of several, the one whose first-seen date is oldest.
 *
 * The rule looks only at the two jobs, so it gives the same answer whenever it is asked: after
 * the read that closes the original, or later, when the description step (#381) first stores
 * the text of a posting whose list carries none.
 *
 * `board` is every job of the board by ID, open and closed. It is used to pass over a
 * candidate whose own chain of originals leads back to the posting (an expired job listed again
 * while its old reposts are still kept), and to know which originals are open again.
 */
export function repostedJob(
  posting: Pick<
    CatalogJob,
    'jobId' | 'dupKey' | 'descriptionHash' | 'firstSeenAt' | 'repostSeenAt'
  >,
  stored: Iterable<CatalogJob>,
  now: Date,
  board: ReadonlyMap<string, CatalogJob>,
): CatalogJob | undefined {
  if (posting.descriptionHash === undefined) return undefined;
  const seen = Date.parse(posting.repostSeenAt ?? posting.firstSeenAt);
  if (Number.isNaN(seen)) return undefined;
  const role = roleOf(posting.dupKey);
  const leadsBack = (job: CatalogJob) => {
    let at: CatalogJob | undefined = job;
    for (let step = 0; at !== undefined && step < MAX_CHAIN; step++) {
      if (at.repostOf === undefined) return false;
      if (at.repostOf === posting.jobId) return true;
      at = board.get(at.repostOf);
    }
    // Longer than any real chain: not followed, so not linked.
    return at !== undefined;
  };
  let found: CatalogJob | undefined;
  for (const job of stored) {
    if (job.jobId === posting.jobId) continue;
    if (job.closedAt === undefined || isExpired(job, now)) continue;
    const closed = Date.parse(job.closedAt);
    if (Number.isNaN(closed) || now.getTime() - closed > REPOST_WINDOW_MS) continue;
    if (seen < closed - REPOST_OVERLAP_MS) continue;
    // The original came first: an older posting is never the repost of a newer one, and of two
    // first seen together neither is. A candidate that is itself a repost carries its
    // original's date; when it was really first seen is its own.
    if (!(Date.parse(job.repostSeenAt ?? job.firstSeenAt) < seen)) continue;
    if (roleOf(job.dupKey) !== role || job.descriptionHash !== posting.descriptionHash) continue;
    // Never, by any number of steps, its own repost.
    if (leadsBack(job)) continue;
    if (found === undefined || originalDate(job, board) < originalDate(found, board)) found = job;
  }
  return found;
}

/** Whether a job of the board is open now (one the table no longer has is not). */
const isOpenIn = (board: ReadonlyMap<string, CatalogJob>, jobId: string | undefined) => {
  const job = jobId === undefined ? undefined : board.get(jobId);
  return job !== undefined && job.closedAt === undefined;
};

/**
 * The first-seen date a posting linked to this closed job takes: the job's, which on a repost
 * is its original's; but the job's own when that original is open again (the two were unlinked,
 * or would be).
 */
const originalDate = (job: CatalogJob, board: ReadonlyMap<string, CatalogJob>) =>
  isOpenIn(board, job.repostOf) ? (job.repostSeenAt ?? job.firstSeenAt) : job.firstSeenAt;

/**
 * Reposts are linked once a complete read has written and closed everything, never while a page
 * is compared: only then is it known which jobs are closed. A closed job a later page lists
 * again is reopened, and a job taken down and posted again between two visits is still open
 * while its new posting is compared.
 *
 * `jobs` is every job of the board as it is after this visit's writes and closes. Returned,
 * rewritten once each:
 * - an open job that reposts a closed one: it points at that job (at the first of its chain,
 *   unless that one is open again) and takes its first-seen date, keeping its own in
 *   `repostSeenAt`. A link, once made, stays through later edits of the job;
 * - an open repost whose original is open again (a feed that left a job out of one read, or an
 *   employer who put the first posting back): they are two openings, so the link goes and the
 *   job has its own first-seen date back, or is linked to another closed job it reposts.
 */
export function linkReposts(jobs: readonly CatalogJob[], now: Date): CatalogJob[] {
  const at = now.toISOString();
  // The board as the pass leaves it so far: every decision is made against the links as they
  // are by then, so two links made in one pass cannot close a loop, and a second pass over the
  // result changes nothing.
  const byId = new Map<string, CatalogJob>();
  const closed = new Map<string, CatalogJob[]>();
  for (const job of jobs) {
    byId.set(job.jobId, job);
    if (job.closedAt === undefined) continue;
    const same = closed.get(roleOf(job.dupKey));
    if (same) same.push(job);
    else closed.set(roleOf(job.dupKey), [job]);
  }
  const open = jobs.filter((job) => job.closedAt === undefined);
  // First every link that goes: an original that is closed, or that the table no longer has
  // (expired), stays.
  for (const job of open) {
    if (job.repostOf === undefined || !isOpenIn(byId, job.repostOf)) continue;
    const { repostOf: _, repostSeenAt, ...own } = job;
    byId.set(job.jobId, { ...own, firstSeenAt: repostSeenAt ?? job.firstSeenAt });
  }
  // Then every link that is made, each seen by the ones after it.
  for (const job of open) {
    const current = byId.get(job.jobId) ?? job;
    if (current.repostOf !== undefined) continue;
    const original = repostedJob(current, closed.get(roleOf(current.dupKey)) ?? [], now, byId);
    if (original === undefined) continue;
    // The first of a chain; but when that one is open again (the closed match still points at
    // it), the closed match itself. A link to an open job would be undone at the next read and
    // made again at the one after.
    const first = isOpenIn(byId, original.repostOf)
      ? original.jobId
      : (original.repostOf ?? original.jobId);
    byId.set(job.jobId, {
      ...current,
      repostOf: first,
      repostSeenAt: current.firstSeenAt,
      firstSeenAt: originalDate(original, byId),
    });
  }
  // A job is written once, with its final link and date.
  const rewritten: CatalogJob[] = [];
  for (const job of open) {
    const next = byId.get(job.jobId);
    if (next !== undefined && next !== job) {
      rewritten.push({ ...next, changedAt: at, rev: job.rev + 1 });
    }
  }
  return rewritten;
}

export interface JobWrite {
  /**
   * `revised` (#381): only the posting's own revision moved. The job is written for its text to
   * be fetched again, keeping `changedAt`: no change of the listing, nor of the board.
   */
  kind: 'new' | 'changed' | 'reopened' | 'revised';
  job: CatalogJob;
}

export interface ListDiff {
  /** Only the differences; a job listed again and unchanged is not written. */
  writes: JobWrite[];
  unchanged: number;
  /** The IDs this list named, for the close rule. */
  seen: string[];
  /**
   * #380: jobs listed unchanged, from a list that carries their text, whose stored reading
   * differs from this one: rewritten with this reading (`reclassifiedJob`'s write). Counted in
   * `unchanged` too: they are no change of the job or of the board. A reclassify visit cannot
   * correct what was read from a list's text (it has no text); this is where that is corrected,
   * whatever version the stored job carries (a job's version is only the one that last changed
   * it, and a reclassify visit may have rewritten it without the text).
   */
  reclassified: CatalogJob[];
  /**
   * #380: jobs the readers threw on (on the listing, or reading a stored one again). None is
   * written, new, changed, reopened or unchanged: each is in `seen`, so never closed, and left as
   * stored, its `contentHash` too, so the first visit that can read it writes the change. Counted
   * in nothing else.
   */
  unread: number;
  /** #381: the IDs of `unread` (the description step writes none of them either). */
  unreadIds: string[];
  /** #381: jobs past `UNRECORDED_PER_READ` left without their revision (read the list again). */
  revisionsLeft?: true;
  /**
   * #380: of `unread`, the jobs the catalog does not hold open (new, closed or expired): an
   * adapter that reads a page only when it changed (the sitemap's) would not name them again.
   */
  unreadNotOpen: number;
}

/** #381: jobs stored before revisions were kept that one read records the revision of. */
export const UNRECORDED_PER_READ = 100;

/**
 * Compares a page of the board's list with its stored jobs (steps 3 and 4 of a visit).
 * `stored` holds every job of the board, open and closed, as read in this same visit: a write is
 * always built from that read, because after the time to live deletes a job nothing is left to
 * compare with. `skip` are the IDs earlier pages of this visit already handled. `now` is the
 * visit's one time, the same for every page and every run of a long visit: two jobs first seen
 * in one visit must carry one first-seen date, or the later could be taken for the other's
 * repost.
 */
export function diffListed(
  listed: readonly ExtractedJob[],
  stored: ReadonlyMap<string, CatalogJob>,
  source: JobSource,
  now: Date,
  options: DiffOptions = {},
  skip: ReadonlySet<string> = new Set(),
): ListDiff {
  const at = now.toISOString();
  const diff: ListDiff = {
    writes: [],
    unchanged: 0,
    seen: [],
    reclassified: [],
    unread: 0,
    unreadIds: [],
    unreadNotOpen: 0,
  };
  const done = new Set<string>();
  let unrecordedLeft = UNRECORDED_PER_READ;
  for (const job of listed) {
    if (done.has(job.jobId)) continue;
    done.add(job.jobId);
    diff.seen.push(job.jobId);
    if (skip.has(job.jobId)) continue;
    const next = posting(job, source, options);
    const old = stored.get(job.jobId);
    if (next === undefined) {
      diff.unread++;
      diff.unreadIds.push(job.jobId);
      if (old === undefined || isExpired(old, now) || old.closedAt !== undefined) {
        diff.unreadNotOpen++;
      }
      continue;
    }
    const wanted = options.wantsDescription?.(next.field, next.countries ?? []) ?? false;

    if (old === undefined || isExpired(old, now)) {
      diff.writes.push({
        kind: 'new',
        job: {
          ...next,
          // Whether it reposts a closed job is settled after the complete read (`linkReposts`).
          firstSeenAt: at,
          changedAt: at,
          // Above an expired item that DynamoDB has not deleted yet, so the write still lands.
          rev: (old?.rev ?? 0) + 1,
          detail: { state: wanted ? 'wanted' : 'not_needed' },
        },
      });
      continue;
    }

    const reopened = old.closedAt !== undefined;
    const changed = differs(old, next, job);
    // Written only for a text that was or is to be fetched: a revision of a job nobody wants
    // the text of changes nothing stored.
    // A job stored before revisions were kept (#381) records its revision once, so a later
    // edit of its text is seen; nothing else about it changes.
    // At most `UNRECORDED_PER_READ` of them in one read of a page, so the one-time write of a
    // big board's revisions is spread over its visits.
    // The ones past it flag the diff, so the list is read again rather than answered "unchanged".
    const toRecord =
      !reopened &&
      !changed &&
      old.revisedAt === undefined &&
      next.revisedAt !== undefined &&
      (old.detail.state === 'fetched' || old.detail.state === 'wanted');
    const unrecorded = toRecord && unrecordedLeft > 0;
    if (unrecorded) unrecordedLeft -= 1;
    else if (toRecord) diff.revisionsLeft = true;
    const revisedOnly =
      !reopened &&
      !changed &&
      ((revised(old, next) &&
        // A posting edited after it was found gone is asked for again (its `goneAt` goes).
        (wanted || old.detail.state === 'fetched' || old.detail.state === 'wanted')) ||
        unrecorded);
    if (!reopened && !changed && !revisedOnly) {
      if (options.classify !== undefined) {
        // No version gate: `withReading` is `undefined` when the reading gives what is stored.
        let again: CatalogJob | 'unread' | undefined = withReading(
          old,
          { ...next, ...SPONSOR_READS.get(next) },
          now,
          options.wantsDescription,
        );
        if (again !== undefined && job.description === undefined) {
          // Listed without its text: read again as a `reclassify` visit would, so what came
          // from text it had once (`asListed.text`) is kept, never read away.
          again = rereadJob(old, options, jobEmployer(source, job.companyName), now);
        }
        if (again === 'unread') {
          diff.unread++;
          diff.unreadIds.push(job.jobId);
          continue;
        }
        if (again !== undefined) diff.reclassified.push(again);
      }
      diff.unchanged++;
      continue;
    }
    // Whether the text may have changed: a list that carries it says. One that does not cannot,
    // so a change to what a reader sees (`contentHash`), or a new revision of the posting
    // (#381), counts as one: descriptions are fetched for new or changed jobs. A new link, key
    // or country alone fetches nothing again.
    const newText =
      next.descriptionHash !== undefined
        ? next.descriptionHash !== old.descriptionHash
        : next.contentHash !== old.contentHash || revised(old, next);
    // A description already fetched (for a launched field, or because a person's search keeps
    // the job) stays for unchanged text, whatever the field; for changed text it is fetched
    // again. One still waited for stays waited for, through any number of writes. One never
    // asked for is wanted only for a launched field.
    const had = old.detail.state === 'fetched';
    const waiting = old.detail.state === 'wanted';
    // #381: a job whose field changed keeps no facts of the old one.
    const moved = afterFieldChange(old, next.field);
    // A fetched text read for another field is read again for a launched new one (#517: from
    // its stored file), so its facts are the new field's.
    const detail: CatalogJob['detail'] =
      // A fetched job given up after its tries (`tries`) is not asked again until its listing
      // changes, even for a new field's facts.
      (had &&
        !newText &&
        (!(moved.dropFacets && wanted) || (old.detail.tries ?? 0) >= TEXT_TRIES)) ||
      // A revision of one waited for (its old text served meanwhile or not): as it was.
      (waiting && revisedOnly && old.detail.kept !== true) ||
      // #517: one whose old text is served while its new one is waited for (`stale`) stays so
      // through any write that leaves its text as it was.
      (waiting && old.detail.stale === true && !newText) ||
      // Wanted again only for its facts (`kept`): still so, its text still served.
      (waiting && old.detail.kept === true && !newText && wanted)
        ? old.detail
        : waiting && old.detail.kept === true && !newText
          ? // Its new field no longer wants facts: its text is the job's still, served.
            {
              state: 'fetched',
              // Its tries kept: a posting that failed is not given more.
              ...(old.detail.triedAt !== undefined ? { triedAt: old.detail.triedAt } : {}),
              ...(old.detail.tries !== undefined ? { tries: old.detail.tries } : {}),
            }
          : had && !newText
            ? // Read again for the new field's facts; the text it has is still served.
              {
                state: 'wanted',
                kept: true,
                // A posting that failed is not given more tries.
                ...(old.detail.triedAt !== undefined ? { triedAt: old.detail.triedAt } : {}),
                ...(old.detail.tries !== undefined ? { tries: old.detail.tries } : {}),
              }
            : // #517 (S2): a revision alone of a text the job has (fetched, or wanted again only
              // for its facts): the new text is fetched, and the old one served meanwhile. Its
              // tries go with it, as a `kept` job's do: a posting whose fetch was given up gets
              // one try at a revision, not 3 more at every one (a feed's `updated_at` may churn).
              revisedOnly && (had || (waiting && old.detail.kept === true))
              ? {
                  state: 'wanted',
                  stale: true,
                  ...(old.detail.triedAt !== undefined ? { triedAt: old.detail.triedAt } : {}),
                  ...(old.detail.tries !== undefined ? { tries: old.detail.tries } : {}),
                }
              : wanted || had || waiting
                ? { state: 'wanted' }
                : { state: 'not_needed' };
    diff.writes.push({
      kind: reopened ? 'reopened' : revisedOnly ? 'revised' : 'changed',
      job: {
        ...next,
        // A list without descriptions keeps the hash of the text fetched earlier, while that
        // text is still taken to be the job's: a job that changed has no known text until it
        // is fetched again, and must not be matched (as a repost, as a duplicate) by the old.
        // A revision alone changes nothing the hash stands for (the same title, places, links)
        // until the text read again replaces it.
        ...(next.descriptionHash === undefined &&
        old.descriptionHash !== undefined &&
        (!newText || revisedOnly)
          ? { descriptionHash: old.descriptionHash }
          : {}),
        // What the description step read from the text stays while the text does.
        // So do they through a revision alone, until the text read again replaces them.
        ...(next.facets === undefined &&
        old.facets !== undefined &&
        (!newText || revisedOnly) &&
        !moved.dropFacets
          ? { facets: old.facets }
          : {}),
        // Where a remote job is open (#372, #380): kept from the stored job only while the
        // text is the same, the job is still remote and the feed's places are as they were (the
        // stored ones may come from the fetched description, #381); otherwise this reading's,
        // none included.
        ...((!newText || revisedOnly) && keepsRemote(old, next, job.locations)
          ? { remoteCountries: old.remoteCountries }
          : {}),
        // #399: a source that could not be read takes no record away.
        ...(keepsSponsor(old, SPONSOR_READS.get(next)) ? { sponsor: old.sponsor } : {}),
        firstSeenAt: old.firstSeenAt,
        changedAt: revisedOnly ? old.changedAt : at,
        rev: old.rev + 1,
        ...(old.repostOf ? { repostOf: old.repostOf } : {}),
        ...(old.repostOf && old.repostSeenAt ? { repostSeenAt: old.repostSeenAt } : {}),
        detail,
      },
    });
  }
  return diff;
}

// ---------------------------------------------------------------------------------------------
// Classifying again (#380)
// ---------------------------------------------------------------------------------------------

/** A list visit's `reclassify`-style rewrite of one stored job, none, or `unread` (it threw). */
function rereadJob(
  stored: CatalogJob,
  options: DiffOptions,
  employer: string,
  now: Date,
): CatalogJob | 'unread' | undefined {
  if (options.reread === undefined) return undefined;
  try {
    return reclassifiedJob(stored, options.reread(stored, employer), now, options.wantsDescription);
  } catch {
    return 'unread';
  }
}

/** The attributes a reading decides. Not `facets` (the description step's, #381). */
const READ = [
  'locations',
  'asListed',
  'countries',
  'remoteCountries',
  'workplace',
  'employmentType',
  'salary',
  'field',
  'family',
  'occ',
  'level',
  'grade',
  // #399: a changed record alone is a rewrite, as a changed field is.
  'sponsor',
] as const;

/**
 * One spelling of a value whatever order its object keys, and its lists, were written in, and
 * whether an empty value is there or not: what decides a classifier-only rewrite. A feed that
 * lists the same places in another order (its `contentHash` sorts them) is no new reading.
 */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value
      .map(canonical)
      .map((inner) => [JSON.stringify(inner), inner] as const)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([, inner]) => inner);
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .flatMap((key) => {
          const inner = (value as Record<string, unknown>)[key];
          const none = inner === undefined || (Array.isArray(inner) && inner.length === 0);
          return none ? [] : [[key, canonical(inner)]];
        }),
    );
  }
  return value;
}

const readPart = (job: Partial<CatalogJob>) =>
  JSON.stringify(canonical(Object.fromEntries(READ.map((name) => [name, job[name]]))));

/**
 * A `reclassify` visit's write for one stored job, or `undefined` when the new reading gives what
 * is stored already: only jobs whose result changed are written (a new `classifierVersion` alone
 * is no reason to write). The write keeps everything the reading does not decide: the posting,
 * `contentHash`, `dupKey` (it places the job in the snapshots' shards, and a new one would make the
 * job new to readers), the description's `descriptionHash`, `detail` and `facets` (#381: no
 * facets once the field changed: they were the old field's), the repost link
 * and the dates. `rev` goes up, so the publisher takes it; `changedAt` is the write's time, as on
 * every write of a job.
 */
export function reclassifiedJob(
  stored: CatalogJob,
  reading: JobReading,
  now: Date,
  wantsDescription?: DiffOptions['wantsDescription'],
): CatalogJob | undefined {
  return withReading(
    stored,
    {
      ...readingAttributes(reading),
      ...(reading.sponsorUnread ? { sponsorUnread: true } : {}),
      ...(reading.sponsorFiles ? { sponsorFiles: reading.sponsorFiles } : {}),
    },
    now,
    wantsDescription,
  );
}

/**
 * #372, #380: whether a job's stored `remoteCountries` stand though the new reading found none:
 * only while the job is still remote and the feed's own places are as they were (they may come
 * from the fetched description, #381, which this reading did not have). A job no longer remote,
 * or listed somewhere else, takes the new reading's, none included.
 */
function keepsRemote(
  stored: CatalogJob,
  reading: Pick<CatalogJob, 'remoteCountries' | 'workplace'>,
  feedPlaces: ExtractedJob['locations'],
): boolean {
  return (
    reading.remoteCountries === undefined &&
    stored.remoteCountries !== undefined &&
    reading.workplace === 'remote' &&
    placeTexts(listedValues(stored).locations) === placeTexts(feedPlaces)
  );
}

/** A feed's places as a set: the same places in another order are the same places. */
function placeTexts(places: readonly { text: string }[]): string {
  return JSON.stringify([...new Set(places.map((place) => place.text))].sort());
}

/**
 * The stored job with the reading's attributes (those of `READ`, and `classifierVersion`).
 * #380: a job the new reading puts in a launched field (`wantsDescription`) whose description
 * was not needed is now wanted, as a new job would be; never the reverse, and a fetched one
 * stays fetched.
 */
function withReading(
  stored: CatalogJob,
  reading: Partial<CatalogJob> &
    Pick<CatalogJob, 'classifierVersion' | 'locations' | 'field'> &
    SponsorRead,
  now: Date,
  wantsDescription?: DiffOptions['wantsDescription'],
): CatalogJob | undefined {
  const next: Partial<CatalogJob> = {
    ...Object.fromEntries(
      READ.flatMap((name) => (reading[name] !== undefined ? [[name, reading[name]]] : [])),
    ),
    // #399: an unread source neither gives nor takes a record, nor does an older file than the
    // one the stored record came from.
    ...(keepsSponsor(stored, reading) ? { sponsor: stored.sponsor } : {}),
    // As a list visit does (a reread's places are the stored job's own feed values).
    ...(keepsRemote(stored, reading, listedValues(stored).locations)
      ? { remoteCountries: stored.remoteCountries }
      : {}),
    classifierVersion: reading.classifierVersion,
  };
  if (readPart(stored) === readPart(next)) return undefined;
  // What the new reading may leave out is taken off the stored job first, so nothing of the old
  // reading is left behind.
  const {
    asListed: _a,
    countries: _c,
    remoteCountries: _r,
    workplace: _w,
    employmentType: _e,
    salary: _s,
    family: _f,
    level: _l,
    grade: _g,
    sponsor: _p,
    facets,
    ...kept
  } = stored;
  // #381: a changed field's facts are the old field's: none are kept.
  const moved = afterFieldChange(stored, next.field ?? stored.field);
  const wanted =
    ((stored.detail.state === 'not_needed' &&
      // #381: not a posting found gone, or given up after its tries.
      stored.detail.goneAt === undefined &&
      stored.detail.tries === undefined) ||
      // #381: a text read for the old field is read again, for the new field's facts (not one
      // given up after its tries, until its listing changes).
      (stored.detail.state === 'fetched' &&
        moved.dropFacets &&
        (stored.detail.tries ?? 0) < TEXT_TRIES)) &&
    wantsDescription?.(next.field ?? stored.field, next.countries ?? []) === true;
  return {
    ...kept,
    ...next,
    ...(facets !== undefined && !moved.dropFacets ? { facets } : {}),
    ...(wanted
      ? {
          detail:
            stored.detail.state === 'fetched'
              ? {
                  state: 'wanted' as const,
                  kept: true as const,
                  // A posting that failed is not given more tries.
                  ...(stored.detail.triedAt !== undefined
                    ? { triedAt: stored.detail.triedAt }
                    : {}),
                  ...(stored.detail.tries !== undefined ? { tries: stored.detail.tries } : {}),
                }
              : { state: 'wanted' as const },
        }
      : stored.detail.kept === true &&
          wantsDescription?.(next.field ?? stored.field, next.countries ?? []) !== true
        ? // #381: wanted only for facts its new field no longer wants: its text served again.
          {
            detail: {
              state: 'fetched' as const,
              // Its tries kept: a posting that failed is not given more.
              ...(stored.detail.triedAt !== undefined ? { triedAt: stored.detail.triedAt } : {}),
              ...(stored.detail.tries !== undefined ? { tries: stored.detail.tries } : {}),
            },
          }
        : {}),
    // #399: a new sponsor record alone is no change to the posting: `rev` goes up (the
    // snapshot follows), `changedAt` stays.
    changedAt: sameButSponsor(stored, next) ? stored.changedAt : now.toISOString(),
    rev: stored.rev + 1,
  };
}

/** Whether two readings differ in nothing the visit reads but the sponsor record. */
const sameButSponsor = (a: Partial<CatalogJob>, b: Partial<CatalogJob>) => {
  const { sponsor: _a, ...restA } = a;
  const { sponsor: _b, ...restB } = b;
  return readPart(restA) === readPart(restB);
};

// ---------------------------------------------------------------------------------------------
// Closing
// ---------------------------------------------------------------------------------------------

export type CloseReason = 'not_listed' | 'board_opted_out' | 'board_failing' | 'board_blocked';

/**
 * A job closed now: `closedAt`, and a time to live 14 days later. Its `detail` stays as it is,
 * so a description still waited for is fetched if the job reopens; the description step and the
 * board's count of waiting descriptions look at open jobs only.
 */
export function closedJob(job: CatalogJob, now: Date, reason: CloseReason): CatalogJob {
  return {
    ...job,
    closedAt: now.toISOString(),
    closedReason: reason,
    ttl: Math.floor(now.getTime() / 1000) + CLOSED_JOB_DAYS * 86_400,
    changedAt: now.toISOString(),
    rev: job.rev + 1,
  };
}

/** The mass-close guard: more than this share of a board's open jobs, and at least this many. */
export const MASS_CLOSE = Object.freeze({ share: 0.3, atLeast: 5 });

export interface ClosePlan {
  /** Close now. */
  close: string[];
  /** Held back: nothing of these closes until the next visit's full read agrees. */
  hold: string[];
}

/**
 * Step 5 of a visit, after a **complete** read only: which of the open jobs the board no longer
 * lists close now.
 *
 * - `open`: the IDs of the board's open jobs before this visit; `seen`: every ID the read named.
 * - `held`: the IDs an earlier visit held back (a pending close), or undefined when there is no
 *   pending close or its list is gone (the guard then starts again from this read).
 *
 * A held-back job that is still missing closes. Anything else this read misses goes through the
 * guard: if it is more than 30% of the open jobs left (and at least 5), or every one of them,
 * nothing more closes yet. A broken feed that returns an empty list once cannot empty a board.
 *
 * - `unsure`: the read may have missed a job the board still lists. A list read over more than
 *   one request is not one picture of the board: a posting removed while it is read moves
 *   every later one up a place, and the read never sees the job that moved onto a page already
 *   read. And a listing that could not be read (no title, no usable link) names no job. So
 *   whatever such a read misses is held back, and closes only when the next full read misses
 *   it too.
 */
export function closePlan(
  open: readonly string[],
  seen: ReadonlySet<string>,
  held?: ReadonlySet<string>,
  unsure = false,
): ClosePlan {
  const missing = open.filter((id) => !seen.has(id));
  const settled = held === undefined ? [] : missing.filter((id) => held.has(id));
  const rest = held === undefined ? missing : missing.filter((id) => !held.has(id));
  const left = open.length - settled.length;
  const guarded =
    rest.length > 0 &&
    (unsure ||
      rest.length === left ||
      (rest.length >= MASS_CLOSE.atLeast && rest.length > MASS_CLOSE.share * left));
  return guarded ? { close: settled, hold: rest } : { close: [...settled, ...rest], hold: [] };
}

// ---------------------------------------------------------------------------------------------
// The board's result
// ---------------------------------------------------------------------------------------------

/** What the rules read of a board. */
export interface VisitedBoard {
  status: string;
  failures: number;
  homeCountry?: string;
  lastChangeAt?: string;
  /**
   * #387: a board added from a list, until its first complete read: the newest posting its
   * check saw, which stands for its last change until its own read says when that was.
   */
  seededChangeAt?: string;
  /** The stored one: a visit the site did not answer never moves it earlier. */
  nextVisitAt?: string;
  /** Its open jobs, as the board counts them. */
  open?: number;
  /** #380: its tier now (a `new` board's first one): kept by a read that left a job unread. */
  tier?: BoardTier;
  /**
   * The last visit that counted: a read, a failure, a refusal, or a "not now" that was counted
   * as a failed visit. The 30-day close reads it as "the visit before".
   */
  lastVisitAt?: string;
  /** The mass-close guard is holding a close back, for the next full read to settle. */
  pendingClose?: boolean;
  /** When it became `failing` or `blocked`, and its `failures` then: the 30 days and the failed
   * visits are counted from here. */
  failingSince?: string;
  failingFrom?: number;
  /** Visits in a row that ended "not now" (cleared by any other answer from the host). */
  notNows?: number;
}

/** What a visit that did not reach the end of the list had already written. */
interface PartWritten {
  /** It wrote jobs before it stopped (an earlier page, or an earlier run of a long board). */
  changed?: boolean;
  /** Open jobs now: given when it wrote any, so the board's count stays true. */
  open?: number;
}

/**
 * How a visit to read the board's list ended. A visit that only fetches descriptions (#381) or
 * classifies again (#380) reads no list: it is not a `read`, and a description that could not
 * be fetched is that job's, not a failed visit of the board.
 */
export type VisitEnd =
  /** The list was read to its end (or answered "unchanged"). */
  | {
      kind: 'read';
      unchanged: boolean;
      /** A job was written or closed. */
      changed: boolean;
      /** Open jobs after the visit. */
      open: number;
      /** Jobs the mass-close guard holds back (a pending close). */
      held: number;
      /** From this complete read, to send with the next one. */
      validator?: string;
      /** #387: the newest posting of the open jobs, given for a seeded board's read. */
      newestPostedAt?: string;
      /**
       * #380: the readers threw on `jobs` of the visit's `listed` jobs, which were not written.
       * Any: not every open job is as listed, so `lastCompleteAt` stays where it was. More than
       * half: a `new` board stays `new`.
       */
      unread?: { jobs: number; listed: number };
    }
  /** The visit failed: a fault of the site or of the feed's format. `code` is `lastError`. */
  | ({ kind: 'failed'; code: string } & PartWritten)
  /** The site refuses our user agent, or its robots.txt disallows the board. */
  | ({ kind: 'blocked'; code: string } & PartWritten)
  /**
   * A 429 or 503, a page that timed out, or robots.txt not reachable, in answer to this visit's
   * own request: not a failure. The lane waits. A visit that made no request because the lane was already waiting
   * is `skipped`: the host said nothing about this board.
   */
  | ({ kind: 'not_now' } & PartWritten)
  /**
   * Nothing was asked of the site in this run: a switch is off, or the board may not be
   * visited. An earlier run of the same long visit may have written jobs all the same.
   */
  | ({ kind: 'skipped' } & PartWritten)
  /** An opted-out board's closing visit: its open jobs closed, no request. */
  | { kind: 'closed_out' };

export interface BoardResult {
  /** A proposal: the write never replaces `opted_out`, `paused` or `removed`. Absent: as it is. */
  status?: 'ok' | 'failing' | 'blocked' | 'removed';
  tier?: BoardTier;
  failures?: number;
  /** `null` removes it. */
  lastError?: string | null;
  nextVisitAt?: string;
  lastVisitAt?: string;
  lastCompleteAt?: string;
  lastChangeAt?: string;
  /** #387: `null` removes the seed (a seeded board's first complete read). */
  seededChangeAt?: null;
  /** The validator to keep; `null` forgets the saved one. Absent: as it is. */
  validator?: string | null;
  /** Open jobs after the visit. Absent: as it is. */
  open?: number;
  /** `null` removes it. Absent: as it is. */
  failingSince?: string | null;
  failingFrom?: number | null;
  notNows?: number | null;
  /** Close every open job of the board without a list read, for this reason. */
  closeAll?: CloseReason;
}

/**
 * Step 7 of a visit: the board's result, tier and next visit, from how the visit ended.
 *
 * - A read: the board is `ok`, its failures forgotten. Its tier follows when it last changed
 *   (#387: for a board added from a list, at its first complete read, the newest posting its
 *   check or that read saw).
 *   With a close held back it is visited again at the next wave, its validator is forgotten so
 *   that visit reads the full list, and `lastCompleteAt` (when every open job was last seen)
 *   does not move: the held-back jobs were not seen. #380: nor after a read that left any job
 *   unread (`unread`: the readers threw on it), so the catalog's answer for the board is never
 *   taken as a whole read that closes a person's own copy of that job (an `ok` board keeps its
 *   older date; a board promoted with such a job has none). A `new` board most of whose jobs
 *   were unread stays `new`, with its tier.
 * - A failure: one more failed visit in a row; `failing` from the seventh. A board that has been
 *   `failing` or `blocked` for 30 days, and has failed at least four visits since it became so,
 *   has its jobs closed: a failing board is then `removed`; a blocked one, and one whose host
 *   has only said "not now", is tried monthly.
 *   Time before it was failing does not count, and a pause of ours cannot close it: the visit
 *   before the one that closes it was at most two weeks earlier.
 * - "Not now" counts nothing and the next wave tries again; but after twelve in a row (about a
 *   week of waves) each further one counts as a failed visit, so a site that is gone does not
 *   keep its jobs open for ever. Visits are counted, not days: time with the catalog off is not
 *   the host's silence. A failing or blocked board's weekly or monthly try that ends so is made
 *   again at the next three waves; unanswered every time, it is one failed try.
 * - A skipped visit counts nothing.
 *
 * A visit that stopped before the end of the list may have written jobs already. Its result then
 * carries the open count and the change, and forgets the validator, so the next visit reads the
 * full list.
 */
export function boardResult(board: VisitedBoard, end: VisitEnd, now: Date): BoardResult {
  const at = now.toISOString();
  const country = board.homeCountry;
  const wave = nextWave(new Date(now.getTime() + 1), country);
  // The site did not answer, or was not asked: the next wave, but never earlier than the board
  // was due (a description visit that gets a 429 must not bring the list visit forward).
  const retry = (): BoardResult =>
    Date.parse(board.nextVisitAt ?? '') > wave.getTime() ? {} : { nextVisitAt: wave.toISOString() };

  switch (end.kind) {
    case 'read': {
      // #387: a board added from a list (`seededChangeAt`) writes every job it lists at its
      // first complete read, which says nothing of how often it changes: its last change is
      // the newest posting its check or this read saw. The seed then goes.
      const seed = board.seededChangeAt;
      const changed = end.changed && seed === undefined;
      const lastChangeAt =
        seed !== undefined
          ? seededChange(seed, end.newestPostedAt, now)
          : changed
            ? at
            : board.lastChangeAt;
      const tier = boardTier(
        { status: 'ok', failures: 0, ...(lastChangeAt ? { lastChangeAt } : {}) },
        now,
      );
      const held = end.held > 0;
      // #380: not every open job as listed: no complete read. A `new` board most of whose jobs
      // were unread stays `new` (and keeps its creation tier, `daily` unless the import set one).
      const unread = end.unread !== undefined && end.unread.jobs > 0 ? end.unread : undefined;
      const partial = held || unread !== undefined;
      const keepNew =
        unread !== undefined && board.status === 'new' && unread.jobs * 2 > unread.listed;
      const next = held ? wave : nextVisitAt(keepNew ? (board.tier ?? tier) : tier, now, country);
      return {
        ...(keepNew ? {} : { status: 'ok' as const, tier }),
        failures: 0,
        lastError: null,
        failingSince: null,
        failingFrom: null,
        notNows: null,
        nextVisitAt: next.toISOString(),
        lastVisitAt: at,
        // "Unchanged" confirms every open job is still listed, as a complete read does.
        ...(partial ? {} : { lastCompleteAt: at }),
        ...(changed ? { lastChangeAt: at } : {}),
        // A close held back: not a complete read, so the seed stays for the next one.
        ...(seed !== undefined
          ? {
              ...(lastChangeAt ? { lastChangeAt } : {}),
              ...(partial ? {} : { seededChangeAt: null }),
            }
          : {}),
        // Unchanged: the saved validator stays. A pending close forgets it.
        ...(held ? { validator: null } : end.unchanged ? {} : { validator: end.validator ?? null }),
        open: end.open,
      };
    }
    case 'not_now': {
      const before = Number.isSafeInteger(board.notNows) ? Math.max(0, board.notNows ?? 0) : 0;
      const unhealthy = board.status === 'failing' || board.status === 'blocked';
      if (before < (unhealthy ? NOT_NOW_RETRIES : NOT_NOW_PATIENCE)) {
        return { ...retry(), notNows: before + 1, ...partWritten(board, end, at) };
      }
      const result = failed(board, { ...end, kind: 'failed', code: NOT_NOW_CODE }, now);
      // A healthy board: nothing else for about a week of visits is a failed visit, and the
      // count stays, so the next one counts too (failing after seven more). A failing or
      // blocked one, this visit's included: its weekly or monthly try and its retries all went
      // unanswered, which is that try failed; the next try has its retries again.
      return result.status === 'failing' || result.status === 'blocked'
        ? { ...result, notNows: 0 }
        : result;
    }
    case 'failed':
    case 'blocked': {
      const result = failed(board, end, now);
      // The host answered: it is no longer only "not now".
      return { ...result, notNows: null };
    }
    case 'skipped':
      return { ...retry(), ...partWritten(board, end, at) };
    case 'closed_out':
      return {
        lastVisitAt: at,
        lastChangeAt: at,
        validator: null,
        open: 0,
        // #387: closing every job is a change of its own: a seed no longer says anything.
        ...(board.seededChangeAt !== undefined ? { seededChangeAt: null } : {}),
      };
  }
}

/**
 * #387: a seeded board's last change at its first complete read: the later of the seed and the
 * newest posting the read saw (the check read page one only, perhaps weeks ago), never after now.
 */
function seededChange(seed: string, newest: string | undefined, now: Date): string | undefined {
  const times = [seed, newest]
    .map((time) => (time === undefined ? Number.NaN : Date.parse(time)))
    .filter((time) => !Number.isNaN(time));
  if (times.length === 0) return undefined;
  return new Date(Math.min(Math.max(...times), now.getTime())).toISOString();
}

/**
 * What a visit that stopped early had already written, for the board. #387: on a seeded board
 * the jobs its first visits write are no change of the board's: its seed stands until its first
 * complete read.
 */
function partWritten(board: VisitedBoard, end: PartWritten, at: string): BoardResult {
  const seeded = board.seededChangeAt !== undefined;
  return {
    // The saved validator no longer describes the table.
    ...(end.changed ? { ...(seeded ? {} : { lastChangeAt: at }), validator: null } : {}),
    ...(end.open !== undefined ? { open: end.open } : {}),
  };
}

function failed(
  board: VisitedBoard,
  end: Extract<VisitEnd, { kind: 'failed' | 'blocked' }>,
  now: Date,
): BoardResult {
  const at = now.toISOString();
  const country = board.homeCountry;
  // A count that cannot be read starts again: NaN would never reach `failing`, nor be stored.
  const failures = (Number.isSafeInteger(board.failures) ? Math.max(0, board.failures) : 0) + 1;
  const status: 'failing' | 'blocked' | undefined =
    end.kind === 'blocked' || board.status === 'blocked'
      ? 'blocked'
      : failures >= FAILING_AFTER
        ? 'failing'
        : undefined;
  // Counted from the visit that first made it failing or blocked. What is left on a board that
  // was `ok` or revived since (`new`) is not this spell's, and what cannot be read would never
  // let the 30 days end: both are replaced.
  const was = board.status === 'failing' || board.status === 'blocked';
  const since = was ? Date.parse(board.failingSince ?? '') : Number.NaN;
  const from = board.failingFrom;
  const spell =
    !Number.isNaN(since) && from !== undefined && Number.isSafeInteger(from) && from <= failures
      ? { forMs: now.getTime() - since, visits: failures - from + 1 }
      : undefined;
  const base: BoardResult = {
    ...(status ? { status } : {}),
    failures,
    lastError: end.code,
    lastVisitAt: at,
    ...partWritten(board, end, at),
    ...(status && spell === undefined ? { failingSince: at, failingFrom: failures } : {}),
  };
  const longEnough =
    status !== undefined &&
    spell !== undefined &&
    spell.forMs >= BOARD_GONE_MS &&
    spell.visits >= BOARD_GONE_VISITS;
  // Tried not long before this visit too: the first failed visit after a pause closes nothing.
  const lastTry = now.getTime() - Date.parse(board.lastVisitAt ?? '');
  const gone = longEnough && lastTry <= BOARD_GONE_LAST_TRY_MS;
  // Its open jobs now: what this visit wrote before it stopped, else the board's count. A count
  // that is not known may be some: the board then takes the weekly path, and closes.
  const open = end.open ?? board.open;
  // Tried monthly once its jobs are closed, never removed: a blocked board, and one whose host
  // only says "not now".
  const kept = status === 'blocked' || end.code === NOT_NOW_CODE;
  if (longEnough && !gone && kept && open === 0) {
    // Its jobs are closed already: its monthly try, with nothing to close.
    return {
      ...base,
      tier: 'failing',
      nextVisitAt: nextVisitAt('failing', now, country, { monthly: true }).toISOString(),
    };
  }
  if (gone) {
    // Its jobs close without a list read, so the saved validator no longer describes them.
    // Closing them is a change to the board (not when it has none left to close).
    const closing: BoardResult = {
      ...base,
      ...(open !== 0 ? { lastChangeAt: at } : {}),
    };
    return !kept
      ? {
          ...closing,
          status: 'removed',
          tier: 'failing',
          closeAll: 'board_failing',
          validator: null,
          open: 0,
          // A removed board that a person's link revives starts this count again. (`failures`
          // and `lastError` stay, to show why it was removed; reviving it resets them.)
          failingSince: null,
          failingFrom: null,
          notNows: null,
        }
      : {
          ...closing,
          tier: 'failing',
          closeAll: status === 'blocked' ? 'board_blocked' : 'board_failing',
          validator: null,
          open: 0,
          nextVisitAt: nextVisitAt('failing', now, country, { monthly: true }).toISOString(),
        };
  }
  // #387: a seeded board's tier keeps to its seed until its first complete read.
  const lastChangeAt = base.lastChangeAt ?? board.lastChangeAt ?? board.seededChangeAt;
  const tier = boardTier(
    { status: status ?? board.status, failures, ...(lastChangeAt ? { lastChangeAt } : {}) },
    now,
  );
  // A new board has no tier to go by yet: until it has been read once (or is failing) it is
  // tried at the next wave, not in a week.
  // The same while a close is held back: the next full read settles it, and should not wait a
  // week for one failed visit.
  const next =
    status === undefined && (board.status === 'new' || board.pendingClose === true)
      ? nextWave(new Date(now.getTime() + 1), country)
      : nextVisitAt(tier, now, country);
  // A visit the board was not due for (a person's link, a description) that fails does not push
  // the board's own list visit later: what is stored, still ahead and sooner, stays. Not for a
  // board that is failing or blocked: a site that refuses us is tried weekly, no sooner.
  const due = Date.parse(board.nextVisitAt ?? '');
  const keep = status === undefined && due > now.getTime() && due < next.getTime();
  return { ...base, tier, ...(keep ? {} : { nextVisitAt: next.toISOString() }) };
}

// ---------------------------------------------------------------------------------------------
// The adapter's trip, and the lane
// ---------------------------------------------------------------------------------------------

/** An adapter's visits in the current hour (`ADAPTER#<id>`). */
export interface AdapterHour {
  visits: number;
  /** Visits that failed on the feed's format. */
  formatFailures: number;
  /** The boards those failures were on. */
  failedBoards: number;
}

export const ADAPTER_TRIP = Object.freeze({ share: 0.2, failures: 20, boards: 5 });

/**
 * The changed-format guard: over 20% of an adapter's visits failed on its format in the hour,
 * and they are at least 20 visits on at least 5 boards. The adapter then switches itself off
 * until a person clears it. One odd board cannot switch a platform off.
 */
export function adapterTrips(hour: AdapterHour): boolean {
  return (
    hour.formatFailures >= ADAPTER_TRIP.failures &&
    hour.failedBoards >= ADAPTER_TRIP.boards &&
    hour.formatFailures > ADAPTER_TRIP.share * hour.visits
  );
}

/** The gap between two requests to one host when an adapter's own cannot be read. */
export const DEFAULT_GAP_MS = 1000;

/** A host's lane (`LANE#<host>`): when it was last called, and until when nothing is sent. */
export interface LaneState {
  lastRequestAt?: string;
  waitUntil?: string;
  /** When a visit's page last timed out at the host, with no visit read since. */
  timedOutAt?: string;
}

/** A timeout marked on the lane counts for this long: visits in a lane follow one another. */
export const LANE_TIMEOUT_WINDOW_MS = 60 * 60 * 1000;

/**
 * A page timed out: is it the host, or this board? One board that is slow to answer says
 * nothing of the host, and must not make every other board in its lane wait. The host is taken
 * as busy (and the lane waits, as after a 429) only when the visit before in the lane timed
 * out too, with none read since.
 */
export function hostTimedOut(lane: LaneState | undefined, now: Date): boolean {
  const marked = Date.parse(lane?.timedOutAt ?? '');
  return !Number.isNaN(marked) && now.getTime() - marked < LANE_TIMEOUT_WINDOW_MS;
}

/**
 * #452: how many gaps ahead of now a lane's last slot may be and still be obeyed. Each runner
 * on a host (a visit, an import's check, the Workday sites step) holds one slot at a time, so
 * a few gaps is all they can queue; a slot further ahead is a bad write or a clock far ahead,
 * and would otherwise stop the lane.
 */
export const LANE_AHEAD_GAPS = 8;

/**
 * #452: the time of the next request to the lane's host (epoch ms), or `waiting` while it is
 * backing off. `lastRequestAt` is the last slot any runner claimed on the lane, sent or still
 * ahead: the next is a gap after it, and never before now. The caller claims it on the lane
 * (`claimRequest`, only over the lane it read), then waits for it, so the gap holds between
 * runners that share the host as it holds from one visit to the next.
 */
export function laneSlot(
  lane: LaneState | undefined,
  gapMs: number,
  now: Date,
): number | 'waiting' {
  const time = (iso: string | undefined) => {
    const t = iso === undefined ? Number.NaN : Date.parse(iso);
    return Number.isNaN(t) ? Number.NEGATIVE_INFINITY : t;
  };
  const at = now.getTime();
  // A back-off longer than any we write (a bad write) is not obeyed: obeyed, it would stop the
  // lane until the item is gone.
  const until = time(lane?.waitUntil);
  if (until > at && until <= at + BACKOFF.maxMs) return 'waiting';
  // A gap that is not a number above zero must not become no gap at all; and none is longer
  // than the longest back-off.
  const gap = Number.isFinite(gapMs) && gapMs > 0 ? Math.min(gapMs, BACKOFF.maxMs) : DEFAULT_GAP_MS;
  const last = time(lane?.lastRequestAt);
  if (last > at + LANE_AHEAD_GAPS * gap) return at;
  return Math.max(at, last + gap);
}

export const BACKOFF = Object.freeze({
  /** With no usable `Retry-After`. */
  defaultMs: 15 * 60 * 1000,
  minMs: 60 * 1000,
  /** A day: a longer wait is asked for again at the next try, so we still never push harder. */
  maxMs: 24 * 60 * 60 * 1000,
});

/**
 * After a 429 or 503, or a second timeout in a row: the time before which nothing is sent to
 * the host. The site's
 * `Retry-After` (seconds, or a date) is obeyed, from one minute up to a day; without one,
 * fifteen minutes.
 */
export function backoffUntil(now: Date, retryAfter?: string | null): Date {
  let waitMs: number = BACKOFF.defaultMs;
  const value = retryAfter?.trim();
  if (value) {
    // Any number is seconds, however long or with a fraction. A date is an HTTP date, which
    // starts with the day of the week: `Date.parse` alone reads "+120" or "-5" as years.
    if (/^\d+(\.\d+)?$/.test(value)) waitMs = Number(value) * 1000;
    else if (/^(mon|tue|wed|thu|fri|sat|sun)/i.test(value)) {
      const date = Date.parse(value);
      if (!Number.isNaN(date)) waitMs = date - now.getTime();
    }
  }
  return new Date(now.getTime() + Math.min(BACKOFF.maxMs, Math.max(BACKOFF.minMs, waitMs)));
}

/** Whether a visit that started at `startedMs` should save its place and queue itself again. */
export const overBudget = (startedMs: number, nowMs: number) =>
  nowMs - startedMs >= VISIT_BUDGET_MS;
