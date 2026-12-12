import type { CatalogJob } from '@jobdeputy/shared';
import { describe, expect, it } from 'vitest';
import { createJobReaders } from '../src/classify/job.js';
import { servesText, TEXT_TRIES, triedTextJob } from '../src/details.js';
import { contentHash, descriptionHash, type ExtractedJob } from '../src/job.js';
import {
  adapterTrips,
  BACKOFF,
  backoffUntil,
  boardResult,
  closedJob,
  closePlan,
  DEFAULT_GAP_MS,
  diffListed,
  dupKey,
  feedReading,
  hostTimedOut,
  isExpired,
  LANE_AHEAD_GAPS,
  laneSlot,
  linkReposts,
  NOT_NOW_CODE,
  NOT_NOW_PATIENCE,
  overBudget,
  parseVisitMessage,
  repostedJob,
  takeDecision,
  UNCLASSIFIED,
  UNRECORDED_PER_READ,
  VISIT_BUDGET_MS,
  type VisitedBoard,
} from '../src/visit.js';

const NOW = new Date('2026-12-08T07:10:00Z');
const DAY = 24 * 60 * 60 * 1000;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const SOURCE = { boardKey: 'greenhouse:acme', adapter: 'greenhouse', employer: 'Acme' };

/** A job as an adapter lists it. */
const listed = (id: string, over: Partial<ExtractedJob> = {}): ExtractedJob => ({
  dedupeKey: `ats:greenhouse:acme:${id}`,
  jobId: `job-${id}`,
  companyKey: 'greenhouse:acme',
  ats: 'greenhouse',
  externalId: id,
  title: 'Software Engineer',
  locations: [{ text: 'London, UK', city: 'London', country: 'GB' }],
  jobUrl: `https://boards.greenhouse.io/acme/jobs/${id}`,
  method: 'ats_feed',
  ...over,
});

/** The same job as the catalog stores it after an earlier visit. */
const storedFrom = (job: ExtractedJob, over: Partial<CatalogJob> = {}): CatalogJob => {
  const [write] = diffListed([job], new Map(), SOURCE, new Date(NOW.getTime() - 3 * DAY)).writes;
  if (!write) throw new Error('no write');
  return { ...write.job, ...over };
};
const READERS = createJobReaders();
const byId = (...jobs: CatalogJob[]) => new Map(jobs.map((j) => [j.jobId, j]));

describe('the visit message (#372)', () => {
  it('reads seq as the Pipe sends it, a string of digits, and as a number', () => {
    const body = (seq: unknown) =>
      JSON.stringify({ boardKey: 'greenhouse:acme', visitId: 'v1', seq });
    expect(parseVisitMessage(body('12'))).toEqual({
      boardKey: 'greenhouse:acme',
      visitId: 'v1',
      seq: 12,
    });
    expect(parseVisitMessage(body(3))?.seq).toBe(3);
  });

  it('refuses anything that could never take a visit', () => {
    const body = (over: Record<string, unknown>) =>
      JSON.stringify({ boardKey: 'greenhouse:acme', visitId: 'v1', seq: '1', ...over });
    for (const bad of [
      'not json',
      '[]',
      'null',
      '"text"',
      body({ seq: '0' }),
      body({ seq: '-1' }),
      body({ seq: '1.5' }),
      body({ seq: '1e3' }),
      body({ seq: ' 1' }),
      body({ seq: 1.5 }),
      body({ seq: null }),
      body({ seq: '9'.repeat(17) }),
      body({ boardKey: '' }),
      body({ boardKey: 7 }),
      body({ visitId: '' }),
      body({ visitId: undefined }),
    ]) {
      expect(parseVisitMessage(bad), bad).toBeUndefined();
    }
  });

  it('takes its own queued visit, resumes its own running one, and drops every other', () => {
    const message = { boardKey: 'greenhouse:acme', visitId: 'v1', seq: 4 };
    const visit = (over: object) => ({ state: 'queued', visitId: 'v1', seq: 4, ...over });
    expect(takeDecision(visit({}), message)).toBe('take');
    // The same message delivered again after the worker failed.
    expect(takeDecision(visit({ state: 'running' }), message)).toBe('resume');
    // A copy, or a message that is out of date.
    expect(takeDecision(visit({ state: 'idle' }), message)).toBe('drop');
    expect(takeDecision(visit({ seq: 5 }), message)).toBe('drop');
    expect(takeDecision(visit({ seq: 3, state: 'running' }), message)).toBe('drop');
    expect(takeDecision(visit({ visitId: 'v2' }), message)).toBe('drop');
    expect(takeDecision({ state: 'idle', seq: 4 }, message)).toBe('drop');
    expect(takeDecision(undefined, message)).toBe('drop');
  });
});

