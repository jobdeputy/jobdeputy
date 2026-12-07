import type { CatalogJob } from '@jobdeputy/shared';
import { contentHash, descriptionHash, type ExtractedJob } from './job.js';
import { type BoardTier, boardTier, FAILING_AFTER, nextVisitAt, nextWave } from './plan.js';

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
/** A board failing or blocked this long has its jobs closed without a list read. */
export const BOARD_GONE_MS = 30 * DAY_MS;
/**
 * This many visits in a row may end "not now" and count nothing: about a week of waves (two on a
 * weekday, one at a weekend). Each one after that counts as a failed visit.
 */
export const NOT_NOW_PATIENCE = 12;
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
 *   this is the same message delivered again after the worker failed: it takes the visit over;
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

/** What the classifier says of a job (#376 to #380); until it is wired, `UNCLASSIFIED`. */
export type Classification = Pick<
  CatalogJob,
  'field' | 'family' | 'occ' | 'level' | 'grade' | 'facets' | 'classifierVersion'
>;

export const UNCLASSIFIED: Classification = Object.freeze({
  field: 'unclassified',
  occ: Object.freeze({ method: 'none', confidence: 0 }),
  classifierVersion: 0,
});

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
  /** #380 wires the classifier here. */
  classify?: (job: ExtractedJob) => Classification;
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

/** The countries a job is in, from its places: sorted, each once. */
function countriesOf(job: ExtractedJob): string[] {
  return [...new Set(job.locations.flatMap((l) => (l.country ? [l.country] : [])))].sort();
}

/** Everything of a stored job that the listing decides (not its lifecycle). */
type Posting = Omit<
  CatalogJob,
  'firstSeenAt' | 'changedAt' | 'rev' | 'closedAt' | 'closedReason' | 'ttl' | 'repostOf' | 'detail'
>;

function posting(job: ExtractedJob, source: JobSource, options: DiffOptions): Posting {
  const countries = countriesOf(job);
  const employer = source.employer ?? job.companyName ?? source.boardKey;
  const classification = (options.classify ?? (() => UNCLASSIFIED))(job);
  return {
    boardKey: source.boardKey,
    jobId: job.jobId,
    title: job.title,
    jobUrl: job.jobUrl,
    ...(job.applyUrl ? { applyUrl: job.applyUrl } : {}),
    ...(job.companyName ? { companyName: job.companyName } : {}),
    ...(job.externalId ? { externalId: job.externalId } : {}),
    ...(job.workplace ? { workplace: job.workplace } : {}),
    ...(job.employmentType ? { employmentType: job.employmentType } : {}),
    ...(job.salary ? { salary: job.salary } : {}),
    ...(job.postedAt ? { postedAt: job.postedAt } : {}),
    contentHash: contentHash(job),
    locations: job.locations,
    ...(countries.length > 0 ? { countries } : {}),
    ...classification,
    dupKey: dupKey(employer, job.title, job.locations[0]?.city ?? job.locations[0]?.text),
    // The hash only, never the text: it shows a changed description and a repost. The text is
    // stored with the description step (#381).
    ...(job.description ? { descriptionHash: descriptionHash(job.description) } : {}),
    source: { adapter: source.adapter, ...(source.credit ? { credit: source.credit } : {}) },
    schemaVersion: 1,
  };
}

/** A stored job the time to live has passed: DynamoDB deletes late, so it reads as gone. */
export const isExpired = (job: Pick<CatalogJob, 'ttl'>, now: Date) =>
  job.ttl !== undefined && job.ttl * 1000 <= now.getTime();

/**
 * Whether the listing differs from the stored job in what a reader sees. `postedAt` alone is
 * not a change: some feeds give it as "3 days ago", which moves every day. A list without
 * descriptions says nothing about the stored description.
 */
