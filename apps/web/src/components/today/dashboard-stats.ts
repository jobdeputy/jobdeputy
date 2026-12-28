import type { JobSummary } from '@/lib/api/jobs.ts';

/**
 * #1219: the dashboard's numbers, pure, from the person's own applications only (what
 * GET /me/applications returns): nothing is estimated, stored or shared. A number the data
 * can't give (when an interview started, say) is left out, never guessed.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** The stages after applying, in the order the overview lists them. */
export const OVERVIEW_STAGES = [
  'applied',
  'interviewing',
  'offer',
  'rejected',
  'withdrawn',
] as const;
export type OverviewStage = (typeof OVERVIEW_STAGES)[number];

export type StageCounts = Record<OverviewStage, number> & { total: number };

export function stageCounts(applications: readonly JobSummary[]): StageCounts {
  const counts: StageCounts = {
    applied: 0,
    interviewing: 0,
    offer: 0,
    rejected: 0,
    withdrawn: 0,
    total: 0,
  };
  for (const job of applications) {
    const stage = job.status as OverviewStage;
    if (!OVERVIEW_STAGES.includes(stage)) continue;
    counts[stage] += 1;
    counts.total += 1;
  }
  return counts;
}

/** Monday 00:00, local time, of the week `at` is in. */
export function weekStart(at: Date): Date {
  const day = new Date(at.getFullYear(), at.getMonth(), at.getDate());
  const sinceMonday = (day.getDay() + 6) % 7;
  return new Date(day.getTime() - sinceMonday * DAY_MS);
}

function appliedTimes(applications: readonly JobSummary[]): number[] {
  const times: number[] = [];
  for (const job of applications) {
    const at = job.appliedAt ? Date.parse(job.appliedAt) : Number.NaN;
    if (!Number.isNaN(at)) times.push(at);
  }
  return times;
}

/** Applications sent on each day of this week, Monday first (7 numbers). */
export function thisWeekByDay(applications: readonly JobSummary[], now: Date): number[] {
  const start = weekStart(now).getTime();
  const days = [0, 0, 0, 0, 0, 0, 0];
  for (const at of appliedTimes(applications)) {
    const day = Math.floor((at - start) / DAY_MS);
    if (day >= 0 && day < 7) days[day] = (days[day] ?? 0) + 1;
  }
  return days;
}

/** Applications sent in each of the last `weeks` weeks, oldest first, this week last. */
export function weeklySent(applications: readonly JobSummary[], now: Date, weeks = 8): number[] {
  const thisWeek = weekStart(now).getTime();
  const counts = new Array<number>(weeks).fill(0);
  for (const at of appliedTimes(applications)) {
    if (at > now.getTime()) continue;
    // 0: this week; 1: the week before, and so on.
    const ago = at >= thisWeek ? 0 : Math.floor((thisWeek - 1 - at) / (7 * DAY_MS)) + 1;
    if (ago < weeks) counts[weeks - 1 - ago] = (counts[weeks - 1 - ago] ?? 0) + 1;
  }
  return counts;
}

/**
 * This week against last, from `weeklySent`: the change in percent, or undefined when last week
 * had none (a percent of nothing would be made up).
 */
export function weekChange(weekly: readonly number[]): number | undefined {
  const now = weekly.at(-1) ?? 0;
  const before = weekly.at(-2) ?? 0;
  if (before === 0) return undefined;
  return Math.round(((now - before) / before) * 100);
}