describe('comparing the list with the stored jobs (#372)', () => {
  it('writes a new job once, unclassified, with its places and no description wanted', () => {
    const diff = diffListed([listed('1')], new Map(), SOURCE, NOW);
    expect(diff.seen).toEqual(['job-1']);
    expect(diff.unchanged).toBe(0);
    expect(diff.writes).toHaveLength(1);
    expect(diff.writes[0]?.kind).toBe('new');
    expect(diff.writes[0]?.job).toEqual({
      boardKey: 'greenhouse:acme',
      jobId: 'job-1',
      title: 'Software Engineer',
      jobUrl: 'https://boards.greenhouse.io/acme/jobs/1',
      externalId: '1',
      contentHash: contentHash(listed('1')),
      locations: [{ text: 'London, UK', city: 'London', country: 'GB' }],
      countries: ['GB'],
      ...UNCLASSIFIED,
      dupKey: 'acme|software engineer|london',
      source: { adapter: 'greenhouse' },
      schemaVersion: 1,
      firstSeenAt: NOW.toISOString(),
      changedAt: NOW.toISOString(),
      rev: 1,
      detail: { state: 'not_needed' },
    });
  });

  it('does not write a job listed again and unchanged', () => {
    const job = listed('1');
    const diff = diffListed([job], byId(storedFrom(job)), SOURCE, NOW);
    expect(diff).toEqual({
      writes: [],
      unchanged: 1,
      seen: ['job-1'],
      reclassified: [],
      unread: 0,
      unreadIds: [],
      unreadNotOpen: 0,
    });
  });

  it('does not call the same places in another order a change', () => {
    const london = { text: 'London, UK', city: 'London', country: 'GB' };
    const berlin = { text: 'Berlin, Germany', city: 'Berlin', country: 'DE' };
    const before = storedFrom(listed('1', { locations: [london, berlin] }), {
      detail: { state: 'fetched' },
    });
    // Stored in the order the feed gave.
    expect(before.locations).toEqual([london, berlin]);
    const diff = diffListed(
      [listed('1', { locations: [berlin, london] })],
      byId(before),
      SOURCE,
      NOW,
      {
        wantsDescription: () => true,
      },
    );
    expect(diff).toEqual({
      writes: [],
      unchanged: 1,
      seen: ['job-1'],
      reclassified: [],
      unread: 0,
      unreadIds: [],
      unreadNotOpen: 0,
    });
    // Another place is a change.
    const moved = diffListed([listed('1', { locations: [berlin] })], byId(before), SOURCE, NOW);
    expect(moved.writes[0]?.kind).toBe('changed');
  });

  it('rewrites a job when its source’s credit is added or corrected, without fetching its text again', () => {
    const before = storedFrom(listed('1'), { detail: { state: 'fetched' } });
    const credited = { ...SOURCE, credit: 'Jobs from Acme Feed' };
    const { writes } = diffListed([listed('1')], byId(before), credited, NOW);
    expect(writes[0]).toMatchObject({
      kind: 'changed',
      job: {
        source: { adapter: 'greenhouse', credit: 'Jobs from Acme Feed' },
        detail: { state: 'fetched' },
      },
    });
    expect(
      diffListed([listed('1')], byId(writes[0]?.job as CatalogJob), credited, NOW).writes,
    ).toEqual([]);
  });

  it('does not call a moved "posted" date a change', () => {
    const before = storedFrom(listed('1', { postedAt: '2026-12-01T00:00:00.000Z' }));
    const diff = diffListed(
      [listed('1', { postedAt: '2026-12-02T00:00:00.000Z' })],
      byId(before),
      SOURCE,
      NOW,
    );
    expect(diff.writes).toEqual([]);
  });

  it('rewrites a changed job with the next rev, keeping when it was first seen', () => {
    const before = storedFrom(listed('1'), { rev: 4, repostOf: 'job-0' });
    for (const over of [
      { title: 'Senior Software Engineer' },
      { locations: [{ text: 'Leeds, UK', city: 'Leeds', country: 'GB' }] },
      { locations: [{ text: 'London, UK', city: 'London', country: 'IE' }] },
      { jobUrl: 'https://boards.greenhouse.io/acme/jobs/1-moved' },
      { workplace: 'remote' as const },
      { applyUrl: 'https://boards.greenhouse.io/acme/jobs/1/apply' },
    ]) {
      const { writes, unchanged } = diffListed([listed('1', over)], byId(before), SOURCE, NOW);
      expect(unchanged, JSON.stringify(over)).toBe(0);
      expect(writes[0]).toMatchObject({
        kind: 'changed',
        job: {
          rev: 5,
          firstSeenAt: before.firstSeenAt,
          changedAt: NOW.toISOString(),
          repostOf: 'job-0',
        },
      });
      expect(writes[0]?.job.closedAt).toBeUndefined();
    }
  });

  it('reopens a closed job that is listed again: no closedAt, no ttl, the same first-seen date', () => {
    const open = storedFrom(listed('1'));
    const closed = closedJob(open, new Date(NOW.getTime() - DAY), 'not_listed');
    const { writes } = diffListed([listed('1')], byId(closed), SOURCE, NOW);
    expect(writes).toHaveLength(1);
    expect(writes[0]?.kind).toBe('reopened');
    const job = writes[0]?.job;
    expect(job).toMatchObject({ rev: closed.rev + 1, firstSeenAt: open.firstSeenAt });
    expect(job).not.toHaveProperty('closedAt');
    expect(job).not.toHaveProperty('closedReason');
    expect(job).not.toHaveProperty('ttl');
  });

  it('takes a job past its time to live as gone: new again, above the old rev', () => {
    const closed = closedJob(
      storedFrom(listed('1'), { rev: 6 }),
      new Date(NOW.getTime() - 15 * DAY),
      'not_listed',
    );
    expect(isExpired(closed, NOW)).toBe(true);
    const { writes } = diffListed([listed('1')], byId(closed), SOURCE, NOW);
    expect(writes[0]).toMatchObject({
      kind: 'new',
      // DynamoDB deletes late: the write must still be above the item that may be there.
      job: { rev: closed.rev + 1, firstSeenAt: NOW.toISOString() },
    });
    expect(writes[0]?.job).not.toHaveProperty('ttl');
  });

  it('handles a job once when the list names it twice, or an earlier page did', () => {
    const twice = diffListed([listed('1'), listed('1')], new Map(), SOURCE, NOW);
    expect(twice.writes).toHaveLength(1);
    expect(twice.seen).toEqual(['job-1']);
    const later = diffListed(
      [listed('1'), listed('2')],
      new Map(),
      SOURCE,
      NOW,
      {},
      new Set(['job-1']),
    );
    expect(later.writes.map((w) => w.job.jobId)).toEqual(['job-2']);
    // Still seen, so the close rule does not take it for missing.
    expect(later.seen).toEqual(['job-1', 'job-2']);
  });

  it('stores a listed description as a hash only, and sees it change', () => {
    const first = diffListed(
      [listed('1', { description: 'Build things.' })],
      new Map(),
      SOURCE,
      NOW,
    );
    const job = first.writes[0]?.job as CatalogJob;
    expect(job.descriptionHash).toBe(descriptionHash('Build things.'));
    expect(JSON.stringify(job)).not.toContain('Build things.');
    const same = diffListed(
      [listed('1', { description: 'Build things.' })],
      byId(job),
      SOURCE,
      NOW,
    );
    expect(same.writes).toEqual([]);
    const edited = diffListed(
      [listed('1', { description: 'Build more.' })],
      byId(job),
      SOURCE,
      NOW,
    );
    expect(edited.writes[0]).toMatchObject({
      kind: 'changed',
      job: { descriptionHash: descriptionHash('Build more.') },
    });
    // A list without descriptions says nothing about the stored one, and keeps its hash.
    const bare = diffListed([listed('1')], byId(job), SOURCE, NOW);
    expect(bare.writes).toEqual([]);
    const moved = diffListed(
      [listed('1', { jobUrl: 'https://boards.greenhouse.io/acme/jobs/1-moved' })],
      byId(job),
      SOURCE,
      NOW,
    );
    expect(moved.writes[0]?.job.descriptionHash).toBe(job.descriptionHash);
    // But a job that changed has no known text until it is fetched again: the old text's hash
    // must not match it to a closed job or a duplicate.
    const retitled = diffListed([listed('1', { title: 'Engineer' })], byId(job), SOURCE, NOW);
    expect(retitled.writes[0]?.job).not.toHaveProperty('descriptionHash');
  });

  it('wants a description only for a launched job, and again when its text changes', () => {
    const options = {
      wantsDescription: (_field: string, countries: readonly string[]) => countries.includes('GB'),
    };
    const first = diffListed([listed('1', { description: 'a' })], new Map(), SOURCE, NOW, options);
    expect(first.writes[0]?.job.detail).toEqual({ state: 'wanted' });
    const elsewhere = diffListed(
      [listed('2', { locations: [{ text: 'Paris', city: 'Paris', country: 'FR' }] })],
      new Map(),
      SOURCE,
      NOW,
      options,
    );
    expect(elsewhere.writes[0]?.job.detail).toEqual({ state: 'not_needed' });
    const fetched = {
      ...(first.writes[0]?.job as CatalogJob),
      detail: { state: 'fetched' as const },
    };
    const retitled = diffListed(
      [listed('1', { description: 'a', title: 'Engineer' })],
      byId(fetched),
      SOURCE,
      NOW,
      options,
    );
    expect(retitled.writes[0]?.job.detail).toEqual({ state: 'fetched' });
    const rewritten = diffListed(
      [listed('1', { description: 'b' })],
      byId(fetched),
      SOURCE,
      NOW,
      options,
    );
    expect(rewritten.writes[0]?.job.detail).toEqual({ state: 'wanted' });
  });

  it('keeps a description fetched for a person, whatever the field, while its text is the same', () => {
    // Not launched (no `wantsDescription`), fetched because a person's search keeps the job.
    const fetched = storedFrom(listed('1', { description: 'a' }), {
      detail: { state: 'fetched' },
      facets: { visa: 'yes' },
    });
    const retitled = diffListed(
      [listed('1', { description: 'a', title: 'Engineer' })],
      byId(fetched),
      SOURCE,
      NOW,
    );
    expect(retitled.writes[0]?.job.detail).toEqual({ state: 'fetched' });
    // What the description step read from the text stays with it.
    expect(retitled.writes[0]?.job.facets).toEqual(fetched.facets);
    // New text: fetched again, and the old text's facts go.
    const rewritten = diffListed([listed('1', { description: 'b' })], byId(fetched), SOURCE, NOW);
    expect(rewritten.writes[0]?.job.detail).toEqual({ state: 'wanted' });
    expect(rewritten.writes[0]?.job).not.toHaveProperty('facets');
  });

  it('keeps a description that is still waited for wanted, through any number of writes', () => {
    // Fetched for a person (the field is not launched); its title changed, so it is wanted
    // again; the fetch failed; then the job is written for another reason.
    const waiting = storedFrom(listed('1'), {
      detail: { state: 'wanted' },
      descriptionHash: descriptionHash('The old text.'),
    });
    const moved = diffListed(
      [listed('1', { jobUrl: 'https://boards.greenhouse.io/acme/jobs/1-moved' })],
      byId(waiting),
      SOURCE,
      NOW,
    );
    expect(moved.writes[0]).toMatchObject({
      kind: 'changed',
      job: { detail: { state: 'wanted' } },
    });
    // Closed and listed again: still waited for.
    const closed = closedJob(waiting, new Date(NOW.getTime() - DAY), 'not_listed');
    const reopened = diffListed([listed('1')], byId(closed), SOURCE, NOW);
    expect(reopened.writes[0]?.job.detail).toEqual({ state: 'wanted' });
    // One never asked for, in a field that is not launched, is still not needed.
    const never = storedFrom(listed('1'));
    const retitled = diffListed([listed('1', { title: 'Engineer' })], byId(never), SOURCE, NOW);
    expect(retitled.writes[0]?.job.detail).toEqual({ state: 'not_needed' });
  });

  it('fetches the description again when a list without descriptions shows the job changed', () => {
    const options = { wantsDescription: () => true };
    // As the description step leaves it: fetched, with the text's hash.
    const fetched = storedFrom(listed('1'), {
      detail: { state: 'fetched' },
      descriptionHash: descriptionHash('The old text.'),
    });
    const same = diffListed([listed('1')], byId(fetched), SOURCE, NOW, options);
    expect(same.writes).toEqual([]);
    const changed = diffListed(
      [listed('1', { title: 'Engineer' })],
      byId(fetched),
      SOURCE,
      NOW,
      options,
    );
    expect(changed.writes[0]?.job).toMatchObject({ detail: { state: 'wanted' } });
    // Until the new text arrives, the job has no text's hash.
    expect(changed.writes[0]?.job).not.toHaveProperty('descriptionHash');
    // Closed and listed again with nothing changed: the text it has is still its text.
    const closed = closedJob(fetched, new Date(NOW.getTime() - DAY), 'not_listed');
    const reopened = diffListed([listed('1')], byId(closed), SOURCE, NOW, options);
    expect(reopened.writes[0]).toMatchObject({
      kind: 'reopened',
      job: { detail: { state: 'fetched' } },
    });
  });

  it('fetches a text again when the posting’s own revision moves (#381)', () => {
    const options = { wantsDescription: () => false };
    const fetched = storedFrom(listed('1', { revisedAt: ago(5 * DAY) }), {
      detail: { state: 'fetched' },
      descriptionHash: descriptionHash('The old text.'),
      facets: { skills: ['Python'] },
    });
    // The same revision: nothing to write.
    const same = diffListed([listed('1', { revisedAt: ago(5 * DAY) })], byId(fetched), SOURCE, NOW);
    expect(same.writes).toEqual([]);
    // Edited (its description alone, as far as the list shows): its text is wanted again; its
    // hash and facts stay until the text read again replaces them.
    const edited = diffListed(
      [listed('1', { revisedAt: ago(DAY) })],
      byId(fetched),
      SOURCE,
      NOW,
      options,
    );
    // A revision alone is no change of the listing: it keeps when the job last changed.
    expect(edited.writes[0]?.kind).toBe('revised');
    expect(edited.writes[0]?.job).toMatchObject({
      revisedAt: ago(DAY),
      changedAt: fetched.changedAt,
    });
    // #517 (S2): its old text is still served while the new one is waited for.
    expect(edited.writes[0]?.job?.detail).toEqual({ state: 'wanted', stale: true });
    expect(edited.writes[0]?.job?.descriptionHash).toBe(descriptionHash('The old text.'));
    expect(edited.writes[0]?.job?.facets).toEqual({ skills: ['Python'] });
    // A job stored before revisions were read records its revision once (a `revised` write),
    // without fetching its text again, so a later edit is seen.
    const { revisedAt: _, ...older } = fetched;
    const first = diffListed([listed('1', { revisedAt: ago(DAY) })], byId(older), SOURCE, NOW);
    expect(first.writes[0]?.kind).toBe('revised');
    // At most `UNRECORDED_PER_READ` such writes in one read: a big board's are spread out.
    const ids = Array.from({ length: UNRECORDED_PER_READ + 1 }, (_, i) => String(i + 10));
    const made = diffListed(
      ids.map((id) => listed(id)),
      new Map(),
      SOURCE,
      NOW,
    ).writes.map((write) => ({ ...write.job, detail: { state: 'fetched' } }) as CatalogJob);
    const many = diffListed(
      ids.map((id) => listed(id, { revisedAt: ago(DAY) })),
      byId(...made),
      SOURCE,
      NOW,
    );
    expect(many.writes.filter((write) => write.kind === 'revised')).toHaveLength(
      UNRECORDED_PER_READ,
    );
    // The one left flags the read, so the list is read again, not answered "unchanged".
    expect(many.revisionsLeft).toBe(true);
    expect(first.revisionsLeft).toBeUndefined();
    expect(first.writes[0]?.job).toMatchObject({
      revisedAt: ago(DAY),
      detail: { state: 'fetched' },
      changedAt: fetched.changedAt,
    });
    const next = diffListed(
      [listed('1', { revisedAt: ago(DAY), jobUrl: 'https://boards.greenhouse.io/acme/jobs/1?x' })],
      byId(older),
      SOURCE,
      NOW,
    );
    expect(next.writes[0]?.job).toMatchObject({
      revisedAt: ago(DAY),
      detail: { state: 'fetched' },
      facets: { skills: ['Python'] },
    });
  });

  it('keeps serving a revised text until its new one is stored, unless the listing changes (#517)', () => {
    const options = { wantsDescription: () => true };
    const fetched = storedFrom(listed('1', { revisedAt: ago(5 * DAY) }), {
      detail: { state: 'fetched', triedAt: ago(9 * DAY), tries: 1 },
      descriptionHash: descriptionHash('The old text.'),
      facets: { skills: ['Python'] },
    });
    const revised = diffListed(
      [listed('1', { revisedAt: ago(2 * DAY) })],
      byId(fetched),
      SOURCE,
      NOW,
      options,
    ).writes[0]?.job as CatalogJob;
    // Its tries go with it, as a `kept` job's do.
    const waiting = { state: 'wanted', stale: true, triedAt: ago(9 * DAY), tries: 1 };
    expect(revised.detail).toEqual(waiting);
    expect(servesText(revised.detail)).toBe(true);
    // Revised again, or written for a new link: still served, still waited for.
    const again = diffListed(
      [listed('1', { revisedAt: ago(DAY) })],
      byId(revised),
      SOURCE,
      NOW,
      options,
    ).writes[0]?.job as CatalogJob;
    expect(again.detail).toEqual(waiting);
    const relinked = diffListed(
      [
        listed('1', {
          revisedAt: ago(2 * DAY),
          jobUrl: 'https://boards.greenhouse.io/acme/jobs/1?x',
        }),
      ],
      byId(revised),
      SOURCE,
      NOW,
      options,
    ).writes[0]?.job as CatalogJob;
    expect(relinked.detail).toEqual(waiting);
    expect(relinked.descriptionHash).toBe(descriptionHash('The old text.'));
    // A change a reader sees (its title): the old text is no longer the job's.
    const retitled = diffListed(
      [listed('1', { revisedAt: ago(2 * DAY), title: 'Staff Engineer' })],
      byId(revised),
      SOURCE,
      NOW,
      options,
    ).writes[0]?.job as CatalogJob;
    expect(retitled.detail).toEqual({ state: 'wanted' });
    expect(retitled.descriptionHash).toBeUndefined();
    expect(servesText(retitled.detail)).toBe(false);
    // A job wanted again only for its facts (`kept`) whose posting is revised: its new text is
    // fetched, the old one served meanwhile.
    const kept = { ...fetched, detail: { state: 'wanted' as const, kept: true as const } };
    const keptRevised = diffListed(
      [listed('1', { revisedAt: ago(DAY) })],
      byId(kept),
      SOURCE,
      NOW,
      options,
    ).writes[0]?.job as CatalogJob;
    expect(keptRevised.detail).toEqual({ state: 'wanted', stale: true });
  });

  it('gives a fetch given up no new tries at a revision, so feed churn cannot (#517)', () => {
    const givenUp = storedFrom(listed('1', { revisedAt: ago(5 * DAY) }), {
      detail: { state: 'fetched', triedAt: ago(3 * DAY), tries: TEXT_TRIES },
      descriptionHash: descriptionHash('The old text.'),
    });
    const revised = diffListed([listed('1', { revisedAt: ago(DAY) })], byId(givenUp), SOURCE, NOW, {
      wantsDescription: () => true,
    }).writes[0]?.job as CatalogJob;
    expect(revised.detail).toEqual({
      state: 'wanted',
      stale: true,
      triedAt: ago(3 * DAY),
      tries: TEXT_TRIES,
    });
    // One try at the revision: a failure gives it up again at once.
    expect(triedTextJob(revised, NOW)).toBeUndefined();
  });

  it('asks again for the text of a posting found gone once its revision moves (#381)', () => {
    const gone = storedFrom(listed('1', { revisedAt: ago(5 * DAY) }), {
      detail: { state: 'not_needed', goneAt: ago(2 * DAY) },
    });
    const edited = diffListed([listed('1', { revisedAt: ago(DAY) })], byId(gone), SOURCE, NOW, {
      wantsDescription: () => true,
    });
    expect(edited.writes[0]).toMatchObject({
      kind: 'revised',
      job: { detail: { state: 'wanted' } },
    });
  });

  it('rewrites a job when the board gets a name, so its duplicate key matches later postings', () => {
    const { employer: _, ...unnamed } = SOURCE;
    const before = diffListed([listed('1')], new Map(), unnamed, NOW).writes[0]?.job as CatalogJob;
    expect(before.dupKey).toBe('greenhouse acme|software engineer|london');
    const { writes } = diffListed([listed('1')], byId(before), SOURCE, NOW);
    expect(writes[0]).toMatchObject({
      kind: 'changed',
      job: { dupKey: 'acme|software engineer|london' },
    });
    // Nothing a reader sees changed, so a fetched description and what was read from it stay:
    // naming a board must not fetch every description again.
    const fetched: CatalogJob = {
      ...before,
      detail: { state: 'fetched' },
      descriptionHash: descriptionHash('The text.'),
      facets: { visa: 'yes' },
      remoteCountries: ['IN'],
    };
    for (const [over, source] of [
      [{}, SOURCE],
      [{ jobUrl: 'https://boards.greenhouse.io/acme/jobs/1-moved' }, unnamed],
    ] as const) {
      const again = diffListed([listed('1', over)], byId(fetched), source, NOW, {
        wantsDescription: () => true,
      });
      expect(again.writes[0]).toMatchObject({
        kind: 'changed',
        job: {
          detail: { state: 'fetched' },
          descriptionHash: fetched.descriptionHash,
          facets: { visa: 'yes' },
        },
      });
      // #380: the job is not remote, so remote countries stored for it do not stand.
      expect(again.writes[0]?.job.remoteCountries).toBeUndefined();
    }
  });

  describe('where a remote job is open, with the real readers (#380)', () => {
    const options = { wantsDescription: () => true, classify: READERS.read };
    const remote = (over: Partial<ExtractedJob> = {}) =>
      listed('1', {
        title: 'Software Engineer',
        locations: [{ text: 'Remote' }],
        workplace: 'remote',
        description: 'The text.',
        ...over,
      });
    /** Stored with remote countries the fetched description gave (#381). */
    const storedRemote = (countries: string[]) => {
      const [first] = diffListed([remote()], new Map(), SOURCE, NOW, options).writes;
      return {
        ...(first?.job as CatalogJob),
        detail: { state: 'fetched' as const },
        remoteCountries: countries,
        countries,
      };
    };

    it('keeps them while the job is still remote and its list says nothing of where', () => {
      const old = storedRemote(['IN']);
      const job = diffListed(
        [remote({ jobUrl: `${old.jobUrl}-moved` })],
        byId(old),
        SOURCE,
        NOW,
        options,
      ).writes[0]?.job;
      expect(job?.remoteCountries).toEqual(['IN']);
    });

    it('clears them when the job is no longer remote', () => {
      // Remote in the United States, then onsite in London.
      const [first] = diffListed(
        [remote({ locations: [{ text: 'United States' }] })],
        new Map(),
        SOURCE,
        NOW,
        options,
      ).writes;
      const old = first?.job as CatalogJob;
      expect(old).toMatchObject({ countries: ['US'], remoteCountries: ['US'] });
      const { workplace: _w, ...onsite } = remote({ locations: [{ text: 'London, UK' }] });
      const job = diffListed([{ ...onsite, workplace: 'onsite' }], byId(old), SOURCE, NOW, options)
        .writes[0]?.job;
      expect(job).toMatchObject({ countries: ['GB'], workplace: 'onsite' });
      expect(job?.remoteCountries).toBeUndefined();
    });

    it('replaces them when the new reading finds where', () => {
      const old = storedRemote(['IN']);
      const job = diffListed(
        [remote({ locations: [{ text: 'Remote - UK' }] })],
        byId(old),
        SOURCE,
        NOW,
        options,
      ).writes[0]?.job;
      expect(job?.remoteCountries).toEqual(['GB']);
    });
  });

  it('uses the classifier it is given', () => {
    const classify = (job: ExtractedJob) => ({
      ...feedReading(job),
      field: 'it' as const,
      family: 'software',
      occ: { onet: '15-1252.00', method: 'exact', confidence: 1 },
      level: 'senior' as const,
      classifierVersion: 3,
    });
    const { writes } = diffListed([listed('1')], new Map(), SOURCE, NOW, { classify });
    expect(writes[0]?.job).toMatchObject({ field: 'it', family: 'software', classifierVersion: 3 });
  });

  it('builds the duplicate key from the employer, the cleaned title and the city', () => {
    expect(dupKey('Acme, Inc.', '  Senior  Software-Engineer (m/f/d) ', 'São Paulo')).toBe(
      'acme inc|senior software engineer m f d|são paulo',
    );
    expect(dupKey('Acme', 'Engineer', undefined)).toBe('acme|engineer|');
    // "C++", "C#" and "C" are three titles; marks stay with their letters.
    const titles = ['C++ Developer', 'C# Developer', 'C Developer'].map((t) =>
      dupKey('Acme', t, 'Pune'),
    );
    expect(new Set(titles).size).toBe(3);
    expect(dupKey('Acme', 'सॉफ्टवेयर इंजीनियर', 'पुणे')).toBe('acme|सॉफ्टवेयर इंजीनियर|पुणे');
    // The board's name, else the listing's company, else the board's key.
    const named = diffListed(
      [listed('1', { companyName: 'Acme Ltd' })],
      new Map(),
      { ...SOURCE, employer: 'Acme' },
      NOW,
    );
    expect(named.writes[0]?.job.dupKey).toBe('acme|software engineer|london');
    const { employer: _, ...unnamed } = SOURCE;
    const fromListing = diffListed(
      [listed('1', { companyName: 'Acme Ltd' })],
      new Map(),
      unnamed,
      NOW,
    );
    expect(fromListing.writes[0]?.job.dupKey).toBe('acme ltd|software engineer|london');
    // A name that says nothing is no name: the next one is used, never an empty employer.
    for (const employer of ['', '  ', '-']) {
      const named = { ...SOURCE, employer };
      const empty = diffListed([listed('1', { companyName: 'Acme Ltd' })], new Map(), named, NOW);
      expect(empty.writes[0]?.job.dupKey, employer).toBe('acme ltd|software engineer|london');
      const none = diffListed([listed('1')], new Map(), named, NOW);
      expect(none.writes[0]?.job.dupKey).toBe('greenhouse acme|software engineer|london');
    }
  });

  it('keeps the duplicate key the same whatever order a feed lists a job’s places in', () => {
    const london = { text: 'London, UK', city: 'London', country: 'GB' };
    const leeds = { text: 'Leeds, UK', city: 'Leeds', country: 'GB' };
    const key = (locations: ExtractedJob['locations']) =>
      diffListed([listed('1', { locations })], new Map(), SOURCE, NOW).writes[0]?.job.dupKey;
    expect(key([london, leeds])).toBe('acme|software engineer|leeds');
    expect(key([leeds, london])).toBe('acme|software engineer|leeds');
    // A place with no city, or one that says nothing, gives its text; a job with no place, nothing.
    expect(key([{ text: 'Remote - EMEA' }])).toBe('acme|software engineer|remote emea');
    expect(key([{ text: 'Tokyo', city: '-' }])).toBe('acme|software engineer|tokyo');
    expect(key([])).toBe('acme|software engineer|');
  });
});

