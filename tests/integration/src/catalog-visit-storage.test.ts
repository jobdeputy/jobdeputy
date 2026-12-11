import { beforeAll, describe, expect, it } from 'vitest';
import type { FixedAccount } from './fixed-accounts.js';
import { account } from './fixed-setup.js';
import { callApi, stackOutputs } from './stack.js';

/**
 * #372, deployed: every write the visit worker makes, against the stack's real `catalog-boards`
 * and `catalog-jobs` tables and its bucket, through the dev-only POST /test/catalog-plan
 * (`storage`). The route walks them on boards, a lane and an adapter of its own, answers what it
 * read back, and removes what it made. This is where a wrong DynamoDB expression (a reserved
 * word, a missing path) or a missing permission shows.
 */
let api: string;
let caller: FixedAccount;
// biome-ignore lint/suspicious/noExplicitAny: the route's answer, compared field by field.
let walk: any;

beforeAll(async () => {
  api = (await stackOutputs()).ApiUrl ?? '';
  caller = account('spare');
  const res = await callApi(api, 'POST', 'test/catalog-plan', caller.accessToken, {
    case: 'storage',
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  walk = res.body;
}, 60_000);

describe('the visit worker’s storage (deployed, #372)', () => {
  it('takes a queued visit once, for its own ID and seq only', () => {
    expect(walk.take).toEqual({ otherSeq: false, otherVisit: false, first: true, again: false });
    expect(walk.running).toMatchObject({
      state: 'running',
      seq: walk.first.seq,
      visitId: walk.first.visitId,
      reason: 'schedule',
    });
    expect(Date.parse(walk.running.startedAt)).not.toBeNaN();
  });

  it('continues a long visit as the same visit with the next seq and its place', () => {
    expect(walk.next).toEqual({ visitId: walk.first.visitId, seq: walk.first.seq + 1 });
    expect(walk.continued).toMatchObject({
      state: 'queued',
      seq: walk.first.seq + 1,
      visitId: walk.first.visitId,
      reason: 'schedule',
      cursor: 'page:2',
    });
    // A queued visit is timed from `queuedAt`.
    expect(walk.continued).not.toHaveProperty('startedAt');
    expect(Date.parse(walk.continued.queuedAt)).toBeGreaterThanOrEqual(
      Date.parse(walk.running.queuedAt),
    );
  });

  it('lets only the visit’s holder continue or end it', () => {
    expect(walk.stale).toEqual({
      continue: null,
      endQueued: 'lost',
      takeNext: true,
      endOldSeq: 'lost',
    });
    expect(walk.endedTwice).toBe('lost');
  });

  it('ends a visit with the board’s whole result', () => {
    expect(walk.ended).toBe('ended');
    const { failing } = walk.sent;
    // Idle again, with nothing of the visit left but when it ended.
    const { endedAt, ...visit } = walk.afterFailing.visit;
    expect(visit).toEqual({ state: 'idle', seq: walk.next.seq });
    expect(Date.parse(endedAt)).not.toBeNaN();
    expect({ ...walk.afterFailing, visit: null }).toEqual({
      status: 'failing',
      tier: 'failing',
      visit: null,
      failures: 7,
      lastError: 'http_error',
      nextVisitAt: failing.nextVisitAt,
      lastVisitAt: failing.lastVisitAt,
      lastCompleteAt: failing.lastCompleteAt,
      lastChangeAt: failing.lastChangeAt,
      etag: null,
      listHash: failing.validator,
      // Only the open count changes.
      counts: { open: 2, detailsWanted: 0 },
      failingSince: failing.failingSince,
      failingFrom: 7,
      notNows: 2,
      pendingClose: failing.pendingClose,
    });
  });

  it('removes what a later result clears, and keeps one validator', () => {
    expect(walk.recovered).toBe('ended');
    expect(walk.afterOk).toMatchObject({
      status: 'ok',
      tier: 'hot',
      failures: 0,
      lastError: null,
      etag: 'W/"7"',
      listHash: null,
      counts: { open: 0, detailsWanted: 0 },
      failingSince: null,
      failingFrom: null,
      notNows: null,
      pendingClose: null,
      // Not in the result: as they were.
      nextVisitAt: walk.afterFailing.nextVisitAt,
      lastCompleteAt: walk.afterFailing.lastCompleteAt,
    });
    expect(walk.forgot).toBe('ended');
    expect(walk.afterForget).toMatchObject({ status: 'ok', etag: null, listHash: null });
  });

  it('never replaces a status a person set, and still writes the rest', () => {
    expect(walk.kept).toBe('status_kept');
    expect(walk.afterKept).toMatchObject({
      status: 'opted_out',
      counts: { open: 0, detailsWanted: 0 },
    });
    expect(walk.afterKept.visit).toMatchObject({ state: 'idle' });
  });

  it('writes nothing for a board that is not there', () => {
    expect(walk.missing).toEqual({ take: false, end: 'lost', board: null });
  });

  it('keeps a lane’s last request and its longest back-off', () => {
    expect(walk.lane.before).toBeNull();
    // #452: a slot is claimed only over the lane as read, and never while the lane waits.
    expect(walk.lane.claims.made).toEqual(walk.lane.claims.expected);
    // A timeout's mark is read back, and gone again once a visit has read the host.
    expect(walk.lane.timedOut.marked).toBe(walk.lane.timedOut.expected);
    expect(walk.lane.after).toEqual(walk.lane.expected);
  });

  it('counts an adapter’s hour, keeps only the boards the rule needs, and trips once', () => {
    // The route counts again if the UTC hour turned under it.
    expect(walk.adapterHour.oneHour).toBe(true);
    const { counted } = walk.adapterHour;
    expect(
      counted.map((c: Record<string, unknown>) => [c.visits, c.formatFailures, c.failedBoards]),
    ).toEqual([
      // The hour starts with a failure and its board, in one write.
      [1, 1, 1],
      [2, 1, 1],
      // The same board again: counted as a failure, not as another board.
      [3, 2, 1],
      [4, 3, 2],
      // A third board, with two kept.
      [5, 4, 2],
    ]);
    expect(counted[0].hour).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}$/);
    expect(walk.adapterHour).toMatchObject({
      trippedBefore: false,
      trip: true,
      tripAgain: false,
      tripped: true,
      cleared: true,
    });
    expect(walk.adapterHour.afterTrip).toMatchObject({ visits: 6, tripped: true });
  });

  it('guards every job write with `rev`, and reads a board’s closed jobs too', () => {
    expect(walk.jobWrites).toEqual({
      new: 'written',
      replay: 'stale',
      newer: 'written',
      older: 'stale',
      open: 0,
      all: [{ rev: 2, title: 'Test engineer', closed: true, remoteCountries: ['CA', 'US'] }],
    });
  });

  it('reads back a visit’s files, and reads a file that is gone as none', () => {
    expect(walk.fileReads).toEqual({
      placeBefore: null,
      pendingBefore: null,
      place: walk.sent.place,
      pending: walk.sent.pending,
      placeAfter: null,
      pendingAfter: null,
    });
  });
});
