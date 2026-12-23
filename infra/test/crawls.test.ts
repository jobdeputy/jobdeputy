import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { MAX_RECEIVES as WORKER_MAX_RECEIVES } from '../../apps/worker/src/crawl-worker.js';
import { buildApp } from '../lib/build-app.js';
import { MAX_RECEIVES } from '../lib/cell-stack.js';

const t = Template.fromStack(
  buildApp({ stage: 'dev', env: {} }).node.findChild('jobdeputy-dev-iad') as never,
);

type Statement = { Action: string | string[]; Resource: unknown; Condition?: unknown };
function statementsFor(logicalIdPrefix: string): Statement[] {
  const policies = Object.entries(t.findResources('AWS::IAM::Policy')).filter(([id]) =>
    id.startsWith(logicalIdPrefix),
  );
  expect(policies.length).toBeGreaterThan(0);
  return policies.flatMap(([, p]) => p.Properties.PolicyDocument.Statement as Statement[]);
}
/** Actions granted on the resource whose JSON mentions `resource` (a logical ID or ARN part). */
function actionsOn(statements: Statement[], resource: string): string[] {
  return [
    ...new Set(
      statements
        // The logical ID's start: `JobsTable` is not `CatalogJobsTable`.
        .filter((s) => JSON.stringify(s.Resource).includes(`"${resource}`))
        .flatMap((s) => [s.Action].flat()),
    ),
  ].sort();
}

