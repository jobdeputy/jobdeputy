import { catalogQueries } from '@jobdeputy/shared';
import { Arn, ArnFormat, Duration, type RemovalPolicy, Stack } from 'aws-cdk-lib';
import {
  Dashboard,
  GraphWidget,
  type IWidget,
  LogQueryVisualizationType,
  LogQueryWidget,
  TextWidget,
} from 'aws-cdk-lib/aws-cloudwatch';
import type { Table } from 'aws-cdk-lib/aws-dynamodb';
import { Rule, Schedule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction } from 'aws-cdk-lib/aws-events-targets';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { SqsDestination } from 'aws-cdk-lib/aws-lambda-destinations';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import { Queue, QueueEncryption } from 'aws-cdk-lib/aws-sqs';
import { Construct } from 'constructs';
import type { StageName } from '../../config/stages.js';
import type { CatalogPublisher } from './catalog-publisher.js';
import type { CatalogRepair } from './catalog-repair.js';
import type { CatalogVisits } from './catalog-visits.js';
import { AppFunction } from './node-function.js';
import type { QueueHealth } from './queue-health.js';

export interface CatalogMonitoringProps {
  readonly namePrefix: string;
  readonly stage: StageName;
  readonly visits: CatalogVisits;
  /** #382: the snapshot's age and the weekly repair's last run are read from their logs. */
  readonly publisher: CatalogPublisher;
  readonly repair: CatalogRepair;
  /** `catalog-boards`: the report reads the `ADAPTER#<id>` items only. */
  readonly boards: Table;
  /** Shared stacks only: personal and PR stacks get no dashboard and no report. */
  readonly alarmTopic: ITopic;
  readonly health: QueueHealth;
  readonly removalPolicy: RemovalPolicy;
}

/** When the daily report runs (UTC): after every country's night, before the US morning. */
export const CATALOG_REPORT_AT = { hour: '7', minute: '15' } as const;

/**
 * #383 (docs/flows/catalog.md, "Tests and monitoring"): the catalog's dashboard and its daily
 * report (#382: with the snapshot's age, from the publisher's log line and its stream). Nothing here costs money while the catalog is idle: the dashboard is one of the
 * account's three free ones, its charts are AWS's own queue and Lambda metrics, the visit
 * worker's existing adapter-tripped metric, and Logs Insights queries (paid per gigabyte
 * scanned, when the dashboard is opened); the report is one Lambda run a day, which emails only
 * when there was a visit, an adapter is switched off, or the publisher needs a look. No new alarm: the account keeps its ten
 * free ones. A report that fails goes to its failure queue, which the queue health check
 * watches like a dead-letter queue.
 */
export class CatalogMonitoring extends Construct {
  readonly dashboard: Dashboard;
  readonly report: AppFunction;
  readonly reportFailures: Queue;

