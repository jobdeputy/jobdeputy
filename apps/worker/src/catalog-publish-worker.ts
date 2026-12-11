import { S3Client } from '@aws-sdk/client-s3';
import {
  type CatalogJob,
  CatalogJobRepository,
  CatalogSnapshotStore,
  catalogJobFromImage,
  documentClient,
} from '@jobdeputy/db';
import { CATALOG_PUBLISH_LOGGED, createLogger } from '@jobdeputy/shared';
import type { DynamoDBRecord, DynamoDBStreamEvent } from 'aws-lambda';
import {
  type PublishBatchDeps,
  PublishBatchError,
  publishBatch,
  type StreamChange,
} from './catalog-publish.js';

const logger = createLogger('catalog-publish');

/**
 * How long a batch that failed waits before it throws. The stream retries a failed batch at
 * once, as often as the event source allows: this wait is what makes those retries outlast a
 * fault of a few minutes (S3 not answering) instead of using them up in seconds.
 */
export const FAILED_BATCH_WAIT_MS = 15_000;

/** A stream record as a change. An image that is no whole job is thrown. */
export function changeOf(record: DynamoDBRecord): StreamChange {
  const { OldImage, NewImage, SequenceNumber, ApproximateCreationDateTime } = record.dynamodb ?? {};
  if (!SequenceNumber) throw new Error('A stream record has no sequence number');
  const job = (image: Record<string, unknown> | undefined): CatalogJob | undefined => {
    if (image === undefined) return undefined;
    const read = catalogJobFromImage(image);
    if (typeof read.boardKey !== 'string' || typeof read.jobId !== 'string') {
      throw new Error(`The stream record ${SequenceNumber} holds no job`);
    }
    if (typeof read.rev !== 'number' || typeof read.dupKey !== 'string' || !read.detail) {
      throw new Error(`The job ${read.jobId} of record ${SequenceNumber} is not whole`);
    }
    return read;
  };
  const old = job(OldImage);
  const next = job(NewImage);
  return {
    ...(old ? { old } : {}),
    ...(next ? { new: next } : {}),
    sequence: SequenceNumber,
    // Seconds since 1970, as the stream gives it.
    at: new Date((ApproximateCreationDateTime ?? 0) * 1000),
  };
}

let cached: PublishBatchDeps | undefined;

function publishDeps(): PublishBatchDeps {
  if (cached) return cached;
  const {
    CATALOG_JOBS_TABLE_NAME: jobsTable,
    DOCUMENTS_BUCKET_NAME: bucket,
    CATALOG_PUBLISH_TEST_BOARDS: testBoards,
  } = process.env;
  if (!jobsTable || !bucket) {
    throw new Error('CATALOG_JOBS_TABLE_NAME and DOCUMENTS_BUCKET_NAME must be set');
  }
  cached = {
    store: new CatalogSnapshotStore(new S3Client({}), bucket),
    jobs: new CatalogJobRepository(documentClient(), jobsTable),
    now: () => new Date(),
    // Personal and PR stacks only (infra tests keep it off the shared stacks and prod).
    testBoards: testBoards === '1',
  };
  return cached;
}

/**
 * #382: the consumer of the `catalog-jobs` stream (the one direct stream consumer, 0034: a
 * job's changes must stay in order). One line is logged per batch. A batch that fails is
 * thrown, after a wait, so the stream delivers it again; when its retries are used up the
 * event source sends where it stood to the failure queue, and the weekly repair makes the
 * files whole. A record that is no job is left out of its batch and logged as an error.
 */
export async function runBatch(
  event: DynamoDBStreamEvent,
  deps: PublishBatchDeps,
  wait: (ms: number) => Promise<void>,
): Promise<void> {
  // A record that is no job (an item written by hand, or by an older writer) is left out and
  // said: no retry would read it differently, and it must not cost the batch's other jobs.
  const changes: StreamChange[] = [];
  let unreadable = 0;
  for (const record of event.Records) {
    try {
      changes.push(changeOf(record));
    } catch (error) {
      unreadable += 1;
      logger.error('A record of the jobs’ stream is no job and was left out', {
        sequence: record.dynamodb?.SequenceNumber,
        keys: record.dynamodb?.Keys,
        error: error as Error,
      });
    }
  }
  try {
    const report = await publishBatch(deps, changes);
    logger.info(CATALOG_PUBLISH_LOGGED, { ...report, records: event.Records.length, unreadable });
  } catch (error) {
    const report = error instanceof PublishBatchError ? error.report : undefined;
    const causes = error instanceof PublishBatchError ? error.causes : [error];
    logger.error(CATALOG_PUBLISH_LOGGED, {
      ...report,
      records: event.Records.length,
      unreadable,
      error: causes.map((cause) => (cause instanceof Error ? cause.message : String(cause))),
    });
    // A damaged file fails at once every time: waiting would only be paid for.
    if (!(error instanceof PublishBatchError) || error.retryable) await wait(FAILED_BATCH_WAIT_MS);
    throw error;
  }
}

export const handler = (event: DynamoDBStreamEvent): Promise<void> =>
  runBatch(event, publishDeps(), (ms) => new Promise((resolve) => setTimeout(resolve, ms)));