describe('crawl pipeline (T06b)', () => {
  it('builds sources, crawls (with a stream and expiry), and audit, keyed by userId', () => {
    for (const [name, sortKey] of [
      ['sources', 'sourceId'],
      ['crawls', 'crawlId'],
      ['audit', 'auditId'],
    ] as const) {
      t.hasResourceProperties('AWS::DynamoDB::Table', {
        TableName: `jobdeputy-dev-iad-${name}`,
        KeySchema: [
          { AttributeName: 'userId', KeyType: 'HASH' },
          { AttributeName: sortKey, KeyType: 'RANGE' },
        ],
        BillingMode: 'PAY_PER_REQUEST',
      });
    }
    t.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'jobdeputy-dev-iad-crawls',
      StreamSpecification: { StreamViewType: 'NEW_IMAGE' },
      TimeToLiveSpecification: { AttributeName: 'ttl', Enabled: true },
    });
    t.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'jobdeputy-dev-iad-audit',
      TimeToLiveSpecification: { AttributeName: 'ttl', Enabled: true },
    });
    const sources = Object.values(t.findResources('AWS::DynamoDB::Table')).find(
      (r) => r.Properties.TableName === 'jobdeputy-dev-iad-sources',
    );
    expect(sources?.Properties.StreamSpecification).toBeUndefined();
  });

  it('starts work only for new queued crawls, sending the crawl key only', () => {
    t.hasResourceProperties('AWS::Pipes::Pipe', {
      Source: { 'Fn::GetAtt': [Match.stringLikeRegexp('^CrawlsTable'), 'StreamArn'] },
      SourceParameters: {
        FilterCriteria: {
          Filters: [
            {
              Pattern: JSON.stringify({
                eventName: ['INSERT'],
                dynamodb: { NewImage: { status: { S: ['queued'] } } },
              }),
            },
          ],
        },
      },
      TargetParameters: {
        InputTemplate:
          '{"userId": "<$.dynamodb.Keys.userId.S>", "crawlId": "<$.dynamodb.Keys.crawlId.S>"}',
      },
    });
  });

  it('retries 3 times with a dead-letter queue, and the worker agrees on the count', () => {
    expect(WORKER_MAX_RECEIVES).toBe(MAX_RECEIVES);
    t.hasResourceProperties('AWS::SQS::Queue', {
      QueueName: 'jobdeputy-dev-iad-crawls',
      // 6 × the 180 s worker timeout (T07b: a page, then its job board's feed).
      VisibilityTimeout: 1080,
      RedrivePolicy: { maxReceiveCount: 3, deadLetterTargetArn: Match.anyValue() },
    });
    t.hasResourceProperties('AWS::Lambda::Function', {
      Timeout: 180,
      MemorySize: 256,
      Environment: { Variables: Match.objectLike({ CRAWLS_TABLE_NAME: Match.anyValue() }) },
    });
  });

  it('gives the worker only the writes it makes, and S3 writes of fetched pages only', () => {
    const worker = statementsFor('CrawlWorkerFn');
    // #50: a list run reads itself and its company crawls, and puts each company crawl.
    expect(actionsOn(worker, 'CrawlsTable')).toEqual([
      'dynamodb:GetItem',
      'dynamodb:PutItem',
      'dynamodb:UpdateItem',
    ]);
    expect(actionsOn(worker, 'SourcesTable')).toEqual(['dynamodb:GetItem', 'dynamodb:UpdateItem']);
    expect(actionsOn(worker, 'AuditTable')).toEqual(['dynamodb:PutItem']);
    expect(actionsOn(worker, 'UsersTable')).toEqual(['dynamodb:GetItem']);
    // T07b: one update per job; T08d3: a batch read of which have descriptions. Never a
    // delete, a query, or a scan.
    expect(actionsOn(worker, 'JobsTable')).toEqual([
      'dynamodb:BatchGetItem',
      'dynamodb:UpdateItem',
    ]);
    const s3 = worker.filter((s) => [s.Action].flat().some((a) => a.startsWith('s3:')));
    expect(s3.flatMap((s) => [s.Action].flat()).sort()).toEqual([
      's3:PutObject',
      's3:PutObjectTagging',
    ]);
    expect(JSON.stringify(s3.map((s) => s.Resource))).toContain('/derived/users/*/crawls/*/page');
  });

  it("treats only the stack's own test site as a list, in dev stacks only (#50)", () => {
    const hosts = (template: Template) =>
      Object.values(template.findResources('AWS::Lambda::Function'))
        .map((f) => f.Properties.Environment?.Variables?.TEST_LIST_HOST)
        .filter((v) => v !== undefined);
    const prod = Template.fromStack(
      buildApp({ stage: 'prod', env: {} }).node.findChild('jobdeputy-prod-iad') as never,
    );
    expect(hosts(prod)).toEqual([]);
    // The searches API's and (#122 find_jobs) the MCP server's: one host, the same for both.
    const found = hosts(t);
    expect(found).toHaveLength(2);
    expect(found[1]).toEqual(found[0]);
    expect(JSON.stringify(found[0])).toContain('TestSiteApi');
    expect(JSON.stringify(found[0])).toContain('.execute-api.');
  });

  it('gives the crawls API only the calls it makes', () => {
    const api = statementsFor('CrawlsApiFn');
    expect(actionsOn(api, 'CrawlsTable')).toEqual([
      'dynamodb:GetItem',
      'dynamodb:PutItem',
      'dynamodb:Query',
      'dynamodb:UpdateItem',
    ]);
    expect(actionsOn(api, 'SourcesTable')).toEqual(['dynamodb:GetItem', 'dynamodb:UpdateItem']);
    expect(actionsOn(api, 'AuditTable')).toEqual(['dynamodb:PutItem']);
    // #122: a key's status only, a Query that must set Select (AiKeys.grantStatusRead).
    expect(actionsOn(api, 'AiKeysTable')).toEqual(['dynamodb:Query']);
    expect(api.flatMap((s) => [s.Action].flat()).some((a) => a.startsWith('s3:'))).toBe(false);
  });

  it("lets the jobs API read the jobs it shows, and change only a job, its audit entry, its company's applications, and its versions' applied mark (T07b, #49, #52, #125)", () => {
    const jobs = statementsFor('JobsApiFn');
    const dynamo = jobs.filter((s) => [s.Action].flat().some((a) => a.startsWith('dynamodb:')));
    expect(dynamo.flatMap((s) => [s.Action].flat()).sort()).toEqual([
      'dynamodb:BatchGetItem',
      'dynamodb:GetItem',
      'dynamodb:GetItem',
      'dynamodb:GetItem',
      'dynamodb:GetItem',
      'dynamodb:GetItem',
      // #385: one catalog job, a brought job's match, and its board's status (pinned in
      // catalog.test.ts).
      'dynamodb:GetItem',
      'dynamodb:GetItem',
      'dynamodb:PutItem',
      'dynamodb:PutItem',
      'dynamodb:Query',
      'dynamodb:Query',
      'dynamodb:UpdateItem',
      'dynamodb:UpdateItem',
    ]);
    expect(actionsOn(jobs, 'JobsTable')).toEqual([
      'dynamodb:BatchGetItem',
      'dynamodb:GetItem',
      'dynamodb:Query',
      'dynamodb:UpdateItem',
    ]);
    // #52: the stage change's audit entry, and the account-deletion marker (read only).
    expect(actionsOn(jobs, 'AuditTable')).toEqual(['dynamodb:PutItem']);
    expect(actionsOn(jobs, 'UsersTable')).toEqual(['dynamodb:GetItem']);
    expect(actionsOn(jobs, 'CatalogJobsTable')).toEqual(['dynamodb:GetItem']);
    expect(actionsOn(jobs, 'CatalogBoardsTable')).toEqual(['dynamodb:GetItem']);
    // #125: the stage change marks the tailored versions it records, and changing what a job
    // was sent with reads a version's few facts first; never its text, never a delete.
    expect(actionsOn(jobs, 'DocumentsTable')).toEqual(['dynamodb:GetItem', 'dynamodb:UpdateItem']);
    const onDocuments = (action: string) =>
      jobs.find(
        (s) =>
          JSON.stringify(s.Resource).includes('DocumentsTable') &&
          [s.Action].flat().includes(action),
      );
    expect(onDocuments('dynamodb:GetItem')?.Condition).toEqual({
      'ForAllValues:StringEquals': {
        'dynamodb:Attributes': [
          'userId',
          'documentId',
          'origin',
          'kind',
          'status',
          'companyKey',
          'jobIds',
          'pruningAt',
        ],
      },
      StringEqualsIfExists: { 'dynamodb:Select': 'SPECIFIC_ATTRIBUTES' },
    });
    const marks = onDocuments('dynamodb:UpdateItem');
    expect(marks?.Condition).toEqual({
      'ForAllValues:StringEquals': {
        'dynamodb:Attributes': ['userId', 'documentId', 'appliedJobIds', 'pruningAt'],
      },
      StringEqualsIfExists: { 'dynamodb:ReturnValues': 'NONE' },
    });
    // #52 PR E: the company's applications (`APPLIED#`), read, then replaced in the stage's
    // transaction; Matches queries them.
    expect(actionsOn(jobs, 'UsageTable')).toEqual([
      'dynamodb:GetItem',
      'dynamodb:PutItem',
      'dynamodb:Query',
    ]);
    // The jobs-per-company limit: the user's setting and the admin's parameter, read only.
    expect(actionsOn(jobs, 'PreferencesTable')).toEqual(['dynamodb:GetItem']);
    const ssm = jobs.filter((s) => [s.Action].flat().some((a) => a.startsWith('ssm:')));
    expect(ssm.flatMap((s) => [s.Action].flat())).toEqual(['ssm:GetParameter']);
    expect(JSON.stringify(ssm[0]?.Resource)).toMatch(/:parameter",{"Ref":"CrawlLimits/);
    expect(jobs.flatMap((s) => [s.Action].flat()).some((a) => a.startsWith('s3:'))).toBe(false);
  });

  it('indexes only applied jobs, keys only (#52)', () => {
    const table = Object.values(t.findResources('AWS::DynamoDB::Table')).find((r) =>
      String(r.Properties.TableName).endsWith('-jobs'),
    );
    // Keys only: DynamoDB refuses an INCLUDE list of more than 20 attributes (PR #77's first
    // deploy), and the list fields are more; the API reads the page's jobs in a batch.
    expect(table?.Properties.GlobalSecondaryIndexes).toEqual([
      {
        IndexName: 'applied',
        KeySchema: [
          { AttributeName: 'userId', KeyType: 'HASH' },
          { AttributeName: 'appliedAt', KeyType: 'RANGE' },
        ],
        Projection: { ProjectionType: 'KEYS_ONLY' },
      },
    ]);
  });

  it('lets the first jobs read what the person saved and the published catalog, and count a typed search (#548, #875)', () => {
    const statements = statementsFor('FirstJobsApi');
    expect(actionsOn(statements, 'UsersTable')).toEqual(['dynamodb:GetItem']);
    expect(actionsOn(statements, 'PreferencesTable')).toEqual([
      'dynamodb:GetItem',
      'dynamodb:Query',
    ]);
    expect([...new Set(statements.flatMap((s) => [s.Action].flat()))].sort()).toEqual([
      'dynamodb:GetItem',
      'dynamodb:Query',
      'dynamodb:UpdateItem',
      's3:GetObject',
      's3:ListBucket',
      'ssm:GetParameter',
    ]);
    expect(actionsOn(statements, 'UsageTable')).toEqual(['dynamodb:UpdateItem']);
    // Of the bucket, the published files alone: no résumé, no description.
    const s3 = statements.filter((s) => [s.Action].flat().some((a) => a.startsWith('s3:')));
    for (const statement of s3) {
      expect(JSON.stringify(statement)).toContain('catalog/snapshots/v1/*');
    }
    expect(JSON.stringify(s3).match(/catalog\/[a-z]+/g)).toHaveLength(2);
  });

  it('lets the audit API only read the audit table', () => {
    const audit = statementsFor('AuditApiFn');
    expect(
      audit.flatMap((s) => [s.Action].flat()).filter((a) => a.startsWith('dynamodb:')),
    ).toEqual(['dynamodb:Query']);
    expect(JSON.stringify(audit.map((s) => s.Resource))).not.toMatch(
      /CrawlsTable|SourcesTable|UsersTable/,
    );
  });
});