  constructor(scope: Construct, id: string, props: CatalogMonitoringProps) {
    super(scope, id);
    const { visits, publisher, repair } = props;
    const publishLogs = [publisher.fn.fn.logGroup.logGroupName];
    const repairLogs = [repair.fn.fn.logGroup.logGroupName];
    const dashboardName = `${props.namePrefix}-catalog`;
    const visitLogs = [visits.worker.fn.logGroup.logGroupName];
    const costLogs = [visits.worker.fn.logGroup, visits.planner.fn.logGroup].map(
      (group) => group.logGroupName,
    );

    const query = (
      title: string,
      logGroupNames: string[],
      queryString: string,
      view = LogQueryVisualizationType.TABLE,
    ) => new LogQueryWidget({ title, logGroupNames, queryString, view, width: 12, height: 6 });
    const widgets: IWidget[] = [
      new TextWidget({
        markdown: [
          `# The shared job catalog (${props.stage})`,
          "From the visit worker's `Catalog visit` lines and the queues. What to do: docs/runbooks/catalog.md; the daily report emails the same totals. The snapshot's age is how far the publisher is behind the table (#382); the weekly repair's differences are in the daily report and its own email.",
        ].join('\n'),
        width: 24,
        height: 2,
      }),
      query(
        'Visits per adapter and outcome (the time range above)',
        visitLogs,
        catalogQueries.visits(),
      ),
      query(
        'Jobs new, changed, closed, and new ones unclassified, per day',
        visitLogs,
        catalogQueries.jobs(true),
        LogQueryVisualizationType.BAR,
      ),
      query('Visits per day, by adapter and outcome', visitLogs, catalogQueries.visits(true)),
      query(
        'Visits where the classifier threw on most of the list (skipped, or read on by a stalled board), and their boards, per day',
        visitLogs,
        catalogQueries.classifierFailed(true),
        LogQueryVisualizationType.BAR,
      ),
      query(
        'Mass-close guard: visits that held jobs back, and the jobs held, per day',
        visitLogs,
        catalogQueries.guard(true),
        LogQueryVisualizationType.BAR,
      ),
      new GraphWidget({
        title: 'Oldest waiting visit (seconds; the alarm is at a day)',
        left: [
          visits.queue.metricApproximateAgeOfOldestMessage({
            period: Duration.minutes(15),
            statistic: 'Maximum',
          }),
        ],
        leftAnnotations: [{ value: Duration.hours(24).toSeconds(), label: 'alarm' }],
        width: 12,
      }),
      new GraphWidget({
        title: 'Visits waiting, and dead letters (visit queue, Pipe, report)',
        left: [
          visits.queue.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(15) }),
        ],
        right: [visits.deadLetterQueue, visits.pipeDeadLetterQueue].map((q) =>
          q.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(15) }),
        ),
        width: 12,
      }),
      new GraphWidget({
        title: 'Adapters switched off, readers that failed or stalled a board, and errors',
        left: [
          ...(visits.adapterTripped ? [visits.adapterTripped] : []),
          ...visits.readerFaults,
          visits.planner.fn.metricErrors({ period: Duration.hours(1) }),
          visits.worker.fn.metricErrors({ period: Duration.hours(1) }),
        ],
        width: 12,
      }),
      query(
        'Snapshot: publisher batches done, tries that threw or that Lambda ended, jobs and files, and its age at the slowest batch (ms behind the table), per day',
        publishLogs,
        catalogQueries.publish(true),
      ),
      new GraphWidget({
        title:
          'Snapshot age: how far the publisher is behind the jobs’ stream (ms), and batches it gave up',
        left: [
          publisher.fn.fn.metric('IteratorAge', {
            period: Duration.minutes(15),
            statistic: 'Maximum',
          }),
        ],
        right: [
          publisher.failureQueue.metricApproximateNumberOfMessagesVisible({
            period: Duration.minutes(15),
          }),
        ],
        width: 12,
      }),
      query(
        'Lambda GB-seconds and runs per day (worker and planner; the cost estimate is in the daily report)',
        costLogs,
        catalogQueries.usage(true),
        LogQueryVisualizationType.BAR,
      ),
    ];
    this.dashboard = new Dashboard(this, 'Dashboard', {
      dashboardName,
      defaultInterval: Duration.days(7),
      widgets: [widgets],
    });

    // The daily report: a failure is sent to this queue (no retry; the next day's run is the
    // retry), and the queue health check emails while it holds a message.
    const failuresName = `${props.namePrefix}-catalog-report-failures`;
    this.reportFailures = new Queue(this, 'ReportFailures', {
      queueName: failuresName,
      // Gone before the next day's run, so the queue health check sees it empty in between and
      // emails each day's failure (it emails only when a queue goes from empty to not).
      retentionPeriod: Duration.hours(20),
      encryption: QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
    });
    this.report = new AppFunction(this, 'Report', {
      entry: 'apps/worker/src/catalog-report.ts',
      // The queries' one time limit (`QUERY_WAIT_MS`, four minutes) and the email.
      timeout: Duration.minutes(5),
      removalPolicy: props.removalPolicy,
      environment: {
        STACK_NAME: props.namePrefix,
        DASHBOARD_NAME: dashboardName,
        VISIT_LOG_GROUP: visitLogs[0] as string,
        COST_LOG_GROUPS: costLogs.join(','),
        PUBLISH_LOG_GROUP: publishLogs[0] as string,
        REPAIR_LOG_GROUP: repairLogs[0] as string,
        ALARM_TOPIC_ARN: props.alarmTopic.topicArn,
        CATALOG_BOARDS_TABLE_NAME: props.boards.tableName,
      },
    });
    const fn = this.report.fn;
    fn.configureAsyncInvoke({
      retryAttempts: 0,
      onFailure: new SqsDestination(this.reportFailures),
    });
    props.health.watch(failuresName, this.reportFailures, this.reportFailures);
    props.alarmTopic.grantPublish(fn);
    // Queries over the worker's, the planner's, the publisher's and the repair's logs only. Reading a query's results takes no
    // resource (IAM has none for it); a query ID is only returned to the one that started it.
    // Both forms of a log group's ARN, with and without the `:*` that CDK's `logGroupArn` adds.
    const groupArn = (name: string) =>
      Arn.format(
        {
          service: 'logs',
          resource: 'log-group',
          resourceName: name,
          arnFormat: ArnFormat.COLON_RESOURCE_NAME,
        },
        Stack.of(this),
      );
    fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['logs:StartQuery'],
        resources: [...costLogs, ...publishLogs, ...repairLogs].flatMap((name) => [
          groupArn(name),
          `${groupArn(name)}:*`,
        ]),
      }),
    );
    fn.addToRolePolicy(
      // Neither takes a resource. `StopQuery`: a query the report gave up is stopped.
      new PolicyStatement({
        actions: ['logs:GetQueryResults', 'logs:StopQuery'],
        resources: ['*'],
      }),
    );
    // The adapters' trip marks only: no board, lane or robots.txt item.
    fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['dynamodb:GetItem'],
        resources: [props.boards.tableArn],
        conditions: { 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['ADAPTER#*'] } },
      }),
    );
    new Rule(this, 'ReportSchedule', {
      schedule: Schedule.cron(CATALOG_REPORT_AT),
      targets: [new LambdaFunction(fn, { retryAttempts: 0 })],
    });
  }
}
