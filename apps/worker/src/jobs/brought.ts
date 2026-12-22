import {
  broughtBoards,
  cleanedName,
  contentHash,
  descriptionHash,
  type ExtractedJob,
  isEmployersBoard,
  JOB_LIMITS,
  matchBrought,
  tidy,
  truncate,
} from '@jobdeputy/catalog';
import { readSponsorship } from '@jobdeputy/catalog/facts';
import type { CatalogJob, JobPosting } from '@jobdeputy/db';
import {
  broughtCompanyKey,
  broughtDedupeKey,
  type CrawlPaste,
  createLogger,
} from '@jobdeputy/shared';
import type { CrawlCatalogDeps } from './catalog-answer.js';
import { EXTRACTION_VERSION } from './crawl-jobs.js';

const logger = createLogger('crawl-brought');

/**
 * #385 (decision 0034 §9): what a brought job's crawl (kind `paste`) makes of the person's text,
 * with no request to any site: the job, and, when the catalog has the same job, the match
 * (`catalogRef`, and the employer's apply link as `applyUrl`).
 */
export interface BroughtReading {
  posting: JobPosting;
  /** The catalog was looked in (it is on and could be read): only then is a miss counted. */
  looked: boolean;
  match?: CatalogJob;
}

/** How long the catalog is looked in for a brought job, at most: the job is saved either way. */
export const LOOKUP_BUDGET_MS = 5_000;

/** #385: at most this many 1 MB pages of a board's open jobs for a match (about 5 MB). */
export const BROUGHT_MATCH_PAGES = 5;

/**
 * The catalog's job this brought job is, if any; `looked` false when it could not be asked, or
 * not within `LOOKUP_BUDGET_MS` (a large board read whole by the employer's name).
 */
async function lookUp(
  paste: CrawlPaste,
  catalog: CrawlCatalogDeps | undefined,
  budgetMs = LOOKUP_BUDGET_MS,
): Promise<{ looked: boolean; match?: CatalogJob }> {
  if (!catalog) return { looked: false };
  // Past the budget the lookup stops: no read is sent after it, and the one in flight is aborted.
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<{ looked: boolean }>((resolve) => {
    timer = setTimeout(() => {
      logger.warn('The catalog took too long; the brought job is saved unmatched');
      stop.abort();
      resolve({ looked: false });
    }, budgetMs);
  });
  try {
    return await Promise.race([look(paste, catalog, stop.signal), late]);
  } finally {
    clearTimeout(timer);
  }
}

async function look(
  paste: CrawlPaste,
  catalog: CrawlCatalogDeps,
  signal: AbortSignal,
): Promise<{ looked: boolean; match?: CatalogJob }> {
  try {
    const [switches, costMode] = await Promise.all([catalog.switches(), catalog.costMode()]);
    // Off, not answering people, or cost-paused: the catalog gives nothing out, and learns
    // nothing either (as `gateBoard`).
    if (!switches.enabled || !switches.answers || costMode === 'paused') return { looked: false };
    const adapterOn = (id: string) =>
      (switches.adapters as Record<string, { enabled?: boolean } | undefined>)[id]?.enabled ===
      true;
    // A board too large to read whole within its pages: not checked, so nothing is learned.
    let unchecked = false;
    for (const board of broughtBoards(paste.link, paste.companyName)) {
      if (signal.aborted) return { looked: false };
      const row = await catalog.board(board.boardKey, signal);
      // Nothing of an opted-out or paused board is given out.
      // Nor of one removed, or not read yet.
      if (!row || ['opted_out', 'paused', 'removed', 'new'].includes(row.status)) continue;
      // Nor of a board whose adapter is off.
      if (!adapterOn(row.adapter)) continue;
      // A board found by a slug alone is the employer's only when its own name says so. One that
      // holds the very posting the link names is (a platform's IDs are its own, never reused by
      // another board), whatever it is called ("Acme Job Board").
      if (
        board.byName &&
        board.jobId === undefined &&
        row.name !== undefined &&
        !isEmployersBoard(paste.companyName, row, [])
      )
        continue;
      if (signal.aborted) return { looked: false };
      // The posting a link names is read alone, never the whole board.
      let jobs: CatalogJob[];
      if (board.jobId !== undefined) {
        jobs = await catalog.jobs(board.boardKey, board.jobId, signal);
      } else {
        const read = await catalog.matchCandidates(board.boardKey, signal);
        if (!read.complete) {
          unchecked = true;
          continue;
        }
        jobs = read.jobs;
      }
      // Past its `ttl` (DynamoDB deletes late): gone, never a match.
      const now = Date.now();
      jobs = jobs.filter((j) => j.ttl === undefined || j.ttl * 1000 > now);
      // A board (its link's or its name's) is the employer's only when its name, or its jobs'
      // employer, is the one the person typed.
      if (board.jobId === undefined && !employers(paste.companyName, row, jobs)) continue;
      const match = matchBrought(
        { title: paste.title, location: paste.location, jobId: board.jobId },
        jobs,
      );
      // A posting the link names is the person's job only with its title or its employer.
      if (
        match &&
        board.jobId !== undefined &&
        cleanedName(match.title) !== cleanedName(paste.title) &&
        !employers(paste.companyName, row, [match])
      ) {
        continue;
      }
      if (match) return { looked: true, match };
    }
    return { looked: !unchecked };
  } catch (error) {
    // Stopped past its budget: already said.
    if (signal.aborted) return { looked: false };
    // The person's job is saved either way: a match is a help, never a condition.
    logger.warn('The catalog could not be read; the brought job is saved unmatched', {
      error: error as Error,
    });
    return { looked: false };
  }
}

