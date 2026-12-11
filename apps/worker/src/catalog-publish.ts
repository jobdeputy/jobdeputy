import {
  archiveKey,
  archiveLine,
  descriptionKey,
  type GroupChanges,
  groupChanges,
  publishGroups,
  SnapshotDamagedError,
  type SnapshotStore,
  unpublished,
} from '@jobdeputy/catalog';
import type { CatalogJob } from '@jobdeputy/db';
import { TEST_BOARD_PREFIX } from '@jobdeputy/shared';

/** One record of the jobs' stream: the job before and after, and where the record stands. */
export interface StreamChange {
  old?: CatalogJob;
  new?: CatalogJob;
  /** The stream's own ID of the record, unique in the whole stream. */
  id: string;
  /** When the change was made (the stream's time, to the second). */
  at: Date;
}

/** The snapshots' store, with the two writes that are not conditional. */
export interface PublishStore extends SnapshotStore {
  write(key: string, text: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface PublishBatchDeps {
  store: PublishStore;
  /** The table itself, asked whether an expired job is back. */
  jobs: { getJob(boardKey: string, jobId: string): Promise<CatalogJob | undefined> };
  now: () => Date;
  /** A personal or PR stack: the dev test route's boards are published too, for its test. */
  testBoards?: boolean;
}

/** What a batch did, logged as one line. */
export interface PublishBatchReport {
  records: number;
  /** Jobs the batch changed (a job's last record counts). */
  jobs: number;
  /** Countries and fields whose files the batch touched. */
  manifests: number;
  files: number;
  /** Times a conditional write was lost to another publisher and the work started again. */
  retries: number;
  /** Open jobs that are in no file: no country known, or a field or family that is no name. */
  noCountry: number;
  badName: number;
  /** Deleted jobs whose summaries went to the archive. */
  archived: number;
  descriptionsRemoved: number;
  /** Countries and fields that could not be published; the batch is then retried. */
  failed: string[];
}

/**
 * Thrown after everything else in the batch was done, so the stream retries the batch.
 * `retryable` is false when every cause is a damaged file, which no retry mends.
 */
export class PublishBatchError extends Error {
  constructor(
    readonly report: PublishBatchReport,
    readonly causes: unknown[],
  ) {
    super(`The publisher could not finish: ${report.failed.join(', ')}`);
    this.name = 'PublishBatchError';
  }

  get retryable(): boolean {
    // By name too: the store's own error for bytes that are not gzip has the same name.
    const damaged = (cause: unknown) =>
      cause instanceof SnapshotDamagedError ||
      (cause instanceof Error && cause.name === 'SnapshotDamagedError');
    return this.causes.some((cause) => !damaged(cause));
  }
}

/** How many table reads and S3 deletes run at once when expired jobs' descriptions go. */
const REMOVALS_AT_ONCE = 10;

/**
 * #382 (docs/flows/catalog.md, "Publishing"): applies one batch of the jobs' stream.
 *
 * 1. The snapshots: the batch's changes per country and field (`groupChanges`), each applied
 *    with conditional writes (`publishGroups`). One that fails does not stop the others.
 * 2. The archive: the summary of every job the batch deleted (a closed job's time to live),
 *    in one file named by the first such record, so a retry writes the same file.
 * 3. Descriptions: a deleted job's stored text is removed, after the table is read and holds
 *    no such job (a posting listed again reuses the path). The read and the delete are two
 *    steps: a job that comes back between them loses its text, which the weekly repair's
 *    check of description files asks for again.
 *
 * The archive is for statistics, and a job can be in more than one of its files: when the
 * stream is replayed from an older place in other batches, and because the weekly repair
 * archives every closed job ahead of its expiry, in one or two runs' files (`expiring.ts` in
 * `@jobdeputy/catalog`, a line with `expiresAt` and no `deletedAt`). Its readers keep one line per `jobId` and
 * `closedAt`, the one with `deletedAt` if there is one.
 *
 * Everything here can run twice: `rev` makes a replayed change nothing, and the two other
 * steps write or remove the same objects again. A failure is thrown at the end.
 */
export async function publishBatch(
  deps: PublishBatchDeps,
  changes: readonly StreamChange[],
): Promise<PublishBatchReport> {
  const report: PublishBatchReport = {
    records: changes.length,
    jobs: 0,
    manifests: 0,
    files: 0,
    retries: 0,
    noCountry: 0,
    badName: 0,
    archived: 0,
    descriptionsRemoved: 0,
    failed: [],
  };
  const causes: unknown[] = [];
  const options = { testBoards: deps.testBoards === true };

  // A job's last record in the batch says what it now is.
  const last = new Map<string, StreamChange>();
  for (const change of changes) {
    const job = change.new ?? change.old;
    if (job) last.set(`${job.boardKey}\u0000${job.jobId}`, change);
  }
  report.jobs = last.size;
  for (const { new: job } of last.values()) {
    const why = job && unpublished(job, options);
    if (why === 'no_country') report.noCountry += 1;
    if (why === 'bad_name') report.badName += 1;
  }

  const byManifest = new Map<string, GroupChanges[]>();
  for (const group of groupChanges(changes, options)) {
    const id = `${group.placement.country}/${group.placement.field}`;
    byManifest.set(id, [...(byManifest.get(id) ?? []), group]);
  }
  report.manifests = byManifest.size;
  for (const [id, groups] of byManifest) {
    const { country, field } = (groups[0] as GroupChanges).placement;
    try {
      const done = await publishGroups(deps.store, country, field, groups, deps.now());
      report.files += done.files;
      report.retries += done.retries;
    } catch (error) {
      report.failed.push(id);
      causes.push(error);
    }
  }

  // Deleted and not written again within the batch. The dev test route's boards are in no
  // statistics; their descriptions still go.
  const deleted = [...last.values()].filter((c) => c.new === undefined && c.old !== undefined);
  const expired = deleted.filter((c) => !c.old?.boardKey.startsWith(TEST_BOARD_PREFIX));
  const first = expired[0];
  if (first) {
    try {
      const lines = expired.map((c) =>
        JSON.stringify({ ...archiveLine(c.old as CatalogJob), deletedAt: c.at.toISOString() }),
      );
      await deps.store.write(archiveKey(first.at, first.id), `${lines.join('\n')}\n`);
      report.archived = expired.length;
    } catch (error) {
      report.failed.push('archive');
      causes.push(error);
    }
  }

  // A file may be left by a job no longer `fetched` (#381): one wanted again after a revision,
  // given up after its tries, or whose posting was found gone after its text was stored.
  const stored = deleted.filter(
    (c) =>
      c.old !== undefined &&
      (c.old.detail.state === 'fetched' ||
        // Wanted again with a text kept from before (not one never fetched).
        (c.old.detail.state === 'wanted' && c.old.descriptionHash !== undefined) ||
        c.old.detail.goneAt !== undefined ||
        c.old.detail.tries !== undefined),
  );
  for (let i = 0; i < stored.length; i += REMOVALS_AT_ONCE) {
    const results = await Promise.allSettled(
      stored.slice(i, i + REMOVALS_AT_ONCE).map(async ({ old }) => {
        const job = old as CatalogJob;
        if ((await deps.jobs.getJob(job.boardKey, job.jobId)) !== undefined) return false;
        await deps.store.remove(descriptionKey(job.boardKey, job.jobId));
        return true;
      }),
    );
    for (const result of results) {
      if (result.status === 'fulfilled') report.descriptionsRemoved += result.value ? 1 : 0;
      else causes.push(result.reason);
    }
  }
  if (causes.length > report.failed.length && !report.failed.includes('descriptions')) {
    report.failed.push('descriptions');
  }

  if (causes.length > 0) throw new PublishBatchError(report, causes);
  return report;
}
