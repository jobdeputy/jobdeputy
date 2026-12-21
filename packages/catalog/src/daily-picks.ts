import {
  DAILY_PICKS_MAX_AGE_DAYS,
  type EmployerSponsor,
  type PickPay,
  type TextSponsorship,
} from '@jobdeputy/shared';
import {
  type FilterJob,
  type FilterProfile,
  jobFilter,
  knownSponsor,
  payMeets,
  statesPay,
} from './job-filter.js';
import type { SnapshotLine } from './publish.js';
import { normalizeEmployer } from './sponsors.js';

/**
 * #551 (0035, docs/flows/daily-picks.md): which of the catalog's published jobs are a person's
 * picks today. Pure rules: no AWS, no clock of its own, no AI. The jobs a person sees here pass
 * the same filter as Matches and `search_jobs` (`jobFilter`).
 */

/** A published job as the picks read it: its key, and what the filter and the ranking need. */
export interface PoolJob {
  /** Its key in `catalog-jobs`. */
  boardKey: string;
  jobId: string;
  /** The job this one reposts (0018): a person who has that one has this one. */
  repostOf?: string | undefined;
  adapter: string;
  /** The names its employer is known by (`employerNames`): two jobs that share one are one's. */
  employers: string[];
  facts: FilterJob;
  firstSeenAt: number;
  /** When it was posted, else first seen: "newest", as `search_jobs` orders. */
  at: number;
}

/**
 * What tells one employer from another. One employer can have several boards (#528), so its
 * board alone is not enough: also the name its board or listing gives (the `dupKey`'s, read as
 * the sponsor matching reads names: no case, accents or legal suffixes), and the government
 * record it was matched to. What stays apart: two brands of one employer with different names
 * and no record in common.
 */
export function employerNames(
  boardKey: string,
  name: string | undefined,
  sponsor?: Pick<EmployerSponsor, 'source' | 'matchedName'>,
): string[] {
  const read = name === undefined ? '' : normalizeEmployer(name);
  return [
    `board:${boardKey}`,
    ...(read !== '' ? [`name:${read}`] : []),
    ...(sponsor ? [`record:${sponsor.source}:${normalizeEmployer(sponsor.matchedName)}`] : []),
  ];
}

const LINK = /^https?:\/\//i;

/**
 * A file's line as the picks read it, or nothing for one a person could not open. The line's
 * other fields are let go: a container holds every open job of a country.
 */
export function poolJob(line: SnapshotLine): PoolJob | undefined {
  const firstSeenAt = Date.parse(line.firstSeenAt);
  if (typeof line.title !== 'string' || !LINK.test(line.jobUrl) || Number.isNaN(firstSeenAt)) {
    return undefined;
  }
  const posted = Date.parse(line.postedAt ?? '');
  const said = line.facets?.sponsorship;
  // The employer's part of the `dupKey` is never empty: the board's name, else the listing's.
  const name = line.dupKey.split('|', 1)[0];
  return {
    boardKey: line.boardKey,
    jobId: line.jobId,
    repostOf: line.repostOf,
    adapter: line.source.adapter,
    employers: employerNames(line.boardKey, name, line.sponsor),
    facts: {
      title: line.title,
      locations: line.locations,
      remoteCountries: line.remoteCountries,
      workplace: line.workplace,
      employmentType: line.employmentType,
      salary: line.salary,
      sponsorshipText: (said === 'offered' || said === 'not_offered'
        ? said
        : undefined) satisfies TextSponsorship,
      employerSponsor: line.sponsor,
    },
    firstSeenAt,
    at: Number.isNaN(posted) ? firstSeenAt : posted,
  };
}

/**
 * A job in a country where the person needs sponsorship, whose text refuses it. The filter reads
 * this from a description (`refusesSponsorship`); a published line has none, only what the
 * catalog read from it.
 */
function refuses({ facts }: PoolJob, needsSponsorshipIn: readonly string[]): boolean {
  if (facts.sponsorshipText !== 'not_offered') return false;
  const countries = [
    ...facts.locations.flatMap((place) => (place.country ? [place.country.toUpperCase()] : [])),
    ...(facts.remoteCountries ?? []),
  ];
  return countries.some((country) => needsSponsorshipIn.includes(country));
}

/** What a job's pay says of the person's minimum; nothing when they saved none. */
export function pickPay(
  job: Pick<FilterJob, 'salary'>,
  profile: Pick<FilterProfile, 'search'>,
): PickPay | undefined {
  const min = profile.search?.minSalary;
  if (!min || min.amount <= 0) return undefined;
  if (payMeets(job, min) === true) return 'meets';
  return statesPay(job) ? 'not_compared' : 'not_stated';
}

const DAY_MS = 86_400_000;

/**
 * The jobs that fit the person, best first: the role's own priority (as Matches ranks), then the
 * ones that state enough pay, then a known sponsor, then the newest. The key settles a tie, so the
 * same jobs always give the same order.
 */
export function rankPool(
  pool: Iterable<PoolJob>,
  profile: FilterProfile,
  options: { now: Date; adapters: ReadonlySet<string> },
): PoolJob[] {
  const judge = jobFilter(profile);
  const needs = profile.needsSponsorshipIn ?? [];
  const now = options.now.getTime();
  const oldest = now - DAILY_PICKS_MAX_AGE_DAYS * DAY_MS;
  const ranked: { job: PoolJob; priority: number; pay: number; sponsor: number; at: number }[] = [];
  // A job of two countries is in the files of both, and is one job.
  const seen = new Set<string>();
  for (const job of pool) {
    if (job.firstSeenAt < oldest || !options.adapters.has(job.adapter)) continue;
    const verdict = judge(job.facts);
    if (verdict.state !== 'candidate' || refuses(job, needs)) continue;
    const key = `${job.boardKey}\n${job.jobId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    ranked.push({
      job,
      priority: verdict.priority,
      pay: pickPay(job.facts, profile) === 'meets' ? 0 : 1,
      sponsor: knownSponsor(job.facts) ? 0 : 1,
      // A posting dated ahead is not newer than today's.
      at: Math.min(job.at, now),
    });
  }
  return ranked
    .sort(
      (a, b) =>
        b.priority - a.priority ||
        a.pay - b.pay ||
        a.sponsor - b.sponsor ||
        b.at - a.at ||
        (a.job.jobId < b.job.jobId ? -1 : a.job.jobId > b.job.jobId ? 1 : 0) ||
        (a.job.boardKey < b.job.boardKey ? -1 : 1),
    )
    .map(({ job }) => job);
}

/** Employers already taken today, or that get no pick: a job of any of them is passed over. */
export class EmployersOut {
  private readonly names = new Set<string>();

  add(names: readonly string[]): void {
    for (const name of names) this.names.add(name);
  }

  has(names: readonly string[]): boolean {
    return names.some((name) => this.names.has(name));
  }
}
