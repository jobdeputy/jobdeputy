import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  companiesAtWork,
  dueApplications,
  isFresh,
  jobsToAct,
  newJobs,
  notKept,
  reviewTotal,
  type StandingJob,
  standing,
  waitingApplications,
  withWaiting,
} from '../src/components/dashboard/todo-items.ts';
import type { JobSummary } from '../src/lib/api/jobs.ts';
import type { Tailoring, WaitingTailorings } from '../src/lib/api/tailorings.ts';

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

describe('where a job stands on the Dashboard', () => {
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

/** #889: `GET /me/tailorings?waiting=review` with these; `total` more than them when cut. */
const waiting = (tailorings: Tailoring[], total = tailorings.length): WaitingTailorings => ({
  tailorings,
  total,
});
const draft = (documentId: string, more: Partial<Tailoring> = {}) =>
  version(documentId, { draftedBy: 'claude', usable: true, ...more });
/** Where `its` stands, with what waits and what the app read of its company. */
const stands = (
  its: JobSummary,
  list: WaitingTailorings | undefined,
  read: Parameters<typeof withWaiting>[0] = {},
  looked: (id: string) => boolean = never,
  others: JobSummary[] = [],
) => standing(its, withWaiting(read, list, its.companyKey, [its, ...others]), looked);

describe('what waits for a review, with what the app read (#889)', () => {
  it('a draft shows with nothing of its company read, as the assistant’s', () => {
    expect(stands(job('a'), waiting([draft('d1')]))).toMatchObject({
      stage: 'draft',
      documentId: 'd1',
      draftedBy: 'claude',
    });
  });

  it('a draft that can’t be used, or of another company, is not said', () => {
    expect(stands(job('a'), waiting([draft('d1', { usable: false })])).stage).toBe('new');
    expect(stands(job('a'), waiting([draft('d1', { companyKey: 'globex' })])).stage).toBe('new');
  });

  it('a draft older than the résumé the company’s jobs have now is not said', () => {
    const others = [job('b', match('r2'))];
    expect(stands(job('a'), waiting([draft('r1')]), {}, never, others).stage).toBe('new');
    expect(stands(job('a'), waiting([draft('r3')]), {}, never, others).stage).toBe('draft');
  });

  it('a résumé in the list waits; one a whole list leaves out was reviewed before', () => {
    const its = job('a', match('r1'));
    expect(stands(its, waiting([version('r1')])).stage).toBe('review');
    expect(stands(its, waiting([])).stage).toBe('ready');
    // A cut list, or none (it failed), says nothing of it: as the job says.
    expect(stands(its, waiting([draft('d9', { companyKey: 'globex' })], 21)).stage).toBe('review');
    expect(stands(its, undefined).stage).toBe('review');
  });

  it('a newer résumé made for the company’s other jobs is the one to look at', () => {
    expect(stands(job('a', match('r1')), waiting([version('r2')]))).toMatchObject({
      stage: 'review',
      documentId: 'r2',
    });
  });

  it.each<[string, Parameters<typeof withWaiting>[0], (id: string) => boolean]>([
    ['looked at', {}, always],
    ['approved', { versions: [version('r1', { approvedAt: '2026-11-25T14:00:00Z' })] }, never],
    ['edited', { versions: [version('r2', { editedFrom: 'r1' }), version('r1')] }, never],
  ])('a résumé %s in this visit doesn’t come back from an older list', (_name, read, looked) => {
    const its = job('a', match('r1'));
    expect(stands(its, waiting([version('r1')]), read, looked).stage).toBe('ready');
  });

  it('a résumé below 80% asks for a review until it was looked at, then to apply', () => {
    const its = job('a', match('r1', 70));
    const lists = (looked: (id: string) => boolean) => {
      const { review, apply } = jobsToAct([stands(its, waiting([version('r1')]), {}, looked)]);
      return [review.length, apply.length];
    };
    expect(lists(never)).toEqual([1, 0]);
    expect(lists(always)).toEqual([0, 1]);
    // Not while the employer's limit holds.
    const cooling = { ...its, coolingDownUntil: '2026-12-20T00:00:00Z' };
    expect(stands(cooling, waiting([version('r1')]), {}, always).stage).toBe('cooling');
  });

  it('a draft used in this visit doesn’t come back as a draft', () => {
    const used = draft('d1', { usedAt: '2026-11-25T14:00:00Z' });
    const read = { versions: [used], withDrafts: [used] };
    expect(stands(job('a', match('d1')), waiting([draft('d1')]), read)).toMatchObject({
      stage: 'ready',
      documentId: 'd1',
    });
  });

  it('one seen here still being made is ready once the list has it', () => {
    const making = draft('d1', { status: 'processing' });
    expect(stands(job('a'), waiting([]), { versions: [], withDrafts: [making] }).stage).toBe('new');
    expect(
      stands(job('a'), waiting([draft('d1')]), { versions: [], withDrafts: [making] }).stage,
    ).toBe('draft');
  });

  it('a company with no job in Jobs for you is left out, and one résumé is asked about once', () => {
    const list = waiting([draft('d1', { jobIds: ['b'] }), draft('d2', { companyKey: 'globex' })]);
    const jobs = [job('a'), job('b')].map((its) => stands(its, list));
    // At the job it was made for, though another of the company's fits better.
    const { review } = jobsToAct(jobs);
    expect(review.map((each) => [each.job.jobId, each.documentId])).toEqual([['b', 'd1']]);
  });

  it('says how many there are only when the list was cut, without those that can’t be opened', () => {
    const shown = [at('draft', 'a', { documentId: 'd1' })];
    const gone = draft('d2', { companyKey: 'globex' });
    expect(reviewTotal(undefined, shown)).toBeUndefined();
    expect(reviewTotal(waiting([draft('d1'), gone]), shown)).toBeUndefined();
    expect(reviewTotal(waiting([draft('d1'), gone], 5), shown)).toBe(4);
  });
});

const at = (stage: StandingJob['stage'], id: string, more: Partial<StandingJob> = {}) =>
  ({ job: job(id), stage, ...more }) as StandingJob;
const ids = (jobs: { jobId: string }[]) => jobs.map((each) => each.jobId);

describe('the Dashboard’s lists', () => {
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
