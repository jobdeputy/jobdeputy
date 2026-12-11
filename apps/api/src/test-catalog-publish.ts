import { randomUUID } from 'node:crypto';
import {
  EXPIRING_THROUGH_KEY,
  manifestKey,
  readLines,
  readManifest,
  readShard,
  readThrough,
  SnapshotDamagedError,
  shardKey,
  TEST_COUNTRY,
} from '@jobdeputy/catalog';
import type { CatalogJob, CatalogJobRepository, CatalogSnapshotStore } from '@jobdeputy/db';
import { createLogger, TEST_BOARD_PREFIX } from '@jobdeputy/shared';

const logger = createLogger('api-test-catalog-publish');

/**
 * Where the check's jobs are published: no country has the code `zz`, so no reader ever asks
 * for these files. They are in every file a job with no field and no family is in.
 */
export const PUBLISH_CHECK_PLACE = {
  country: TEST_COUNTRY,
  field: 'unclassified',
  family: 'none',
} as const;

export interface PublishCheckDeps {
  jobs: Pick<CatalogJobRepository, 'saveJob'>;
  store: Pick<CatalogSnapshotStore, 'get' | 'write'>;
  /** Starts the stack's own repair function, and does not wait for it. */
  repair: () => Promise<void>;
  now: () => Date;
}

/** The check's two jobs on a board of its own. */
function checkJob(boardKey: string, id: string, now: Date): CatalogJob {
  const slug = boardKey.slice('greenhouse:'.length);
  return {
    boardKey,
    jobId: `ats:${boardKey}:${id}`,
    externalId: id,
    title: `Publish check ${id}`,
    jobUrl: `https://boards.example.test/${slug}/jobs/${id}`,
    contentHash: `check-${id}`,
    locations: [{ text: 'Nowhere' }],
    countries: ['ZZ'],
    field: 'unclassified',
    occ: { method: 'none', confidence: 0 },
    classifierVersion: 0,
    firstSeenAt: now.toISOString(),
    changedAt: now.toISOString(),
    rev: 1,
    dupKey: `${slug}|publish check ${id}|nowhere`,
    detail: { state: 'not_needed' },
    source: { adapter: 'greenhouse' },
    schemaVersion: 1,
  } as CatalogJob;
}

/** A closed job, which the table itself removes an hour later. */
const closed = (job: CatalogJob, now: Date): CatalogJob => ({
  ...job,
  rev: job.rev + 1,
  changedAt: now.toISOString(),
  closedAt: now.toISOString(),
  closedReason: 'gone',
  ttl: Math.floor(now.getTime() / 1000) + 60 * 60,
});

/**
 * #382: the `publish` case of POST /test/catalog-plan, on personal and PR stacks, where the
 * publisher is told to publish test boards. It proves the deployed path a unit test cannot:
 * the jobs' stream, the publisher's permissions, and S3's conditional writes.
 *
 * - `put` writes two jobs on a board of its own.
 * - `read` answers which of them a reader of the files sees (committed lines only).
 * - `close` closes the first; `remove` closes both. Closed jobs expire in an hour.
 * - `damage` writes text that is no file over the check's files; `repair` starts the weekly
 *   repair, which removes such a file and builds it again from the table (the test waits for
 *   it by reading: `read` answers `damaged` until then). Together they prove the repair's own
 *   permissions: the pass over the table, the reads, and the three kinds of S3 call.
 */
export async function publishCheck(
  input: {
    step: 'put' | 'read' | 'close' | 'remove' | 'damage' | 'repair';
    boardKey?: string | undefined;
  },
  deps: PublishCheckDeps,
): Promise<Record<string, unknown>> {
  const now = deps.now();
  if (input.step === 'repair') {
    await deps.repair();
    return { started: true };
  }
  const boardKey = input.step === 'put' ? `${TEST_BOARD_PREFIX}${randomUUID()}` : input.boardKey;
  if (boardKey === undefined) throw new RangeError('This step needs the boardKey');
  const [first, second] = ['1', '2'].map((id) => checkJob(boardKey, id, now)) as [
    CatalogJob,
    CatalogJob,
  ];
  if (input.step === 'put') {
    const written = [await deps.jobs.saveJob(first), await deps.jobs.saveJob(second)];
    logger.info('Test publish jobs written', { boardKey, written });
    return { boardKey, written };
  }
  if (input.step === 'close') {
    return { boardKey, written: [await deps.jobs.saveJob(closed(first, now))] };
  }
  if (input.step === 'remove') {
    // Both: a run that stopped before `close` leaves nothing open (`stale` for one closed).
    const written = [
      await deps.jobs.saveJob(closed(first, now)),
      await deps.jobs.saveJob(closed(second, now)),
    ];
    return { boardKey, written };
  }
  const stored = await deps.store.get(
    manifestKey(PUBLISH_CHECK_PLACE.country, PUBLISH_CHECK_PLACE.field),
  );
  const family = stored
    ? readManifest(stored.text).families[PUBLISH_CHECK_PLACE.family]
    : undefined;
  if (input.step === 'damage') {
    const damaged = Object.keys(family?.files ?? {}).map((name) =>
      shardKey(PUBLISH_CHECK_PLACE, name),
    );
    for (const key of damaged) await deps.store.write(key, 'damaged by the publish check\n');
    return { boardKey, damaged };
  }
  const published: { externalId: string; rev: number }[] = [];
  for (const [name, { seq: committed }] of Object.entries(family?.files ?? {})) {
    const file = await deps.store.get(shardKey(PUBLISH_CHECK_PLACE, name));
    if (file === undefined) continue;
    let shard: ReturnType<typeof readShard>;
    try {
      shard = readShard(file.text);
    } catch (error) {
      // What `damage` wrote, until the repair has built the file again.
      if (!(error instanceof SnapshotDamagedError)) throw error;
      return { boardKey, seq: family?.seq ?? null, published: [], damaged: true };
    }
    // Everything a reader with no marker is told, of this board.
    for (const line of readLines(shard, committed, 0).fresh) {
      if (line.boardKey !== boardKey) continue;
      published.push({
        externalId: line.jobId.slice(line.jobId.lastIndexOf(':') + 1),
        rev: line.rev,
      });
    }
  }
  published.sort((a, b) => a.externalId.localeCompare(b.externalId));
  // The last day the repair archived ahead of expiry: there once a run has done that step.
  const archivedThrough = readThrough((await deps.store.get(EXPIRING_THROUGH_KEY))?.text) ?? null;
  return { boardKey, seq: family?.seq ?? null, published, archivedThrough };
}
