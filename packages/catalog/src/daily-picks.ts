import {
  DAILY_PICKS_MAX_AGE_DAYS,
  type EmployerSponsor,
  type PickPay,
  type TextSponsorship,
} from '@jobdeputy/shared';
import { normalizeEmployer } from './employer-name.js';
import {
  type FilterJob,
  type FilterProfile,
  jobFilter,
  knownSponsor,
  type LevelFit,
  levelFit,
  payMeets,
  statesPay,
} from './job-filter.js';
import type { SnapshotLine } from './publish.js';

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
      companyName: line.companyName,
      companyKey: line.boardKey,
      postedAt: line.postedAt,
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
export function textRefusesSponsorship(
  facts: Pick<FilterJob, 'locations' | 'remoteCountries' | 'sponsorshipText'>,
  needsSponsorshipIn: readonly string[],
): boolean {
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

/** Approved H-1B petitions in a year from which a US record says an employer sponsors as a rule. */
export const STEADY_SPONSOR_APPROVALS = 5;

/**
 * How sure it is that the job sponsors, for ranking only (0 the surest): its text offers it, or
 * its employer is on the UK register or has a US record of enough petitions; then a US record of
 * fewer, or of no count; then neither. What counts as a known sponsor for `sponsorsOnly` is
 * `knownSponsor`'s alone.
 */
function sponsorRank(job: FilterJob): 0 | 1 | 2 {
  const known = knownSponsor(job);
  if (known === undefined) return 2;
  if (known === 'sponsor_in_text' || job.employerSponsor?.source !== 'uscis_h1b') return 0;
  return (job.employerSponsor.approvals ?? 0) >= STEADY_SPONSOR_APPROVALS ? 0 : 1;
}

const LEVEL_RANK: Record<LevelFit, number> = { asked: 0, not_said: 1, other: 2 };

const DAY_MS = 86_400_000;

/**
 * The jobs that fit the person, best first: the role's own priority (as Matches ranks), then the
 * titles that name the role (#755), then the level they asked for, then an employer not picked for them lately (`recent`), then the ones that
 * state enough pay, then how sure a sponsor it is, then the newest. The key settles a tie, so the
 * same jobs always give the same order. All but the filter are preferences: none leaves a job out.
 */
export function rankPool(
  pool: Iterable<PoolJob>,
  profile: FilterProfile,
  options: { now: Date; adapters: ReadonlySet<string>; recent?: EmployersOut },
): PoolJob[] {
  const now = options.now.getTime();
  const judge = jobFilter(profile, now);
  const levelOf = levelFit(profile);
  const needs = profile.needsSponsorshipIn ?? [];
  const oldest = now - DAILY_PICKS_MAX_AGE_DAYS * DAY_MS;
  const ranked: {
    job: PoolJob;
    priority: number;
    named: number;
    level: number;
    recent: number;
    pay: number;
    sponsor: number;
    at: number;
  }[] = [];
  // A job of two countries is in the files of both, and is one job.
  const seen = new Set<string>();
  for (const job of pool) {
    if (job.firstSeenAt < oldest || !options.adapters.has(job.adapter)) continue;
    const verdict = judge(job.facts);
    if (verdict.state !== 'candidate' || textRefusesSponsorship(job.facts, needs)) continue;
    const key = `${job.boardKey}\n${job.jobId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    ranked.push({
      job,
      priority: verdict.priority,
      named: verdict.wordsOnly ? 1 : 0,
      level: LEVEL_RANK[levelOf(job.facts, verdict)],
      recent: options.recent?.has(job.employers) ? 1 : 0,
      pay: pickPay(job.facts, profile) === 'meets' ? 0 : 1,
      sponsor: sponsorRank(job.facts),
      // A posting dated ahead is not newer than today's.
      at: Math.min(job.at, now),
    });
  }
  return ranked
    .sort(
      (a, b) =>
        b.priority - a.priority ||
        a.named - b.named ||
        a.level - b.level ||
        a.recent - b.recent ||
        a.pay - b.pay ||
        a.sponsor - b.sponsor ||
        b.at - a.at ||
        (a.job.jobId < b.job.jobId ? -1 : a.job.jobId > b.job.jobId ? 1 : 0) ||
        (a.job.boardKey < b.job.boardKey ? -1 : 1),
    )
    .map(({ job }) => job);
}

/** Employers by any of their names: taken today or due no pick (passed over), or picked lately. */
export class EmployersOut {
  private readonly names = new Set<string>();

  add(names: readonly string[]): void {
    for (const name of names) this.names.add(name);
  }

  has(names: readonly string[]): boolean {
    return names.some((name) => this.names.has(name));
  }
}