describe('a repost (#372: within the 14 days a closed job is kept)', () => {
  const text = 'The same job, described the same way.';
  // First seen two months ago, closed five days ago.
  const original = closedJob(
    storedFrom(listed('1', { description: text }), { firstSeenAt: ago(60 * DAY) }),
    new Date(NOW.getTime() - 5 * DAY),
    'not_listed',
  );
  /** Job `id` as a visit at `at` writes it new. */
  const fresh = (id: string, over: Partial<ExtractedJob> = {}, at = NOW) =>
    diffListed([listed(id, { description: text, ...over })], new Map(), SOURCE, at).writes[0]
      ?.job as CatalogJob;
  it('is not decided while a page is compared: a new posting is written as first seen now', () => {
    const { writes } = diffListed(
      [listed('2', { description: text })],
      byId(original),
      SOURCE,
      NOW,
    );
    expect(writes[0]).toMatchObject({
      kind: 'new',
      job: { jobId: 'job-2', firstSeenAt: NOW.toISOString(), rev: 1 },
    });
    expect(writes[0]?.job).not.toHaveProperty('repostOf');
  });

  it('points a new posting at the closed job it reposts and takes its first-seen date', () => {
    const second = fresh('2');
    expect(linkReposts([original, second], NOW)).toEqual([
      {
        ...second,
        repostOf: 'job-1',
        // Its own first-seen date is kept, in case the two are unlinked.
        repostSeenAt: second.firstSeenAt,
        firstSeenAt: original.firstSeenAt,
        changedAt: NOW.toISOString(),
        rev: second.rev + 1,
      },
    ]);
    // A repost of a repost still points at the first.
    const linked = linkReposts([original, second], NOW)[0] as CatalogJob;
    const closedSecond = closedJob(linked, new Date(NOW.getTime() - DAY), 'not_listed');
    const third = linkReposts([original, closedSecond, fresh('3')], NOW);
    expect(third).toHaveLength(1);
    expect(third[0]).toMatchObject({
      jobId: 'job-3',
      repostOf: 'job-1',
      firstSeenAt: original.firstSeenAt,
    });
    // Done once: a linked job is not linked again.
    expect(linkReposts([original, linked], NOW)).toEqual([]);
  });

  it('links a posting that appeared while its original was still open, once the original closes', () => {
    // Visit N stored job 1; the employer replaced it with job 2 before this visit, so job 1 is
    // still open while job 2 is compared. The complete read then closes job 1.
    const first = storedFrom(listed('1', { description: text }));
    const second = fresh('2');
    expect(linkReposts([first, second], NOW)).toEqual([]);
    const linked = linkReposts([closedJob(first, NOW, 'not_listed'), second], NOW);
    expect(linked[0]).toMatchObject({
      jobId: 'job-2',
      repostOf: 'job-1',
      firstSeenAt: first.firstSeenAt,
    });
  });

  it('is not a repost of a closed job the same visit lists again, on any page', () => {
    // Page 1 holds the new job 2, page 2 the closed job 1 again: two openings of one role.
    const reopened = diffListed([listed('1', { description: text })], byId(original), SOURCE, NOW)
      .writes[0];
    expect(reopened?.kind).toBe('reopened');
    expect(linkReposts([reopened?.job as CatalogJob, fresh('2')], NOW)).toEqual([]);
  });

  it('needs the same title and city, the same description, and a job that is closed', () => {
    const link = (job: CatalogJob, stored = original) => linkReposts([stored, job], NOW);
    expect(link(fresh('2'))).toHaveLength(1);
    expect(link(fresh('2', { title: 'Data Engineer' }))).toEqual([]);
    expect(
      link(fresh('2', { locations: [{ text: 'Leeds', city: 'Leeds', country: 'GB' }] })),
    ).toEqual([]);
    expect(link(fresh('2', { description: 'Another text.' }))).toEqual([]);
    // No description in the list: nothing is called a repost.
    const { descriptionHash: _, ...bare } = fresh('2');
    expect(link(bare)).toEqual([]);
    // Still open: two postings of one role, not a repost.
    expect(link(fresh('2'), storedFrom(listed('1', { description: text })))).toEqual([]);
    // A closed job is never the repost.
    expect(link(closedJob(fresh('2'), NOW, 'not_listed'))).toEqual([]);
  });

  it('links only a posting that appeared as its original went', () => {
    // `original` closed five days ago. Two openings of one role that were listed side by side
    // before that: one closing does not make the other its repost.
    const closedAt = NOW.getTime() - 5 * DAY;
    const seenAt = (ms: number) => fresh('2', {}, new Date(ms));
    expect(linkReposts([original, seenAt(closedAt - 9 * DAY)], NOW)).toEqual([]);
    // Read up to three days before the original closed (a held close, a busy host): a repost.
    expect(linkReposts([original, seenAt(closedAt - 3 * DAY)], NOW)).toHaveLength(1);
    expect(linkReposts([original, seenAt(closedAt - 3 * DAY - 1)], NOW)).toEqual([]);
    // Posted again days after the original closed: a repost.
    expect(linkReposts([original, seenAt(closedAt + 4 * DAY)], NOW)).toHaveLength(1);
    // A first-seen date that cannot be read links nothing.
    expect(linkReposts([original, { ...fresh('2'), firstSeenAt: 'once' }], NOW)).toEqual([]);
  });

  it('never calls an older posting the repost of a newer one, or one of two first seen together', () => {
    // Job 1 has been open since day 0. A duplicate, job 2, is posted on day 1 by mistake and
    // taken down on day 2: job 1 is not its repost.
    const day = (n: number) => new Date(NOW.getTime() - (2 - n) * DAY);
    const first = fresh('1', {}, day(0));
    const duplicate = closedJob(fresh('2', {}, day(1)), day(2), 'not_listed');
    expect(linkReposts([first, duplicate], NOW)).toEqual([]);
    // Two identical openings first seen in one visit; one is removed.
    const twin = closedJob(fresh('2', {}, day(0)), day(2), 'not_listed');
    expect(linkReposts([first, twin], NOW)).toEqual([]);
  });

  it('never points a job at itself when the board swaps two postings back', () => {
    // Day 0: A. Day 1: the board lists B instead; A closes and B is its repost.
    const day = (n: number) => new Date(NOW.getTime() - (2 - n) * DAY);
    const a = fresh('1', {}, day(0));
    const b = fresh('2', {}, day(1));
    const [linkedB] = linkReposts([closedJob(a, day(1), 'not_listed'), b], day(1));
    expect(linkedB).toMatchObject({ jobId: 'job-2', repostOf: 'job-1' });
    // Day 2: A is listed again and B is gone. A is reopened, B closes.
    const reopenedA = diffListed(
      [listed('1', { description: text })],
      byId(closedJob(a, day(1), 'not_listed')),
      SOURCE,
      NOW,
    ).writes[0]?.job as CatalogJob;
    const closedB = closedJob(linkedB as CatalogJob, NOW, 'not_listed');
    expect(linkReposts([reopenedA, closedB], NOW)).toEqual([]);
    // Even if the dates would allow it, a chain that leads back to the job is not followed.
    const loop = { ...closedB, firstSeenAt: ago(30 * DAY) };
    expect(linkReposts([reopenedA, loop], NOW)).toEqual([]);
  });

  it('links to the closed posting itself when the first of its chain is open again, and stays so', () => {
    // A is open again; B is closed and still points at A; C is a new posting of the same role.
    const a = fresh('1', {}, new Date(NOW.getTime() - 20 * DAY));
    const b: CatalogJob = {
      ...closedJob(
        fresh('2', {}, new Date(NOW.getTime() - 6 * DAY)),
        new Date(NOW.getTime() - DAY),
        'not_listed',
      ),
      repostOf: 'job-1',
      repostSeenAt: ago(6 * DAY),
      firstSeenAt: a.firstSeenAt,
    };
    const c = fresh('3');
    const [linked, ...rest] = linkReposts([a, b, c], NOW) as [CatalogJob];
    expect(rest).toEqual([]);
    // Not at A, which is open: at B, with B's own first-seen date.
    expect(linked).toMatchObject({ jobId: 'job-3', repostOf: 'job-2', firstSeenAt: ago(6 * DAY) });
    // The next reads change nothing: no link made and undone at every wave.
    const later = new Date(NOW.getTime() + DAY);
    expect(linkReposts([a, b, linked], later)).toEqual([]);
  });

  it('unlinks and links again in one pass, so a job is written once with its final date', () => {
    // A closes; B reposts A and closes; C reposts B and points at A, the first of the chain.
    // Then A is listed again.
    const a = fresh('1', {}, new Date(NOW.getTime() - 60 * DAY));
    const b: CatalogJob = {
      ...closedJob(
        fresh('2', {}, new Date(NOW.getTime() - 8 * DAY)),
        new Date(NOW.getTime() - 4 * DAY),
        'not_listed',
      ),
      repostOf: 'job-1',
      repostSeenAt: ago(8 * DAY),
      firstSeenAt: a.firstSeenAt,
    };
    const c: CatalogJob = {
      ...fresh('3', {}, new Date(NOW.getTime() - 4 * DAY)),
      repostOf: 'job-1',
      repostSeenAt: ago(4 * DAY),
      firstSeenAt: a.firstSeenAt,
      rev: 2,
    };
    const [written, ...rest] = linkReposts([a, b, c], NOW) as [CatalogJob];
    expect(rest).toEqual([]);
    // No longer A's repost (A is open); B's, with B's own first-seen date. One write.
    expect(written).toMatchObject({
      jobId: 'job-3',
      repostOf: 'job-2',
      repostSeenAt: ago(4 * DAY),
      firstSeenAt: ago(8 * DAY),
      rev: 3,
    });
    expect(linkReposts([a, b, written], new Date(NOW.getTime() + DAY))).toEqual([]);
  });

  it('takes the oldest date it can really have, of several closed originals', () => {
    // A is open (first seen 60 days ago). C1 is closed and still points at A, with A's date;
    // it was itself first seen 8 days ago. C0 is another closed original, first seen 20 days
    // ago. A new posting takes C0's date: the oldest that is not an open job's.
    const a = fresh('1', {}, new Date(NOW.getTime() - 60 * DAY));
    const c1: CatalogJob = {
      ...closedJob(
        fresh('2', {}, new Date(NOW.getTime() - 8 * DAY)),
        new Date(NOW.getTime() - DAY),
        'not_listed',
      ),
      repostOf: 'job-1',
      repostSeenAt: ago(8 * DAY),
      firstSeenAt: a.firstSeenAt,
    };
    const c0 = closedJob(
      fresh('0', {}, new Date(NOW.getTime() - 20 * DAY)),
      new Date(NOW.getTime() - DAY),
      'not_listed',
    );
    expect(linkReposts([a, c0, c1, fresh('9')], NOW)).toMatchObject([
      { jobId: 'job-9', repostOf: 'job-0', firstSeenAt: ago(20 * DAY) },
    ]);
  });

  it('never makes two jobs each other’s repost when an expired original is listed again', () => {
    // A was seen on day 0 and closed on day 11; B (day 10) and C (day 14) were linked to A; B
    // closed on day 15. On day 26 A's ID is listed again after its time to live, so it is new.
    const day = (n: number) => new Date(NOW.getTime() - (27 - n) * DAY);
    const a = fresh('1', {}, day(26));
    const b: CatalogJob = {
      ...closedJob(fresh('2', {}, day(10)), day(15), 'not_listed'),
      repostOf: 'job-1',
      repostSeenAt: day(10).toISOString(),
      firstSeenAt: day(0).toISOString(),
    };
    const c: CatalogJob = {
      ...fresh('3', {}, day(14)),
      repostOf: 'job-1',
      repostSeenAt: day(14).toISOString(),
      firstSeenAt: day(0).toISOString(),
    };
    // Day 26: A is open, so C is no longer its repost; it is B's.
    const [relinked, ...rest] = linkReposts([a, b, c], day(26)) as [CatalogJob];
    expect(rest).toEqual([]);
    expect(relinked).toMatchObject({ jobId: 'job-3', repostOf: 'job-2' });
    // Day 27: C closes. A must not become the repost of C or of B, which lead back to A.
    const closedC = closedJob(relinked, NOW, 'not_listed');
    expect(linkReposts([a, b, closedC], NOW)).toEqual([]);
    expect(repostedJob(a, [b, closedC], NOW, byId(a, b, closedC))).toBeUndefined();
  });

  it('never closes a loop with two links made in one pass, and leaves nothing for a second pass', () => {
    // D was first seen on day 0, A on day 1. A was replaced by E (E→A), D by C (C→D). On day
    // 30, A and D, both long expired, are listed again and E and C close.
    const day = (n: number) => new Date(NOW.getTime() - (30 - n) * DAY);
    const repost = (id: string, of: string, seen: number): CatalogJob => ({
      ...closedJob(fresh(id, {}, day(seen)), NOW, 'not_listed'),
      repostOf: of,
      repostSeenAt: day(seen).toISOString(),
      firstSeenAt: day(seen - 5).toISOString(),
    });
    const board = [
      fresh('A', {}, NOW),
      fresh('D', {}, NOW),
      repost('E', 'job-A', 5),
      repost('C', 'job-D', 8),
    ];
    const written = linkReposts(board, NOW);
    const after = new Map(board.map((job) => [job.jobId, job]));
    for (const job of written) after.set(job.jobId, job);
    // Following `repostOf` from any job ends.
    for (const start of after.keys()) {
      const visited = new Set<string>();
      let at: string | undefined = start;
      while (at !== undefined) {
        expect(visited.has(at), `a loop through ${at}`).toBe(false);
        visited.add(at);
        at = after.get(at)?.repostOf;
      }
    }
    // One of the two is linked, not both.
    expect(written).toHaveLength(1);
    expect(linkReposts([...after.values()], NOW)).toEqual([]);
  });

  it('links against the links as the pass leaves them, whatever order the jobs come in', () => {
    // E was B's repost and is closed; B (expired, listed again) was then linked to closed C;
    // now C (expired) is listed again. B is unlinked (C is open), and C is E's repost: E no
    // longer leads back to C once B's link is gone.
    const e: CatalogJob = {
      ...closedJob(
        fresh('E', {}, new Date(NOW.getTime() - 21 * DAY)),
        new Date(NOW.getTime() - 5 * DAY),
        'not_listed',
      ),
      repostOf: 'job-B',
      repostSeenAt: ago(21 * DAY),
      firstSeenAt: ago(22 * DAY),
    };
    const b: CatalogJob = {
      ...fresh('B', {}, new Date(NOW.getTime() - 5 * DAY)),
      repostOf: 'job-C',
      repostSeenAt: ago(5 * DAY),
      firstSeenAt: ago(22 * DAY),
    };
    const c = fresh('C');
    for (const board of [
      [b, c, e],
      [c, b, e],
      [e, c, b],
    ]) {
      const written = linkReposts(board, NOW);
      const byJob = new Map(written.map((job) => [job.jobId, job]));
      expect(byJob.get('job-B')).not.toHaveProperty('repostOf');
      expect(byJob.get('job-C')).toMatchObject({ repostOf: 'job-E' });
      const after = board.map((job) => byJob.get(job.jobId) ?? job);
      expect(linkReposts(after, NOW)).toEqual([]);
    }
  });

  it('links a repost to an original that closed before the board was given its name', () => {
    const { employer: _, ...unnamed } = SOURCE;
    // Closed while the board had no name: its key starts with the board's key.
    const before = diffListed(
      [listed('1', { description: text })],
      new Map(),
      unnamed,
      new Date(NOW.getTime() - 9 * DAY),
    ).writes[0]?.job as CatalogJob;
    const closed = closedJob(before, new Date(NOW.getTime() - 2 * DAY), 'not_listed');
    expect(closed.dupKey).toBe('greenhouse acme|software engineer|london');
    const after = fresh('2');
    expect(after.dupKey).toBe('acme|software engineer|london');
    expect(linkReposts([closed, after], NOW)).toMatchObject([
      { jobId: 'job-2', repostOf: 'job-1' },
    ]);
    // Another title or city is still another role.
    expect(linkReposts([closed, fresh('2', { title: 'Data Engineer' })], NOW)).toEqual([]);
  });

  it('goes by when a candidate was really first seen, not the date it borrowed', () => {
    // A open since day 0; B first seen day 1; C first seen day 2, closed on day 3 while it
    // still pointed at A and carried A's day-0 date. B is older than C: not its repost.
    const day = (n: number) => new Date(NOW.getTime() - (4 - n) * DAY);
    const b = fresh('2', {}, day(1));
    const c: CatalogJob = {
      ...closedJob(fresh('3', {}, day(2)), day(3), 'not_listed'),
      repostOf: 'job-1',
      repostSeenAt: day(2).toISOString(),
      firstSeenAt: day(0).toISOString(),
    };
    expect(linkReposts([fresh('1', {}, day(0)), b, c], NOW)).toEqual([]);
    expect(repostedJob(b, [c], NOW, byId(b, c))).toBeUndefined();
  });

  it('passes over a candidate that points back at the posting, and takes the next', () => {
    // Job 5 is listed again long after it expired, so it is new. Its old repost, job 2, still
    // points at it; job 4 is an unrelated closed posting of the same role.
    const five = fresh('5');
    const two: CatalogJob = {
      ...closedJob(
        fresh('2', {}, new Date(NOW.getTime() - 9 * DAY)),
        new Date(NOW.getTime() - DAY),
        'not_listed',
      ),
      repostOf: 'job-5',
      repostSeenAt: ago(9 * DAY),
      firstSeenAt: ago(50 * DAY),
    };
    const four = closedJob(
      fresh('4', {}, new Date(NOW.getTime() - 8 * DAY)),
      new Date(NOW.getTime() - DAY),
      'not_listed',
    );
    expect(repostedJob(five, [two, four], NOW, byId(five, two, four))?.jobId).toBe('job-4');
    expect(linkReposts([five, two, four], NOW)).toMatchObject([
      { jobId: 'job-5', repostOf: 'job-4' },
    ]);
    expect(linkReposts([five, two], NOW)).toEqual([]);
  });

  it('unlinks a repost whose original is open again, and gives it back its own first-seen date', () => {
    // A has been open for months; B, a second opening, is posted; the feed leaves A out of one
    // read, so A closes and B is linked to it. Then A is listed again.
    const a = fresh('1', {}, new Date(NOW.getTime() - 90 * DAY));
    const b = fresh('2', {}, new Date(NOW.getTime() - 2 * DAY));
    const yesterday = new Date(NOW.getTime() - DAY);
    const closedA = closedJob(a, yesterday, 'not_listed');
    const [linkedB] = linkReposts([closedA, b], yesterday) as [CatalogJob];
    expect(linkedB).toMatchObject({ repostOf: 'job-1', firstSeenAt: a.firstSeenAt });
    const reopenedA = diffListed([listed('1', { description: text })], byId(closedA), SOURCE, NOW)
      .writes[0]?.job as CatalogJob;
    const [unlinked, ...rest] = linkReposts([reopenedA, linkedB], NOW);
    expect(rest).toEqual([]);
    expect(unlinked).toEqual({
      ...b,
      changedAt: NOW.toISOString(),
      rev: linkedB.rev + 1,
    });
    // While the original stays closed, or once the table no longer has it, the link stays.
    expect(linkReposts([closedA, linkedB], NOW)).toEqual([]);
    expect(linkReposts([linkedB], NOW)).toEqual([]);
    // A changed repost keeps both the link and its own date.
    const changed = diffListed(
      [listed('2', { description: text, workplace: 'remote' })],
      byId(linkedB),
      SOURCE,
      NOW,
    ).writes[0]?.job;
    expect(changed).toMatchObject({
      repostOf: 'job-1',
      repostSeenAt: b.firstSeenAt,
      firstSeenAt: a.firstSeenAt,
    });
  });

  it('gives the same answer whenever it is asked, so a description that arrives later still links', () => {
    // A board whose list has no descriptions: job 2 is written without a hash, and its text is
    // fetched after the read that closed job 1, or visits later.
    const { descriptionHash: hash, ...bare } = fresh('2');
    expect(linkReposts([original, bare], NOW)).toEqual([]);
    const later = new Date(NOW.getTime() + 2 * DAY);
    const withText = { ...bare, descriptionHash: hash as string };
    expect(repostedJob(withText, [original], later, byId(original, withText))?.jobId).toBe('job-1');
    expect(linkReposts([original, withText], later)).toHaveLength(1);
  });

  it('never matches a job past its time to live, closed over 14 days ago, or itself', () => {
    const old = closedJob(
      storedFrom(listed('1', { description: text })),
      new Date(NOW.getTime() - 15 * DAY),
      'not_listed',
    );
    const next = {
      jobId: 'job-2',
      dupKey: old.dupKey,
      descriptionHash: old.descriptionHash as string,
      firstSeenAt: NOW.toISOString(),
    };
    expect(repostedJob(next, [old], NOW, byId(old))).toBeUndefined();
    expect(
      repostedJob({ ...next, jobId: 'job-1' }, [original], NOW, byId(original)),
    ).toBeUndefined();
    expect(repostedJob(next, [original], NOW, byId(original))?.jobId).toBe('job-1');
    expect(linkReposts([old, fresh('2')], NOW)).toEqual([]);
    // Of two originals, the older.
    const earlier = { ...original, jobId: 'job-0', firstSeenAt: ago(80 * DAY) };
    expect(repostedJob(next, [original, earlier], NOW, byId(original, earlier))?.jobId).toBe(
      'job-0',
    );
  });
});