function differs(stored: CatalogJob, listed: Posting): boolean {
  return (
    stored.contentHash !== listed.contentHash ||
    stored.jobUrl !== listed.jobUrl ||
    stored.externalId !== listed.externalId ||
    // The board was named since: the job gets the key its later postings will have.
    stored.dupKey !== listed.dupKey ||
    (stored.countries ?? []).join() !== (listed.countries ?? []).join() ||
    (listed.descriptionHash !== undefined && stored.descriptionHash !== listed.descriptionHash)
  );
}

/**
 * The job a new posting reposts (0018; the window is how long a closed job is kept, decided in
 * #372): a job of the same board, closed within 14 days, with the same `dupKey` and the same
 * description. Without both description hashes nothing is called a repost. The oldest match
 * wins, so a chain of reposts keeps pointing at the first. `listedIds` are the jobs the list
 * names (this page and the earlier ones): a closed job the board lists again is reopened, so it
 * is another opening of the role, never the original of a repost.
 */
export function repostedJob(
  listed: Pick<CatalogJob, 'jobId' | 'dupKey' | 'descriptionHash'>,
  stored: Iterable<CatalogJob>,
  now: Date,
  listedIds: ReadonlySet<string> = new Set(),
): CatalogJob | undefined {
  if (listed.descriptionHash === undefined) return undefined;
  let found: CatalogJob | undefined;
  for (const job of stored) {
    if (job.jobId === listed.jobId || listedIds.has(job.jobId)) continue;
    if (job.closedAt === undefined || isExpired(job, now)) continue;
    const closed = Date.parse(job.closedAt);
    if (Number.isNaN(closed) || now.getTime() - closed > REPOST_WINDOW_MS) continue;
    if (job.dupKey !== listed.dupKey || job.descriptionHash !== listed.descriptionHash) continue;
    if (found === undefined || job.firstSeenAt < found.firstSeenAt) found = job;
  }
  return found;
}

/**
 * The other order of a repost: the employer takes a job down and posts it again between two
 * visits. The new posting is then written while its original is still open, and `repostedJob`
 * finds nothing. This runs after the complete read, when the jobs the board no longer lists
 * close: an open job first seen since `since` (the start of this visit, or of the one that held
 * the close back) that shares its `dupKey` and description with one of `closing` is returned
 * rewritten, pointing at it and with its first-seen date. Two openings of one role that were
 * both listed before are not touched: only a job that appeared as the other went.
 */
export function linkReposts(
  open: Iterable<CatalogJob>,
  closing: readonly CatalogJob[],
  since: Date,
  now: Date,
): CatalogJob[] {
  const going = new Set(closing.map((job) => job.jobId));
  const linked: CatalogJob[] = [];
  for (const job of open) {
    if (going.has(job.jobId) || job.closedAt !== undefined || job.repostOf !== undefined) continue;
    if (job.descriptionHash === undefined) continue;
    const seen = Date.parse(job.firstSeenAt);
    if (Number.isNaN(seen) || seen < since.getTime()) continue;
    let original: CatalogJob | undefined;
    for (const old of closing) {
      if (old.dupKey !== job.dupKey || old.descriptionHash !== job.descriptionHash) continue;
      if (original === undefined || old.firstSeenAt < original.firstSeenAt) original = old;
    }
    if (original === undefined) continue;
    linked.push({
      ...job,
      repostOf: original.repostOf ?? original.jobId,
      firstSeenAt: original.firstSeenAt,
      changedAt: now.toISOString(),
      rev: job.rev + 1,
    });
  }
  return linked;
}

export interface JobWrite {
  kind: 'new' | 'changed' | 'reopened';
  job: CatalogJob;
}

export interface ListDiff {
  /** Only the differences; a job listed again and unchanged is not written. */
  writes: JobWrite[];
  unchanged: number;
  /** The IDs this list named, for the close rule. */
  seen: string[];
}

