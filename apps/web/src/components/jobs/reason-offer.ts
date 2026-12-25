import { leaveOut, payMeets } from '@jobdeputy/catalog/leave-out';
import type { PutAsideReason } from '@jobdeputy/shared/applications';
import { changedSearch } from '@jobdeputy/shared/profile';
import { listOf, type Pay } from '@/components/profile/search-facts.ts';
import { companyName, type Job } from '@/lib/api/jobs.ts';

/**
 * #1037: what a reason for putting a job aside may change in the saved search settings, worked out
 * from the job and those settings. Pure: rules only, no AI, nothing stored.
 */

type Settings = Readonly<Record<string, unknown>>;

/** One setting as it would be saved. */
export interface SettingChange {
  key: 'excludeCompanies' | 'minSalary' | 'seniority';
  value: unknown;
}

export type ReasonOffer =
  | { kind: 'company'; company: string; change: SettingChange }
  | { kind: 'pay'; pay: Pay; change: SettingChange }
  | { kind: 'level'; level: string; change: SettingChange };

/** Where a reason has no one honest change: the settings the person may change themselves. */
export type ReasonLink = 'workplace' | 'words';

/** The reasons whose offer needs the saved settings read. */
export const NEEDS_SETTINGS: ReadonlySet<PutAsideReason | undefined> = new Set([
  'company',
  'pay',
  'level',
]);

export type OfferJob = Pick<
  Job,
  'title' | 'companyKey' | 'companyName' | 'salary' | 'workplace'
> & { level?: string | undefined };

/** The one change to offer; undefined when there is none, or the settings have it already. */
export function reasonOffer(
  reason: PutAsideReason | undefined,
  job: OfferJob,
  search: Settings,
  /** The target roles: one with levels of its own does not follow the settings' levels. */
  roles: readonly Settings[],
): ReasonOffer | undefined {
  const offer =
    reason === 'company'
      ? companyOffer(job, search)
      : reason === 'pay'
        ? payOffer(job, search)
        : reason === 'level'
          ? levelOffer(job, search, roles)
          : undefined;
  // Never one that can't be saved: a full list of companies, a name too long.
  return offer && changeSettings(search, offer.change) ? offer : undefined;
}

/** The settings with one changed (undefined: as before it was ever set), as a save sends them. */
export function changeSettings(saved: Settings, { key, value }: SettingChange) {
  const next = changedSearch(saved, { [key]: value });
  return next.success ? next.data : undefined;
}

export function reasonLink(
  reason: PutAsideReason | undefined,
  job: OfferJob,
): ReasonLink | undefined {
  if (reason === 'kind') return 'words';
  // The places themselves are only shown on the Profile page: no link promises to change them.
  if (reason === 'place' && job.workplace) return 'workplace';
  return undefined;
}

function companyOffer(job: OfferJob, search: Settings): ReasonOffer | undefined {
  const isLeftOutBy = (excludeCompanies: string[]) =>
    leaveOut({ excludeCompanies }, 0)(job).includes('company_left_out');
  const saved = listOf(search.excludeCompanies);
  const company = companyName(job).trim();
  // The name saved must be one that finds this employer's jobs: a site's own address does not.
  if (isLeftOutBy(saved) || !isLeftOutBy([company])) return undefined;
  return {
    kind: 'company',
    company,
    change: { key: 'excludeCompanies', value: [...saved, company] },
  };
}

const PERIODS: readonly string[] = ['year', 'month', 'hour'] satisfies Pay['period'][];

/**
 * The lowest pay that leaves this job out: its top stated pay, up to the next round number. In the
 * job's own currency and period, and only where the person's lowest pay has the same.
 */
function payOffer(job: OfferJob, search: Settings): ReasonOffer | undefined {
  const { salary } = job;
  const top = salary?.max ?? salary?.min;
  if (!salary || !top || !PERIODS.includes(salary.period)) return undefined;
  const least = search.minSalary as Pay | undefined;
  if (least && (least.currency !== salary.currency || least.period !== salary.period)) {
    return undefined;
  }
  const pay: Pay = {
    amount: nextRound(top),
    currency: salary.currency,
    period: salary.period as Pay['period'],
  };
  // By the search's own rule: this job passes today, and would not.
  if ((least && payMeets(job, least) !== true) || payMeets(job, pay) !== false) return undefined;
  return { kind: 'pay', pay, change: { key: 'minSalary', value: pay } };
}

/**
 * The next multiple of a round step (1, 2 or 5, then noughts) that is at most a twentieth of the
 * pay, and never under 1: 190,000 gives 195,000, and 24.50 gives 25.
 */
export function nextRound(pay: number): number {
  const most = Math.max(pay / 20, 1);
  const tens = 10 ** Math.floor(Math.log10(most));
  const step = [5, 2, 1].map((each) => each * tens).find((each) => each <= most) ?? 1;
  return (Math.floor(pay / step) + 1) * step;
}

/** Words of a title that can mean several levels: taking one off may still keep the job. */
const SEVERAL_LEVELS = /\b(?:staff|associate|apprentice|ii|2)\b/i;

/**
 * The job's level off the levels looked for. Only where that list has it and others: none listed
 * means any level, so an empty list would leave nothing out.
 */
function levelOffer(
  { level, title }: OfferJob,
  search: Settings,
  roles: readonly Settings[],
): ReasonOffer | undefined {
  const saved = listOf(search.seniority);
  if (!level || !saved.includes(level) || SEVERAL_LEVELS.test(title)) return undefined;
  if (roles.some((role) => role.active !== false && listOf(role.seniority).length > 0)) {
    return undefined;
  }
  const value = saved.filter((each) => each !== level);
  return value.length > 0
    ? { kind: 'level', level, change: { key: 'seniority', value } }
    : undefined;
}