describe('closing what the board no longer lists (#372)', () => {
  const ids = (n: number, from = 1) => Array.from({ length: n }, (_, i) => `job-${from + i}`);

  it('closes a job with closedAt, a reason, and a time to live 14 days later', () => {
    const open = storedFrom(listed('1'), { rev: 2 });
    const closed = closedJob(open, NOW, 'not_listed');
    expect(closed).toMatchObject({
      closedAt: NOW.toISOString(),
      closedReason: 'not_listed',
      ttl: Math.floor(NOW.getTime() / 1000) + 14 * 86_400,
      changedAt: NOW.toISOString(),
      rev: 3,
      firstSeenAt: open.firstSeenAt,
    });
    // Whether its description is waited for or fetched stays as it is, for when it reopens.
    for (const state of ['wanted', 'fetched', 'not_needed'] as const) {
      expect(closedJob({ ...open, detail: { state } }, NOW, 'not_listed').detail).toEqual({
        state,
      });
    }
  });

  it('closes the few jobs a complete read no longer lists', () => {
    const open = ids(10);
    expect(closePlan(open, new Set(ids(8)))).toEqual({ close: ['job-9', 'job-10'], hold: [] });
    expect(closePlan(open, new Set(open))).toEqual({ close: [], hold: [] });
    // Exactly 30% is not "more than 30%".
    expect(closePlan(open, new Set(ids(7))).close).toHaveLength(3);
    // Under five never trips the share rule.
    expect(closePlan(ids(8), new Set(ids(4))).close).toHaveLength(4);
  });

  it('holds back a mass close: more than 30% of the open jobs, and at least 5', () => {
    const open = ids(20);
    expect(closePlan(open, new Set(ids(13)))).toEqual({ close: [], hold: ids(7, 14) });
    expect(closePlan(open, new Set(ids(14))).close).toHaveLength(6);
    expect(closePlan(ids(12), new Set(ids(7)))).toEqual({ close: [], hold: ids(5, 8) });
  });

  it('holds back whatever a read that is not sure misses, and closes it when the next read misses it too', () => {
    const open = ids(10);
    // One of ten: far below the guard, but a list read over several requests may have moved.
    expect(closePlan(open, new Set(ids(9)), undefined, true)).toEqual({
      close: [],
      hold: ['job-10'],
    });
    // The next read: the held-back job still missing closes; a new miss is held in its turn.
    expect(closePlan(open, new Set(ids(8)), new Set(['job-10']), true)).toEqual({
      close: ['job-10'],
      hold: ['job-9'],
    });
    // Nothing missed: nothing held.
    expect(closePlan(open, new Set(open), undefined, true)).toEqual({ close: [], hold: [] });
  });

  it('takes a timeout as the host’s only when the visit before in the lane timed out too', () => {
    const now = new Date('2026-12-08T10:00:00.000Z');
    expect(hostTimedOut(undefined, now)).toBe(false);
    expect(hostTimedOut({ lastRequestAt: now.toISOString() }, now)).toBe(false);
    expect(hostTimedOut({ timedOutAt: '2026-12-08T09:59:40.000Z' }, now)).toBe(true);
    // A mark from long ago is another day's: this timeout is the first again.
    expect(hostTimedOut({ timedOutAt: '2026-12-08T09:00:00.000Z' }, now)).toBe(false);
    expect(hostTimedOut({ timedOutAt: 'not a time' }, now)).toBe(false);
  });

  it('holds back a read that would close every open job, even one', () => {
    expect(closePlan(ids(1), new Set())).toEqual({ close: [], hold: ['job-1'] });
    expect(closePlan(ids(3), new Set())).toEqual({ close: [], hold: ids(3) });
    expect(closePlan(ids(200), new Set())).toEqual({ close: [], hold: ids(200) });
    // Nothing open: nothing to close or hold.
    expect(closePlan([], new Set())).toEqual({ close: [], hold: [] });
  });

  it('settles a pending close: a held-back job still missing closes, one listed again stays', () => {
    const open = ids(20);
    const held = new Set(ids(7, 14));
    // The next full read still misses them all.
    expect(closePlan(open, new Set(ids(13)), held)).toEqual({ close: ids(7, 14), hold: [] });
    // The feed was broken: they are all back.
    expect(closePlan(open, new Set(open), held)).toEqual({ close: [], hold: [] });
    // Some came back.
    expect(closePlan(open, new Set(ids(16)), held)).toEqual({ close: ids(4, 17), hold: [] });
  });

  it('puts anything else the settling read misses through the guard again', () => {
    const open = ids(20);
    const held = new Set(ids(7, 14));
    // The held seven are still missing, and one more: a normal close.
    expect(closePlan(open, new Set(ids(12)), held)).toEqual({
      close: [...ids(7, 14), 'job-13'],
      hold: [],
    });
    // The held seven close; six more of the thirteen left are missing: held back in their turn.
    expect(closePlan(open, new Set(ids(7)), held)).toEqual({ close: ids(7, 14), hold: ids(6, 8) });
    // Every job left is missing: held, even with the settled ones closing.
    expect(closePlan(ids(8), new Set(), new Set(ids(6)))).toEqual({
      close: ids(6),
      hold: ['job-7', 'job-8'],
    });
  });

  it('starts the guard again from this read when the held-back list is gone', () => {
    expect(closePlan(ids(20), new Set(ids(13)), undefined)).toEqual({
      close: [],
      hold: ids(7, 14),
    });
  });
});