/**
 * Compares a page of the board's list with its stored jobs (steps 3 and 4 of a visit).
 * `stored` holds every job of the board, open and closed, as read in this same visit: a write is
 * always built from that read, because after the time to live deletes a job nothing is left to
 * compare with. `skip` are the IDs earlier pages of this visit already handled.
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
  const diff: ListDiff = { writes: [], unchanged: 0, seen: [] };
  const done = new Set<string>();
  // Every job the list names, as far as this page knows (a later page's are not known yet).
  const named = new Set([...skip, ...listed.map((job) => job.jobId)]);
  for (const job of listed) {
    if (done.has(job.jobId)) continue;
    done.add(job.jobId);
    diff.seen.push(job.jobId);
    if (skip.has(job.jobId)) continue;
    const next = posting(job, source, options);
    const wanted = options.wantsDescription?.(next.field, next.countries ?? []) ?? false;
    const old = stored.get(job.jobId);

    if (old === undefined || isExpired(old, now)) {
      const repost = repostedJob(next, stored.values(), now, named);
      diff.writes.push({
        kind: 'new',
        job: {
          ...next,
          firstSeenAt: repost?.firstSeenAt ?? at,
          changedAt: at,
          // Above an expired item that DynamoDB has not deleted yet, so the write still lands.
          rev: (old?.rev ?? 0) + 1,
          ...(repost ? { repostOf: repost.repostOf ?? repost.jobId } : {}),
          detail: { state: wanted ? 'wanted' : 'not_needed' },
        },
      });
      continue;
    }

    const reopened = old.closedAt !== undefined;
    const changed = differs(old, next);
    if (!reopened && !changed) {
      diff.unchanged++;
      continue;
    }
    // Whether the text may have changed: a list that carries it says. One that does not cannot,
    // so a change to what a reader sees (`contentHash`) counts as one: descriptions are fetched
    // for new or changed jobs. A new link, key or country alone fetches nothing again.
    const newText =
      next.descriptionHash !== undefined
        ? next.descriptionHash !== old.descriptionHash
        : next.contentHash !== old.contentHash;
    // A description already fetched (for a launched field, or because a person's search keeps
    // the job) stays for unchanged text, whatever the field; for changed text it is fetched
    // again. One never fetched is wanted only for a launched field.
    const had = old.detail.state === 'fetched';
    const detail: CatalogJob['detail'] =
      had && !newText ? old.detail : wanted || had ? { state: 'wanted' } : { state: 'not_needed' };
    diff.writes.push({
      kind: reopened ? 'reopened' : 'changed',
      job: {
        ...next,
        // A list without descriptions keeps the hash of the one fetched earlier.
        ...(next.descriptionHash === undefined && old.descriptionHash !== undefined
          ? { descriptionHash: old.descriptionHash }
          : {}),
        // What the description step read from the text stays while the text does.
        ...(next.facets === undefined && old.facets !== undefined && !newText
          ? { facets: old.facets }
          : {}),
        ...(next.remoteCountries === undefined && old.remoteCountries !== undefined && !newText
          ? { remoteCountries: old.remoteCountries }
          : {}),
        firstSeenAt: old.firstSeenAt,
        changedAt: at,
        rev: old.rev + 1,
        ...(old.repostOf ? { repostOf: old.repostOf } : {}),
        detail,
      },
    });
  }
  return diff;
}

// ---------------------------------------------------------------------------------------------
// Closing
// ---------------------------------------------------------------------------------------------

export type CloseReason = 'not_listed' | 'board_opted_out' | 'board_failing' | 'board_blocked';

/** A job closed now: `closedAt`, and a time to live 14 days later. */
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
 */
