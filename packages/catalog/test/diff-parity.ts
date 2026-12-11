import type { CatalogJob } from '@jobdeputy/shared';
import { expect } from 'vitest';
import { createJobReaders } from '../src/classify/job.js';
import type { ExtractedJob } from '../src/job.js';
import { type DiffOptions, diffListed, type ListDiff } from '../src/visit.js';

/**
 * #380: reading each listed job with the classifier must not change what a visit decides: the
 * kinds of write, `unchanged`, `seen` and whether the board changed are the same with and
 * without it, on any adapter's jobs, and jobs stored before #380 read as unchanged after it.
 */
const READERS = createJobReaders();
const T0 = new Date('2026-12-01T00:00:00Z');
const T1 = new Date('2026-12-02T00:00:00Z');

const summary = (diff: ListDiff) => ({
  writes: diff.writes.map((write) => [write.kind, write.job.jobId]),
  unchanged: diff.unchanged,
  seen: diff.seen,
  changed: diff.writes.length > 0,
});

export function expectSameDiffs(jobs: readonly ExtractedJob[]) {
  expect(jobs.length).toBeGreaterThan(0);
  const source = { boardKey: jobs[0]?.companyKey ?? 'x:y', adapter: 'test' };
  const first = jobs[0] as ExtractedJob;
  // The same list again, then one with a job retitled and one gone.
  const lists = [jobs, [{ ...first, title: `${first.title} II` }, ...jobs.slice(2)]];
  const modes: DiffOptions[] = [{}, { classify: READERS.read }];
  const results = modes.map((options) => {
    const made = diffListed(jobs, new Map(), source, T0, options);
    const stored = new Map<string, CatalogJob>(made.writes.map((w) => [w.job.jobId, w.job]));
    return {
      stored,
      out: [
        summary(made),
        ...lists.map((list) => summary(diffListed(list, stored, source, T1, options))),
      ],
    };
  });
  const [feed, read] = results as [(typeof results)[0], (typeof results)[0]];
  expect(read.out).toEqual(feed.out);
  // Jobs stored before #380 (the feed's values, `unclassified`), listed after it: no change.
  for (const list of lists) {
    expect(summary(diffListed(list, feed.stored, source, T1, modes[1]))).toEqual(
      summary(diffListed(list, feed.stored, source, T1, modes[0])),
    );
  }
}
