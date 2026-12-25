/**
 * #1036: the three settings that leave jobs out whatever role they match (companies, posted
 * within, only stated pay), and whether a job the person has is listed for them now. One rule for
 * the crawl's filter and Find jobs (`job-filter.ts`), and for the jobs already in Matches, judged
 * each time they are read. Small on purpose: imported as `@jobdeputy/catalog/leave-out`, without
 * the filter's word lists. Pure: no AWS, no network.
 */

import { BROUGHT_ORIGINS } from '@jobdeputy/shared/brought-job';
import { POSTED_WITHIN_DAYS, type PostedWithin } from '@jobdeputy/shared/profile';
import { employerKey, jobEmployerKey } from './employer-name.js';

export interface LeaveOutSettings {
  /** Companies never wanted, by name (`employerKey`). */
  excludeCompanies?: readonly string[] | undefined;
  /** Only jobs posted this recently; one that states no date is kept. */
  postedWithin?: PostedWithin | undefined;
  /** Only jobs that state pay (`statesPay`). */
  payStatedOnly?: boolean | undefined;
}

export interface LeaveOutJob {
  /** Who posts it: the listing's name, and the board's key where it gives none. */
  companyName?: string | undefined;
  companyKey?: string | undefined;
  /** When the employer says it was posted (ISO 8601); never when we first saw it. */
  postedAt?: string | undefined;
  salary?: { min?: number | undefined; max?: number | undefined } | undefined;
}

export type LeaveOutReason =
  /** Its company is one the person leaves out. */
  | 'company_left_out'
  /** Posted before the time wanted. */
  | 'posted_too_early'
  /** Only jobs that state pay are wanted, and it states none. */
  | 'no_stated_pay';

/** #615: no pay at all, or none that says an amount. */
export function statesPay(job: Pick<LeaveOutJob, 'salary'>): boolean {
  return job.salary !== undefined && (job.salary.min ?? job.salary.max) !== undefined;
}

const PER_YEAR: Record<string, number> = { year: 1, month: 12, week: 52, day: 260, hour: 2080 };

/**
 * #777: less than this a year is no yearly pay: "200 to 330" in thousands, or "23" an hour. What was
 * meant is not said, so it is not compared.
 */
const LEAST_A_YEAR = 1_000;

interface StatedPay {
  min?: number | undefined;
  max?: number | undefined;
  currency: string;
  period: string;
}

/** The job's top pay against a minimum; `undefined` when it states none we can compare. */
export function payMeets(
  job: { salary?: StatedPay | undefined },
  min: { amount: number; currency: string; period: string },
): boolean | undefined {
  if (!job.salary || job.salary.currency !== min.currency) return undefined;
  const top = job.salary.max ?? job.salary.min;
  const jobRate = PER_YEAR[job.salary.period];
  const minRate = PER_YEAR[min.period];
  if (top === undefined || jobRate === undefined || minRate === undefined) return undefined;
  if (top * jobRate < LEAST_A_YEAR) return undefined;
  return top * jobRate >= min.amount * minRate;
}

const DAY_MS = 86_400_000;

/**
 * Whether a job was posted within the time wanted; `undefined` when it states no date. Counted in
 * whole UTC days, as many boards give only the day: "the last day" is today or yesterday.
 */
export function isPostedWithin(
  { postedAt }: Pick<LeaveOutJob, 'postedAt'>,
  within: PostedWithin,
  now: number,
): boolean | undefined {
  const posted = Date.parse(postedAt ?? '');
  if (Number.isNaN(posted)) return undefined;
  return Math.floor(posted / DAY_MS) >= Math.floor(now / DAY_MS) - POSTED_WITHIN_DAYS[within];
}

/** Each of the settings that leaves a job out; none: they keep it. For many jobs in one call. */
export function leaveOut(
  settings: LeaveOutSettings | undefined,
  now: number,
): (job: LeaveOutJob) => LeaveOutReason[] {
  const { postedWithin, payStatedOnly } = settings ?? {};
  const companies = new Set(
    (settings?.excludeCompanies ?? []).map(employerKey).filter((name) => name !== ''),
  );
  return (job) => {
    const reasons: LeaveOutReason[] = [];
    if (companies.size > 0) {
      const company = jobEmployerKey(job);
      if (company !== undefined && companies.has(company)) reasons.push('company_left_out');
    }
    if (postedWithin && isPostedWithin(job, postedWithin, now) === false) {
      reasons.push('posted_too_early');
    }
    if (payStatedOnly && !statesPay(job)) reasons.push('no_stated_pay');
    return reasons;
  };
}

/** A job the person has, as its summary holds it. */
export interface OwnJob extends LeaveOutJob {
  /** Its stage: `new` until applied to. */
  status: string;
  /** How it reached the person; absent: a search. */
  origin?: string | undefined;
  materials?:
    | { resumeDocumentId?: string | undefined; coverLetterDocumentId?: string | undefined }
    | undefined;
}

const BROUGHT: ReadonlySet<string> = new Set(BROUGHT_ORIGINS);

/**
 * Why a job the person has is not listed for them now; empty: it is. Always listed: one they
 * applied to, one they brought (pasted, or handed over by their assistant), and one with a
 * tailored résumé or a cover letter (work they started). Otherwise the settings decide.
 */
export function unlisted(
  settings: LeaveOutSettings | undefined,
  now: number,
): (job: OwnJob) => LeaveOutReason[] {
  const reasons = leaveOut(settings, now);
  return (job) => (isAlwaysListed(job) ? [] : reasons(job));
}

function isAlwaysListed({ status, origin, materials }: OwnJob): boolean {
  return (
    status !== 'new' ||
    BROUGHT.has(origin ?? '') ||
    materials?.resumeDocumentId !== undefined ||
    materials?.coverLetterDocumentId !== undefined
  );
}

/**
 * How many jobs only one filter left out, by the names of `SAVED_FILTERS` (Find jobs' count, and
 * Matches', which has the first three); a filter that left out none is absent.
 */
export type LeftOut = Partial<
  Record<'excludeCompanies' | 'postedWithin' | 'payStatedOnly' | 'minPay' | 'excludeWords', number>
>;

/** The one counted filter that left a job out; undefined when several did, or another. */
export function onlyFilter(reasons: readonly string[]): keyof LeftOut | undefined {
  if (reasons.length !== 1) return undefined;
  switch (reasons[0]) {
    case 'company_left_out':
      return 'excludeCompanies';
    case 'posted_too_early':
      return 'postedWithin';
    case 'no_stated_pay':
      return 'payStatedOnly';
    case 'salary_below':
      return 'minPay';
    default:
      return reasons[0]?.startsWith('excluded_word:') ? 'excludeWords' : undefined;
  }
}