export function closePlan(
  open: readonly string[],
  seen: ReadonlySet<string>,
  held?: ReadonlySet<string>,
): ClosePlan {
  const missing = open.filter((id) => !seen.has(id));
  const settled = held === undefined ? [] : missing.filter((id) => held.has(id));
  const rest = held === undefined ? missing : missing.filter((id) => !held.has(id));
  const left = open.length - settled.length;
  const guarded =
    rest.length > 0 &&
    (rest.length === left ||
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
  /** When it became `failing` or `blocked`: the 30 days are counted from here. */
  failingSince?: string;
  /** Visits in a row that ended "not now" (cleared by any other answer from the host). */
  notNows?: number;
}

/** How a visit ended. */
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
    }
  /** The visit failed: a fault of the site or of the feed's format. `code` is `lastError`. */
  | {
      kind: 'failed';
      code: string;
      /** It wrote jobs before it failed. */
      changed?: boolean;
      /** Open jobs now: given when it wrote any, so the board's count stays true. */
      open?: number;
    }
  /** The site refuses our user agent, or its robots.txt disallows the board. */
  | { kind: 'blocked'; code: string }
  /** A 429 or 503, or robots.txt not reachable: not a failure. The lane waits. */
  | { kind: 'not_now' }
  /** Nothing was asked of the site: a switch is off, or the board may not be visited. */
  | { kind: 'skipped' }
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
  /** The validator to keep; `null` forgets the saved one. Absent: as it is. */
  validator?: string | null;
  /** Open jobs after the visit. Absent: as it is. */
  open?: number;
  /** `null` removes it. Absent: as it is. */
  failingSince?: string | null;
  notNows?: number | null;
  /** Close every open job of the board without a list read, for this reason. */
  closeAll?: CloseReason;
}

/**
 * Step 7 of a visit: the board's result, tier and next visit, from how the visit ended.
 *
 * - A read: the board is `ok`, its failures forgotten. Its tier follows when it last changed.
 *   With a close held back it is visited again at the next wave, and its validator is forgotten
 *   so that visit reads the full list.
 * - A failure: one more failed visit in a row; `failing` from the seventh. A board that has been
 *   `failing` or `blocked` for 30 days (`failingSince`: time before that, with the catalog off
 *   or the board simply not due, does not count) has its jobs closed: a failing board is then
 *   `removed`, and a blocked one is tried monthly. A failed visit that already wrote jobs
 *   forgets the validator, so the next visit reads the full list.
 * - "Not now" counts nothing and the next wave tries again; but after twelve in a row (about a
 *   week of waves) each further one counts as a failed visit, so a site that is gone does not
 *   keep its jobs open for ever. Visits are counted, not days: time with the catalog off is not
 *   the host's silence.
 * - A skipped visit counts nothing.
 */
export function boardResult(board: VisitedBoard, end: VisitEnd, now: Date): BoardResult {
  const at = now.toISOString();
  const country = board.homeCountry;
  const soon = () => nextWave(new Date(now.getTime() + 1), country).toISOString();

  switch (end.kind) {
    case 'read': {
      const lastChangeAt = end.changed ? at : board.lastChangeAt;
      const tier = boardTier(
        { status: 'ok', failures: 0, ...(lastChangeAt ? { lastChangeAt } : {}) },
        now,
      );
      return {
        status: 'ok',
        tier,
        failures: 0,
        lastError: null,
        failingSince: null,
        notNows: null,
        nextVisitAt: end.held > 0 ? soon() : nextVisitAt(tier, now, country).toISOString(),
        lastVisitAt: at,
        // "Unchanged" confirms every open job is still listed, as a complete read does.
        lastCompleteAt: at,
        ...(end.changed ? { lastChangeAt: at } : {}),
        // Unchanged: the saved validator stays. A pending close forgets it.
        ...(end.held > 0
          ? { validator: null }
          : end.unchanged
            ? {}
            : { validator: end.validator ?? null }),
        open: end.open,
      };
    }
    case 'not_now': {
      const before = Number.isSafeInteger(board.notNows) ? Math.max(0, board.notNows ?? 0) : 0;
      if (before < NOT_NOW_PATIENCE) return { nextVisitAt: soon(), notNows: before + 1 };
      // Nothing else for about a week of visits: a failed visit, with the failing rules (weekly
      // from the seventh, then closed). The count stays, so the next one counts too.
      return failed(board, { kind: 'failed', code: 'unreachable' }, now);
    }
    case 'failed':
    case 'blocked': {
      const result = failed(board, end, now);
      // The host answered: it is no longer only "not now".
      return { ...result, notNows: null };
    }
    case 'skipped':
      return { nextVisitAt: soon() };
    case 'closed_out':
      return { lastVisitAt: at, lastChangeAt: at, validator: null, open: 0 };
  }
}

