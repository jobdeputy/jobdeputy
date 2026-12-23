import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { picksDay } from '../../packages/shared/src/daily-picks.js';
import { buildApp } from '../lib/build-app.js';

/** #551: the daily picks' queue, schedule, switch and rights. */
const templateOf = (stage: 'dev' | 'prod', name: string) =>
  Template.fromStack(buildApp({ stage, env: {} }).node.findChild(name) as never);
const t = templateOf('dev', 'jobdeputy-dev-iad');

function statementsOf(prefix: string) {
  const policies = Object.entries(t.findResources('AWS::IAM::Policy')).filter(([id]) =>
    id.startsWith(prefix),
  );
  expect(policies, prefix).toHaveLength(1);
  return policies.flatMap(
    ([, policy]) =>
      policy.Properties.PolicyDocument.Statement as {
        Action: string | string[];
        Resource: unknown;
        Condition?: unknown;
      }[],
  );
}
/** Each right, as `<action> <what it is on>`. */
const rightsOf = (prefix: string, on: string[]) =>
  statementsOf(prefix)
    .flatMap((st) => {
      const resource = JSON.stringify(st.Resource);
      const names = on.filter((name) => resource.includes(name));
      return [st.Action]
        .flat()
        .flatMap((a) => (names.length ? names : ['?']).map((n) => `${a} ${n}`));
    })
    .sort();