describe('the board after a visit (#372)', () => {
  const board = (over: Partial<VisitedBoard> = {}): VisitedBoard => ({
    status: 'ok',
    failures: 0,
    homeCountry: 'US',
    // Visited a week ago, as a weekly board is.
    lastVisitAt: ago(7 * DAY),
    ...over,
  });
  const read = (over: object = {}) =>
    ({ kind: 'read', unchanged: false, changed: false, open: 12, held: 0, ...over }) as const;

  it('is ok after a read, with its failures forgotten and its tier from its last change', () => {
    const result = boardResult(
      board({ status: 'failing', failures: 9, lastChangeAt: ago(10 * DAY) }),
      read({ validator: 'list:abc' }),
      NOW,
    );
    expect(result).toEqual({
      status: 'ok',
      tier: 'daily',
      failures: 0,
      lastError: null,
      failingSince: null,
      failingFrom: null,
      notNows: null,
      // 07:10 UTC is 2:10 AM in New York: the next night's wave.
      nextVisitAt: '2026-12-09T07:00:00.000Z',
      lastVisitAt: NOW.toISOString(),
      lastCompleteAt: NOW.toISOString(),
      validator: 'list:abc',
      open: 12,
    });
  });

  it('#380: moves the last complete read only with no job unread, and keeps a board new only when most are', () => {
    const cases = [
      // [status, unread, listed, kept new, lastCompleteAt]
      ['new', 1, 3, false, false],
      ['new', 4, 8, false, false],
      ['new', 5, 1000, false, false],
      ['new', 3, 3, true, false],
      ['new', 0, 3, false, true],
      ['ok', 1, 1000, false, false],
    ] as const;
    for (const [status, unread, listed, keptNew, complete] of cases) {
      const result = boardResult(
        board({ status, tier: 'daily' }),
        read(unread > 0 ? { unread: { jobs: unread, listed } } : {}),
        NOW,
      );
      const name = `${status} ${unread} of ${listed}`;
      expect(result.status, name).toBe(keptNew ? undefined : 'ok');
      expect(result.lastCompleteAt !== undefined, name).toBe(complete);
    }
  });

  it('is hot when the visit changed something, and visited at the next wave', () => {
    const result = boardResult(
      board({ lastChangeAt: ago(40 * DAY) }),
      read({ changed: true }),
      NOW,
    );
    expect(result).toMatchObject({
      tier: 'hot',
      lastChangeAt: NOW.toISOString(),
      nextVisitAt: '2026-12-08T20:00:00.000Z',
      // A complete read with no validator forgets the old one.
      validator: null,
    });
  });

  describe('#387: a board added from a list (seededChangeAt)', () => {
    // Added from a list, never visited: the newest posting its check saw is its seed.
    const { lastVisitAt: _, lastChangeAt: __, ...unvisited } = board({ status: 'new' });
    const imported: VisitedBoard = { ...unvisited, seededChangeAt: ago(60 * DAY) };
    // A board a person's link added: no seed, as on main.
    const pasted: VisitedBoard = unvisited;
    const partial = { kind: 'not_now', changed: true, open: 4 } as const;
    const failedEnd = { kind: 'failed', code: 'http_500', changed: true, open: 4 } as const;

    it('takes the seed at its first complete read, then forgets it', () => {
      const result = boardResult(imported, read({ changed: true }), NOW);
      expect(result).toMatchObject({
        status: 'ok',
        tier: 'quiet',
        lastChangeAt: ago(60 * DAY),
        seededChangeAt: null,
        lastCompleteAt: NOW.toISOString(),
      });
    });

    it('takes a newer posting its own read saw over the seed (never after now)', () => {
      const newer = boardResult(
        imported,
        read({ changed: true, newestPostedAt: ago(3 * DAY) }),
        NOW,
      );
      expect(newer).toMatchObject({ tier: 'hot', lastChangeAt: ago(3 * DAY) });
      const older = boardResult(
        imported,
        read({ changed: true, newestPostedAt: ago(90 * DAY) }),
        NOW,
      );
      expect(older).toMatchObject({ tier: 'quiet', lastChangeAt: ago(60 * DAY) });
      const ahead = boardResult(
        imported,
        read({ changed: true, newestPostedAt: new Date(NOW.getTime() + DAY).toISOString() }),
        NOW,
      );
      expect(ahead).toMatchObject({ lastChangeAt: NOW.toISOString() });
    });

    it('keeps its seed through a close held back: not a complete read', () => {
      const result = boardResult(imported, read({ changed: true, held: 2 }), NOW);
      expect(result).toMatchObject({ lastChangeAt: ago(60 * DAY), tier: 'quiet' });
      expect(result).not.toHaveProperty('seededChangeAt');
    });

    it('partial, then complete: the part-written visit moves nothing, the read takes the seed', () => {
      const first = boardResult(imported, partial, NOW);
      expect(first).not.toHaveProperty('lastChangeAt');
      expect(first).not.toHaveProperty('seededChangeAt');
      expect(first).toMatchObject({ validator: null, open: 4 });
      const then = boardResult(imported, read({ changed: true }), NOW);
      expect(then).toMatchObject({ tier: 'quiet', lastChangeAt: ago(60 * DAY) });
    });

    it('failed, then complete: the failed visit keeps its tier to the seed', () => {
      const first = boardResult(imported, failedEnd, NOW);
      expect(first).not.toHaveProperty('lastChangeAt');
      expect(first).toMatchObject({ failures: 1, tier: 'quiet', validator: null, open: 4 });
      const then = boardResult(imported, read({ changed: true }), NOW);
      expect(then).toMatchObject({ tier: 'quiet', lastChangeAt: ago(60 * DAY) });
    });

    it('a pasted board, partial or failed, then complete: as on main', () => {
      expect(boardResult(pasted, partial, NOW)).toMatchObject({ lastChangeAt: NOW.toISOString() });
      expect(boardResult(pasted, failedEnd, NOW)).toMatchObject({
        lastChangeAt: NOW.toISOString(),
        tier: 'hot',
      });
      const then = boardResult(pasted, read({ changed: true }), NOW);
      expect(then).toMatchObject({ tier: 'hot', lastChangeAt: NOW.toISOString() });
      expect(then).not.toHaveProperty('seededChangeAt');
    });

    it('opted out before its first read, and reopened: the closing visit ends the seed', () => {
      const closed = boardResult(imported, { kind: 'closed_out' }, NOW);
      expect(closed).toEqual({
        lastVisitAt: NOW.toISOString(),
        lastChangeAt: NOW.toISOString(),
        validator: null,
        open: 0,
        seededChangeAt: null,
      });
      // Reopened: a board with a last change and no seed, read as any other.
      const reopened: VisitedBoard = { ...unvisited, lastChangeAt: ago(10 * DAY) };
      expect(boardResult(reopened, read({ changed: true }), NOW)).toMatchObject({
        tier: 'hot',
        lastChangeAt: NOW.toISOString(),
      });
      // Without a seed the closing visit writes what it did on main.
      expect(boardResult(pasted, { kind: 'closed_out' }, NOW)).not.toHaveProperty('seededChangeAt');
    });
  });

  it('keeps the saved validator on "unchanged", and still counts as a complete read', () => {
    const result = boardResult(
      board({ lastChangeAt: ago(40 * DAY) }),
      read({ unchanged: true }),
      NOW,
    );
    expect(result).not.toHaveProperty('validator');
    expect(result).not.toHaveProperty('lastChangeAt');
    expect(result).toMatchObject({ tier: 'quiet', lastCompleteAt: NOW.toISOString() });
  });

  it('comes back at the next wave with no validator while a close is held back', () => {
    const result = boardResult(
      board({ lastChangeAt: ago(40 * DAY) }),
      read({ held: 7, validator: 'list:abc' }),
      NOW,
    );
    expect(result).toMatchObject({ validator: null, nextVisitAt: '2026-12-08T20:00:00.000Z' });
    // The held-back jobs were not seen: when every open job was last seen does not move.
    expect(result).not.toHaveProperty('lastCompleteAt');
    expect(result.lastVisitAt).toBe(NOW.toISOString());
  });

  it('counts a failed visit, and is failing from the seventh in a row', () => {
    const sixth = boardResult(
      board({ failures: 5, lastChangeAt: ago(DAY) }),
      { kind: 'failed', code: 'format' },
      NOW,
    );
    expect(sixth).toEqual({
      failures: 6,
      lastError: 'format',
      lastVisitAt: NOW.toISOString(),
      tier: 'hot',
      nextVisitAt: '2026-12-08T20:00:00.000Z',
      notNows: null,
    });
    const seventh = boardResult(board({ failures: 6 }), { kind: 'failed', code: 'timeout' }, NOW);
    expect(seventh).toMatchObject({
      status: 'failing',
      failures: 7,
      tier: 'failing',
      // The 30 days are counted from here.
      failingSince: NOW.toISOString(),
    });
    // Weekly from then on, on the same wave.
    expect(seventh.nextVisitAt).toBe('2026-12-15T07:00:00.000Z');
    expect(seventh).not.toHaveProperty('closeAll');
  });

  it('records what a failed visit wrote before it failed', () => {
    const result = boardResult(board(), { kind: 'failed', code: 'http_500', changed: true }, NOW);
    expect(result).toMatchObject({
      lastChangeAt: NOW.toISOString(),
      tier: 'hot',
      // The saved validator no longer describes the table: the next visit reads the full list.
      validator: null,
    });
    const nothing = boardResult(board(), { kind: 'failed', code: 'http_500' }, NOW);
    expect(nothing).not.toHaveProperty('validator');
    expect(nothing).not.toHaveProperty('lastChangeAt');
  });

  it('is blocked when the site refuses us, and stays blocked on a later failure', () => {
    const refused = boardResult(board(), { kind: 'blocked', code: 'blocked_user_agent' }, NOW);
    expect(refused).toMatchObject({
      status: 'blocked',
      failures: 1,
      tier: 'failing',
      failingSince: NOW.toISOString(),
      failingFrom: 1,
    });
    expect(refused).not.toHaveProperty('closeAll');
    const later = boardResult(
      board({ status: 'blocked', failures: 1, failingSince: ago(7 * DAY), failingFrom: 1 }),
      { kind: 'failed', code: 'timeout' },
      NOW,
    );
    expect(later).toMatchObject({ status: 'blocked', failures: 2, tier: 'failing' });
    // When it became blocked is kept, not moved.
    expect(later).not.toHaveProperty('failingSince');
    expect(later).not.toHaveProperty('failingFrom');
  });

  it('closes a board’s jobs after 30 days failing, and removes it', () => {
    const result = boardResult(
      board({ status: 'failing', failures: 10, failingSince: ago(30 * DAY), failingFrom: 7 }),
      { kind: 'failed', code: 'http_404' },
      NOW,
    );
    expect(result).toMatchObject({
      status: 'removed',
      closeAll: 'board_failing',
      validator: null,
      open: 0,
      failures: 11,
    });
    expect(result).not.toHaveProperty('nextVisitAt');
    // A day short of 30: still tried.
    const sooner = boardResult(
      board({ status: 'failing', failures: 10, failingSince: ago(29 * DAY), failingFrom: 7 }),
      { kind: 'failed', code: 'http_404' },
      NOW,
    );
    expect(sooner).not.toHaveProperty('closeAll');
    expect(sooner.status).toBe('failing');
  });

  it('closes a blocked board’s jobs after 30 days, and tries it monthly from then on', () => {
    const result = boardResult(
      board({ status: 'blocked', failures: 4, failingSince: ago(31 * DAY), failingFrom: 1 }),
      { kind: 'blocked', code: 'blocked_user_agent' },
      NOW,
    );
    expect(result).toMatchObject({
      status: 'blocked',
      closeAll: 'board_blocked',
      validator: null,
      open: 0,
    });
    expect(Date.parse(result.nextVisitAt as string) - NOW.getTime()).toBeGreaterThan(29 * DAY);
    // A month later it is still blocked: monthly again, with nothing left to close.
    const monthly = boardResult(
      board({ status: 'blocked', failures: 5, failingSince: ago(61 * DAY), failingFrom: 1 }),
      { kind: 'blocked', code: 'blocked_user_agent' },
      NOW,
    );
    expect(Date.parse(monthly.nextVisitAt as string) - NOW.getTime()).toBeGreaterThan(29 * DAY);
  });

  it('does not close a board on its first visits after a pause, however long it has been failing', () => {
    // It became failing 40 days ago; then its adapter was off. Days alone would remove it now.
    const paused = (failures: number) =>
      boardResult(
        board({ status: 'failing', failures, failingSince: ago(40 * DAY), failingFrom: 7 }),
        { kind: 'failed', code: 'timeout' },
        NOW,
      );
    // The second and third failed visits since it became failing: still tried, weekly.
    for (const failures of [7, 8]) {
      const result = paused(failures);
      expect(result).not.toHaveProperty('closeAll');
      expect(result).toMatchObject({ status: 'failing', nextVisitAt: '2026-12-15T07:00:00.000Z' });
    }
    // The fourth: gone.
    expect(paused(9)).toMatchObject({ status: 'removed', closeAll: 'board_failing' });
    // The same for a blocked board.
    const blocked = (failures: number) =>
      boardResult(
        board({ status: 'blocked', failures, failingSince: ago(40 * DAY), failingFrom: 3 }),
        { kind: 'blocked', code: 'blocked_user_agent' },
        NOW,
      );
    expect(blocked(3)).not.toHaveProperty('closeAll');
    expect(blocked(5).closeAll).toBe('board_blocked');
  });

  it('never closes a board on its first failed visit after a pause, wherever the pause fell', () => {
    // Failing on day 0, failed again on days 7 and 14; then the catalog was off for six weeks.
    const back = (lastVisitAt: string, failures = 9) =>
      boardResult(
        board({
          status: 'failing',
          failures,
          failingSince: ago(56 * DAY),
          failingFrom: 7,
          lastVisitAt,
        }),
        { kind: 'failed', code: 'timeout' },
        NOW,
      );
    // The first visit back: 56 days and four failed visits, but the last try was 42 days ago.
    const first = back(ago(42 * DAY));
    expect(first).not.toHaveProperty('closeAll');
    expect(first).toMatchObject({ status: 'failing', nextVisitAt: '2026-12-15T07:00:00.000Z' });
    // A week later it fails again: gone.
    expect(back(ago(7 * DAY), 10)).toMatchObject({ status: 'removed', closeAll: 'board_failing' });
    // Two weeks is still "not long before"; a last visit that cannot be read is not.
    expect(back(ago(14 * DAY)).status).toBe('removed');
    expect(back(ago(14 * DAY + 1))).not.toHaveProperty('closeAll');
    expect(back('once')).not.toHaveProperty('closeAll');
  });

  it('keeps a blocked board with nothing left to close on its monthly try', () => {
    const monthly = (open?: number) =>
      boardResult(
        board({
          status: 'blocked',
          failures: 6,
          failingSince: ago(70 * DAY),
          failingFrom: 1,
          lastVisitAt: ago(30 * DAY),
          ...(open === undefined ? {} : { open }),
        }),
        { kind: 'blocked', code: 'blocked_user_agent' },
        NOW,
      );
    // Its jobs closed a month ago: monthly again, and nothing to close.
    expect(monthly(0)).not.toHaveProperty('closeAll');
    expect(Date.parse(monthly(0).nextVisitAt as string) - NOW.getTime()).toBeGreaterThan(29 * DAY);
    // A count that is not known may be some: weekly, so the board closes; and jobs this visit
    // wrote before it was refused are jobs.
    expect(monthly().nextVisitAt).toBe('2026-12-15T07:00:00.000Z');
    const wrote = boardResult(
      board({
        status: 'blocked',
        failures: 6,
        failingSince: ago(70 * DAY),
        failingFrom: 1,
        lastVisitAt: ago(30 * DAY),
        open: 0,
      }),
      { kind: 'blocked', code: 'blocked_user_agent', changed: true, open: 40 },
      NOW,
    );
    expect(wrote).toMatchObject({ open: 40, nextVisitAt: '2026-12-15T07:00:00.000Z' });
    // Jobs still open and the last try a month ago (a pause): tried again in a week, then closed.
    expect(monthly(40)).not.toHaveProperty('closeAll');
    expect(monthly(40).nextVisitAt).toBe('2026-12-15T07:00:00.000Z');
  });

  it('settles a held-back close at the next wave even after a failed visit', () => {
    const result = boardResult(
      board({ lastChangeAt: ago(60 * DAY), pendingClose: true }),
      { kind: 'failed', code: 'timeout' },
      NOW,
    );
    expect(result).toMatchObject({ tier: 'quiet', nextVisitAt: '2026-12-08T20:00:00.000Z' });
  });

  it('counts the 30 days from when the board became failing or blocked, never from before', () => {
    // The catalog was off for months: the first refusal blocks the board, and closes nothing.
    const first = boardResult(board(), { kind: 'blocked', code: 'blocked_user_agent' }, NOW);
    expect(first).not.toHaveProperty('closeAll');
    expect(first.failingSince).toBe(NOW.toISOString());
    // The seventh failure of a board that is visited weekly: failing, not yet removed.
    const seventh = boardResult(board({ failures: 6 }), { kind: 'failed', code: 'http_404' }, NOW);
    expect(seventh.status).toBe('failing');
    expect(seventh).not.toHaveProperty('closeAll');
    // Under seven in a row: neither failing nor timed.
    const few = boardResult(board({ failures: 2 }), { kind: 'failed', code: 'timeout' }, NOW);
    expect(few).not.toHaveProperty('status');
    expect(few).not.toHaveProperty('failingSince');
    expect(few).not.toHaveProperty('closeAll');
    // A time left from an earlier spell (the board was read, or revived, since) is not counted.
    const again = boardResult(
      board({ status: 'new', failures: 6, failingSince: ago(90 * DAY) }),
      { kind: 'failed', code: 'http_404' },
      NOW,
    );
    expect(again).toMatchObject({
      status: 'failing',
      failingSince: NOW.toISOString(),
      failingFrom: 7,
    });
    expect(again).not.toHaveProperty('closeAll');
    // A time that cannot be read is replaced, or the 30 days would never end.
    const odd = boardResult(
      board({ status: 'failing', failures: 9, failingSince: 'long ago', failingFrom: 7 }),
      { kind: 'failed', code: 'http_404' },
      NOW,
    );
    expect(odd).not.toHaveProperty('closeAll');
    expect(odd).toMatchObject({ failingSince: NOW.toISOString(), failingFrom: 10 });
    // The same for a count that is missing, or cannot be this spell's.
    for (const failingFrom of [undefined, 2.5, 99]) {
      const { failingFrom: _, ...rest } = board({
        status: 'failing',
        failures: 12,
        failingSince: ago(60 * DAY),
        failingFrom: 7,
      });
      const result = boardResult(
        failingFrom === undefined ? rest : { ...rest, failingFrom },
        { kind: 'failed', code: 'http_404' },
        NOW,
      );
      expect(result, String(failingFrom)).not.toHaveProperty('closeAll');
      expect(result).toMatchObject({ failingSince: NOW.toISOString(), failingFrom: 13 });
    }
  });

  it('starts a removed board again from nothing', () => {
    const result = boardResult(
      board({
        status: 'failing',
        failures: 20,
        failingSince: ago(40 * DAY),
        failingFrom: 7,
        notNows: 2,
      }),
      { kind: 'failed', code: 'not_found' },
      NOW,
    );
    expect(result).toMatchObject({
      status: 'removed',
      failingSince: null,
      failingFrom: null,
      notNows: null,
    });
  });

  it('closes the jobs of a board whose host only says "not now", but tries it monthly and never removes it', () => {
    // Every board of a platform shares one host: weeks of 429 from it must not remove them all.
    const silent = (over: Partial<VisitedBoard> = {}) =>
      boardResult(
        board({
          status: 'failing',
          failures: 11,
          notNows: 3,
          failingSince: ago(35 * DAY),
          failingFrom: 7,
          open: 40,
          ...over,
        }),
        { kind: 'not_now' },
        NOW,
      );
    const closed = silent();
    expect(closed).toMatchObject({
      status: 'failing',
      lastError: NOT_NOW_CODE,
      closeAll: 'board_failing',
      open: 0,
      validator: null,
      lastChangeAt: NOW.toISOString(),
      notNows: 0,
    });
    expect(Date.parse(closed.nextVisitAt as string) - NOW.getTime()).toBeGreaterThan(29 * DAY);
    // Its monthly try, still unanswered: monthly again, with nothing to close.
    const monthly = silent({ open: 0, lastVisitAt: ago(30 * DAY), failures: 12 });
    expect(monthly).not.toHaveProperty('closeAll');
    expect(monthly.status).toBe('failing');
    expect(Date.parse(monthly.nextVisitAt as string) - NOW.getTime()).toBeGreaterThan(29 * DAY);
    // A real failure after that is the board's own: weekly again, and removed when it lasts.
    const real = boardResult(
      board({
        status: 'failing',
        failures: 12,
        failingSince: ago(70 * DAY),
        failingFrom: 7,
        open: 0,
        lastVisitAt: ago(30 * DAY),
      }),
      { kind: 'failed', code: 'not_found' },
      NOW,
    );
    expect(real).toMatchObject({ status: 'failing', nextVisitAt: '2026-12-15T07:00:00.000Z' });
    // The host answers again: the read brings the board back.
    expect(
      boardResult(
        board({
          status: 'failing',
          failures: 12,
          notNows: 0,
          failingSince: ago(70 * DAY),
          failingFrom: 7,
        }),
        { kind: 'read', unchanged: false, changed: true, open: 40, held: 0 },
        NOW,
      ),
    ).toMatchObject({ status: 'ok', failures: 0, open: 40 });
  });

  it('starts a count of failures that cannot be read again, never NaN', () => {
    for (const failures of [Number.NaN, -2, 1.5, undefined as unknown as number]) {
      const result = boardResult(board({ failures }), { kind: 'failed', code: 'timeout' }, NOW);
      expect(result.failures, String(failures)).toBe(1);
    }
  });

  it('retries a board with no change on record at the next wave, not in a week', () => {
    // A new board whose first visit failed.
    const first = boardResult(board({ status: 'new' }), { kind: 'failed', code: 'http_500' }, NOW);
    expect(first).toMatchObject({ failures: 1, nextVisitAt: '2026-12-08T20:00:00.000Z' });
    expect(first).not.toHaveProperty('status');
    // From the seventh it is failing, and weekly.
    const seventh = boardResult(
      board({ status: 'new', failures: 6 }),
      { kind: 'failed', code: 'http_500' },
      NOW,
    );
    expect(seventh.nextVisitAt).toBe('2026-12-15T07:00:00.000Z');
    // A board read for months that never had a job is not new: weekly, as its tier says.
    const empty = boardResult(board({ status: 'ok' }), { kind: 'failed', code: 'http_500' }, NOW);
    expect(empty).toMatchObject({ tier: 'quiet', nextVisitAt: '2026-12-15T07:00:00.000Z' });
    // A board that last changed long ago keeps its weekly visit.
    const quiet = boardResult(
      board({ lastChangeAt: ago(60 * DAY) }),
      { kind: 'failed', code: 'http_500' },
      NOW,
    );
    expect(quiet).toMatchObject({ tier: 'quiet', nextVisitAt: '2026-12-15T07:00:00.000Z' });
  });

  it('keeps the open count true when a failed visit wrote jobs', () => {
    const result = boardResult(
      board({ status: 'new' }),
      { kind: 'failed', code: 'http_500', changed: true, open: 40 },
      NOW,
    );
    expect(result).toMatchObject({ open: 40, lastChangeAt: NOW.toISOString(), validator: null });
    expect(boardResult(board(), { kind: 'failed', code: 'http_500' }, NOW)).not.toHaveProperty(
      'open',
    );
  });

  it('counts nothing for a skipped visit: only the next wave', () => {
    expect(boardResult(board({ failures: 3, notNows: 4 }), { kind: 'skipped' }, NOW)).toEqual({
      nextVisitAt: '2026-12-08T20:00:00.000Z',
    });
  });

  it('counts nothing for "not now" but the visit itself', () => {
    expect(boardResult(board({ failures: 3 }), { kind: 'not_now' }, NOW)).toEqual({
      nextVisitAt: '2026-12-08T20:00:00.000Z',
      notNows: 1,
    });
    expect(
      boardResult(board({ failures: 3, notNows: NOT_NOW_PATIENCE - 1 }), { kind: 'not_now' }, NOW),
    ).toEqual({ nextVisitAt: '2026-12-08T20:00:00.000Z', notNows: NOT_NOW_PATIENCE });
    // A count that cannot be read starts again.
    for (const notNows of [Number.NaN, -3, 2.5]) {
      const result = boardResult(board({ notNows }), { kind: 'not_now' }, NOW);
      expect(result.notNows, String(notNows)).toBe(1);
    }
  });

  it('counts each "not now" after twelve in a row as failed, so a gone site cannot stay open for ever', () => {
    const result = boardResult(
      board({ notNows: NOT_NOW_PATIENCE, lastChangeAt: ago(60 * DAY) }),
      { kind: 'not_now' },
      NOW,
    );
    expect(result).toMatchObject({ failures: 1, lastError: NOT_NOW_CODE, tier: 'quiet' });
    // Still only "not now": the count is kept, so the next one counts too.
    expect(result).not.toHaveProperty('notNows');
    const seventh = boardResult(board({ failures: 6, notNows: 18 }), { kind: 'not_now' }, NOW);
    expect(seventh).toMatchObject({ status: 'failing', failingSince: NOW.toISOString() });
    const gone = boardResult(
      board({
        status: 'failing',
        failures: 11,
        notNows: 23,
        failingSince: ago(30 * DAY),
        failingFrom: 7,
      }),
      { kind: 'not_now' },
      NOW,
    );
    // Its jobs close, as nothing has confirmed them for weeks; the board is kept.
    expect(gone).toMatchObject({ status: 'failing', closeAll: 'board_failing' });
  });

  it('counts visits, not days: time with the catalog off is not the host’s silence', () => {
    // One 503, then nothing was visited for weeks: the next 429 is the second, not a failure.
    const result = boardResult(board({ notNows: 1 }), { kind: 'not_now' }, NOW);
    expect(result).toEqual({ nextVisitAt: '2026-12-08T20:00:00.000Z', notNows: 2 });
  });

  it('records what a visit wrote before a 429 or a refusal stopped it', () => {
    // Pages 1 and 2 wrote 40 jobs, page 3 answered 429.
    const wrote = { changed: true, open: 40 };
    expect(boardResult(board(), { kind: 'not_now', ...wrote }, NOW)).toEqual({
      nextVisitAt: '2026-12-08T20:00:00.000Z',
      notNows: 1,
      open: 40,
      lastChangeAt: NOW.toISOString(),
      // The saved validator no longer describes the table.
      validator: null,
    });
    expect(
      boardResult(board(), { kind: 'blocked', code: 'blocked_user_agent', ...wrote }, NOW),
    ).toMatchObject({
      status: 'blocked',
      open: 40,
      lastChangeAt: NOW.toISOString(),
      validator: null,
    });
    // The thirteenth "not now" in a row, counted as failed, records it too.
    expect(
      boardResult(board({ notNows: NOT_NOW_PATIENCE }), { kind: 'not_now', ...wrote }, NOW),
    ).toMatchObject({ failures: 1, open: 40, lastChangeAt: NOW.toISOString(), validator: null });
    // A long visit whose earlier run wrote jobs, and whose next run found the catalog off.
    expect(boardResult(board(), { kind: 'skipped', ...wrote }, NOW)).toEqual({
      nextVisitAt: '2026-12-08T20:00:00.000Z',
      open: 40,
      lastChangeAt: NOW.toISOString(),
      validator: null,
    });
    // Nothing written: nothing recorded.
    const nothing = boardResult(board(), { kind: 'not_now' }, NOW);
    expect(nothing).not.toHaveProperty('validator');
    expect(nothing).not.toHaveProperty('open');
  });

  it('does not push a visit that was not due later when another kind of visit fails', () => {
    // A quiet board due in two days; a visit for a person's link times out today.
    const due = new Date(NOW.getTime() + 2 * DAY).toISOString();
    const result = boardResult(
      board({ lastChangeAt: ago(60 * DAY), nextVisitAt: due }),
      { kind: 'failed', code: 'timeout' },
      NOW,
    );
    expect(result).toMatchObject({ failures: 1, tier: 'quiet' });
    expect(result).not.toHaveProperty('nextVisitAt');
    // Its own due visit that fails goes by its tier, as before.
    const own = boardResult(
      board({ lastChangeAt: ago(60 * DAY), nextVisitAt: ago(60_000) }),
      { kind: 'failed', code: 'timeout' },
      NOW,
    );
    expect(own.nextVisitAt).toBe('2026-12-15T07:00:00.000Z');
    // Not for a board this visit made blocked or failing: a site that refuses us is tried
    // weekly, no sooner.
    const refused = boardResult(
      board({ lastChangeAt: ago(60 * DAY), nextVisitAt: due }),
      { kind: 'blocked', code: 'blocked_user_agent' },
      NOW,
    );
    expect(refused).toMatchObject({ status: 'blocked', nextVisitAt: '2026-12-15T07:00:00.000Z' });
    // A sooner retry than what is stored is still taken.
    const hot = boardResult(
      board({ lastChangeAt: ago(DAY), nextVisitAt: due }),
      { kind: 'failed', code: 'timeout' },
      NOW,
    );
    expect(hot.nextVisitAt).toBe('2026-12-08T20:00:00.000Z');
  });

  it('never brings the next visit forward when the site did not answer or was not asked', () => {
    // A quiet board due in six days gets a description visit, and its host answers 429.
    const due = new Date(NOW.getTime() + 6 * DAY).toISOString();
    expect(boardResult(board({ nextVisitAt: due }), { kind: 'not_now' }, NOW)).toEqual({
      notNows: 1,
    });
    expect(boardResult(board({ nextVisitAt: due }), { kind: 'skipped' }, NOW)).toEqual({});
    // A board that was due (or whose time cannot be read) is tried at the next wave.
    for (const nextVisitAt of [ago(DAY), 'soon']) {
      expect(boardResult(board({ nextVisitAt }), { kind: 'skipped' }, NOW)).toEqual({
        nextVisitAt: '2026-12-08T20:00:00.000Z',
      });
    }
  });

  it('tries a failing or blocked board’s unanswered try again at the next three waves, then counts it failed', () => {
    const failing = (notNows: number) =>
      boardResult(
        board({
          status: 'failing',
          failures: 8,
          failingSince: ago(9 * DAY),
          failingFrom: 7,
          notNows,
        }),
        { kind: 'not_now' },
        NOW,
      );
    // Its weekly try met a 429 (our own traffic at that wave, perhaps): no failed visit.
    for (const before of [0, 1, 2]) {
      expect(failing(before)).toEqual({
        nextVisitAt: '2026-12-08T20:00:00.000Z',
        notNows: before + 1,
      });
    }
    // Unanswered every time: that try failed, the board is back on its weekly visit, and the
    // next try has its retries again.
    expect(failing(3)).toMatchObject({
      failures: 9,
      lastError: NOT_NOW_CODE,
      nextVisitAt: '2026-12-15T07:00:00.000Z',
      notNows: 0,
    });
    // A blocked board's monthly try, the same.
    const blocked = (notNows: number) =>
      boardResult(
        board({
          status: 'blocked',
          failures: 6,
          failingSince: ago(70 * DAY),
          failingFrom: 1,
          notNows,
        }),
        { kind: 'not_now' },
        NOW,
      );
    expect(blocked(0)).toEqual({ nextVisitAt: '2026-12-08T20:00:00.000Z', notNows: 1 });
    expect(blocked(3)).toMatchObject({ status: 'blocked', failures: 7, notNows: 0 });
    expect(Date.parse(blocked(3).nextVisitAt as string) - NOW.getTime()).toBeGreaterThan(29 * DAY);
    // A count left over from before it was failing: counted, and the retries start again.
    expect(failing(19)).toMatchObject({ failures: 9, notNows: 0 });
    // The visit that makes a healthy board failing through "not now" alone starts them too, so
    // its first weekly try is retried like any other.
    const turned = boardResult(board({ failures: 6, notNows: 12 }), { kind: 'not_now' }, NOW);
    expect(turned).toMatchObject({ status: 'failing', failures: 7, notNows: 0 });
    // A healthy board that is not failing yet keeps its count, so the next one counts too.
    expect(
      boardResult(board({ failures: 2, notNows: 12 }), { kind: 'not_now' }, NOW),
    ).not.toHaveProperty('notNows');
  });

  it('records the close of a gone board’s jobs as a change, when it had any', () => {
    const gone = (open: number) =>
      boardResult(
        board({
          status: 'blocked',
          failures: 5,
          failingSince: ago(35 * DAY),
          failingFrom: 1,
          open,
        }),
        { kind: 'blocked', code: 'blocked_user_agent' },
        NOW,
      );
    expect(gone(40)).toMatchObject({ closeAll: 'board_blocked', lastChangeAt: NOW.toISOString() });
    // The monthly try after that has nothing left to close.
    expect(gone(0).closeAll).toBe('board_blocked');
    expect(gone(0)).not.toHaveProperty('lastChangeAt');
    // A count that is not known may be some.
    const { open: _, ...unknown } = board({
      status: 'blocked',
      failures: 5,
      failingSince: ago(35 * DAY),
      failingFrom: 1,
      open: 1,
    });
    expect(
      boardResult(unknown, { kind: 'blocked', code: 'blocked_user_agent' }, NOW),
    ).toMatchObject({ closeAll: 'board_blocked', lastChangeAt: NOW.toISOString() });
  });

  it('forgets "not now" as soon as the host answers anything else', () => {
    const count = { notNows: 5 };
    expect(boardResult(board(count), read(), NOW).notNows).toBeNull();
    expect(boardResult(board(count), { kind: 'failed', code: 'http_500' }, NOW).notNows).toBeNull();
    expect(
      boardResult(board(count), { kind: 'blocked', code: 'blocked_user_agent' }, NOW).notNows,
    ).toBeNull();
    // A skipped visit asked nothing of the host.
    expect(boardResult(board(count), { kind: 'skipped' }, NOW)).not.toHaveProperty('notNows');
  });

  it('leaves an opted-out board with no open jobs and no validator after its closing visit', () => {
    expect(boardResult(board({ status: 'opted_out' }), { kind: 'closed_out' }, NOW)).toEqual({
      lastVisitAt: NOW.toISOString(),
      lastChangeAt: NOW.toISOString(),
      validator: null,
      open: 0,
    });
  });

  it('uses the board’s own country for its waves', () => {
    const result = boardResult(board({ homeCountry: 'IN' }), read({ changed: true }), NOW);
    // 07:10 UTC is 12:40 PM in India: the 3 PM wave, 09:30 UTC.
    expect(result.nextVisitAt).toBe('2026-12-08T09:30:00.000Z');
  });
});

