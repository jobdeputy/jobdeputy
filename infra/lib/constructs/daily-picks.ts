import { APPLIED_INDEX } from '@jobdeputy/shared';
import { Duration, type RemovalPolicy, Stack } from 'aws-cdk-lib';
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
  /**
   * #546: the email of the day's picks. The web app's address its jobs link to (shared stacks
   * only); without it, no email is sent. The API's address is added once the API exists
   * (`emailLinksTo`).
   */
  readonly siteOrigin?: string | undefined;
  /** The SSM parameter holding the management account's jobdeputy.com identity (the invites'). */
  readonly senderIdentityParameter: string;
}

/**
 * #546: the unsubscribe links' signing key, a SecureString written by `scripts/picks-email-key.sh`
 * (never by the template). Until it is there, no email is sent.
 */
export function picksEmailKeyParameter(namePrefix: string): string {
  return `/jobdeputy/${namePrefix}/daily-picks-email-key`;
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
  readonly worker: AppFunction;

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
    // #546: the email's own switch, off; changed by hand too, so left as it is here.
    const emailSetting = new StringParameter(this, 'EmailSetting', {
      parameterName: `/jobdeputy/${props.namePrefix}/daily-picks-email`,
      stringValue: '{"enabled":false}',
    });
    const emailKey = picksEmailKeyParameter(props.namePrefix);
    const worker = new AppFunction(this, 'Worker', {
      entry: 'apps/worker/src/daily-picks-worker.ts',
      timeout: WORKER_TIMEOUT,
      // It holds the snapshot files its people's roles need (#699), and the catalog's classifier.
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
        PICKS_EMAIL_PARAMETER: emailSetting.parameterName,
        PICKS_EMAIL_KEY_PARAMETER: emailKey,
        PICKS_EMAIL_SENDER_PARAMETER: props.senderIdentityParameter,
        ...(props.siteOrigin ? { SITE_URL: props.siteOrigin } : {}),
      },
    });
    this.worker = worker;
    // The person's roles, settings, profile and right-to-work answers: read only. Scan: once a
    // day, who has an active role.
    tables.preferences.grant(worker.fn, 'dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:Scan');
    tables.users.grant(worker.fn, 'dynamodb:GetItem');
    // Which jobs they have; a new job is put, never one changed or deleted.
    tables.jobs.grant(worker.fn, 'dynamodb:BatchGetItem', 'dynamodb:PutItem');
    // #555: the email's follow-ups: the person's applications, by the index that holds only those.
    worker.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['dynamodb:Query'],
        resources: [`${tables.jobs.tableArn}/index/${APPLIED_INDEX}`],
      }),
    );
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
    // #546: the email's switch, its links' key (a SecureString under the AWS managed key, read
    // through SSM) and the sending identity's ARN.
    const stack = Stack.of(this);
    worker.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['ssm:GetParameter'],
        resources: [
          emailSetting.parameterArn,
          ...[emailKey, props.senderIdentityParameter].map((name) =>
            stack.formatArn({ service: 'ssm', resource: 'parameter', resourceName: name.slice(1) }),
          ),
        ],
      }),
    );
    // Only as admin@jobdeputy.com, only through jobdeputy.com's identity in this Region (the
    // management account's, whose sending policy names this account), and nothing but SendEmail:
    // as the invites (#324).
    worker.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['ses:SendEmail'],
        resources: [`arn:aws:ses:${stack.region}:*:identity/jobdeputy.com`],
        conditions: { StringEquals: { 'ses:FromAddress': 'admin@jobdeputy.com' } },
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

  /** #546: the API's address (no trailing slash), which the email's unsubscribe link is on. */
  emailLinksTo(apiEndpoint: string): void {
    this.worker.fn.addEnvironment('API_URL', apiEndpoint);
  }
}
