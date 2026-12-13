import {
  CATALOG_ADAPTER_TRIPPED,
  CATALOG_PIPED_DISCOVERED_BY,
  CATALOG_READERS_FAILED_LOGGED,
  CATALOG_READERS_STALLED_LOGGED,
  TEST_BOARD_PREFIX,
  TEST_FIXTURES_PREFIX,
  TEST_LANE_PREFIX,
} from '@jobdeputy/shared';
import { Duration, type RemovalPolicy, Stack } from 'aws-cdk-lib';
import {
  Alarm,
  ComparisonOperator,
  type IMetric,
  TreatMissingData,
} from 'aws-cdk-lib/aws-cloudwatch';
import { SnsAction } from 'aws-cdk-lib/aws-cloudwatch-actions';
import type { Table } from 'aws-cdk-lib/aws-dynamodb';
import { Rule, Schedule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction } from 'aws-cdk-lib/aws-events-targets';
import { PolicyDocument, PolicyStatement, Role, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import { SqsEventSource } from 'aws-cdk-lib/aws-lambda-event-sources';
import { FilterPattern, MetricFilter } from 'aws-cdk-lib/aws-logs';
import { CfnPipe } from 'aws-cdk-lib/aws-pipes';
import type { Bucket } from 'aws-cdk-lib/aws-s3';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import { Queue, QueueEncryption } from 'aws-cdk-lib/aws-sqs';
import type { StringParameter } from 'aws-cdk-lib/aws-ssm';
import { Construct } from 'constructs';
import { ARCHIVED_THROUGH } from './catalog-repair.js';
import { AppFunction } from './node-function.js';
import type { QueueHealth } from './queue-health.js';

export interface CatalogVisitsProps {
  /** The stack ID; queue names start with it. */
  readonly namePrefix: string;
  /** `catalog-boards`, with its NEW_IMAGE stream. */
  readonly boards: Table;
  /** `catalog-jobs`, and the bucket whose `catalog/` prefix holds a visit's files (#372). */
  readonly jobs: Table;
  readonly bucket: Bucket;
  readonly health?: QueueHealth | undefined;
  /** #370's switches and the crawl limits (the cost mode): the planner reads both. */
  readonly switches: StringParameter;
  readonly crawlLimits: StringParameter;
  readonly stage: string;
  readonly removalPolicy: RemovalPolicy;
  /** Shared stacks only: the schedule (twice an hour) and the planner's alarm. */
  readonly alarmTopic?: ITopic | undefined;
}

/** #372: how many hosts are visited at once (the event source's concurrency; 2 is its least). */
export const VISIT_LANES_AT_ONCE = 5;
/** How often the visit queue delivers one message before its dead-letter queue takes it. */
const VISIT_DELIVERIES = 3;
/** The visit queue's visibility timeout: how long a delivered message stays hidden. */
const VISIT_HIDDEN = Duration.minutes(15);
/**
 * #372: the visit worker's timeout. A run works for about 100 seconds and then finishes its
 * page; a board's first visit may write thousands of jobs. Well inside the queue's visibility
 * timeout (15 minutes), which is what lets a message delivered again take over its own visit.
 */
export const VISIT_WORKER_TIMEOUT = Duration.minutes(10);

/**
 * #371 (docs/flows/catalog.md, "Planner" and "Lanes"): the planner, and the path a visit request
 * takes. A board written with `visit.state = queued` is a visit
 * request. The table's stream and a Pipe send it to one FIFO queue whose message group is the
 * board's `lane` (its host), so SQS hands out one visit at a time per host. The message holds
 * the board's key and the visit's ID and `seq` only. Content-based deduplication drops the copy
 * the Pipe sends when another attribute of a waiting board is written within five minutes; a
 * later copy finds nothing to take in the worker. The visit worker (#372) is the consumer: one
 * message per invocation, and as many invocations at once as `VISIT_LANES_AT_ONCE`.
 */
export class CatalogVisits extends Construct {
  readonly queue: Queue;
  readonly deadLetterQueue: Queue;
  /** Stream records the Pipe could not send (a standard queue: a stream's failures need one). */
  readonly pipeDeadLetterQueue: Queue;
  readonly planner: AppFunction;
  /** #372: the visit worker, the queue's consumer. */
  readonly worker: AppFunction;
  /** Dev stacks only: `POST /test/catalog-plan`. */
  readonly testRoute: AppFunction | undefined;
  /** Shared stacks only: adapters that switched themselves off, per 5 minutes (#383's dashboard). */
  readonly adapterTripped: IMetric | undefined;
  /** #380: the readers' faults (`ReadersFailed`, `ReadersStalled`); none without an alarm topic. */
  readonly readerFaults: IMetric[];
  /**
   * #373: whether this stack's visits of test boards go to the fake board (personal and PR
   * stacks, no alarm topic). The cell stack then gives the worker its test site's URL.
   */
  readonly visitCheck: boolean;

  constructor(scope: Construct, id: string, props: CatalogVisitsProps) {
    super(scope, id);
    if (!props.boards.tableStreamArn) throw new Error('CatalogVisits needs the boards stream.');
    const name = `${props.namePrefix}-catalog-visits`;
    this.deadLetterQueue = new Queue(this, 'DeadLetterQueue', {
      queueName: `${name}-dlq.fifo`,
      fifo: true,
      retentionPeriod: Duration.days(14),
      encryption: QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
    });
    this.queue = new Queue(this, 'Queue', {
      queueName: `${name}.fifo`,
      fifo: true,
      contentBasedDeduplication: true,
      // A visit waits until its lane reaches it. Kept 47 hours, just under the 48 after which the
      // planner takes a visit back as lost, so the message the planner queued is gone by then.
      // A copy sent by a later write to the waiting board may outlive it; the worker drops it (an
      // old `seq` takes nothing).
      retentionPeriod: Duration.hours(47),
      // Longer than the worker's timeout (`VISIT_WORKER_TIMEOUT`). The clock starts when the
      // message is received, which can be well before its run starts, so the worker hides the
      // message for this long again as it starts: the run has then always ended before the
      // message can be delivered again.
      visibilityTimeout: VISIT_HIDDEN,
      encryption: QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
      deadLetterQueue: { queue: this.deadLetterQueue, maxReceiveCount: VISIT_DELIVERIES },
    });
    this.pipeDeadLetterQueue = new Queue(this, 'PipeDeadLetterQueue', {
      queueName: `${name}-pipe-dlq`,
      retentionPeriod: Duration.days(14),
      encryption: QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
    });
    // Dead letters here. Waiting messages have their own alarm below, on the oldest message's
    // age (a message expires at 47 hours without reaching a dead-letter queue); the health
    // check's backlog would not do, as it times how long the queue has held anything, and a
    // long lane holds visits for hours.
    props.health?.watch(name, this.queue, this.deadLetterQueue);
    props.health?.watch(`${name}-pipe`, this.pipeDeadLetterQueue, this.pipeDeadLetterQueue);

    // Inline on the role, as in AsyncPipeline (#61): the Pipe validates its queues at creation.
    const role = new Role(this, 'PipeRole', {
      assumedBy: new ServicePrincipal('pipes.amazonaws.com', {
        conditions: { StringEquals: { 'aws:SourceAccount': Stack.of(this).account } },
      }),
      inlinePolicies: {
        Pipe: new PolicyDocument({
          statements: [
            new PolicyStatement({
              actions: [
                'dynamodb:DescribeStream',
                'dynamodb:GetRecords',
                'dynamodb:GetShardIterator',
                'dynamodb:ListStreams',
              ],
              resources: [props.boards.tableStreamArn],
            }),
            new PolicyStatement({
              actions: ['sqs:SendMessage', 'sqs:GetQueueAttributes', 'sqs:GetQueueUrl'],
              resources: [this.queue.queueArn, this.pipeDeadLetterQueue.queueArn],
            }),
          ],
        }),
      },
    });

    const pipe = new CfnPipe(this, 'Pipe', {
      roleArn: role.roleArn,
      source: props.boards.tableStreamArn,
      sourceParameters: {
        dynamoDbStreamParameters: {
          startingPosition: 'TRIM_HORIZON',
          batchSize: 1,
          maximumRetryAttempts: 2,
          deadLetterConfig: { arn: this.pipeDeadLetterQueue.queueArn },
        },
        // Only a board whose visit is queued; the other item kinds have no `visit`. Only real
        // boards (`discoveredBy` seed, list or user), never the dev test route's (`test`): the
        // route checks the write, and the queue stays empty (so its backlog check stays quiet)
        // while the catalog is off. A list of values: Pipes take no `anything-but` prefix.
        filterCriteria: {
          filters: [
            {
              pattern: JSON.stringify({
                eventName: ['INSERT', 'MODIFY'],
                dynamodb: {
                  NewImage: {
                    visit: { M: { state: { S: ['queued'] } } },
                    discoveredBy: { S: [...CATALOG_PIPED_DISCOVERED_BY] },
                  },
                },
              }),
            },
          ],
        },
      },
      target: this.queue.queueArn,
      targetParameters: {
        // One message group per lane: one visit at a time per host.
        sqsQueueParameters: { messageGroupId: '$.dynamodb.NewImage.lane.S' },
        // IDs only. `seq` arrives as a string of digits ("1"): the stream carries a number as
        // text and the Pipe copies it quoted, whether the template quotes it or not (checked on
        // a deployed stack, tests/integration catalog-planner). The worker reads it as a number.
        inputTemplate:
          '{"boardKey": "<$.dynamodb.Keys.boardKey.S>", "visitId": "<$.dynamodb.NewImage.visit.M.visitId.S>", "seq": <$.dynamodb.NewImage.visit.M.seq.N>}',
      },
    });
    pipe.node.addDependency(role);

    // The planner: twice an hour, queues the boards that are due (docs/flows/catalog.md).
    this.planner = new AppFunction(this, 'Planner', {
      entry: 'apps/worker/src/catalog-planner.ts',
      timeout: Duration.minutes(5),
      // 100,000 boards (the largest `maxBoards`) of a few hundred bytes each, with room to spare.
      memorySize: 512,
      removalPolicy: props.removalPolicy,
      environment: {
        CATALOG_BOARDS_TABLE_NAME: props.boards.tableName,
        CATALOG_SWITCHES_PARAMETER: props.switches.parameterName,
        CRAWL_LIMITS_PARAMETER: props.crawlLimits.parameterName,
      },
    });
    // It scans and queues; it never adds, removes or reads one board at a time.
    props.boards.grant(this.planner.fn, 'dynamodb:Scan', 'dynamodb:UpdateItem');
    this.planner.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['ssm:GetParameter'],
        resources: [props.switches.parameterArn, props.crawlLimits.parameterArn],
      }),
    );
    // Shared stacks only: personal and PR stacks run no schedule (a test runs the planner's code
    // on its own board through POST /test/catalog-plan). At :05 and :35, so a wave on the hour
    // (US, UK) or the half hour (India) is queued in its first minutes. No retry, by EventBridge
    // or by Lambda: the next run is the retry, and a failed run alarms.
    this.planner.fn.configureAsyncInvoke({ retryAttempts: 0 });
    if (props.alarmTopic) {
      new Rule(this, 'PlannerSchedule', {
        schedule: Schedule.cron({ minute: '5,35' }),
        targets: [new LambdaFunction(this.planner.fn, { retryAttempts: 0 })],
      });
      new Alarm(this, 'PlannerErrorAlarm', {
        alarmDescription:
          'The catalog planner failed twice in a row (some visits were not queued). See docs/runbooks/catalog.md.',
        // Two runs in a row (one per half hour, at :05 and :35): the next run is the retry, so
        // one slow settings read never alarms, and never fails a release's alarm watch.
        metric: this.planner.fn.metricErrors({ period: Duration.minutes(30) }),
        threshold: 1,
        evaluationPeriods: 2,
        datapointsToAlarm: 2,
        comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: TreatMissingData.NOT_BREACHING,
      }).addAlarmAction(new SnsAction(props.alarmTopic));
    }

    // #372 (docs/flows/catalog.md, "What a visit does"): the visit worker. One message per
    // invocation; the queue hands out one visit per lane, and the event source runs at most
    // `VISIT_LANES_AT_ONCE` of them at once. A failed message is delivered again (three tries,
    // then the dead-letter queue): it finds its own visit `running` and goes on.
    this.worker = new AppFunction(this, 'Worker', {
      entry: 'apps/worker/src/catalog-visit-worker.ts',
      timeout: VISIT_WORKER_TIMEOUT,
      // A board's every job, open and closed, is held while its list is compared.
      memorySize: 512,
      removalPolicy: props.removalPolicy,
      environment: {
        CATALOG_BOARDS_TABLE_NAME: props.boards.tableName,
        CATALOG_JOBS_TABLE_NAME: props.jobs.tableName,
        DOCUMENTS_BUCKET_NAME: props.bucket.bucketName,
        CATALOG_SWITCHES_PARAMETER: props.switches.parameterName,
        CRAWL_LIMITS_PARAMETER: props.crawlLimits.parameterName,
        // The worker ends a visit whose settings cannot be read on its last delivery.
        CATALOG_VISIT_DELIVERIES: String(VISIT_DELIVERIES),
        // It hides its message for this long again when a run starts, so the run has always
        // ended before the message can come back, however long the invocation had to wait.
        CATALOG_VISIT_HIDDEN_SECONDS: String(VISIT_HIDDEN.toSeconds()),
      },
    });
    this.worker.fn.addEventSource(
      new SqsEventSource(this.queue, { batchSize: 1, maxConcurrency: VISIT_LANES_AT_ONCE }),
    );
    // The board, its lane, its adapter's hour and the robots.txt cache: read, written, never
    // deleted (a person clears a tripped adapter). Jobs: written whole, and read by board.
    props.boards.grant(
      this.worker.fn,
      'dynamodb:GetItem',
      'dynamodb:PutItem',
      'dynamodb:UpdateItem',
    );
    props.jobs.grant(this.worker.fn, 'dynamodb:PutItem', 'dynamodb:Query');
    // #463: and a sitemap board's page memory (`catalog/pages/`).
    const visitFiles = ['catalog/visits/', 'catalog/pending/', 'catalog/pages/'].map(
      (prefix) => `${prefix}*`,
    );
    this.worker.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'],
        resources: visitFiles.map((key) => props.bucket.arnForObjects(key)),
      }),
    );
    // #381: the jobs' descriptions (with personal data removed).
    const descriptions = 'catalog/descriptions/*';
    // #399: the sponsor sources (open government data), read only: the maintainer's script
    // writes them.
    const sponsors = 'catalog/sponsors/*';
    // To list those prefixes only, so that a file that is gone reads as "no such key", not
    // "access denied" (`CatalogVisitFiles`; #517: `CatalogDescriptions.read`; #399:
    // `CatalogSponsorFiles.read`).
    this.worker.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['s3:ListBucket'],
        resources: [props.bucket.bucketArn],
        conditions: { StringLike: { 's3:prefix': [...visitFiles, descriptions, sponsors] } },
      }),
    );
    this.worker.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['s3:GetObject'],
        resources: [props.bucket.arnForObjects(sponsors)],
      }),
    );
    // The descriptions, written, and (#517) read back for a new field's facts. Deleting them is
    // for the publisher.
    this.worker.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['s3:GetObject', 's3:PutObject'],
        resources: [props.bucket.arnForObjects(descriptions)],
      }),
    );
    this.worker.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['ssm:GetParameter'],
        resources: [props.switches.parameterArn, props.crawlLimits.parameterArn],
      }),
    );
    this.adapterTripped = undefined;
    this.readerFaults = [];
    if (props.alarmTopic) {
      // Visits are not being made: the worker is stuck or failing slowly, or a lane is far
      // longer than a day of visits. A lane the host told to wait does not hold messages: such
      // a visit ends at once and is planned again.
      new Alarm(this, 'OldestVisitAlarm', {
        alarmDescription:
          'A catalog visit has waited in its queue for a day. See docs/runbooks/catalog.md.',
        metric: this.queue.metricApproximateAgeOfOldestMessage({
          period: Duration.minutes(15),
          statistic: 'Maximum',
        }),
        threshold: Duration.hours(24).toSeconds(),
        evaluationPeriods: 1,
        comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: TreatMissingData.NOT_BREACHING,
      }).addAlarmAction(new SnsAction(props.alarmTopic));
      // The changed-format guard switched an adapter off: nothing of that platform is read
      // until a person looks and clears it.
      const tripped = new MetricFilter(this, 'AdapterTrippedFilter', {
        logGroup: this.worker.fn.logGroup,
        filterPattern: FilterPattern.stringValue('$.message', '=', CATALOG_ADAPTER_TRIPPED),
        metricNamespace: 'JobDeputy/Catalog',
        metricName: 'AdapterTripped',
        metricValue: '1',
      });
      this.adapterTripped = tripped.metric({ period: Duration.minutes(5), statistic: 'Sum' });
      // #380: the readers' faults, counted for the dashboard. No alarm of their own (a paid one
      // each): the daily report asks for a look at any visit they made skip.
      this.readerFaults = (
        [
          ['ReadersFailed', CATALOG_READERS_FAILED_LOGGED],
          ['ReadersStalled', CATALOG_READERS_STALLED_LOGGED],
        ] as const
      ).map(([metricName, line]) =>
        new MetricFilter(this, `${metricName}Filter`, {
          logGroup: this.worker.fn.logGroup,
          filterPattern: FilterPattern.stringValue('$.message', '=', line),
          metricNamespace: 'JobDeputy/Catalog',
          metricName,
          metricValue: '1',
        }).metric({ period: Duration.hours(1), statistic: 'Sum' }),
      );
      new Alarm(this, 'AdapterTrippedAlarm', {
        alarmDescription:
          'A catalog adapter switched itself off: its feed no longer reads. See docs/runbooks/catalog.md.',
        metric: this.adapterTripped,
        threshold: 1,
        evaluationPeriods: 1,
        comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: TreatMissingData.NOT_BREACHING,
      }).addAlarmAction(new SnsAction(props.alarmTopic));
    }

    // Dev stacks only (never prod): POST /test/catalog-plan runs the planner's code on a board of
    // the test's own (`greenhouse:jd-test-…`), for the test-users group only.
    this.visitCheck = props.stage === 'dev' && !props.alarmTopic;
    this.testRoute =
      props.stage === 'dev'
        ? new AppFunction(this, 'TestPlanApi', {
            entry: 'apps/api/src/test-catalog-plan.ts',
            timeout: Duration.seconds(30),
            removalPolicy: props.removalPolicy,
            environment: {
              STAGE: props.stage,
              CATALOG_BOARDS_TABLE_NAME: props.boards.tableName,
              CATALOG_JOBS_TABLE_NAME: props.jobs.tableName,
              DOCUMENTS_BUCKET_NAME: props.bucket.bucketName,
            },
          })
        : undefined;
    if (this.testRoute) {
      // Its own boards only, enforced by IAM as well as by the code; and, for the `storage`
      // case (#372), a lane and an adapter item of its own.
      this.testRoute.fn.addToRolePolicy(
        new PolicyStatement({
          actions: [
            'dynamodb:GetItem',
            'dynamodb:PutItem',
            'dynamodb:UpdateItem',
            'dynamodb:DeleteItem',
          ],
          resources: [props.boards.tableArn],
          conditions: {
            'ForAllValues:StringLike': {
              'dynamodb:LeadingKeys': [
                `${TEST_BOARD_PREFIX}*`,
                `LANE#${TEST_LANE_PREFIX}*`,
                `ADAPTER#${TEST_LANE_PREFIX}*`,
              ],
            },
          },
        }),
      );
      // #372, the `storage` case: the visit worker's writes, proved on the real tables and
      // bucket. Its own boards' jobs and files only.
      this.testRoute.fn.addToRolePolicy(
        new PolicyStatement({
          actions: ['dynamodb:PutItem', 'dynamodb:Query'],
          resources: [props.jobs.tableArn],
          conditions: {
            'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': [`${TEST_BOARD_PREFIX}*`] },
          },
        }),
      );
      const testFiles = ['catalog/visits/', 'catalog/pending/'].map(
        (prefix) => `${prefix}${TEST_BOARD_PREFIX}*`,
      );
      this.testRoute.fn.addToRolePolicy(
        new PolicyStatement({
          actions: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'],
          resources: testFiles.map((key) => props.bucket.arnForObjects(key)),
        }),
      );
      // To list, so that a file that is gone reads as "no such key", not "access denied".
      this.testRoute.fn.addToRolePolicy(
        new PolicyStatement({
          actions: ['s3:ListBucket'],
          resources: [props.bucket.bucketArn],
          conditions: { StringLike: { 's3:prefix': testFiles } },
        }),
      );
      // #373, personal and PR stacks only (no schedule, no real boards): the route's `visit`
      // case makes a board the Pipe passes, which the visit worker reads through the fixture
      // adapter on the stack's own test site (the cell stack gives both its URL), and reads back
      // what the visits wrote. That proves the stream, the Pipe, the queue, the worker, the
      // fetcher, the diff and the close rule together. Never on a shared stack, where the
      // worker's visits are real ones.
      if (this.visitCheck) {
        this.testRoute.fn.addEnvironment('CATALOG_VISIT_CHECK', '1');
        // The fake board's list, which the test site serves.
        this.testRoute.fn.addToRolePolicy(
          new PolicyStatement({
            actions: ['s3:PutObject', 's3:DeleteObject'],
            resources: [props.bucket.arnForObjects(`${TEST_FIXTURES_PREFIX}*`)],
          }),
        );
        // #382, the `publish` case: it reads back the files of the country code no country
        // has, where the publisher of such a stack puts the route's own jobs; and it writes
        // one of them over with text that is no file, for the weekly repair to build again.
        const checkFiles = 'catalog/snapshots/v1/zz/*';
        this.testRoute.fn.addToRolePolicy(
          new PolicyStatement({
            actions: ['s3:GetObject', 's3:PutObject'],
            resources: [props.bucket.arnForObjects(checkFiles)],
          }),
        );
        // And the day the repair's archive ahead of expiry got to: proof that it ran.
        this.testRoute.fn.addToRolePolicy(
          new PolicyStatement({
            actions: ['s3:GetObject'],
            resources: [props.bucket.arnForObjects(ARCHIVED_THROUGH)],
          }),
        );
        this.testRoute.fn.addToRolePolicy(
          new PolicyStatement({
            actions: ['s3:ListBucket'],
            resources: [props.bucket.bucketArn],
            conditions: { StringLike: { 's3:prefix': [checkFiles, ARCHIVED_THROUGH] } },
          }),
        );
      }
    }
  }
}
