import { Duration, Stack } from 'aws-cdk-lib';
import type { Table } from 'aws-cdk-lib/aws-dynamodb';
import { PolicyDocument, PolicyStatement, Role, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import { CfnPipe } from 'aws-cdk-lib/aws-pipes';
import { Queue, QueueEncryption } from 'aws-cdk-lib/aws-sqs';
import { Construct } from 'constructs';
import type { QueueHealth } from './queue-health.js';

export interface CatalogVisitsProps {
  /** The stack ID; queue names start with it. */
  readonly namePrefix: string;
  /** `catalog-boards`, with its NEW_IMAGE stream. */
  readonly boards: Table;
  readonly health?: QueueHealth | undefined;
}

/**
 * #371 (docs/flows/catalog.md, "Lanes"): a board written with `visit.state = queued` is a visit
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
      // A lane can hold many boards; a visit waits until its lane reaches it (48 hours at most,
      // then the planner takes it back). Longer than that is kept for a person to look at.
      retentionPeriod: Duration.days(4),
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
    // No backlog check yet: nothing receives until the visit worker (#372).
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
        // Only a board whose visit is queued; the other item kinds have no `visit`.
        filterCriteria: {
          filters: [
            {
              pattern: JSON.stringify({
                eventName: ['INSERT', 'MODIFY'],
                dynamodb: { NewImage: { visit: { M: { state: { S: ['queued'] } } } } },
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
          '{"boardKey": "<$.dynamodb.Keys.boardKey.S>", "visitId": "<$.dynamodb.NewImage.visit.M.visitId.S>", "seq": "<$.dynamodb.NewImage.visit.M.seq.N>"}',
      },
    });
    pipe.node.addDependency(role);
  }
}
