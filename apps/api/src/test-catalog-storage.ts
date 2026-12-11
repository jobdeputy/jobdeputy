import { randomUUID } from 'node:crypto';
import type {
  BoardVisit,
  CatalogBoard,
  CatalogBoardRepository,
  CatalogJob,
  CatalogJobRepository,
  CatalogVisitFiles,
  CatalogVisitStore,
  VisitEndWrite,
} from '@jobdeputy/db';
import { createLogger, TEST_BOARD_PREFIX, TEST_LANE_PREFIX } from '@jobdeputy/shared';

const logger = createLogger('api-test-catalog-storage');

/**
 * #372: the `storage` case of POST /test/catalog-plan. It walks every write the visit worker
 * makes (taking, continuing and ending a visit; the lane and the adapter's hour; a board's
 * jobs; the two files in S3) against the stack's real tables and bucket, on boards, a lane and
 * an adapter of its own (`jd-test-…`), and answers what it saw. The integration test compares
 * that with what the design says. Nothing reaches the visit queue: the Pipe skips test boards.
 */
export interface StorageWalkDeps {
  boards: Pick<
    CatalogBoardRepository,
    'putTestBoard' | 'deleteTestBoard' | 'getBoard' | 'requestVisit'
  >;
  visits: Pick<
    CatalogVisitStore,
    | 'takeVisit'
    | 'continueVisit'
    | 'endVisit'
    | 'lane'
    | 'claimRequest'
    | 'noteTimeout'
    | 'clearTimeout'
    | 'backOff'
    | 'countVisit'
    | 'tripAdapter'
    | 'adapterTripped'
    | 'clearAdapter'
    | 'expireTestAdapter'
  >;
  jobs: Pick<CatalogJobRepository, 'saveJob' | 'openJobs' | 'boardJobs'>;
  files: CatalogVisitFiles;
}

/** What the walk reads back of a board. */
const seen = (board: CatalogBoard | undefined) =>
  board && {
    status: board.status,
    tier: board.tier,
    visit: board.visit,
    failures: board.failures,
    lastError: board.lastError ?? null,
    nextVisitAt: board.nextVisitAt,
    lastVisitAt: board.lastVisitAt ?? null,
    lastCompleteAt: board.lastCompleteAt ?? null,
    lastChangeAt: board.lastChangeAt ?? null,
    etag: board.etag ?? null,
    listHash: board.listHash ?? null,
    counts: board.counts,
    failingSince: board.failingSince ?? null,
    failingFrom: board.failingFrom ?? null,
    notNows: board.notNows ?? null,
    pendingClose: board.pendingClose ?? null,
  };

const own = (visit: BoardVisit | undefined) => {
  if (visit?.visitId === undefined) throw new Error('The test board could not be queued');
  return { visitId: visit.visitId, seq: visit.seq };
};

/** Removes one thing the walk made. A failure is logged with what stays behind, never thrown. */
async function tidy(what: string, remove: () => Promise<unknown>): Promise<void> {
  await remove().catch((error: unknown) => {
    logger.error('Could not remove what the storage walk made', { what, error: error as Error });
  });
}

