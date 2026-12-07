import type { CatalogJob } from '@jobdeputy/shared';
import { describe, expect, it } from 'vitest';
import { contentHash, descriptionHash, type ExtractedJob } from '../src/job.js';
import {
  adapterTrips,
  BACKOFF,
  backoffUntil,
  boardResult,
  closedJob,
  closePlan,
  diffListed,
  dupKey,
  isExpired,
  laneWaitMs,
  overBudget,
  parseVisitMessage,
  repostedJob,
  takeDecision,
  UNCLASSIFIED,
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
    expect(diff).toEqual({ writes: [], unchanged: 1, seen: ['job-1'] });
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
    const retitled = diffListed([listed('1', { title: 'Engineer' })], byId(job), SOURCE, NOW);
    expect(retitled.writes[0]?.job.descriptionHash).toBe(job.descriptionHash);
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

  it('uses the classifier it is given', () => {
    const classify = () => ({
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
  });
});

describe('a repost (#372: within the 14 days a closed job is kept)', () => {
  const text = 'The same job, described the same way.';
  const original = closedJob(
    storedFrom(listed('1', { description: text })),
    new Date(NOW.getTime() - 5 * DAY),
    'not_listed',
  );

  it('points a new posting at the job it reposts and keeps its first-seen date', () => {
    const { writes } = diffListed(
      [listed('2', { description: text })],
      byId(original),
      SOURCE,
      NOW,
    );
    expect(writes[0]).toMatchObject({
      kind: 'new',
      job: { jobId: 'job-2', repostOf: 'job-1', firstSeenAt: original.firstSeenAt, rev: 1 },
    });
    // A repost of a repost still points at the first.
    const second = closedJob(
      writes[0]?.job as CatalogJob,
      new Date(NOW.getTime() - DAY),
      'not_listed',
    );
    const third = diffListed(
      [listed('3', { description: text })],
      byId(original, second),
      SOURCE,
      NOW,
    );
    expect(third.writes[0]?.job).toMatchObject({
      repostOf: 'job-1',
      firstSeenAt: original.firstSeenAt,
    });
  });

  it('needs the same title and city, the same description, and a job that is closed', () => {
    const candidate = (over: Partial<ExtractedJob>) =>
      diffListed([listed('2', { description: text, ...over })], byId(original), SOURCE, NOW)
        .writes[0]?.job;
    expect(candidate({ title: 'Data Engineer' })).not.toHaveProperty('repostOf');
    expect(
      candidate({ locations: [{ text: 'Leeds', city: 'Leeds', country: 'GB' }] }),
    ).not.toHaveProperty('repostOf');
    expect(candidate({ description: 'Another text.' })).not.toHaveProperty('repostOf');
    // No description in the list: nothing is called a repost.
    const { description: _, ...bare } = listed('2', { description: text });
    expect(diffListed([bare], byId(original), SOURCE, NOW).writes[0]?.job).not.toHaveProperty(
      'repostOf',
    );
    // Still open: two postings of one role, not a repost.
    const open = storedFrom(listed('1', { description: text }));
    expect(
      diffListed([listed('2', { description: text })], byId(open), SOURCE, NOW).writes[0]?.job,
    ).not.toHaveProperty('repostOf');
  });

  it('never matches a job past its time to live, or itself', () => {
    const old = closedJob(
      storedFrom(listed('1', { description: text })),
      new Date(NOW.getTime() - 15 * DAY),
      'not_listed',
    );
    const next = {
      jobId: 'job-2',
      dupKey: old.dupKey,
      descriptionHash: old.descriptionHash as string,
    };
    expect(repostedJob(next, [old], NOW)).toBeUndefined();
    expect(repostedJob({ ...next, jobId: 'job-1' }, [original], NOW)).toBeUndefined();
    expect(repostedJob(next, [original], NOW)?.jobId).toBe('job-1');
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
    discoveredAt: ago(90 * DAY),
    lastCompleteAt: ago(DAY),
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
      // 07:10 UTC is 2:10 AM in New York: the next night's wave.
      nextVisitAt: '2026-12-09T07:00:00.000Z',
      lastVisitAt: NOW.toISOString(),
      lastCompleteAt: NOW.toISOString(),
      validator: 'list:abc',
      open: 12,
    });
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
    });
    const seventh = boardResult(board({ failures: 6 }), { kind: 'failed', code: 'timeout' }, NOW);
    expect(seventh).toMatchObject({ status: 'failing', failures: 7, tier: 'failing' });
    // Weekly from then on, on the same wave.
    expect(seventh.nextVisitAt).toBe('2026-12-15T07:00:00.000Z');
    expect(seventh).not.toHaveProperty('closeAll');
  });

  it('records what a failed visit wrote before it failed', () => {
    const result = boardResult(board(), { kind: 'failed', code: 'http_500', changed: true }, NOW);
    expect(result).toMatchObject({ lastChangeAt: NOW.toISOString(), tier: 'hot' });
  });

  it('is blocked when the site refuses us, and stays blocked on a later failure', () => {
    const refused = boardResult(board(), { kind: 'blocked', code: 'blocked_user_agent' }, NOW);
    expect(refused).toMatchObject({ status: 'blocked', failures: 1, tier: 'failing' });
    const later = boardResult(
      board({ status: 'blocked', failures: 1 }),
      { kind: 'failed', code: 'timeout' },
      NOW,
    );
    expect(later).toMatchObject({ status: 'blocked', failures: 2, tier: 'failing' });
  });

  it('closes a board’s jobs after 30 days failing, and removes it', () => {
    const result = boardResult(
      board({ status: 'failing', failures: 9, lastCompleteAt: ago(30 * DAY) }),
      { kind: 'failed', code: 'http_404' },
      NOW,
    );
    expect(result).toMatchObject({
      status: 'removed',
      closeAll: 'board_failing',
      validator: null,
      open: 0,
      failures: 10,
    });
    expect(result).not.toHaveProperty('nextVisitAt');
    // A day short of 30: still tried.
    const sooner = boardResult(
      board({ status: 'failing', failures: 9, lastCompleteAt: ago(29 * DAY) }),
      { kind: 'failed', code: 'http_404' },
      NOW,
    );
    expect(sooner).not.toHaveProperty('closeAll');
    expect(sooner.status).toBe('failing');
  });

  it('closes a blocked board’s jobs after 30 days, and tries it monthly from then on', () => {
    const result = boardResult(
      board({ status: 'blocked', failures: 4, lastCompleteAt: ago(31 * DAY) }),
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
  });

  it('measures the 30 days from when the board was found if it was never read', () => {
    const never = (discoveredAt: string) => {
      const { lastCompleteAt: _, ...rest } = board({
        status: 'failing',
        failures: 9,
        discoveredAt,
      });
      return boardResult(rest, { kind: 'failed', code: 'http_404' }, NOW);
    };
    expect(never(ago(31 * DAY)).status).toBe('removed');
    expect(never(ago(3 * DAY)).status).toBe('failing');
  });

  it('does not close on a few failures of a board last read long ago', () => {
    // Not failing yet (under seven in a row): no close, whatever its last complete read.
    const result = boardResult(
      board({ failures: 2, lastCompleteAt: ago(60 * DAY) }),
      { kind: 'failed', code: 'timeout' },
      NOW,
    );
    expect(result).not.toHaveProperty('closeAll');
    expect(result).not.toHaveProperty('status');
  });

  it('counts nothing for "not now" or a skipped visit: only the next wave', () => {
    for (const kind of ['not_now', 'skipped'] as const) {
      expect(boardResult(board({ failures: 3 }), { kind }, NOW)).toEqual({
        nextVisitAt: '2026-12-08T20:00:00.000Z',
      });
    }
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

  it('waits out the gap since the lane’s last request, and its back-off', () => {
    expect(laneWaitMs(undefined, 1000, NOW)).toBe(0);
    expect(laneWaitMs({}, 1000, NOW)).toBe(0);
    expect(laneWaitMs({ lastRequestAt: ago(400) }, 1000, NOW)).toBe(600);
    expect(laneWaitMs({ lastRequestAt: ago(5000) }, 1000, NOW)).toBe(0);
    const waitUntil = new Date(NOW.getTime() + 90_000).toISOString();
    expect(laneWaitMs({ lastRequestAt: ago(400), waitUntil }, 1000, NOW)).toBe(90_000);
    expect(laneWaitMs({ waitUntil: ago(1) }, 1000, NOW)).toBe(0);
    // A time that cannot be read holds nothing up.
    expect(laneWaitMs({ lastRequestAt: 'soon', waitUntil: 'later' }, 1000, NOW)).toBe(0);
  });

  it('backs off as the site asks, between a minute and six hours', () => {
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
    expect(wait(new Date(NOW.getTime() + 30 * 60_000).toUTCString())).toBe(30 * 60_000);
    // A date in the past: the least wait.
    expect(wait(new Date(NOW.getTime() - 60_000).toUTCString())).toBe(BACKOFF.minMs);
  });

  it('saves its place after about 100 seconds', () => {
    expect(overBudget(0, VISIT_BUDGET_MS - 1)).toBe(false);
    expect(overBudget(0, VISIT_BUDGET_MS)).toBe(true);
  });
});
