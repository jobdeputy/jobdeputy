import {
  CATALOG_ADAPTER_TRIPPED,
  CATALOG_READERS_FAILED_LOGGED,
  CATALOG_READERS_STALLED_LOGGED,
} from '@jobdeputy/shared';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../lib/build-app.js';

const stack = (stage: 'dev' | 'prod', name: string, owner?: string) =>
  Template.fromStack(
    buildApp({ stage, env: {}, ...(owner ? { owner } : {}) }).node.findChild(name) as never,
  );
const alarmIds = (t: Template) => Object.keys(t.findResources('AWS::CloudWatch::Alarm')).sort();

describe('monitoring (T13)', () => {
  it('alarms on API server errors and on the reaper in the shared dev stack', () => {
    const t = stack('dev', 'jobdeputy-dev-iad');
    t.hasResourceProperties('AWS::CloudWatch::Alarm', {
      MetricName: '5xx',
      Namespace: 'AWS/ApiGateway',
      Threshold: 1,
      AlarmActions: [Match.anyValue()],
    });
    t.hasResourceProperties('AWS::CloudWatch::Alarm', {
      MetricName: 'Errors',
      Namespace: 'AWS/Lambda',
      Dimensions: [{ Name: 'FunctionName', Value: Match.anyValue() }],
      AlarmActions: [Match.anyValue()],
    });
    expect(alarmIds(t).filter((id) => /ApiServerError|TestDataReaper/.test(id))).toHaveLength(2);
  });

  it('alarms on API server errors in prod (no reaper there)', () => {
    const ids = alarmIds(stack('prod', 'jobdeputy-prod-lhr'));
    expect(ids.some((id) => id.startsWith('ApiServerErrorAlarm'))).toBe(true);
    expect(ids.some((id) => id.startsWith('TestDataReaperAlarm'))).toBe(false);
  });

  it('creates no alarms at all in personal or PR stacks (no subscribers; free alarms kept for shared stacks)', () => {
    for (const owner of ['nava', 'pr42']) {
      expect(alarmIds(stack('dev', `jobdeputy-dev-${owner}-iad`, owner)), owner).toEqual([]);
    }
  });

  it('has exactly these alarms in the shared dev stack, within the 10 free ones', () => {
    const names = alarmIds(stack('dev', 'jobdeputy-dev-iad')).map((id) =>
      id.replace(/[0-9A-F]{8}$/, ''),
    );
    // T08d1: one queue health check replaced the 8 queue alarms (dead letters and backlogs),
    // so new queues add no alarm. The two LLM alarms (T08b3) are back within the free 10.
    expect(names).toEqual([
      'ApiServerErrorAlarm',
      // #372: an adapter switched itself off; a visit has waited a day in its queue.
      'CatalogVisitsAdapterTrippedAlarm',
      'CatalogVisitsOldestVisitAlarm',
      // #371: the catalog planner (twice an hour) failed.
      'CatalogVisitsPlannerErrorAlarm',
      'LlmMonitoringRejectedOutputsAlarm',
      'LlmMonitoringTimeoutsAlarm',
      'QueueHealthCheckerErrorAlarm',
      // #164: a report of a problem stored but not emailed.
      'ReportAlertNotSentAlarm',
      'TestDataReaperAlarm',
    ]);
    expect(names.length).toBeLessThanOrEqual(10);
  });

  /** The checker's watched queues, as its environment lists them (resolved names). */
  const watched = (t: Template) => {
    const [fn] = Object.values(t.findResources('AWS::Lambda::Function')).filter(
      (f) => f.Properties.Environment?.Variables?.WATCHED_QUEUES,
    );
    // A join of text and queue URLs: the text alone holds the names and limits.
    const parts: unknown[] =
      fn?.Properties.Environment.Variables.WATCHED_QUEUES['Fn::Join'][1] ?? [];
    const text = parts.filter((p) => typeof p === 'string').join('');
    const names = [...text.matchAll(/"name":"([a-z-]+)"/g)].map((m) => m[1]);
    const backlogs = [...text.matchAll(/"name":"([a-z-]+)"[^}]*?"backlogAfterSeconds":(\d+)/g)].map(
      (m) => [m[1], Number(m[2])],
    );
    return { names: names.sort(), backlogs: backlogs.sort() };
  };

  it("checks every worker queue, and a backlog above each queue's slowest normal path", () => {
    const t = stack('dev', 'jobdeputy-dev-iad');
    const { names, backlogs } = watched(t);
    expect(names).toEqual([
      'account-deletions',
      // #382: the batches the publisher gave up (watched as both queue and dead letters).
      'catalog-publish',
      // #382: a weekly repair run that failed (watched as both queue and dead letters).
      'catalog-repair',
      // #383: the catalog daily report's failures (watched as both queue and dead letters).
      'catalog-report-failures',
      'catalog-visits',
      'catalog-visits-pipe',
      'crawls',
      'daily-picks',
      'document-scans',
      'key-checks',
      'ping-jobs',
      'relevance',
      // #479: the résumé read as it is uploaded.
      'resume-reading',
      'tailoring',
    ]);
    expect(backlogs).toEqual([
      ['account-deletions', 60 * 60],
      ['crawls', 15 * 60],
      // #551: a day's run for a few thousand people.
      ['daily-picks', 2 * 60 * 60],
      ['document-scans', 30 * 60],
      ['relevance', 30 * 60],
      ['resume-reading', 15 * 60],
      // #550: 3 attempts of up to 8 minutes, with waits of 1 and 2 minutes.
      ['tailoring', 30 * 60],
    ]);
    // Every 5 minutes; a missed run is not retried (the next one comes soon).
    t.hasResourceProperties('AWS::Events::Rule', {
      ScheduleExpression: 'rate(5 minutes)',
      Targets: [Match.objectLike({ RetryPolicy: { MaximumRetryAttempts: 0 } })],
    });
  });

  it('gives the checker only the reads and writes it makes', () => {
    const t = stack('dev', 'jobdeputy-dev-iad');
    const [role] = Object.entries(t.findResources('AWS::IAM::Policy')).filter(([id]) =>
      id.startsWith('QueueHealthChecker'),
    );
    const statements = (role?.[1].Properties.PolicyDocument.Statement ?? []) as {
      Action: string | string[];
      Resource: unknown;
    }[];
    const actions = [...new Set(statements.flatMap((s) => [s.Action].flat()))].sort();
    expect(actions).toEqual([
      'sns:Publish',
      'sqs:GetQueueAttributes',
      'ssm:GetParameter',
      'ssm:PutParameter',
    ]);
    const ssm = statements.filter((s) => [s.Action].flat().some((a) => a.startsWith('ssm:')));
    expect(JSON.stringify(ssm.map((s) => s.Resource))).toMatch(/QueueHealthState/);
    // Seven queues and their dead-letter queues: counts only.
    const sqs = statements.filter((s) => [s.Action].flat().includes('sqs:GetQueueAttributes'));
    // #371: the visit queue, its dead-letter queue, and the Pipe's (watched as both).
    // #383: and the catalog report's failure queue. #382: the publisher's, and the repair's.
    // #479: the résumé-reading queue and its dead-letter queue.
    // #551: the daily picks' queue and its dead-letter queue.
    expect(sqs.flatMap((s) => [s.Resource].flat())).toHaveLength(24);
  });

  it('has no queue health check in personal, PR, or (for now) any stack without alarms', () => {
    expect(watched(stack('dev', 'jobdeputy-dev-pr42-iad', 'pr42')).names).toEqual([]);
  });

  it('keeps each prod stack within the 10 free alarms (no reaper, test site, or ping)', () => {
    for (const cell of ['iad', 'bom', 'lhr']) {
      expect(alarmIds(stack('prod', `jobdeputy-prod-${cell}`)).length, cell).toBeLessThanOrEqual(
        10,
      );
    }
  });

  it('refuses reserved test domains at sign-up in every stage, allowing test users only in dev', () => {
    const env = (t: Template) =>
      Object.values(t.findResources('AWS::Lambda::Function'))
        .map((f) => f.Properties.Environment?.Variables?.ALLOW_TEST_USERS)
        .filter(Boolean);
    const dev = stack('dev', 'jobdeputy-dev-iad');
    dev.hasResourceProperties('AWS::Cognito::UserPool', {
      LambdaConfig: { PreSignUp: Match.anyValue() },
    });
    expect(env(dev)).toEqual(['true']);
    dev.hasResourceProperties('AWS::Cognito::UserPoolGroup', { GroupName: 'integration-tests' });
    dev.hasResourceProperties('AWS::Cognito::UserPoolGroup', { GroupName: 'premium' });
    for (const cell of ['iad', 'bom', 'lhr']) {
      const prod = stack('prod', `jobdeputy-prod-${cell}`);
      prod.hasResourceProperties('AWS::Cognito::UserPool', {
        LambdaConfig: { PreSignUp: Match.anyValue() },
      });
      expect(env(prod), cell).toEqual(['false']);
      // #74: the premium group, #250's monitor group and #324's admin group; the
      // integration-tests group never reaches prod.
      prod.resourceCountIs('AWS::Cognito::UserPoolGroup', 3);
      prod.hasResourceProperties('AWS::Cognito::UserPoolGroup', { GroupName: 'admin' });
      prod.hasResourceProperties('AWS::Cognito::UserPoolGroup', { GroupName: 'premium' });
      prod.hasResourceProperties('AWS::Cognito::UserPoolGroup', { GroupName: 'monitor' });
    }
  });

  it("lets the admin invites function touch only the invite list, the sender's ARN, and admin@ (#324)", () => {
    for (const [stage, id] of [
      ['dev', 'jobdeputy-dev-iad'],
      ['prod', 'jobdeputy-prod-iad'],
    ] as const) {
      const t = stack(stage, id);
      const fn = Object.entries(t.findResources('AWS::Lambda::Function')).find(
        ([, f]) => f.Properties.Environment?.Variables?.INVITE_SENDER_PARAMETER,
      );
      if (!fn) throw new Error(`no invite function in ${stage}`);
      const role = (fn[1].Properties.Role as { 'Fn::GetAtt': string[] })['Fn::GetAtt'][0];
      const statements = Object.values(t.findResources('AWS::IAM::Policy'))
        .filter((p) => (p.Properties.Roles as { Ref: string }[]).some((r) => r.Ref === role))
        .flatMap((p) => p.Properties.PolicyDocument.Statement as Record<string, unknown>[]);
      const text = JSON.stringify(statements);
      expect(text).toContain(`parameter/jobdeputy/${id}/sign-up-invites`);
      expect(text).toContain('parameter/jobdeputy/mail/invite-sender-identity-arn');
      const actions = statements.flatMap((s) => [s.Action].flat() as string[]).sort();
      expect(actions).toEqual(
        ['ses:SendEmail', 'ssm:GetParameter', 'ssm:GetParameter', 'ssm:PutParameter'].sort(),
      );
      const ses = statements.find((s) => s.Action === 'ses:SendEmail');
      expect(ses?.Condition).toEqual({
        StringEquals: { 'ses:FromAddress': 'admin@jobdeputy.com' },
      });
    }
  });

  it('makes prod sign-up invite-only, reading only its own invite list (#321)', () => {
    const vars = (t: Template) =>
      Object.values(t.findResources('AWS::Lambda::Function'))
        .map((f) => f.Properties.Environment?.Variables)
        .filter((v) => v?.INVITE_ONLY !== undefined);
    const dev = stack('dev', 'jobdeputy-dev-iad');
    expect(vars(dev)).toEqual([expect.objectContaining({ INVITE_ONLY: 'off' })]);
    expect(vars(dev)[0]).not.toHaveProperty('SIGN_UP_INVITES_PARAMETER');
    for (const cell of ['iad', 'bom', 'lhr']) {
      const prod = stack('prod', `jobdeputy-prod-${cell}`);
      expect(vars(prod), cell).toEqual([
        expect.objectContaining({
          INVITE_ONLY: 'on',
          SIGN_UP_INVITES_PARAMETER: `/jobdeputy/jobdeputy-prod-${cell}/sign-up-invites`,
        }),
      ]);
      // Read only, that one parameter, and the list itself is never in the template.
      const policies = Object.entries(prod.findResources('AWS::IAM::Policy')).filter(([id]) =>
        id.startsWith('PreSignUpInvites'),
      );
      expect(policies, cell).toHaveLength(1);
      const statements = (policies[0]?.[1].Properties.PolicyDocument.Statement ?? []) as {
        Action: unknown;
      }[];
      expect(statements.map((statement) => statement.Action)).toEqual(['ssm:GetParameter']);
      const parameters = Object.values(prod.findResources('AWS::SSM::Parameter'));
      expect(JSON.stringify(parameters), cell).not.toContain('sign-up-invites');
    }
  });
});