describe('crawl limits (T06c)', () => {
  it('keeps the admin limits in a free standard parameter, starting at the built-in defaults', () => {
    t.hasResourceProperties('AWS::SSM::Parameter', {
      Name: '/jobdeputy/jobdeputy-dev-iad/crawl-limits',
      Type: 'String',
      Value: '{"dailyDefault":20,"dailyMax":50,"maxActive":1}',
    });
    const parameter = Object.values(t.findResources('AWS::SSM::Parameter')).find(
      (p) => p.Properties.Name === '/jobdeputy/jobdeputy-dev-iad/crawl-limits',
    );
    expect(parameter?.Properties.Tier ?? 'Standard').toBe('Standard');
  });

  it('builds the usage table with expiry, keyed by userId and sk', () => {
    t.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'jobdeputy-dev-iad-usage',
      KeySchema: [
        { AttributeName: 'userId', KeyType: 'HASH' },
        { AttributeName: 'sk', KeyType: 'RANGE' },
      ],
      TimeToLiveSpecification: { AttributeName: 'ttl', Enabled: true },
    });
  });

  it('lets only the crawls API count, read settings, and read the limits parameter', () => {
    const api = statementsFor('CrawlsApiFn');
    expect(actionsOn(api, 'UsageTable')).toEqual(['dynamodb:GetItem', 'dynamodb:UpdateItem']);
    expect(actionsOn(api, 'PreferencesTable')).toEqual(['dynamodb:GetItem', 'dynamodb:PutItem']);
    const ssm = api.filter((s) => [s.Action].flat().some((a) => a.startsWith('ssm:')));
    expect(ssm.flatMap((s) => [s.Action].flat())).toEqual(['ssm:GetParameter']);
    expect(JSON.stringify(ssm[0]?.Resource)).toMatch(/:parameter",{"Ref":"CrawlLimits/);
    // #374: the catalog's switches too, and no other parameter.
    expect(JSON.stringify(ssm[0]?.Resource)).toMatch(/:parameter",{"Ref":"CatalogSwitches/);
    expect([ssm[0]?.Resource].flat()).toHaveLength(2);

    const worker = statementsFor('CrawlWorkerFn');
    // Frees the crawl's active slot when it ends (counting happens at submit); T08c: the
    // company's shown jobs. Never a delete, a query, or a scan.
    expect(actionsOn(worker, 'UsageTable')).toEqual([
      'dynamodb:GetItem',
      'dynamodb:PutItem',
      'dynamodb:UpdateItem',
    ]);
    // T08c: reads the roles, search settings, and own limits; never writes them.
    expect(actionsOn(worker, 'PreferencesTable')).toEqual(['dynamodb:GetItem', 'dynamodb:Query']);
    const workerSsm = worker.filter((s) => [s.Action].flat().some((a) => a.startsWith('ssm:')));
    expect(workerSsm.flatMap((s) => [s.Action].flat())).toEqual(['ssm:GetParameter']);
    expect(JSON.stringify(workerSsm[0]?.Resource)).toMatch(/:parameter",{"Ref":"CrawlLimits/);
  });

  it('T08c: jobs expire through the table time to live, not a delete permission', () => {
    t.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: Match.stringLikeRegexp('-jobs$'),
      TimeToLiveSpecification: { AttributeName: 'ttl', Enabled: true },
    });
  });
});

describe('audit history for every action (T06d)', () => {
  it('lets each function that changes user data write audit entries, and only add them', () => {
    for (const fn of [
      'ProfileApiFn',
      'DocumentsApiFn',
      'DocumentsWorkerFn',
      'CrawlsApiFn',
      'CrawlWorkerFn',
    ]) {
      expect(actionsOn(statementsFor(fn), 'AuditTable'), fn).toEqual(['dynamodb:PutItem']);
    }
    expect(actionsOn(statementsFor('AuditApiFn'), 'AuditTable')).toEqual(['dynamodb:Query']);
  });
});