function failed(
  board: VisitedBoard,
  end: Extract<VisitEnd, { kind: 'failed' | 'blocked' }>,
  now: Date,
): BoardResult {
  const at = now.toISOString();
  const country = board.homeCountry;
  const failures = board.failures + 1;
  const status: 'failing' | 'blocked' | undefined =
    end.kind === 'blocked' || board.status === 'blocked'
      ? 'blocked'
      : failures >= FAILING_AFTER
        ? 'failing'
        : undefined;
  const wrote = end.kind === 'failed' && end.changed === true;
  // Counted from the visit that first made it failing or blocked. A time left on a board that
  // was `ok` or revived since (`new`) is not this spell's, and is replaced.
  // One that cannot be read as a time is replaced too, or the 30 days would never end.
  const stored =
    board.status === 'failing' || board.status === 'blocked'
      ? Date.parse(board.failingSince ?? '')
      : Number.NaN;
  const since = Number.isNaN(stored) ? undefined : stored;
  const base: BoardResult = {
    ...(status ? { status } : {}),
    failures,
    lastError: end.code,
    lastVisitAt: at,
    ...(wrote ? { lastChangeAt: at, validator: null } : {}),
    ...(end.kind === 'failed' && end.open !== undefined ? { open: end.open } : {}),
    ...(status && since === undefined ? { failingSince: at } : {}),
  };
  const failingFor = status === undefined || since === undefined ? 0 : now.getTime() - since;
  if (failingFor >= BOARD_GONE_MS) {
    // Its jobs close without a list read, so the saved validator no longer describes them.
    return status === 'failing'
      ? {
          ...base,
          status: 'removed',
          tier: 'failing',
          closeAll: 'board_failing',
          validator: null,
          open: 0,
          // A removed board that a person's link revives starts again from nothing.
          failingSince: null,
          notNows: null,
        }
      : {
          ...base,
          tier: 'failing',
          closeAll: 'board_blocked',
          validator: null,
          open: 0,
          nextVisitAt: nextVisitAt('failing', now, country, { monthly: true }).toISOString(),
        };
  }
  const lastChangeAt = base.lastChangeAt ?? board.lastChangeAt;
  const tier = boardTier(
    { status: status ?? board.status, failures, ...(lastChangeAt ? { lastChangeAt } : {}) },
    now,
  );
  // A board with no change on record has no tier to go by (a new one's first visit, above all):
  // it is tried at the next wave, not in a week, until it is failing.
  const next =
    status === undefined && lastChangeAt === undefined
      ? nextWave(new Date(now.getTime() + 1), country)
      : nextVisitAt(tier, now, country);
  return { ...base, tier, nextVisitAt: next.toISOString() };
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

/** A host's lane (`LANE#<host>`): when it was last called, and until when nothing is sent. */
export interface LaneState {
  lastRequestAt?: string;
  waitUntil?: string;
}

/**
 * How long to wait before the next request to the lane's host: until its back-off has passed,
 * and until the adapter's gap since the last request has. The gap holds from one visit to the
 * next, so many short visits still make one request a gap, not one after another.
 */
export function laneWaitMs(lane: LaneState | undefined, gapMs: number, now: Date): number {
  const time = (iso: string | undefined) => {
    const t = iso === undefined ? Number.NaN : Date.parse(iso);
    return Number.isNaN(t) ? Number.NEGATIVE_INFINITY : t;
  };
  const free = Math.max(time(lane?.waitUntil), time(lane?.lastRequestAt) + gapMs);
  return Math.max(0, free - now.getTime());
}

export const BACKOFF = Object.freeze({
  /** With no usable `Retry-After`. */
  defaultMs: 15 * 60 * 1000,
  minMs: 60 * 1000,
  /** A day: a longer wait is asked for again at the next try, so we still never push harder. */
  maxMs: 24 * 60 * 60 * 1000,
});

/**
 * After a 429 or 503: the time before which nothing is sent to the host. The site's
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