describe('the adapter’s trip and the lane (#372)', () => {
  it('trips an adapter only on over 20% format failures, at least 20, on at least 5 boards', () => {
    expect(adapterTrips({ visits: 90, formatFailures: 20, failedBoards: 5 })).toBe(true);
    // Exactly 20% is not "over".
    expect(adapterTrips({ visits: 100, formatFailures: 20, failedBoards: 5 })).toBe(false);
    expect(adapterTrips({ visits: 40, formatFailures: 19, failedBoards: 9 })).toBe(false);
    // One odd board cannot switch a platform off.
    expect(adapterTrips({ visits: 40, formatFailures: 30, failedBoards: 4 })).toBe(false);
    expect(adapterTrips({ visits: 0, formatFailures: 0, failedBoards: 0 })).toBe(false);
  });

  it('gives the lane’s next slot: a gap after the last one taken, never during a back-off', () => {
    const at = (ms: number) => NOW.getTime() + ms;
    expect(laneSlot(undefined, 1000, NOW)).toBe(at(0));
    expect(laneSlot({}, 1000, NOW)).toBe(at(0));
    expect(laneSlot({ lastRequestAt: ago(400) }, 1000, NOW)).toBe(at(600));
    expect(laneSlot({ lastRequestAt: ago(5000) }, 1000, NOW)).toBe(at(0));
    // #452: a slot another runner took ahead of now is waited out too: the next is a gap later.
    const ahead = new Date(at(1500)).toISOString();
    expect(laneSlot({ lastRequestAt: ahead }, 1000, NOW)).toBe(at(2500));
    // A back-off: no slot at all, so the runner stops for the lane (as before its first request).
    const waitUntil = new Date(at(90_000)).toISOString();
    expect(laneSlot({ lastRequestAt: ago(400), waitUntil }, 1000, NOW)).toBe('waiting');
    expect(laneSlot({ waitUntil: ago(1) }, 1000, NOW)).toBe(at(0));
    // A back-off longer than any we write (a bad write) is not obeyed at all.
    expect(laneSlot({ waitUntil: '2099-01-01T00:00:00Z' }, 1000, NOW)).toBe(at(0));
    // A gap that is not a number above zero is the default gap, never none.
    expect(laneSlot({ lastRequestAt: ago(100) }, Number.NaN, NOW)).toBe(at(DEFAULT_GAP_MS - 100));
    expect(laneSlot({ lastRequestAt: ago(100) }, -5, NOW)).toBe(at(DEFAULT_GAP_MS - 100));
    expect(laneSlot({ lastRequestAt: ago(100) }, 0, NOW)).toBe(at(DEFAULT_GAP_MS - 100));
    expect(laneSlot({ lastRequestAt: ago(100) }, Number.POSITIVE_INFINITY, NOW)).toBe(at(900));
    // No gap is longer than the longest back-off.
    expect(laneSlot({ lastRequestAt: NOW.toISOString() }, 1e12, NOW)).toBe(at(BACKOFF.maxMs));
    // A slot further ahead than any runners could have queued (a bad write, a clock far ahead)
    // holds nothing up: the lane is never stopped for longer than a few gaps.
    const far = new Date(at(LANE_AHEAD_GAPS * 1000 + 1)).toISOString();
    expect(laneSlot({ lastRequestAt: far }, 1000, NOW)).toBe(at(0));
    const edge = new Date(at(LANE_AHEAD_GAPS * 1000)).toISOString();
    expect(laneSlot({ lastRequestAt: edge }, 1000, NOW)).toBe(at((LANE_AHEAD_GAPS + 1) * 1000));
    expect(laneSlot({ lastRequestAt: '2099-01-01T00:00:00Z' }, 1000, NOW)).toBe(at(0));
    // A time that cannot be read holds nothing up.
    expect(laneSlot({ lastRequestAt: 'soon', waitUntil: 'later' }, 1000, NOW)).toBe(at(0));
  });

  it('backs off as the site asks, between a minute and a day', () => {
    const wait = (retryAfter?: string | null) =>
      backoffUntil(NOW, retryAfter).getTime() - NOW.getTime();
    expect(wait()).toBe(BACKOFF.defaultMs);
    expect(wait(null)).toBe(BACKOFF.defaultMs);
    expect(wait('nonsense')).toBe(BACKOFF.defaultMs);
    expect(wait('120')).toBe(120_000);
    expect(wait(' 600 ')).toBe(600_000);
    expect(wait('1')).toBe(BACKOFF.minMs);
    expect(wait('0')).toBe(BACKOFF.minMs);
    expect(wait('999999')).toBe(BACKOFF.maxMs);
    // Any number is seconds: six hours is obeyed, a long run of digits is the most, a fraction counts.
    expect(wait('21600')).toBe(6 * 60 * 60_000);
    expect(wait('99999999999')).toBe(BACKOFF.maxMs);
    expect(wait('120.5')).toBe(120_500);
    // Not a number and not an HTTP date: the default, never a date `Date.parse` makes up.
    for (const odd of ['+120', '-5', '1.', 'abc 12']) {
      expect(wait(odd), odd).toBe(BACKOFF.defaultMs);
    }
    expect(wait(new Date(NOW.getTime() + 30 * 60_000).toUTCString())).toBe(30 * 60_000);
    // A date in the past: the least wait.
    expect(wait(new Date(NOW.getTime() - 60_000).toUTCString())).toBe(BACKOFF.minMs);
  });

  it('saves its place after about 100 seconds', () => {
    expect(overBudget(0, VISIT_BUDGET_MS - 1)).toBe(false);
    expect(overBudget(0, VISIT_BUDGET_MS)).toBe(true);
  });
});