/** The job as the person brought it, matched to the catalog's when it has the same one. */
export async function broughtReading(
  paste: CrawlPaste & { description: string },
  catalog: CrawlCatalogDeps | undefined,
): Promise<BroughtReading> {
  const title = plainLine(paste.title, JOB_LIMITS.titleChars) ?? paste.title;
  const companyName = plainLine(paste.companyName, JOB_LIMITS.companyChars) ?? paste.companyName;
  const place =
    paste.location === undefined ? undefined : plainLine(paste.location, JOB_LIMITS.locationChars);
  const description = truncate(tidy(paste.description), JOB_LIMITS.descriptionChars);
  const { looked, match } = await lookUp(paste, catalog);
  // The employer's apply link, from the match: the person's own link stays `jobUrl`.
  const employerLink = match ? (match.applyUrl ?? match.jobUrl) : undefined;
  const applyUrl =
    employerLink !== undefined && employerLink !== paste.link ? employerLink : undefined;
  const locations = place !== undefined ? [{ text: place }] : [];
  // #399: the person's text, always read; the match's employer record once the catalog was
  // looked in (else a stored one stays).
  // Read from the whole text, before it is cut to what is stored.
  const said = readSponsorship(tidy(paste.description));
  const posting: JobPosting = {
    jobId: paste.jobId,
    dedupeKey: broughtDedupeKey(paste),
    title,
    ...(paste.link !== undefined ? { jobUrl: paste.link } : {}),
    companyKey: broughtCompanyKey(paste.companyName),
    companyName,
    locations,
    // The person's own content only: a match (and its apply page) never changes it.
    contentHash: contentHash({ title, companyName, locations } as ExtractedJob),
    ...(applyUrl !== undefined ? { applyUrl } : {}),
    description: description.text,
    // Always written: a shorter text brought again is no longer cut.
    descriptionTruncated: description.truncated,
    descriptionHash: descriptionHash(description.text),
    extraction: { method: paste.origin, version: EXTRACTION_VERSION },
    origin: paste.origin,
    ...(match ? { catalogRef: { boardKey: match.boardKey, jobId: match.jobId } } : {}),
    ...(looked ? {} : { matchUnchecked: true as const }),
    ...(said !== undefined ? { sponsorshipText: said } : {}),
    sponsorshipTextRead: true,
    ...(looked && match?.sponsor !== undefined ? { employerSponsor: match.sponsor } : {}),
    ...(looked ? { employerSponsorRead: true as const } : {}),
  };
  return { posting, looked, ...(match ? { match } : {}) };
}

/**
 * The person's own words on one line: plain text, never read as a page's markup (`<Remote>`
 * and `R&amp;D` stay as typed), at most `max` characters.
 */
function plainLine(value: string, max: number): string | undefined {
  const text = value.replace(/\s+/g, ' ').trim();
  if (text.length === 0) return undefined;
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/**
 * #385: the board is the employer's by its own name, or by its jobs' employer (a board named
 * "Acme Careers" whose postings name "Acme"). A board found by a slug alone is checked first by
 * its own name, when it has one, before its jobs are read (`look`): there the name decides.
 */
function employers(
  companyName: string,
  row: { name?: string | undefined },
  jobs: Pick<CatalogJob, 'companyName'>[],
): boolean {
  return isEmployersBoard(companyName, row, jobs) || isEmployersBoard(companyName, {}, jobs);
}
