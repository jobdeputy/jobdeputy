import { CATALOG_PUBLISH_RETRIES } from '@jobdeputy/shared';
import { Duration, type RemovalPolicy } from 'aws-cdk-lib';
import type { ITable, Table } from 'aws-cdk-lib/aws-dynamodb';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { StartingPosition } from 'aws-cdk-lib/aws-lambda';
import { DynamoEventSource, SqsDlq } from 'aws-cdk-lib/aws-lambda-event-sources';
import type { Bucket } from 'aws-cdk-lib/aws-s3';
import { Queue, QueueEncryption } from 'aws-cdk-lib/aws-sqs';
import { Construct } from 'constructs';
import { AppFunction } from './node-function.js';
import type { QueueHealth } from './queue-health.js';

export interface CatalogPublisherProps {
  /** The stack ID; the failure queue's name starts with it. */
  readonly namePrefix: string;
  /** `catalog-jobs`, with its stream of new and old images. */
  readonly jobs: Table;
  /** The bucket whose `catalog/` prefix holds the snapshots, the archive and the descriptions. */
  readonly bucket: Bucket;
  /** Shared stacks only: the failure queue is watched, and batches are gathered for longer. */
  readonly health?: QueueHealth | undefined;
  /**
   * Personal and PR stacks only (`CatalogVisits.visitCheck`): the dev test route's boards are
   * published too, so the integration test can read the files back.
   */
  readonly testBoards: boolean;
  readonly removalPolicy: RemovalPolicy;
}

/** The most stream records in one batch. */
export const PUBLISH_BATCH = 500;
/**
 * How long the stream gathers a batch on a shared stack. Each batch rewrites every file it
 * touches, so a longer wait is fewer writes; nobody needs a job in its file within minutes.
 */
export const PUBLISH_WINDOW = Duration.minutes(5);
/** On a personal or PR stack, where a test waits for the files. */
export const PUBLISH_WINDOW_TEST = Duration.seconds(5);
/**
 * How often a failed batch is tried again. The handler waits 15 seconds before it fails
 * (`FAILED_BATCH_WAIT_MS`), so these outlast a fault of ten minutes; after them the event
 * source records where the batch stood in the failure queue and goes on. (A damaged file
 * fails without the wait: its 40 tries take seconds.)
 */
export const PUBLISH_RETRIES = CATALOG_PUBLISH_RETRIES;

/**
 * #382 (docs/flows/catalog.md, "Publishing"): the publisher, the one function that reads a
 * table's stream directly (0034: a job's changes must arrive in order, which a queue does not
 * keep). Nothing here costs while the catalog is idle: Lambda's reads of a DynamoDB stream are
 * free, and no alarm is added (the failure queue is on the shared queue check).
 *
 * A batch is not split when it fails: a fault is nearly always the storage's, not one
 * record's, and splitting would turn one long fault into hundreds of failure messages. What
 * a given-up batch held is put right by the weekly repair.
 */
export class CatalogPublisher extends Construct {
  readonly fn: AppFunction;
  /** Where the event source records a batch it gave up (its place in the stream, no records). */
  readonly failureQueue: Queue;

  constructor(scope: Construct, id: string, props: CatalogPublisherProps) {
    super(scope, id);
    if (!props.jobs.tableStreamArn) throw new Error('CatalogPublisher needs the jobs stream.');
    const name = `${props.namePrefix}-catalog-publish`;
    this.failureQueue = new Queue(this, 'FailureQueue', {
      queueName: `${name}-failures`,
      retentionPeriod: Duration.days(14),
      encryption: QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
    });
    // Any message here is a batch that was not published.
    props.health?.watch(name, this.failureQueue, this.failureQueue);

    this.fn = new AppFunction(this, 'Fn', {
      entry: 'apps/worker/src/catalog-publish-worker.ts',
      // A batch reads and rewrites whole files (a shard holds up to about 50,000 jobs).
      timeout: Duration.minutes(5),
      memorySize: 1024,
      removalPolicy: props.removalPolicy,
      environment: {
        CATALOG_JOBS_TABLE_NAME: props.jobs.tableName,
        DOCUMENTS_BUCKET_NAME: props.bucket.bucketName,
        ...(props.testBoards ? { CATALOG_PUBLISH_TEST_BOARDS: '1' } : {}),
      },
    });
    this.fn.fn.addEventSource(
      new DynamoEventSource(props.jobs as ITable, {
        // From the oldest record the stream still holds (24 hours), so a deploy loses none.
        startingPosition: StartingPosition.TRIM_HORIZON,
        batchSize: PUBLISH_BATCH,
        maxBatchingWindow: props.health ? PUBLISH_WINDOW : PUBLISH_WINDOW_TEST,
        // One batch at a time per shard of the stream: a job's changes stay in order.
        parallelizationFactor: 1,
        bisectBatchOnError: false,
        // No age limit: one would drop, unread, every record older than it (the stream itself
        // keeps a record 24 hours). The retries alone bound a batch that keeps failing.
        retryAttempts: PUBLISH_RETRIES,
        onFailure: new SqsDlq(this.failureQueue),
      }),
    );
    // Asked whether an expired job is back, before its description is removed.
    props.jobs.grant(this.fn.fn, 'dynamodb:GetItem');
    this.fn.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['s3:GetObject', 's3:PutObject'],
        resources: [props.bucket.arnForObjects('catalog/snapshots/*')],
      }),
    );
    // The archive is only written.
    this.fn.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['s3:PutObject'],
        resources: [props.bucket.arnForObjects('catalog/archive/*')],
      }),
    );
    this.fn.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['s3:DeleteObject'],
        resources: [props.bucket.arnForObjects('catalog/descriptions/*')],
      }),
    );
    // To list the snapshots only: a file that is not there yet reads as "access denied", and
    // a listing of its key tells that from a real refusal (`CatalogSnapshotStore`).
    this.fn.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['s3:ListBucket'],
        resources: [props.bucket.bucketArn],
        conditions: { StringLike: { 's3:prefix': ['catalog/snapshots/*'] } },
      }),
    );
  }
}
