import { TEST_BOARD_PREFIX } from '@jobdeputy/shared';
import { Duration, type RemovalPolicy, Stack } from 'aws-cdk-lib';
import { Alarm, ComparisonOperator, TreatMissingData } from 'aws-cdk-lib/aws-cloudwatch';
import { SnsAction } from 'aws-cdk-lib/aws-cloudwatch-actions';
import type { Table } from 'aws-cdk-lib/aws-dynamodb';
import { Rule, Schedule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction } from 'aws-cdk-lib/aws-events-targets';
import { PolicyDocument, PolicyStatement, Role, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import { CfnPipe } from 'aws-cdk-lib/aws-pipes';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import { Queue, QueueEncryption } from 'aws-cdk-lib/aws-sqs';
import type { StringParameter } from 'aws-cdk-lib/aws-ssm';
import { Construct } from 'constructs';
import { AppFunction } from './node-function.js';
import type { QueueHealth } from './queue-health.js';

export interface CatalogVisitsProps {
  /** The stack ID; queue names start with it. */
  readonly namePrefix: string;
  /** `catalog-boards`, with its NEW_IMAGE stream. */
  readonly boards: Table;
  readonly health?: QueueHealth | undefined;
  /** #370's switches and the crawl limits (the cost mode): the planner reads both. */
  readonly switches: StringParameter;
  readonly crawlLimits: StringParameter;
  readonly stage: string;
  readonly removalPolicy: RemovalPolicy;
  /** Shared stacks only: the schedule (twice an hour) and the planner's alarm. */
  readonly alarmTopic?: ITopic | undefined;
}

/**
 * #371 (docs/flows/catalog.md, "Planner" and "Lanes"): the planner, and the path a visit request
 * takes. A board written with `visit.state = queued` is a visit
 * request. The table's stream and a Pipe send it to one FIFO queue whose message group is the
 * board's `lane` (its host), so SQS hands out one visit at a time per host. The message holds
 * the board's key and the visit's ID and `seq` only. Content-based deduplication drops the copy
 * the Pipe sends when another attribute of a waiting board is written within five minutes; a
 * later copy finds nothing to take in the worker. The visit worker (#372) is the consumer.
 */
export class CatalogVisits extends Construct {
  readonly queue: Queue;
  readonly deadLetterQueue: Queue;
  /** Stream records the Pipe could not send (a standard queue: a stream's failures need one). */
  readonly pipeDeadLetterQueue: Queue;
  readonly planner: AppFunction;
  /** Dev stacks only: `POST /test/catalog-plan`. */
  readonly testRoute: AppFunction | undefined;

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
      // The worker's own timeout comes with #372; until then nothing receives.
      visibilityTimeout: Duration.minutes(15),
      encryption: QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
      deadLetterQueue: { queue: this.deadLetterQueue, maxReceiveCount: 3 },
    });
    this.pipeDeadLetterQueue = new Queue(this, 'PipeDeadLetterQueue', {
      queueName: `${name}-pipe-dlq`,
      retentionPeriod: Duration.days(14),
      encryption: QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
    });
    // Dead letters only: the health check's backlog times how long the queue has held anything,
    // and this one is rarely empty once the catalog runs. A message's own age is alarmed below.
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
                    discoveredBy: { S: ['seed', 'list', 'user'] },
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
        // IDs only.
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
      // A message expires after 47 hours without reaching a dead-letter queue, so a lane holding
      // more work than that would starve its last boards: alarm when the oldest has waited a
      // day. Until the visit worker reads the queue (#372), that also tells whoever switched the
      // catalog on.
      new Alarm(this, 'VisitAgeAlarm', {
        alarmDescription:
          'A catalog visit has waited a day in its lane (it expires at 47 hours). See docs/runbooks/catalog.md.',
        metric: this.queue.metricApproximateAgeOfOldestMessage({
          period: Duration.hours(1),
          statistic: 'Maximum',
        }),
        threshold: Duration.hours(24).toSeconds(),
        evaluationPeriods: 1,
        comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: TreatMissingData.NOT_BREACHING,
      }).addAlarmAction(new SnsAction(props.alarmTopic));
      new Alarm(this, 'PlannerErrorAlarm', {
        alarmDescription:
          'The catalog planner failed (some visits were not queued). See docs/runbooks/catalog.md.',
        metric: this.planner.fn.metricErrors({ period: Duration.hours(1) }),
        threshold: 1,
        evaluationPeriods: 1,
        comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: TreatMissingData.NOT_BREACHING,
      }).addAlarmAction(new SnsAction(props.alarmTopic));
    }

    // Dev stacks only (never prod): POST /test/catalog-plan runs the planner's code on a board of
    // the test's own (`greenhouse:jd-test-…`), for the test-users group only.
    this.testRoute =
      props.stage === 'dev'
        ? new AppFunction(this, 'TestPlanApi', {
            entry: 'apps/api/src/test-catalog-plan.ts',
            timeout: Duration.seconds(30),
            removalPolicy: props.removalPolicy,
            environment: { STAGE: props.stage, CATALOG_BOARDS_TABLE_NAME: props.boards.tableName },
          })
        : undefined;
    if (this.testRoute) {
      // Its own boards only, enforced by IAM as well as by the code.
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
            'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': [`${TEST_BOARD_PREFIX}*`] },
          },
        }),
      );
    }
  }
}
