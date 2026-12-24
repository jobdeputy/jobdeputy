import type { ReactNode } from 'react';
import { placesOf, workplaceText } from '@/components/jobs/job-text.ts';
import { copy } from '@/copy/index.ts';
import type { JobSummary } from '@/lib/api/jobs.ts';

/** One fact of a FactLine, by its own key. */
export interface Fact {
  key: string;
  words: ReactNode;
}

/**
 * #1092: a job's facts with a dot between them, which wrap whole, so no line starts or ends with a
 * dot at any width. Each fact but the first carries the dot before it, and the facts sit one dot's
 * width outside a box that clips: the dot of a fact that starts a line is cut off. The dots are
 * not read out; a comma is, so there is a pause between facts.
 */
export function FactLine({ facts }: { facts: Fact[] }) {
  return (
    <span className="block overflow-hidden">
      <span className="-ms-3 flex flex-wrap items-center gap-y-0.5">
        {facts.map(({ key, words }, at) => (
          <span key={key} data-fact={key} className="relative min-w-0 ps-3 wrap-break-word">
            {at > 0 && (
              <span aria-hidden="true" className="absolute start-0 top-0 w-3 text-center">
                {copy.jobsTable.separator}
              </span>
            )}
            <span>{words}</span>
            {at < facts.length - 1 && <span className="sr-only">, </span>}
          </span>
        ))}
      </span>
    </span>
  );
}

/** Where a job is worked, as `whereText` says it: each place a fact, then its way of working. */
export function whereFacts(job: Pick<JobSummary, 'locations' | 'workplace'>): Fact[] {
  const way = workplaceText(job);
  return [
    ...placesOf(job).map((place, at) => ({ key: `place-${at}`, words: place })),
    // In one piece: a line could end after the hyphen of "On-site".
    ...(way ? [{ key: 'way', words: <span className="whitespace-nowrap">{way}</span> }] : []),
  ];
}