describe('the catalog visit queue (#371 review)', () => {
  it('alarms on the planner only after two failed runs in a row', () => {
    const alarms = Object.entries(
      stack('dev', 'jobdeputy-dev-iad').findResources('AWS::CloudWatch::Alarm'),
    ).filter(([id]) => id.startsWith('CatalogVisitsPlannerErrorAlarm'));
    expect(alarms).toHaveLength(1);
    expect(alarms[0]?.[1].Properties).toMatchObject({
      MetricName: 'Errors',
      Period: 30 * 60,
      EvaluationPeriods: 2,
      DatapointsToAlarm: 2,
      TreatMissingData: 'notBreaching',
    });
  });

  it('alarms when a visit has waited a day, and on nothing else of the queue (#372)', () => {
    // The worker reads the queue now. A message expires at 47 hours without reaching a
    // dead-letter queue, so its age is the only sign that visits are not being made.
    for (const [stage, name] of [
      ['dev', 'jobdeputy-dev-iad'],
      ['prod', 'jobdeputy-prod-iad'],
    ] as const) {
      const sqsAlarms = Object.values(
        stack(stage, name).findResources('AWS::CloudWatch::Alarm'),
      ).filter((a) => a.Properties.Namespace === 'AWS/SQS');
      expect(sqsAlarms, stage).toHaveLength(1);
      expect(sqsAlarms[0]?.Properties, stage).toMatchObject({
        MetricName: 'ApproximateAgeOfOldestMessage',
        Statistic: 'Maximum',
        Threshold: 24 * 60 * 60,
        ComparisonOperator: 'GreaterThanOrEqualToThreshold',
        TreatMissingData: 'notBreaching',
      });
      expect(JSON.stringify(sqsAlarms[0]?.Properties.Dimensions), stage).toContain(
        'CatalogVisitsQueue',
      );
    }
  });

  it('alarms when an adapter switches itself off, on the line the worker logs (#372)', () => {
    const t = stack('dev', 'jobdeputy-dev-iad');
    const filters = Object.values(t.findResources('AWS::Logs::MetricFilter')).filter(
      (f) => f.Properties.MetricTransformations[0].MetricName === 'AdapterTripped',
    );
    expect(filters).toHaveLength(1);
    expect(filters[0]?.Properties).toMatchObject({
      FilterPattern: `{ $.message = "${CATALOG_ADAPTER_TRIPPED}" }`,
      MetricTransformations: [{ MetricNamespace: 'JobDeputy/Catalog', MetricValue: '1' }],
    });
    expect(JSON.stringify(filters[0]?.Properties.LogGroupName)).toContain('CatalogVisitsWorker');
    const alarms = Object.entries(t.findResources('AWS::CloudWatch::Alarm')).filter(([id]) =>
      id.startsWith('CatalogVisitsAdapterTrippedAlarm'),
    );
    expect(alarms[0]?.[1].Properties).toMatchObject({
      MetricName: 'AdapterTripped',
      Namespace: 'JobDeputy/Catalog',
      Threshold: 1,
      EvaluationPeriods: 1,
      TreatMissingData: 'notBreaching',
    });
    // Personal and PR stacks have no subscribers, so no filter and no alarm.
    const pr = stack('dev', 'jobdeputy-dev-pr42-iad', 'pr42');
    expect(
      Object.values(pr.findResources('AWS::Logs::MetricFilter')).filter(
        (f) => f.Properties.MetricTransformations[0].MetricName === 'AdapterTripped',
      ),
    ).toEqual([]);
  });

  it('counts the lines of readers that failed or stalled a board, with no alarm of their own (#380)', () => {
    const t = stack('dev', 'jobdeputy-dev-iad');
    for (const [name, line] of [
      ['ReadersFailed', CATALOG_READERS_FAILED_LOGGED],
      ['ReadersStalled', CATALOG_READERS_STALLED_LOGGED],
    ] as const) {
      const filters = Object.values(t.findResources('AWS::Logs::MetricFilter')).filter(
        (f) => f.Properties.MetricTransformations[0].MetricName === name,
      );
      expect(filters, name).toHaveLength(1);
      expect(filters[0]?.Properties).toMatchObject({
        FilterPattern: `{ $.message = "${line}" }`,
        MetricTransformations: [{ MetricNamespace: 'JobDeputy/Catalog', MetricValue: '1' }],
      });
      // A paid alarm each: the daily report and the dashboard show them instead.
      expect(
        Object.values(t.findResources('AWS::CloudWatch::Alarm')).filter(
          (a) => a.Properties.MetricName === name,
        ),
      ).toEqual([]);
    }
  });
});
