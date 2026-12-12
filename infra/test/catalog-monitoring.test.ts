import { catalogQueries } from '@jobdeputy/shared';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../lib/build-app.js';

// #383: the catalog's dashboard and daily report. Nothing that costs money while idle (0005):
// no new alarm (monitoring.test.ts keeps the exact list), the account's free dashboards, and a
// report that runs once a day.

const stack = (stage: 'dev' | 'prod', name: string, owner?: string) =>
  Template.fromStack(
    buildApp({ stage, env: {}, ...(owner ? { owner } : {}) }).node.findChild(name) as never,
  );
const SHARED = [
  ['dev', 'jobdeputy-dev-iad'],
  ['prod', 'jobdeputy-prod-iad'],
] as const;

const dashboards = (t: Template) => Object.values(t.findResources('AWS::CloudWatch::Dashboard'));
const reportFunction = (t: Template) =>
  Object.entries(t.findResources('AWS::Lambda::Function')).filter(
    ([, f]) => f.Properties.Environment?.Variables?.DASHBOARD_NAME !== undefined,
  );

describe('the catalog dashboard (#383)', () => {
  it('is on the shared stacks only, within the account’s three free dashboards', () => {
    for (const [stage, name] of SHARED) {
      const t = stack(stage, name);
      const names = dashboards(t).map((d) => d.Properties.DashboardName);
      expect(names, stage).toContain(`${name}-catalog`);
      // Each account holds one shared stack (dev-iad; prod-iad), and CloudWatch gives three
      // dashboards of up to 50 metrics each free a month.
      expect(names.length, stage).toBeLessThanOrEqual(3);
    }
    for (const owner of ['nava', 'pr42']) {
      expect(dashboards(stack('dev', `jobdeputy-dev-${owner}-iad`, owner)), owner).toEqual([]);
    }
  });

  it('charts what the design watches, from the worker’s logs and the queue', () => {
    const [catalog] = dashboards(stack('dev', 'jobdeputy-dev-iad')).filter(
      (d) => d.Properties.DashboardName === 'jobdeputy-dev-iad-catalog',
    );
    const body = JSON.stringify(catalog?.Properties.DashboardBody);
    // The body is a JSON string inside a join: compare with the queries escaped the same way.
    const escaped = (text: string) => JSON.stringify(JSON.stringify(text)).slice(3, -3);
    for (const query of [
      catalogQueries.visits(),
      catalogQueries.visits(true),
      catalogQueries.jobs(true),
      catalogQueries.guard(true),
      catalogQueries.usage(true),
      catalogQueries.classifierFailed(true),
      catalogQueries.publish(true),
    ]) {
      expect(body).toContain(escaped(query));
    }
    for (const metric of [
      'ApproximateAgeOfOldestMessage',
      'AdapterTripped',
      'Errors',
      'ReadersFailed',
      'ReadersStalled',
      // #382: the snapshot's age, as the publisher's distance behind the jobs' stream.
      'IteratorAge',
    ]) {
      expect(body).toContain(metric);
    }
  });
});

describe('the catalog daily report (#383)', () => {
  it('runs once a day on the shared stacks, with no retry, its failures to a watched queue', () => {
    for (const [stage, name] of SHARED) {
      const t = stack(stage, name);
      const [fn] = reportFunction(t);
      expect(fn, stage).toBeDefined();
      const [id, props] = fn as [string, { Properties: Record<string, never> }];
      expect(props.Properties).toMatchObject({ Timeout: 300 });
      t.hasResourceProperties('AWS::Events::Rule', {
        ScheduleExpression: 'cron(15 7 * * ? *)',
        Targets: [
          Match.objectLike({
            Arn: { 'Fn::GetAtt': [id, 'Arn'] },
            RetryPolicy: { MaximumRetryAttempts: 0 },
          }),
        ],
      });
      t.hasResourceProperties('AWS::Lambda::EventInvokeConfig', {
        FunctionName: { Ref: id },
        MaximumRetryAttempts: 0,
        DestinationConfig: { OnFailure: { Destination: Match.anyValue() } },
      });
      t.hasResourceProperties('AWS::SQS::Queue', {
        QueueName: `${name}-catalog-report-failures`,
        SqsManagedSseEnabled: true,
        // Gone before the next run: each day's failure is emailed again.
        MessageRetentionPeriod: 20 * 60 * 60,
      });
      // The queue health check watches the failure queue.
      const checker = Object.values(t.findResources('AWS::Lambda::Function')).find(
        (f) => f.Properties.Environment?.Variables?.WATCHED_QUEUES,
      );
      expect(JSON.stringify(checker?.Properties.Environment.Variables.WATCHED_QUEUES)).toContain(
        '\\"name\\":\\"catalog-report-failures\\"',
      );
    }
    for (const owner of ['nava', 'pr42']) {
      expect(reportFunction(stack('dev', `jobdeputy-dev-${owner}-iad`, owner)), owner).toEqual([]);
    }
  });

  it('reads only the catalog’s own logs and the adapters’ trip marks, and emails the alarm topic', () => {
    const t = stack('dev', 'jobdeputy-dev-iad');
    const [entry] = reportFunction(t);
    if (!entry) throw new Error('no report function');
    const role = (entry[1].Properties.Role as { 'Fn::GetAtt': string[] })['Fn::GetAtt'][0];
    const statements = Object.values(t.findResources('AWS::IAM::Policy'))
      .filter((p) => (p.Properties.Roles as { Ref: string }[]).some((r) => r.Ref === role))
      .flatMap(
        (p) =>
          p.Properties.PolicyDocument.Statement as {
            Action: string | string[];
            Resource: unknown;
            Condition?: unknown;
          }[],
      );
    const actions = [...new Set(statements.flatMap((s) => [s.Action].flat()))].sort();
    expect(actions).toEqual([
      'dynamodb:GetItem',
      'logs:GetQueryResults',
      'logs:StartQuery',
      'logs:StopQuery',
      'sns:Publish',
      'sqs:GetQueueAttributes',
      'sqs:GetQueueUrl',
      'sqs:SendMessage',
    ]);
    const start = statements.find((s) => s.Action === 'logs:StartQuery');
    const groups = JSON.stringify(start?.Resource);
    expect(groups).toContain('CatalogVisitsWorkerLogs');
    expect(groups).toContain('CatalogVisitsPlannerLogs');
    // #382: and the publisher's and the weekly repair's, for the snapshot's lines.
    expect(groups).toContain('CatalogPublisherFnLogs');
    expect(groups).toContain('CatalogRepairFnLogs');
    expect([start?.Resource].flat()).toHaveLength(8);
    const get = statements.find((s) => s.Action === 'dynamodb:GetItem');
    expect(JSON.stringify(get?.Resource)).toContain('CatalogBoardsTable');
    expect(get?.Condition).toEqual({
      'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['ADAPTER#*'] },
    });
    // Its own failure queue only.
    const send = statements.find((s) => [s.Action].flat().includes('sqs:SendMessage'));
    expect(JSON.stringify(send?.Resource)).toContain('CatalogMonitoringReportFailures');
  });
});
