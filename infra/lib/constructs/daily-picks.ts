import { Duration, type RemovalPolicy } from 'aws-cdk-lib';
import type { IUserPool } from 'aws-cdk-lib/aws-cognito';
import type { Table } from 'aws-cdk-lib/aws-dynamodb';
import { Rule, RuleTargetInput, Schedule } from 'aws-cdk-lib/aws-events';
import { SqsQueue } from 'aws-cdk-lib/aws-events-targets';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import type { Bucket } from 'aws-cdk-lib/aws-s3';
import { StringParameter } from 'aws-cdk-lib/aws-ssm';
import { Construct } from 'constructs';
import { AsyncPipeline } from './async-pipeline.js';
import { AppFunction } from './node-function.js';
import type { QueueHealth } from './queue-health.js';

export interface DailyPicksProps {
  /** The stack ID; the queue's and the setting's names start with it. */
  readonly namePrefix: string;
  readonly tables: {
    /** With a NEW_IMAGE stream. */
    readonly preferences: Table;
    readonly users: Table;
    readonly usage: Table;
    readonly jobs: Table;
    readonly audit: Table;
    readonly catalogJobs: Table;
    readonly catalogBoards: Table;
  };
  /** Holds the catalog's published files. */
  readonly bucket: Bucket;
  readonly userPool: IUserPool;
  readonly catalogSwitches: StringParameter;
  readonly crawlLimits: StringParameter;
  readonly maxReceives: number;
  readonly health?: QueueHealth | undefined;
  readonly removalPolicy: RemovalPolicy;
}

/** A cold start reads every file of the person's countries; then a person takes well under 1 s. */
const WORKER_TIMEOUT = Duration.minutes(2);

/**
 * How long a person waits after first saving a target role: the set-up's later screens (places,
 * pay, visa) are saved within minutes of it, and a day's picks are made once.
 */
export const FIRST_PICKS_DELAY = Duration.minutes(10);

/**
 * #551 (0035, docs/flows/daily-picks.md): the daily top 3. Once a day a scheduled message has the
 * worker queue each person who may get picks; a new role or the first search settings queue that
 * person alone (`preferences` stream → Pipe). One person a message. Off until its setting says
 * otherwise: the worker then reads the setting and ends.
 */
export class DailyPicks extends Construct {
  constructor(scope: Construct, id: string, props: DailyPicksProps) {
    super(scope, id);
    const { tables } = props;
    // Changed by hand (docs/runbooks/daily-picks.md): the value here is only the first one, off;
    // CloudFormation rewrites it whenever a property here changes, which would switch the picks
    // off. Leave it as it is (as the catalog's switches).
    const setting = new StringParameter(this, 'Setting', {
      parameterName: `/jobdeputy/${props.namePrefix}/daily-picks`,
      stringValue: '{"enabled":false}',
    });
    const worker = new AppFunction(this, 'Worker', {
      entry: 'apps/worker/src/daily-picks-worker.ts',
      timeout: WORKER_TIMEOUT,
      // It holds every open job of the countries it was asked for, as the MCP server's search.
      memorySize: 1024,
      removalPolicy: props.removalPolicy,
      environment: {
        DAILY_PICKS_PARAMETER: setting.parameterName,
        CATALOG_SWITCHES_PARAMETER: props.catalogSwitches.parameterName,
        PREFERENCES_TABLE_NAME: tables.preferences.tableName,
        USER_POOL_ID: props.userPool.userPoolId,
        CRAWL_LIMITS_PARAMETER: props.crawlLimits.parameterName,
        USERS_TABLE_NAME: tables.users.tableName,
        USAGE_TABLE_NAME: tables.usage.tableName,
        JOBS_TABLE_NAME: tables.jobs.tableName,
        AUDIT_TABLE_NAME: tables.audit.tableName,
        CATALOG_JOBS_TABLE_NAME: tables.catalogJobs.tableName,
        CATALOG_BOARDS_TABLE_NAME: tables.catalogBoards.tableName,
        DOCUMENTS_BUCKET_NAME: props.bucket.bucketName,
      },
    });
    // The person's roles, settings, profile and right-to-work answers: read only. Scan: once a
    // day, who has an active role.
    tables.preferences.grant(worker.fn, 'dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:Scan');
    tables.users.grant(worker.fn, 'dynamodb:GetItem');
    // Which jobs they have; a new job is put, never one changed or deleted.
    tables.jobs.grant(worker.fn, 'dynamodb:BatchGetItem', 'dynamodb:PutItem');
    // The day's record (`PICKS#`) and the companies' shown jobs (`COMPANY#`); reads `APPLIED#`.
    tables.usage.grant(worker.fn, 'dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:PutItem');
    tables.audit.grant(worker.fn, 'dynamodb:PutItem');
    // The catalog: one job and its board as it is picked, and the published files.
    tables.catalogJobs.grant(worker.fn, 'dynamodb:GetItem');
    tables.catalogBoards.grant(worker.fn, 'dynamodb:GetItem');
    worker.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['s3:GetObject'],
        resources: [props.bucket.arnForObjects('catalog/snapshots/*')],
      }),
    );
    // So a file that is not there is told from one that is refused (`CatalogSnapshotStore`).
    worker.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['s3:ListBucket'],
        resources: [props.bucket.bucketArn],
        conditions: { StringLike: { 's3:prefix': ['catalog/snapshots/*'] } },
      }),
    );
    worker.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['ssm:GetParameter'],
        resources: [
          setting.parameterArn,
          props.catalogSwitches.parameterArn,
          props.crawlLimits.parameterArn,
        ],
      }),
    );
    // Who is premium: a worker has no token to read the tier from.
    props.userPool.grant(worker.fn, 'cognito-idp:ListUsersInGroup');

    const pipeline = new AsyncPipeline(this, 'Pipeline', {
      table: tables.preferences,
      idAttribute: 'userId',
      messageKeys: ['userId'],
      // New roles, and the first search settings: whichever the person saves last starts the run
      // that has both. Never an edit: the day is made once.
      startWhen: { eventNames: ['INSERT'], types: ['role', 'search'] },
      deliveryDelay: FIRST_PICKS_DELAY,
      queueName: `${props.namePrefix}-daily-picks`,
      worker: worker.fn,
      workerTimeout: WORKER_TIMEOUT,
      maxReceives: props.maxReceives,
      maxConcurrency: 2,
      health: props.health,
      // 1,000 people take about 5 minutes; past this the run is not keeping up.
      backlogAfter: Duration.hours(2),
    });

    // The daily message queues everyone on the same queue. Not a function of its own: the stack is
    // near CloudFormation's 500 resources, and the queue already tries again and dead-letters.
    worker.fn.addEnvironment('QUEUE_URL', pipeline.queue.queueUrl);
    pipeline.queue.grant(worker.fn, 'sqs:SendMessage');
    new Rule(this, 'Schedule', {
      // After the picks day starts (08:00 UTC, packages/shared daily-picks.ts) and the US night
      // visits, which start at 06:05 UTC in summer and 07:05 in winter, and take about an hour.
      schedule: Schedule.cron({ minute: '35', hour: '8' }),
      targets: [
        new SqsQueue(pipeline.queue, { message: RuleTargetInput.fromObject({ plan: true }) }),
      ],
    });
  }
}
