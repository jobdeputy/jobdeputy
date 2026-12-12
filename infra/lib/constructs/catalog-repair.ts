import { Duration, type RemovalPolicy } from 'aws-cdk-lib';
import type { Table } from 'aws-cdk-lib/aws-dynamodb';
import { Rule, Schedule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction } from 'aws-cdk-lib/aws-events-targets';
import { type IRole, Policy, PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { SqsDestination } from 'aws-cdk-lib/aws-lambda-destinations';
import type { Bucket } from 'aws-cdk-lib/aws-s3';
import type { Topic } from 'aws-cdk-lib/aws-sns';
import { Queue, QueueEncryption } from 'aws-cdk-lib/aws-sqs';
import type { StringParameter } from 'aws-cdk-lib/aws-ssm';
import { Construct } from 'constructs';
import { AppFunction } from './node-function.js';
import type { QueueHealth } from './queue-health.js';

export interface CatalogRepairProps {
  /** The stack ID; the failure queue's name starts with it. */
  readonly namePrefix: string;
  /** `catalog-jobs`. */
  readonly jobs: Table;
  /** The bucket whose `catalog/snapshots/` prefix holds the published files. */
  readonly bucket: Bucket;
  /**
   * Shared stacks only, all or none: the run is scheduled, its email goes to the alarm
   * topic, its failure queue is watched, and it does nothing while the catalog is switched
   * off (#370's switches).
   */
  readonly shared?:
    | {
        readonly health: QueueHealth;
        readonly alarmTopic: Topic;
        readonly switches: StringParameter;
      }
    | undefined;
  /** Personal and PR stacks only: as the publisher of the same stack (`CatalogPublisher`). */
  readonly testBoards: boolean;
  readonly removalPolicy: RemovalPolicy;
}

/**
 * `EXPIRING_THROUGH_KEY` of `@jobdeputy/catalog` (which infra does not import): the object
 * that says which day the archive ahead of expiry got to. The deployed publish check reads
 * it back, so a name that differs fails there.
 */
export const ARCHIVED_THROUGH = 'catalog/archive/expiring-through.json';

/**
 * When the repair runs on a shared stack (UTC): Sundays at 14:20. The day's last wave (2 AM
 * in the US) began at least seven hours before and the next (Monday's 2 AM in India) is six
 * hours away, so nearly nothing is on its way to a file.
 */
export const CATALOG_REPAIR_AT = { weekDay: 'SUN', hour: '14', minute: '20' } as const;

/**
 * #382 (docs/flows/catalog.md, "Publishing", Repair): the weekly repair of the snapshots. A
 * function that reads the whole `catalog-jobs` table once, compares the published files with
 * it and puts right what differs. Nothing here costs while it does not run; a run costs its
 * reads of the table (on demand: cents a month at the size decision 0034 plans for, nothing
 * while the table is empty) and its function time.
 *
 * On a personal or PR stack the function is there and not scheduled: the dev test route
 * starts it, so the integration test proves its permissions.
 */
export class CatalogRepair extends Construct {
  readonly fn: AppFunction;
  /** Shared stacks: where a run that failed is recorded. */
  readonly failureQueue: Queue | undefined;

  constructor(scope: Construct, id: string, props: CatalogRepairProps) {
    super(scope, id);
    this.fn = new AppFunction(this, 'Fn', {
      entry: 'apps/worker/src/catalog-repair.ts',
      // One pass over the whole table and every file. It stops by itself two minutes before
      // this (`REPAIR_TIME_LEFT_MS`) and says how far it came.
      timeout: Duration.minutes(15),
      // The pass keeps a few hundred bytes per published job, and a file is read whole.
      memorySize: 2048,
      removalPolicy: props.removalPolicy,
      environment: {
        STACK_NAME: props.namePrefix,
        CATALOG_JOBS_TABLE_NAME: props.jobs.tableName,
        DOCUMENTS_BUCKET_NAME: props.bucket.bucketName,
        ...(props.shared
          ? {
              ALARM_TOPIC_ARN: props.shared.alarmTopic.topicArn,
              CATALOG_SWITCHES_PARAMETER: props.shared.switches.parameterName,
            }
          : {}),
        ...(props.testBoards ? { CATALOG_PUBLISH_TEST_BOARDS: '1' } : {}),
      },
    });
    const fn = this.fn.fn;
    // The pass, and each job it then acts on read again. It never writes the table.
    props.jobs.grant(fn, 'dynamodb:Scan', 'dynamodb:BatchGetItem');
    // The snapshots only: read, written, and a file that cannot be read removed.
    fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'],
        resources: [props.bucket.arnForObjects('catalog/snapshots/*')],
      }),
    );
    // The archive ahead of expiry (`expiring.ts`): its own files (`expiring-<day of the
    // run>`, beside the publisher's files of the same days, which it may not write) and the
    // one object that says which day a run got to, which alone is read back.
    fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['s3:PutObject'],
        resources: [
          props.bucket.arnForObjects('catalog/archive/*/expiring-*.jsonl.gz'),
          props.bucket.arnForObjects(ARCHIVED_THROUGH),
        ],
      }),
    );
    fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['s3:GetObject'],
        resources: [props.bucket.arnForObjects(ARCHIVED_THROUGH)],
      }),
    );
    // A leg's claim, written once (create-only) and read back when the write is refused: a
    // leg started twice runs once.
    fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['s3:PutObject', 's3:GetObject'],
        resources: [props.bucket.arnForObjects('catalog/repair/legs/*')],
      }),
    );
    // The description files (`repair-descriptions.ts`): listed, and one no job owns removed.
    // Never written or read: the visit worker writes them, the API serves them.
    fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['s3:DeleteObject'],
        resources: [props.bucket.arnForObjects('catalog/descriptions/*')],
      }),
    );
    // Which countries and fields have files; and a file that is not there reads as "access
    // denied" to a role that may not list (`CatalogSnapshotStore`).
    fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['s3:ListBucket'],
        resources: [props.bucket.bucketArn],
        conditions: {
          StringLike: {
            's3:prefix': [
              'catalog/snapshots/*',
              ARCHIVED_THROUGH,
              'catalog/repair/legs/*',
              'catalog/descriptions/*',
            ],
          },
        },
      }),
    );

    // A leg that ran out of time starts the next: the function itself and nothing else
    // (`REPAIR_LEGS`). In a policy of its own: one in the role's default policy would have
    // the function wait for a policy that names the function.
    new Policy(this, 'NextLeg', {
      statements: [
        new PolicyStatement({ actions: ['lambda:InvokeFunction'], resources: [fn.functionArn] }),
      ],
    }).attachToRole(fn.role as IRole);

    // No retry on any stack: a run that failed is a run to look at, and the next week's is
    // the retry (a personal or PR stack's runs are started by the dev test route). An event
    // Lambda cannot start within a quarter of an hour (the account's few executions all
    // taken) fails into the queue: the daily report calls a leg lost after 35 minutes (15
    // here, 15 running, a margin: `REPAIR_LEG_LOGGED_MS`), and a leg held for hours would run
    // as one already told lost. The weekly run's own event too: held that long, it goes to
    // the failure queue, which emails, and is started by hand. No concurrency of its own is
    // reserved (the cost guard allows none; the account's few executions are shared): the
    // chain is bounded by `REPAIR_LEGS`, and a twice-delivered event runs once (`onceALeg`
    // claims each leg by its run and number, or its event's ID), so at most 2 copies run at
    // once on the schedule.
    //
    // `retryAttempts` must stay 0: Lambda retries an event as the same leg, which `onceALeg`
    // takes for one delivered twice and runs nothing (a test holds it at 0).
    const maxEventAge = Duration.minutes(15);
    if (!props.shared) {
      fn.configureAsyncInvoke({ retryAttempts: 0, maxEventAge });
      return;
    }
    const name = `${props.namePrefix}-catalog-repair`;
    this.failureQueue = new Queue(this, 'FailureQueue', {
      queueName: `${name}-failures`,
      // Gone before the next week's run: the queue check emails only when a queue goes from
      // empty to not, so each week's failure is told.
      retentionPeriod: Duration.days(6),
      encryption: QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
    });
    fn.configureAsyncInvoke({
      retryAttempts: 0,
      maxEventAge,
      onFailure: new SqsDestination(this.failureQueue),
    });
    props.shared.health.watch(name, this.failureQueue, this.failureQueue);
    props.shared.alarmTopic.grantPublish(fn);
    fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['ssm:GetParameter'],
        resources: [props.shared.switches.parameterArn],
      }),
    );
    new Rule(this, 'Schedule', {
      schedule: Schedule.cron(CATALOG_REPAIR_AT),
      targets: [new LambdaFunction(fn, { retryAttempts: 0 })],
    });
  }
}
