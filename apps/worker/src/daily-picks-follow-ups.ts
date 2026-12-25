import type { JobRepository, JobSummaryItem } from '@jobdeputy/db';
import { followUpDate } from '@jobdeputy/shared';
import { boardCompanyName } from '@jobdeputy/shared/board-name';

/** An application to follow up on, as the daily email names it. Never the person's contact there. */
export type FollowUpToday = Pick<JobSummaryItem, 'jobId' | 'title' | 'companyName'>;

const PAGE = 50;
/** The newest 200 applications: an older one's day is still in the app. */
const PAGES = 4;

/**
 * #555: the person's applications whose follow-up day is `day` (yyyy-mm-dd), so each is in one
 * day's email at most. `day` is the picks' own (`picksDay`). An
 * application's days are counted in UTC, as no time zone is saved.
 */
export async function followUpsOn(
  jobs: Pick<JobRepository, 'listApplied'>,
  userId: string,
  day: string,
): Promise<FollowUpToday[]> {
  const due: FollowUpToday[] = [];
  let after: Parameters<JobRepository['listApplied']>[2];
  for (let page = 0; page < PAGES; page++) {
    const { items, next } = await jobs.listApplied(userId, PAGE, after);
    for (const job of items) {
      if (followUpDate(job, 'UTC') !== day) continue;
      const { jobId, title, companyKey } = job;
      const companyName = job.companyName ?? boardCompanyName(companyKey);
      due.push({ jobId, title, ...(companyName ? { companyName } : {}) });
    }
    if (!next) break;
    after = next;
  }
  return due;
}
