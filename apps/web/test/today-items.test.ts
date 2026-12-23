import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  companiesAtWork,
  dueApplications,
  isFresh,
  jobsToAct,
  newJobs,
  notKept,
  type StandingJob,
  standing,
  waitingApplications,
} from '../src/components/today/today-items.ts';
import type { JobSummary } from '../src/lib/api/jobs.ts';
import type { Tailoring } from '../src/lib/api/tailorings.ts';

const NOW = Date.parse('2026-11-25T15:00:00Z');
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});

function job(id: string, more: Partial<JobSummary> = {}): JobSummary {
  return {
    jobId: id,
    title: `Engineer ${id}`,
    companyKey: 'acme',
    companyName: 'Acme',
    locations: [{ text: 'New York, NY' }],
    jobUrl: `https://boards.example.com/acme/${id}`,
    firstSeenAt: '2026-11-24T10:00:00Z',
    ...more,
  };
}
const version = (documentId: string, more: Partial<Tailoring> = {}): Tailoring => ({
  documentId,
  companyKey: 'acme',
  jobIds: ['a'],
  status: 'ready',
  createdAt: '2026-11-24T12:00:00Z',
  ...more,
});
const match = (resumeDocumentId: string, score = 90) => ({
  match: { score, base: 50, resumeDocumentId },
});
const never = () => false;
const always = () => true;

describe('where a job stands on Today', () => {
  it.each<[string, JobSummary, Parameters<typeof standing>[1], (id: string) => boolean, string]>([
    ['nothing made yet', job('a'), {}, never, 'new'],
    ['a résumé not looked at', job('a', match('r1')), {}, never, 'review'],
    ['a résumé looked at', job('a', match('r1')), {}, always, 'ready'],
    [
      'looked at, with no link',
      { ...job('a', match('r1')), jobUrl: undefined } as never,
      {},
      always,
      'no-link',
    ],
    [
      'the employer’s limit reached',
      job('a', { ...match('r1'), coolingDownUntil: '2026-12-20T00:00:00Z' }),
      {},
      always,
      'cooling',
    ],
    [
      'a run at work',
      job('a'),
      { versions: [version('r1', { status: 'processing' })] },
      never,
      'tailoring',
    ],
    [
      'a run that failed',
      job('a'),
      { versions: [version('r1', { status: 'failed' })] },
      never,
      'failed',
    ],
    [
      'the person’s own edit',
      job('a', match('r2')),
      { versions: [version('r2', { editedFrom: 'r1' })] },
      never,
      'ready',
    ],
    [
      'an assistant’s draft',
      job('a'),
      { versions: [], withDrafts: [version('d1', { draftedBy: 'claude', usable: true })] },
      never,
      'draft',
    ],
    [
      'an assistant’s draft, read',
      job('a'),
      { versions: [], withDrafts: [version('d1', { draftedBy: 'claude', usable: true })] },
      always,
      'draft-read',
    ],
    // Its list was read before the résumé was made: what the job says itself counts.
    ['a list out of date', job('a', match('r2')), { versions: [] }, never, 'review'],
  ])('%s', (_name, its, known, looked, stage) => {
    expect(standing(its, known, looked).stage).toBe(stage);
  });
});

const at = (stage: StandingJob['stage'], id: string, more: Partial<StandingJob> = {}) =>
  ({ job: job(id), stage, ...more }) as StandingJob;
const ids = (jobs: { jobId: string }[]) => jobs.map((each) => each.jobId);

describe('Today’s lists', () => {
  it('asks about one résumé once, at the first of its jobs; then the ones to apply to', () => {
    const { review, apply } = jobsToAct([
      at('review', 'a', { documentId: 'r1' }),
      at('review', 'b', { documentId: 'r1' }),
      at('ready', 'c', { documentId: 'r2' }),
      at('draft', 'd', { documentId: 'd1' }),
      at('no-link', 'e', { documentId: 'r3' }),
      at('new', 'f'),
      at('cooling', 'g'),
      at('tailoring', 'h'),
    ]);
    expect(ids(review.map((each) => each.job))).toEqual(['a', 'd']);
    expect(ids(apply.map((each) => each.job))).toEqual(['c', 'e']);
  });

  it('new jobs: nothing made yet, the newest day first, as given within a day', () => {
    const on = (id: string, firstSeenAt: string, stage: StandingJob['stage'] = 'new') =>
      at(stage, id, { job: job(id, { firstSeenAt }) });
    expect(
      ids(
        newJobs([
          on('old', '2026-11-10T15:00:00Z'),
          on('best', '2026-11-24T15:00:00Z'),
          on('second', '2026-11-24T16:00:00Z', 'failed'),
          on('reviewed', '2026-11-25T15:00:00Z', 'review'),
          on('today', '2026-11-25T14:00:00Z'),
        ]),
      ),
    ).toEqual(['today', 'best', 'second', 'old']);
  });

  it('says each company whose résumé is being made once', () => {
    expect(companiesAtWork([at('tailoring', 'a'), at('tailoring', 'b'), at('new', 'c')])).toEqual([
      'Acme',
    ]);
  });

  it('is New for 7 days after it was kept or posted', () => {
    expect(isFresh({ firstSeenAt: '2026-11-18T15:00:01Z' })).toBe(true);
    expect(isFresh({ firstSeenAt: '2026-11-18T14:59:59Z' })).toBe(false);
    expect(isFresh({ firstSeenAt: '2026-11-01T00:00:00Z', postedAt: '2026-11-24' })).toBe(true);
    expect(isFresh({ postedAt: 'soon' })).toBe(false);
    expect(isFresh({})).toBe(false);
  });

  it('applications: those due, and the rest an offer first, then the soonest day', () => {
    const applied = (id: string, status: JobSummary['status'], on?: string) =>
      job(id, {
        ...(status ? { status } : {}),
        appliedAt: '2026-11-20T10:00:00Z',
        ...(on ? { followUp: { on } } : {}),
      } as Partial<JobSummary>);
    const all = [
      applied('later', 'applied', '2026-12-09'),
      applied('soon', 'applied', '2026-12-02'),
      applied('due', 'applied', '2026-11-25'),
      applied('talking', 'interviewing'),
      applied('offer', 'offer'),
      applied('closed', 'rejected'),
    ];
    expect(ids(dueApplications(all))).toEqual(['due']);
    expect(ids(waitingApplications(all))).toEqual(['offer', 'soon', 'later', 'talking']);
  });

  it('leaves out an open job the person has: by its link, or its title, employer and place', () => {
    const open = (id: string, more = {}) => ({
      title: `Engineer ${id}`,
      companyName: 'Acme',
      jobUrl: `https://boards.example.com/acme/${id}`,
      locations: ['New York, NY'],
      ...more,
    });
    const known = [job('a'), job('b')];
    expect(
      notKept(
        [
          open('a', { title: 'Written another way' }),
          open('b', { jobUrl: 'https://jobs.example.com/b', companyName: ' ACME' }),
          open('b', { jobUrl: 'https://jobs.example.com/b2', locations: ['Boston, MA'] }),
          open('c'),
        ],
        known,
      ).map((each) => each.jobUrl),
    ).toEqual(['https://jobs.example.com/b2', 'https://boards.example.com/acme/c']);
  });
});