describe('a list that gives the same values in another order (#380)', () => {
  const options = { wantsDescription: () => true, classify: READERS.read };
  /** A seeded shuffle, so a failure names the order that broke it. */
  const shuffled = <T>(items: readonly T[], seed: number): T[] => {
    const out = [...items];
    let state = seed;
    for (let i = out.length - 1; i > 0; i--) {
      state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
      const j = state % (i + 1);
      [out[i], out[j]] = [out[j] as T, out[i] as T];
    }
    return out;
  };
  const CASES: Partial<ExtractedJob>[] = [
    { locations: [{ text: 'London, UK' }, { text: 'New York, NY' }] },
    {
      locations: [{ text: 'London, UK' }, { text: 'New York, NY' }],
      description: 'Hybrid role. Salary £60,000 - £80,000.',
    },
    {
      locations: [{ text: 'Remote - US' }, { text: 'Remote - Canada' }, { text: 'Toronto' }],
      workplace: 'remote',
      description: 'Work from anywhere in the US or Canada.',
    },
    {
      locations: [
        { text: 'Bengaluru, India' },
        { text: 'Pune, India' },
        { text: 'Hyderabad, India' },
        { text: 'Remote, India' },
      ],
      description: 'CTC: 12-18 LPA',
    },
  ];

  it.each(CASES.map((over, i) => [i, over] as const))(
    'never rewrites job %i listed again with its places shuffled',
    (_i, over) => {
      const first = listed('1', over);
      const [write] = diffListed([first], new Map(), SOURCE, NOW, options).writes;
      const stored = write?.job as CatalogJob;
      for (let visit = 1; visit <= 12; visit++) {
        const again = { ...first, locations: shuffled(first.locations, visit) };
        const at = new Date(NOW.getTime() + visit * DAY);
        const diff = diffListed([again], byId(stored), SOURCE, at, options);
        expect(diff.writes).toEqual([]);
        expect(diff.reclassified).toEqual([]);
      }
    },
  );

  it('keeps the same 20 of more distinct places than are stored, whatever their order', () => {
    // 13 feed places (one listed twice) that the packs split into 24 distinct cities.
    const pairs = [
      'London, UK; Manchester, UK',
      'Edinburgh, UK; Bristol, UK',
      'Leeds, UK; Glasgow, UK',
      'New York, NY; Austin, TX',
      'Seattle, WA; Boston, MA',
      'Chicago, IL; Denver, CO',
      'San Francisco, CA; Atlanta, GA',
      'Dallas, TX; Miami, FL',
      'Bangalore, India; Pune, India',
      'Hyderabad, India; Chennai, India',
      'Mumbai, India; Delhi, India',
      'Noida, India; Kolkata, India',
      'London, UK; Manchester, UK',
    ];
    const first = listed('1', { locations: pairs.map((text) => ({ text })) });
    const [write] = diffListed([first], new Map(), SOURCE, NOW, options).writes;
    const stored = write?.job as CatalogJob;
    expect(stored.locations).toHaveLength(20);
    expect(new Set(stored.locations.map((place) => place.text)).size).toBe(20);
    for (let visit = 1; visit <= 6; visit++) {
      const again = { ...first, locations: shuffled(first.locations, visit * 7) };
      const at = new Date(NOW.getTime() + visit * DAY);
      const diff = diffListed([again], byId(stored), SOURCE, at, options);
      expect(diff).toMatchObject({ writes: [], reclassified: [], unchanged: 1 });
    }
  });

  it('reads a value stored empty as one stored not at all', () => {
    const first = listed('1', { locations: [{ text: 'Somewhere' }], description: 'The text.' });
    const [write] = diffListed([first], new Map(), SOURCE, NOW, options).writes;
    const job = write?.job as CatalogJob;
    expect(job.remoteCountries).toBeUndefined();
    // As an item written by hand, or by another writer, may hold it.
    const stored = { ...job, remoteCountries: [] as string[] };
    const diff = diffListed([first], byId(stored), SOURCE, NOW, options);
    expect(diff).toMatchObject({ writes: [], reclassified: [], unchanged: 1 });
  });

  it('keeps a job whose remote countries the description gave, its places reversed', () => {
    const first = listed('1', {
      locations: [{ text: 'Remote' }, { text: 'Anywhere' }],
      workplace: 'remote',
      description: 'The text.',
    });
    const [write] = diffListed([first], new Map(), SOURCE, NOW, options).writes;
    const stored = {
      ...(write?.job as CatalogJob),
      detail: { state: 'fetched' as const },
      remoteCountries: ['IN', 'GB'],
    };
    const reversed = { ...first, locations: [...first.locations].reverse() };
    // The same places in another order: no rewrite.
    const same = diffListed([reversed], byId(stored), SOURCE, NOW, options);
    expect(same).toMatchObject({ writes: [], reclassified: [], unchanged: 1 });
    // Another change, the same places reversed: the description's remote countries are kept.
    const moved = diffListed(
      [{ ...reversed, jobUrl: `${first.jobUrl}-moved` }],
      byId(stored),
      SOURCE,
      NOW,
      options,
    );
    expect(moved.writes[0]?.job.remoteCountries).toEqual(['IN', 'GB']);
  });
});

