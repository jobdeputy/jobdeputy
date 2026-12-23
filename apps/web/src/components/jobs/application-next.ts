import { followUpDay, followUpDue } from '@/components/jobs/follow-up-section.tsx';
import { dayShort } from '@/components/jobs/job-text.ts';
import { copy, fill } from '@/copy/index.ts';
import type { JobSummary } from '@/lib/api/jobs.ts';

const text = copy.applicationsPage.list;

/** #850: Applications' groups, in the order they show. */
export const APPLICATION_GROUPS = ['needsYou', 'waiting', 'closed'] as const;
export type ApplicationGroup = (typeof APPLICATION_GROUPS)[number];

const isClosed = (job: JobSummary) => job.status === 'rejected' || job.status === 'withdrawn';

/** #850: which group an application is in: closed, needing the person (a follow-up due), or waiting. */
export function groupOf(job: JobSummary): ApplicationGroup {
  if (isClosed(job)) return 'closed';
  return followUpDue(job) ? 'needsYou' : 'waiting';
}

/**
 * #850: the one next thing for an application, from its stage and its follow-up day (fixed
 * sentences, no AI call); null once it is closed. `due` and `planned` open the follow-up; `line`
 * is only said (its steps are right under it).
 */
export function nextThing(
  job: JobSummary,
): { kind: 'due' | 'planned' | 'line'; words: string } | null {
  if (isClosed(job)) return null;
  if (followUpDue(job)) return { kind: 'due', words: text.next.due };
  const day = followUpDay(job);
  if (day) return { kind: 'planned', words: fill(text.next.planned, { date: dayShort(day) }) };
  return { kind: 'line', words: job.status === 'offer' ? text.next.offer : text.next.heard };
}