export async function storageWalk(deps: StorageWalkDeps) {
  const { boards, visits, jobs, files } = deps;
  const id = randomUUID();
  const boardKey = `${TEST_BOARD_PREFIX}${id}`;
  const closingKey = `${TEST_BOARD_PREFIX}${randomUUID()}`;
  const host = `${TEST_LANE_PREFIX}${id}.example.test`;
  const adapter = `${TEST_LANE_PREFIX}${id}`;
  const now = new Date();
  const at = now.toISOString();
  const later = new Date(now.getTime() + 3 * 60 * 60 * 1000).toISOString();
  const keys = { boardKey, closingKey, host, adapter };
  try {
    await boards.putTestBoard(boardKey, { status: 'ok', counts: { open: 1, detailsWanted: 0 } });
    await boards.putTestBoard(closingKey, {
      status: 'opted_out',
      counts: { open: 1, detailsWanted: 0 },
    });
    // A visit: taken once, continued, taken again, ended.
    const first = own(
      await boards.requestVisit(boardKey, { reason: 'schedule', seen: { state: 'idle', seq: 0 } }),
    );
    const take = {
      otherSeq: await visits.takeVisit(boardKey, { ...first, seq: first.seq + 1 }),
      otherVisit: await visits.takeVisit(boardKey, { ...first, visitId: randomUUID() }),
      first: await visits.takeVisit(boardKey, first),
      again: await visits.takeVisit(boardKey, first),
    };
    const running = (await boards.getBoard(boardKey))?.visit;
    const next = await visits.continueVisit(boardKey, first, 'page:2');
    const continued = (await boards.getBoard(boardKey))?.visit;
    if (!next) throw new Error('The visit could not be continued');
    const stale = {
      continue: (await visits.continueVisit(boardKey, first, 'page:3')) ?? null,
      // Queued again, not running: nothing to end yet, and the old seq never ends it.
      endQueued: await visits.endVisit(boardKey, next, { failures: 9 }),
      takeNext: await visits.takeVisit(boardKey, next),
      endOldSeq: await visits.endVisit(boardKey, first, { failures: 9 }),
    };
    const failing: VisitEndWrite = {
      status: 'failing',
      tier: 'failing',
      failures: 7,
      lastError: 'http_error',
      nextVisitAt: later,
      lastVisitAt: at,
      lastCompleteAt: at,
      lastChangeAt: at,
      validator: 'list:0123456789abcdef',
      open: 2,
      failingSince: at,
      failingFrom: 7,
      notNows: 2,
      pendingClose: { visitId: next.visitId, at, count: 2 },
    };
    const ended = await visits.endVisit(boardKey, next, failing);
    const afterFailing = seen(await boards.getBoard(boardKey));
    const endedTwice = await visits.endVisit(boardKey, next, { failures: 9 });

    // A second visit: every `null` removes its attribute, and an ETag replaces the list hash.
    const second = own(
      await boards.requestVisit(boardKey, {
        reason: 'schedule',
        seen: { state: 'idle', seq: next.seq },
      }),
    );
    await visits.takeVisit(boardKey, second);
    const recovered = await visits.endVisit(boardKey, second, {
      status: 'ok',
      tier: 'hot',
      failures: 0,
      lastError: null,
      validator: 'W/"7"',
      open: 0,
      failingSince: null,
      failingFrom: null,
      notNows: null,
      pendingClose: null,
    });
    const afterOk = seen(await boards.getBoard(boardKey));
    const third = own(
      await boards.requestVisit(boardKey, {
        reason: 'schedule',
        seen: { state: 'idle', seq: second.seq },
      }),
    );
    await visits.takeVisit(boardKey, third);
    const forgot = await visits.endVisit(boardKey, third, { validator: null });
    const afterForget = seen(await boards.getBoard(boardKey));

    // An opted-out board's closing visit proposes a status: the person's stays.
    const closing = own(
      await boards.requestVisit(closingKey, { reason: 'close', seen: { state: 'idle', seq: 0 } }),
    );
    await visits.takeVisit(closingKey, closing);
    const kept = await visits.endVisit(closingKey, closing, { status: 'ok', open: 0 });
    const afterKept = seen(await boards.getBoard(closingKey));

    // A board that is not there: nothing is written, and no item appears.
    const missingKey = `${TEST_BOARD_PREFIX}${randomUUID()}`;
    const missing = {
      take: await visits.takeVisit(missingKey, first),
      end: await visits.endVisit(missingKey, first, { status: 'ok', failures: 0 }),
      board: (await boards.getBoard(missingKey)) ?? null,
    };

    // The lane: a request's slot is claimed only over the lane as it was read (#452), never
    // while the lane waits; and a shorter back-off never shortens a longer one.
    const t0 = new Date(now.getTime() - 2000);
    const t1 = new Date(now.getTime() - 1000);
    const wait = new Date(now.getTime() + 15 * 60 * 1000);
    const laneBefore = (await visits.lane(host)) ?? null;
    const claims = [
      await visits.claimRequest(host, undefined, t0),
      // Read as none, but another runner's claim is there now.
      await visits.claimRequest(host, undefined, t1),
      await visits.claimRequest(host, t0.toISOString(), t1),
    ];
    await visits.backOff(host, wait);
    await visits.backOff(host, new Date(now.getTime() + 60 * 1000));
    claims.push(await visits.claimRequest(host, t1.toISOString(), now));
    // A timeout's mark, and its removal (once more, where there is none left to remove).
    await visits.noteTimeout(host, t1);
    const marked = (await visits.lane(host))?.timedOutAt ?? null;
    await visits.clearTimeout(host);
    await visits.clearTimeout(host);
    const lane = {
      before: laneBefore,
      timedOut: { marked, expected: t1.toISOString() },
      after: (await visits.lane(host)) ?? null,
      expected: { lastRequestAt: t1.toISOString(), waitUntil: wait.toISOString() },
      claims: { made: claims, expected: [true, false, true, false] },
    };

    // The adapter's hour: five visits, four failed on the format on three boards (two kept);
    // then tripped. The first is a failure, so every write of a failure's chain meets an item
    // with no hour and no boards yet on a real table. The counts start again when the UTC hour turns, so a walk that crossed the
    // turn counts once more, in the new hour.
    const countHour = async () => {
      // Should this run die before it clears the item, the item goes by itself in an hour.
      await visits.expireTestAdapter(adapter, 60 * 60);
      const counted = [
        await visits.countVisit(adapter, { boardKey, formatFailure: true }, 2),
        await visits.countVisit(adapter, { boardKey, formatFailure: false }, 2),
        await visits.countVisit(adapter, { boardKey, formatFailure: true }, 2),
        await visits.countVisit(adapter, { boardKey: closingKey, formatFailure: true }, 2),
        // A third board is not kept: the rule needs no more than it asked for.
        await visits.countVisit(adapter, { boardKey: missingKey, formatFailure: true }, 2),
      ];
      const trippedBefore = await visits.adapterTripped(adapter);
      const trip = await visits.tripAdapter(adapter);
      const tripAgain = await visits.tripAdapter(adapter);
      const tripped = await visits.adapterTripped(adapter);
      const afterTrip = await visits.countVisit(adapter, { boardKey, formatFailure: false }, 2);
      const oneHour = [...counted, afterTrip].every((count) => count.hour === counted[0]?.hour);
      return { counted, trippedBefore, trip, tripAgain, tripped, afterTrip, oneHour };
    };
    let adapterHour: Awaited<ReturnType<typeof countHour>> & { cleared?: boolean };
    try {
      adapterHour = await countHour();
      if (!adapterHour.oneHour) {
        await visits.clearAdapter(adapter);
        adapterHour = await countHour();
      }
    } finally {
      await tidy(`ADAPTER#${adapter}`, () => visits.clearAdapter(adapter));
    }
    adapterHour.cleared = !(await visits.adapterTripped(adapter));

    // A board's jobs: `rev` guards every write, and a visit reads the closed ones too. The job
    // is only ever written closed, with a time to live an hour ahead, so nothing of the test
    // can stay, even if this run dies half way (an open job has no time to live). It names no
    // country it is in, so it is never one the catalog publishes (0034); its string set is the
    // remote countries.
    const job: CatalogJob = {
      boardKey,
      jobId: `job-${id}`,
      title: 'Test engineer',
      companyName: 'JobDeputy test',
      locations: [],
      remoteCountries: ['US', 'CA'],
      jobUrl: `https://${host}/jobs/1`,
      source: { adapter: 'greenhouse' },
      field: 'unclassified',
      occ: { method: 'none', confidence: 0 },
      classifierVersion: 0,
      detail: { state: 'not_needed' },
      contentHash: 'hash',
      dupKey: 'jobdeputytest|testengineer|',
      firstSeenAt: at,
      changedAt: at,
      rev: 1,
      schemaVersion: 1,
    };
    const closed: CatalogJob = {
      ...job,
      closedAt: at,
      closedReason: 'not_listed',
      ttl: Math.floor(now.getTime() / 1000) + 60 * 60,
    };
    const jobWrites = {
      new: await jobs.saveJob({ ...closed, rev: 1 }),
      replay: await jobs.saveJob({ ...closed, rev: 1 }),
      newer: await jobs.saveJob({ ...closed, rev: 2 }),
      older: await jobs.saveJob({ ...closed, rev: 1, title: 'An older write' }),
      // No open job: the query for a board's open jobs leaves the closed one out.
      open: (await jobs.openJobs(boardKey)).length,
      all: (await jobs.boardJobs(boardKey)).map((j) => ({
        rev: j.rev,
        title: j.title,
        closed: j.closedAt !== undefined,
        remoteCountries: j.remoteCountries,
      })),
    };

    // The two files: what is saved is read back, and a file that is gone reads as none.
    const place = { at, seen: ['a', 'b'], changed: true };
    const pending = { visitId: first.visitId, at, jobIds: ['a', 'b', 'c'] };
    const fileReads: Record<string, unknown> = {
      placeBefore: (await files.readPlace(boardKey, first.visitId)) ?? null,
      pendingBefore: (await files.readPending(boardKey)) ?? null,
    };
    try {
      await files.savePlace(boardKey, first.visitId, place);
      await files.savePending(boardKey, pending);
      fileReads.place = (await files.readPlace(boardKey, first.visitId)) ?? null;
      fileReads.pending = (await files.readPending(boardKey)) ?? null;
    } finally {
      await tidy(`the place of ${boardKey}`, () => files.deletePlace(boardKey, first.visitId));
      await tidy(`the pending close of ${boardKey}`, () => files.deletePending(boardKey));
    }
    fileReads.placeAfter = (await files.readPlace(boardKey, first.visitId)) ?? null;
    fileReads.pendingAfter = (await files.readPending(boardKey)) ?? null;

    return {
      keys,
      first,
      next,
      take,
      running,
      continued,
      stale,
      ended,
      endedTwice,
      sent: { failing, place, pending },
      afterFailing,
      recovered,
      afterOk,
      forgot,
      afterForget,
      kept,
      afterKept,
      missing,
      lane,
      adapterHour,
      jobWrites,
      fileReads,
    };
  } finally {
    for (const key of [boardKey, closingKey]) {
      await tidy(key, () => boards.deleteTestBoard(key));
    }
  }
}