describe('a job the readers throw on (#380)', () => {
  const classify: typeof READERS.read = (job, employer) => {
    if (job.title.startsWith('Broken')) throw new Error('a reader failed');
    return READERS.read(job, employer);
  };
  const options = { wantsDescription: () => true, classify, reread: READERS.reread };
  /** As the readers read it before they broke: the title without its mark. */
  const readFixed = {
    ...options,
    classify: ((job, employer) =>
      READERS.read(
        { ...job, title: job.title.replace('Broken ', '') },
        employer,
      )) as typeof READERS.read,
  };

  it('is not written when new, but counted and seen, and the rest of the list is read', () => {
    const diff = diffListed(
      [listed('1'), listed('2', { title: 'Broken' })],
      new Map(),
      SOURCE,
      NOW,
      options,
    );
    expect(diff.writes.map((w) => w.job.jobId)).toEqual(['job-1']);
    // Not held open: an adapter that skips unchanged pages must be told (`unreadNotOpen`).
    expect(diff).toMatchObject({
      unread: 1,
      unreadNotOpen: 1,
      unchanged: 0,
      seen: ['job-1', 'job-2'],
    });
  });

  it('is not written when changed, reopened or unchanged, and is seen, so never closed', () => {
    const job = listed('1', {
      title: 'Broken Senior Software Engineer',
      locations: [{ text: 'Pune, India' }],
      description: 'Hybrid role. CTC: 12-18 LPA',
    });
    const stored = diffListed([job], new Map(), SOURCE, NOW, readFixed).writes[0]
      ?.job as CatalogJob;
    const moved = { ...job, jobUrl: `${job.jobUrl}-moved` };
    const closed = { ...stored, closedAt: ago(DAY), closedReason: 'not_listed' as const };
    for (const [listing, old, notOpen] of [
      [moved, stored, 0],
      [job, closed, 1],
      [job, stored, 0],
    ] as const) {
      const diff = diffListed([listing], byId(old), SOURCE, NOW, options);
      expect(diff).toMatchObject({
        writes: [],
        reclassified: [],
        unread: 1,
        unreadNotOpen: notOpen,
        seen: ['job-1'],
      });
    }
  });

  it('is written as a change by the first visit that can read it: a move and a new workplace', () => {
    const london = listed('1', {
      title: 'Broken Software Engineer',
      locations: [{ text: 'London, UK' }],
      description: 'In the office.',
    });
    const stored = diffListed([london], new Map(), SOURCE, NOW, readFixed).writes[0]
      ?.job as CatalogJob;
    const manchester = {
      ...london,
      locations: [{ text: 'Manchester, UK' }],
      workplace: 'remote' as const,
      description: 'Remote, from anywhere in the UK.',
    };
    // Broken: nothing written, the stored job as it was (its hash too).
    const thrown = diffListed([manchester], byId(stored), SOURCE, NOW, options);
    expect(thrown).toMatchObject({ writes: [], unread: 1 });
    // Fixed: the change is seen, and written whole.
    const read = diffListed([manchester], byId(stored), SOURCE, NOW, readFixed);
    expect(read.unread).toBe(0);
    const written = read.writes[0]?.job as CatalogJob;
    expect(read.writes[0]?.kind).toBe('changed');
    expect(written.locations.map((place) => place.text)).toEqual(['Manchester, UK']);
    expect(written).toMatchObject({ workplace: 'remote', rev: stored.rev + 1 });
    const fresh = diffListed([manchester], new Map(), SOURCE, NOW, readFixed).writes[0]?.job;
    expect(written.dupKey).toBe(fresh?.dupKey);
    expect(written.dupKey).not.toBe(stored.dupKey);
    expect(written.contentHash).not.toBe(stored.contentHash);
  });

  it('writes nothing visit after visit when the feed’s country changed, so its rev stays', () => {
    const job = listed('1', { title: 'Broken Engineer', locations: [{ text: 'London, UK' }] });
    let stored = diffListed([job], new Map(), SOURCE, NOW, readFixed).writes[0]?.job as CatalogJob;
    const abroad = { ...job, locations: [{ text: 'Berlin, Germany', country: 'DE' }] };
    for (let visit = 0; visit < 4; visit++) {
      const diff = diffListed([abroad], byId(stored), SOURCE, NOW, options);
      expect(diff.writes).toEqual([]);
      stored = diff.writes[0]?.job ?? stored;
    }
    expect(stored.rev).toBe(1);
  });

  it('counts a job listed unchanged without its text whose reading again throws as unread', () => {
    const job = listed('1', { title: 'Software Engineer', description: 'Hybrid role.' });
    const stored = diffListed([job], new Map(), SOURCE, NOW, options).writes[0]?.job as CatalogJob;
    const { description: _d, ...withoutText } = job;
    // Stored by an older reading, so the list visit reads it again.
    const older = { ...stored, field: 'unclassified', occ: { method: 'none', confidence: 0 } };
    const diff = diffListed([withoutText], byId(older as CatalogJob), SOURCE, NOW, {
      ...options,
      reread: () => {
        throw new Error('a reader failed');
      },
    });
    expect(diff).toMatchObject({ writes: [], reclassified: [], unread: 1, seen: ['job-1'] });
  });
});

describe('a job listed without the text its stored values came from (#380)', () => {
  const options = { classify: READERS.read, reread: READERS.reread, wantsDescription: () => true };
  const withText = listed('1', {
    locations: [{ text: 'Pune, India' }],
    description: 'Hybrid role. CTC: 12-18 LPA',
  });
  const [write] = diffListed([withText], new Map(), SOURCE, NOW, options).writes;
  const stored = write?.job as CatalogJob;
  const { description: _d, ...withoutText } = withText;

  it('keeps what came from the text, and is not rewritten again and again', () => {
    expect(stored).toMatchObject({ workplace: 'hybrid', salary: { basis: 'ctc' } });
    const diff = diffListed([withoutText], byId(stored), SOURCE, NOW, options);
    expect(diff).toMatchObject({ writes: [], reclassified: [], unchanged: 1 });
  });

  it('reads the title again as a reclassify visit would, keeping the rest', () => {
    const { family: _f, level: _l, ...rest } = stored;
    const older = { ...rest, field: 'unclassified', occ: { method: 'none', confidence: 0 } };
    const diff = diffListed([withoutText], byId(older as CatalogJob), SOURCE, NOW, options);
    expect(diff.reclassified[0]).toMatchObject({
      field: 'it',
      workplace: 'hybrid',
      salary: { basis: 'ctc' },
      rev: stored.rev + 1,
    });
  });
});

describe('a job whose field a listing write changes (#381, after #380)', () => {
  it('keeps no facts of the field it had', () => {
    // The list carries the text, the same both times: only the field moves the facts.
    const text = 'Build services in Go.';
    const [write] = diffListed([listed('1', { description: text })], new Map(), SOURCE, NOW).writes;
    const stored = {
      ...(write?.job as CatalogJob),
      field: 'it',
      detail: { state: 'fetched' },
      facets: { skills: ['go'] },
    } as CatalogJob;
    // Read with no classifier: the changed listing is `unclassified` now.
    const [changed] = diffListed(
      [listed('1', { title: 'Barista', description: text })],
      byId(stored),
      SOURCE,
      NOW,
    ).writes;
    expect(changed?.job.field).toBe('unclassified');
    expect(changed?.job).not.toHaveProperty('facets');
  });
});