describe('the daily picks (#551)', () => {
  it('ship switched off, in dev and prod', () => {
    for (const [stage, name] of [
      ['dev', 'jobdeputy-dev-iad'],
      ['prod', 'jobdeputy-prod-iad'],
    ] as const) {
      const settings = Object.values(templateOf(stage, name).findResources('AWS::SSM::Parameter'))
        .map((p) => p.Properties)
        .filter((p) => /\/daily-picks(-email)?$/.test(String(p.Name)));
      // Pinned whole: any change here rewrites the live value on the next deploy. #546: the
      // email has its own switch, off too.
      expect(settings).toEqual(
        ['daily-picks', 'daily-picks-email'].map((setting) => ({
          Name: `/jobdeputy/${name}/${setting}`,
          Type: 'String',
          Value: '{"enabled":false}',
          Tags: { cell: 'iad', project: 'jobdeputy', stage },
        })),
      );
      // The links' signing key is never in the template: a script writes it (a SecureString).
      expect(JSON.stringify(templateOf(stage, name).toJSON())).not.toMatch(
        /"Name":"[^"]*daily-picks-email-key"/,
      );
    }
  });

  it('runs once a day, just after the picks day starts', () => {
    t.hasResourceProperties('AWS::Events::Rule', {
      ScheduleExpression: 'cron(35 8 * * ? *)',
      Targets: [Match.objectLike({ Input: '{"plan":true}' })],
    });
    expect(picksDay(new Date('2026-12-20T08:35:00Z'))).toBe('2026-12-20');
    expect(picksDay(new Date('2026-12-20T07:35:00Z'))).toBe('2026-12-19');
  });

  it('starts a person’s first run from a new role or their first settings, IDs only', () => {
    const pipe = Object.values(t.findResources('AWS::Pipes::Pipe')).find((p) =>
      JSON.stringify(p.Properties.Source).includes('PreferencesTable'),
    );
    const filters = pipe?.Properties.SourceParameters.FilterCriteria.Filters ?? [];
    expect(filters).toHaveLength(1);
    expect(JSON.parse(filters[0].Pattern)).toEqual({
      eventName: ['INSERT'],
      dynamodb: { NewImage: { type: { S: ['role', 'search'] } } },
    });
    expect(pipe?.Properties.TargetParameters.InputTemplate).toBe(
      '{"userId": "<$.dynamodb.Keys.userId.S>"}',
    );
  });

  it('waits 10 minutes, for the set-up’s later answers, and gives up into a dead-letter queue', () => {
    t.hasResourceProperties('AWS::SQS::Queue', {
      QueueName: 'jobdeputy-dev-iad-daily-picks',
      DelaySeconds: 600,
      VisibilityTimeout: 720,
      RedrivePolicy: { maxReceiveCount: 3, deadLetterTargetArn: Match.anyValue() },
    });
  });

  it('the worker reads what it needs and puts new items only', () => {
    const on = [
      'PreferencesTable',
      'UsersTable',
      'JobsTable',
      'UsageTable',
      'AuditTable',
      'CatalogBoardsTable',
      'CatalogSwitches',
      'CrawlLimits',
      'DailyPicksSetting',
      'DailyPicksEmailSetting',
      'daily-picks-email-key',
      'invite-sender-identity-arn',
      'identity/jobdeputy.com',
      'DailyPicksPipelineQueue',
      'UserPool',
    ];
    const rights = rightsOf('DailyPicksWorkerFn', on).filter((r) => !/^sqs:(?!Send)|^s3:/.test(r));
    // "CatalogJobsTable" holds "JobsTable" too: said by its own name below.
    expect(rights).toEqual([
      'cognito-idp:ListUsersInGroup UserPool',
      'dynamodb:BatchGetItem JobsTable',
      'dynamodb:GetItem CatalogBoardsTable',
      'dynamodb:GetItem JobsTable',
      'dynamodb:GetItem PreferencesTable',
      'dynamodb:GetItem UsageTable',
      'dynamodb:GetItem UsersTable',
      'dynamodb:PutItem AuditTable',
      'dynamodb:PutItem JobsTable',
      'dynamodb:PutItem UsageTable',
      // #555: only the index of the person's applications (below).
      'dynamodb:Query JobsTable',
      'dynamodb:Query PreferencesTable',
      'dynamodb:Query UsageTable',
      'dynamodb:Scan PreferencesTable',
      // #546: the email, through jobdeputy.com's identity only (and only as admin@, below).
      'ses:SendEmail identity/jobdeputy.com',
      // Its own queue: the daily message queues each person.
      'sqs:SendMessage DailyPicksPipelineQueue',
      'ssm:GetParameter CatalogSwitches',
      'ssm:GetParameter CrawlLimits',
      'ssm:GetParameter DailyPicksEmailSetting',
      'ssm:GetParameter DailyPicksSetting',
      'ssm:GetParameter daily-picks-email-key',
      'ssm:GetParameter invite-sender-identity-arn',
    ]);
    const ses = statementsOf('DailyPicksWorkerFn').filter((st) =>
      [st.Action].flat().some((a) => a.startsWith('ses:')),
    );
    expect(ses).toEqual([
      {
        Action: 'ses:SendEmail',
        Effect: 'Allow',
        Resource: 'arn:aws:ses:us-east-1:*:identity/jobdeputy.com',
        Condition: { StringEquals: { 'ses:FromAddress': 'admin@jobdeputy.com' } },
      },
    ]);
    const get = statementsOf('DailyPicksWorkerFn').filter(
      (st) =>
        [st.Action].flat().includes('dynamodb:GetItem') &&
        JSON.stringify(st.Resource).includes('JobsTable'),
    );
    expect(JSON.stringify(get)).toContain('CatalogJobsTable');
    const listsJobs = statementsOf('DailyPicksWorkerFn').filter(
      (st) =>
        [st.Action].flat().includes('dynamodb:Query') &&
        JSON.stringify(st.Resource).includes('JobsTable'),
    );
    expect(listsJobs).toHaveLength(1);
    expect(JSON.stringify(listsJobs[0]?.Resource)).toContain('/index/applied');
    // S3: the published files alone; never a person's files, nor a description (#517).
    const s3 = statementsOf('DailyPicksWorkerFn').filter((st) =>
      [st.Action].flat().some((a) => a.startsWith('s3:')),
    );
    expect(s3.flatMap((st) => [st.Action].flat()).sort()).toEqual([
      's3:GetObject',
      's3:ListBucket',
    ]);
    for (const st of s3) expect(JSON.stringify(st)).toContain('catalog/snapshots/*');
    expect(JSON.stringify(s3)).not.toMatch(/users\/|descriptions/);
  });

  it('#546: the email links to the site and the API, and only the profile API checks its links', () => {
    const prod = templateOf('prod', 'jobdeputy-prod-iad');
    const env = Object.values(prod.findResources('AWS::Lambda::Function'))
      .map((f) => f.Properties.Environment?.Variables ?? {})
      .find((v) => v.PICKS_EMAIL_PARAMETER);
    expect(env).toMatchObject({
      SITE_URL: 'https://jobdeputy.com',
      API_URL: 'https://api.jobdeputy.com',
      PICKS_EMAIL_KEY_PARAMETER: '/jobdeputy/jobdeputy-prod-iad/daily-picks-email-key',
      PICKS_EMAIL_SENDER_PARAMETER: '/jobdeputy/mail/invite-sender-identity-arn',
    });
    const checkers = Object.entries(t.findResources('AWS::Lambda::Function'))
      .filter(([, f]) => f.Properties.Environment?.Variables?.PICKS_EMAIL_KEY_PARAMETER)
      .map(([id]) => id.replace(/[0-9A-F]{8}$/, ''));
    expect(checkers.sort()).toEqual(['DailyPicksWorkerFn', 'ProfileApiFn']);
    // The profile API reads that key and no other parameter.
    const ssm = statementsOf('ProfileApiFnServiceRoleDefaultPolicy').filter((st) =>
      [st.Action].flat().some((a) => a.startsWith('ssm:')),
    );
    expect(ssm.map((st) => [st.Action, JSON.stringify(st.Resource)])).toEqual([
      ['ssm:GetParameter', expect.stringContaining('daily-picks-email-key')],
    ]);
  });
});
