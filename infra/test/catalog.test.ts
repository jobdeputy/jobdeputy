import { catalogSwitches } from '@jobdeputy/shared';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../lib/build-app.js';

/**
 * #369 (0034): the shared job catalog's two tables. They hold public postings only: no user ID,
 * not on the account-deletion list, and no role that can touch them can touch user data.
 */
const app = buildApp({ stage: 'dev', env: {} });
const t = Template.fromStack(app.node.findChild('jobdeputy-dev-iad') as never);

type Resource = { Properties: Record<string, unknown> };
const tables = t.findResources('AWS::DynamoDB::Table') as Record<string, Resource>;
const keysOf = (r: Resource) =>
  r.Properties.KeySchema as { AttributeName: string; KeyType: 'HASH' | 'RANGE' }[];
const catalogIds = Object.keys(tables).filter((id) => id.startsWith('Catalog'));
const userIds = Object.entries(tables)
  .filter(([, r]) => keysOf(r).some((k) => k.KeyType === 'HASH' && k.AttributeName === 'userId'))
  .map(([id]) => id);

describe('the catalog tables (#369)', () => {
  it('are the two tables 0034 describes, with their keys, streams and time to live', () => {
    expect(catalogIds.sort()).toEqual([
      expect.stringMatching(/^CatalogBoardsTable/),
      expect.stringMatching(/^CatalogJobsTable/),
    ]);
    t.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'jobdeputy-dev-iad-catalog-boards',
      KeySchema: [{ AttributeName: 'boardKey', KeyType: 'HASH' }],
      BillingMode: 'PAY_PER_REQUEST',
      StreamSpecification: { StreamViewType: 'NEW_IMAGE' },
      TimeToLiveSpecification: { AttributeName: 'ttl', Enabled: true },
    });
    t.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'jobdeputy-dev-iad-catalog-jobs',
      KeySchema: [
        { AttributeName: 'boardKey', KeyType: 'HASH' },
        { AttributeName: 'jobId', KeyType: 'RANGE' },
      ],
      BillingMode: 'PAY_PER_REQUEST',
      StreamSpecification: { StreamViewType: 'NEW_AND_OLD_IMAGES' },
      TimeToLiveSpecification: { AttributeName: 'ttl', Enabled: true },
    });
  });

  it('have no user ID, no index, no backups and no key of their own (AWS-owned encryption)', () => {
    for (const id of catalogIds) {
      const props = tables[id]?.Properties ?? {};
      expect(keysOf(tables[id] as Resource).map((k) => k.AttributeName)).not.toContain('userId');
      expect(props.GlobalSecondaryIndexes).toBeUndefined();
      expect(props.LocalSecondaryIndexes).toBeUndefined();
      expect(props.PointInTimeRecoverySpecification).toBeUndefined();
      expect(props.SSESpecification).toBeUndefined();
    }
  });

  it('are not on the account-deletion list', () => {
    const lists = Object.values(t.findResources('AWS::Lambda::Function'))
      .map((f) => f.Properties.Environment?.Variables?.USER_TABLES)
      .filter((v) => v !== undefined)
      .map((v) => JSON.stringify(v));
    expect(lists.length).toBeGreaterThan(0);
    for (const listed of lists) for (const id of catalogIds) expect(listed).not.toContain(id);
  });

  it('share no role with user data, except the crawl API, which may only read and queue (#374)', () => {
    // Every policy document in the stack: policies, managed policies, and roles' inline ones.
    const documents = [
      ...Object.entries(t.findResources('AWS::IAM::Policy')).map(([id, p]) => ({
        id,
        doc: p.Properties.PolicyDocument,
      })),
      ...Object.entries(t.findResources('AWS::IAM::ManagedPolicy')).map(([id, p]) => ({
        id,
        doc: p.Properties.PolicyDocument,
      })),
      ...Object.entries(t.findResources('AWS::IAM::Role')).flatMap(([id, r]) =>
        ((r.Properties.Policies ?? []) as { PolicyDocument: unknown }[]).map((p, i) => ({
          id: `${id}#${i}`,
          doc: p.PolicyDocument,
        })),
      ),
    ].map(({ id, doc }) => ({ id, text: JSON.stringify(doc) }));
    expect(documents.length).toBeGreaterThan(10);
    // A grant names a table by its logical ID, by its name, or by a table ARN with a wildcard.
    const wildTable = /:table\/[^"]*\*/;
    const reachesCatalog = (text: string) =>
      catalogIds.some((id) => text.includes(id)) || /-catalog-(boards|jobs)/.test(text);
    // Or DynamoDB actions on every resource (`"Resource": "*"`).
    const dynamoOnAll = (doc: string) =>
      (JSON.parse(doc).Statement as { Action: unknown; Resource: unknown }[]).some(
        (st) =>
          JSON.stringify(st.Action).includes('dynamodb:') &&
          [st.Resource].flat().some((r) => r === '*'),
      );
    // Or every action, or a statement by exclusion (NotAction, NotResource).
    const broad = (doc: string) =>
      (JSON.parse(doc).Statement as Record<string, unknown>[]).some(
        (st) =>
          'NotAction' in st || 'NotResource' in st || [st.Action].flat().some((a) => a === '*'),
      );
    // A table ARN built with Fn::Join: its parts read as one string.
    const joined = (text: string) => text.replaceAll('","', '');
    const touching = documents.filter(
      (d) =>
        reachesCatalog(d.text) ||
        wildTable.test(joined(d.text)) ||
        dynamoOnAll(d.text) ||
        broad(d.text),
    );
    const name = (id: string) => id.replace(/[0-9A-F]{8}(#\d+)?$/, '');
    // #374 (flows/catalog.md, "Who may do what"): the crawl API reads the catalog and writes only
    // a pasted link's visit request; the MCP server (find_jobs) only reads it; the crawl worker
    // reads it and adds a board it read. Their roles hold user tables too, so their catalog
    // statements are pinned, and nothing else.
    const catalogTable = (prefix: string) => catalogIds.find((id) => id.startsWith(prefix));
    // Exactly what requestUserVisit writes or checks. `status` is there (a revive): the method's
    // conditions, not IAM, keep it off an opt-out.
    const VISIT_REQUEST = [
      'boardKey',
      'etag',
      'failingFrom',
      'failingSince',
      'failures',
      'lastError',
      'lastVisitAt',
      'listHash',
      'nextVisitAt',
      'notNows',
      'revivedAt',
      'status',
      'tier',
      'visit',
    ].sort();
    // A new board as addBoard writes it (its condition keeps a board that is there), and the count.
    const ADDED_BOARD = [
      'adapter',
      'boardKey',
      'counts',
      'discoveredAt',
      'discoveredBy',
      'failures',
      'homeCountry',
      'lane',
      'name',
      'nextVisitAt',
      'ref',
      'schemaVersion',
      'status',
      'tier',
      'visit',
    ].sort();
    const BOARD_COUNT = ['boardKey', 'count', 'schemaVersion', 'updatedAt'].sort();
    // #385: a brought job that matched nothing counts its site (`MISSING#<site>`), and nothing else.
    const MISSING_COUNT = ['boardKey', 'count', 'updatedAt'].sort();
    type Pinned = {
      actions: string[];
      table: string | undefined;
      attributes?: string[];
      keys?: string[];
      keyPatterns?: string[];
    };
    const CROSSING: Record<string, Pinned[]> = {
      CrawlsApiFnServiceRoleDefaultPolicy: [
        { actions: ['dynamodb:GetItem'], table: catalogTable('CatalogBoards') },
        {
          actions: ['dynamodb:UpdateItem'],
          table: catalogTable('CatalogBoards'),
          attributes: VISIT_REQUEST,
        },
        { actions: ['dynamodb:GetItem'], table: catalogTable('CatalogJobs') },
      ],
      McpApiFnServiceRoleDefaultPolicy: [
        { actions: ['dynamodb:GetItem'], table: catalogTable('CatalogBoards') },
        { actions: ['dynamodb:GetItem'], table: catalogTable('CatalogJobs') },
      ],
      // A person's crawl: reads a board and the catalog's jobs; adds a board it read (#374 PR B).
      CrawlWorkerFnServiceRoleDefaultPolicy: [
        { actions: ['dynamodb:GetItem'], table: catalogTable('CatalogBoards') },
        {
          actions: ['dynamodb:PutItem'],
          table: catalogTable('CatalogBoards'),
          attributes: ADDED_BOARD,
        },
        {
          actions: ['dynamodb:UpdateItem'],
          table: catalogTable('CatalogBoards'),
          attributes: BOARD_COUNT,
          keys: ['META#boards'],
        },
        {
          actions: ['dynamodb:UpdateItem'],
          table: catalogTable('CatalogBoards'),
          attributes: MISSING_COUNT,
          keyPatterns: ['MISSING#*'],
        },
        { actions: ['dynamodb:GetItem', 'dynamodb:Query'], table: catalogTable('CatalogJobs') },
      ],
      // #385: a brought job's match, read when the job is opened (one catalog job, nothing else).
      JobsApiFnServiceRoleDefaultPolicy: [
        { actions: ['dynamodb:GetItem'], table: catalogTable('CatalogJobs') },
        // And its board's status and adapter alone (a board giving nothing out is withheld).
        {
          actions: ['dynamodb:GetItem'],
          table: catalogTable('CatalogBoards'),
          attributes: ['adapter', 'boardKey', 'status'],
        },
      ],
      // #551: a job about to be picked, and its board, read again; nothing of the catalog written.
      DailyPicksWorkerFnServiceRoleDefaultPolicy: [
        { actions: ['dynamodb:GetItem'], table: catalogTable('CatalogBoards') },
        { actions: ['dynamodb:GetItem'], table: catalogTable('CatalogJobs') },
      ],
    };
    const order = (a: Pinned, b: Pinned) =>
      String(a.table).localeCompare(String(b.table)) ||
      a.actions.join().localeCompare(b.actions.join()) ||
      String(a.attributes).localeCompare(String(b.attributes));
    for (const d of touching) {
      const pinned = CROSSING[name(d.id)];
      if (pinned) {
        type Statement = {
          Action: unknown;
          Resource: unknown;
          Condition?: Record<string, Record<string, string[]>>;
        };
        const statements = JSON.parse(d.text).Statement as Statement[];
        // Every catalog statement, with the attributes and keys a write is limited to.
        const onCatalog = statements
          .filter((st) => reachesCatalog(JSON.stringify(st.Resource)))
          .map((st) => {
            const all = st.Condition?.['ForAllValues:StringEquals'];
            const attributes = all?.['dynamodb:Attributes'];
            const keys = all?.['dynamodb:LeadingKeys'];
            const keyPatterns = st.Condition?.['ForAllValues:StringLike']?.['dynamodb:LeadingKeys'];
            return {
              actions: [st.Action].flat().sort() as string[],
              table: catalogIds.find((id) => JSON.stringify(st.Resource).includes(id)),
              ...(attributes ? { attributes: [...attributes].sort() } : {}),
              ...(keys ? { keys: [...keys].sort() } : {}),
              ...(keyPatterns ? { keyPatterns: [...keyPatterns].sort() } : {}),
            };
          })
          .sort(order);
        const expected = [...pinned].sort(order);
        expect(onCatalog, d.id).toEqual(expected);
        // Every catalog write is limited to the attributes pinned above.
        for (const st of onCatalog) {
          if (st.actions.some((a) => a !== 'dynamodb:GetItem' && a !== 'dynamodb:Query')) {
            expect(st.attributes, d.id).toBeDefined();
          }
        }
        // A board the crawl worker adds is never one of the table's other items.
        const puts = statements.filter((st) => [st.Action].flat().includes('dynamodb:PutItem'));
        for (const st of puts.filter((p) => reachesCatalog(JSON.stringify(p.Resource)))) {
          expect(
            st.Condition?.['ForAllValues:StringNotLike']?.['dynamodb:LeadingKeys'],
            d.id,
          ).toEqual(['META#*', 'ADAPTER#*', 'LANE#*', 'ROBOTS#*', 'MISSING#*']);
        }
        expect(wildTable.test(joined(d.text)) || dynamoOnAll(d.text) || broad(d.text)).toBe(false);
        continue;
      }
      for (const id of userIds) expect(d.text, `${d.id} reaches ${id}`).not.toContain(id);
    }
    // #371: the planner, the Pipe that reads the boards' stream, and the dev-only test route;
    // #372: the visit worker; #374: the crawl API and the MCP server; #383: the daily report
    // (the adapters' trip marks only: catalog-monitoring.test.ts); #382: the publisher (the
    // jobs' stream and one read) and the weekly repair (reads of the jobs only). No role grants
    // a table wildcard that would reach the catalog.
    expect(touching.map((d) => name(d.id)).sort()).toEqual(
      [
        'CatalogMonitoringReportFnServiceRoleDefaultPolicy',
        'CatalogPublisherFnServiceRoleDefaultPolicy',
        'CatalogRepairFnServiceRoleDefaultPolicy',
        'CatalogVisitsPipeRole',
        'CatalogVisitsPlannerFnServiceRoleDefaultPolicy',
        'CatalogVisitsTestPlanApiFnServiceRoleDefaultPolicy',
        'CatalogVisitsWorkerFnServiceRoleDefaultPolicy',
        ...Object.keys(CROSSING),
      ].sort(),
    );
  });

  it('let the planner only scan and queue, and the Pipe only read the stream (#371)', () => {
    const statementsOf = (prefix: string) =>
      Object.entries(t.findResources('AWS::IAM::Policy'))
        .filter(([id]) => id.startsWith(prefix))
        .flatMap(
          ([, p]) => p.Properties.PolicyDocument.Statement as { Action: string | string[] }[],
        );
    const actionsOf = (prefix: string) =>
      [...new Set(statementsOf(prefix).flatMap((s) => [s.Action].flat()))].sort();
    expect(actionsOf('CatalogVisitsPlannerFn')).toEqual([
      'dynamodb:Scan',
      'dynamodb:UpdateItem',
      'ssm:GetParameter',
    ]);
    expect(actionsOf('CatalogVisitsTestPlanApiFn')).toEqual([
      'dynamodb:DeleteItem',
      'dynamodb:GetItem',
      'dynamodb:PutItem',
      'dynamodb:Query',
      'dynamodb:UpdateItem',
      's3:DeleteObject',
      's3:GetObject',
      's3:ListBucket',
      's3:PutObject',
    ]);
    // Only its own boards, lane and adapter, and its boards' jobs and files, by IAM too (#372:
    // the `storage` case). Every statement is narrowed: none reaches a real board's data.
    const routeStatements = statementsOf('CatalogVisitsTestPlanApiFn') as {
      Action: string | string[];
      Resource: unknown;
      Condition?: unknown;
    }[];
    const narrowed = routeStatements.map((st) => ({
      actions: [st.Action].flat().sort().join(','),
      // The operator and key that narrow it, and their patterns; for objects, the key's path.
      by: st.Condition
        ? Object.entries(st.Condition as Record<string, Record<string, string[]>>).flatMap(
            ([operator, keys]) =>
              Object.entries(keys).map(([key, values]) => `${operator} ${key} ${values.join(' ')}`),
          )
        : JSON.stringify(st.Resource).match(/\/catalog\/[a-z]+\/[a-z:-]+\*/g),
    }));
    const boards = 'ForAllValues:StringLike dynamodb:LeadingKeys';
    expect(narrowed).toEqual([
      {
        actions: 'dynamodb:DeleteItem,dynamodb:GetItem,dynamodb:PutItem,dynamodb:UpdateItem',
        by: [`${boards} greenhouse:jd-test-* LANE#jd-test-* ADAPTER#jd-test-*`],
      },
      { actions: 'dynamodb:PutItem,dynamodb:Query', by: [`${boards} greenhouse:jd-test-*`] },
      {
        actions: 's3:DeleteObject,s3:GetObject,s3:PutObject',
        by: ['/catalog/visits/greenhouse:jd-test-*', '/catalog/pending/greenhouse:jd-test-*'],
      },
      {
        actions: 's3:ListBucket',
        by: [
          'StringLike s3:prefix catalog/visits/greenhouse:jd-test-* catalog/pending/greenhouse:jd-test-*',
        ],
      },
    ]);
    // Twice an hour (:05, :35) on the shared stacks, no retry; none on personal or PR stacks.
    t.hasResourceProperties('AWS::Events::Rule', {
      ScheduleExpression: 'cron(5,35 * * * ? *)',
      Targets: [Match.objectLike({ RetryPolicy: { MaximumRetryAttempts: 0 } })],
    });
    const pr = Template.fromStack(
      buildApp({ stage: 'dev', owner: 'pr123', env: {} }).node.findChild(
        'jobdeputy-dev-pr123-iad',
      ) as never,
    );
    expect(
      Object.values(pr.findResources('AWS::Events::Rule')).filter((r) =>
        JSON.stringify(r).includes('CatalogVisitsPlanner'),
      ),
    ).toEqual([]);
    expect(
      Object.keys(pr.findResources('AWS::Lambda::Function')).some((id) =>
        id.startsWith('CatalogVisitsPlanner'),
      ),
    ).toBe(true);
    // #372: the route's Pipe check waits for the visit worker, on personal and PR stacks only
    // (the shared stack's visits are real ones). It no longer touches the queue anywhere.
    const routeCheck = (template: Template) => {
      const actions = Object.entries(template.findResources('AWS::IAM::Policy'))
        .filter(([id]) => id.startsWith('CatalogVisitsTestPlanApiFn'))
        .flatMap(
          ([, p]) => p.Properties.PolicyDocument.Statement as { Action: string | string[] }[],
        )
        .flatMap((st) => [st.Action].flat())
        .filter((action) => action.startsWith('sqs:'));
      const [fn] = Object.entries(template.findResources('AWS::Lambda::Function')).filter(([id]) =>
        id.startsWith('CatalogVisitsTestPlanApiFn'),
      );
      const variables = fn?.[1].Properties.Environment.Variables ?? {};
      return {
        sqs: actions,
        check: variables.CATALOG_VISIT_CHECK ?? null,
        queue: 'CATALOG_VISIT_QUEUE_URL' in variables,
        fixtures: JSON.stringify(
          Object.entries(template.findResources('AWS::IAM::Policy')).filter(([id]) =>
            id.startsWith('CatalogVisitsTestPlanApiFn'),
          ),
        ).includes('test-fixtures/*'),
      };
    };
    // #373: the fake board's visits on personal and PR stacks only, where the route writes its
    // lists; never on the shared stack, whose worker's visits are real ones.
    expect(routeCheck(pr)).toEqual({ sqs: [], check: '1', queue: false, fixtures: true });
    expect(routeCheck(t)).toEqual({ sqs: [], check: null, queue: false, fixtures: false });
    // And only there is the worker told of the fake board: the shared stack's never reads one.
    const workerSite = (template: Template) =>
      Object.entries(template.findResources('AWS::Lambda::Function'))
        .filter(([id]) => id.startsWith('CatalogVisitsWorkerFn'))
        .map(([, fn]) => 'TEST_SITE_URL' in (fn.Properties.Environment.Variables ?? {}));
    expect(workerSite(pr)).toEqual([true]);
    expect(workerSite(t)).toEqual([false]);
    // The test site's own route for the fake board's list (its throttle apart from the crawl
    // pages), and its read of the lists: there too, and nowhere else.
    const siteCatalog = (template: Template) => ({
      route: Object.values(template.findResources('AWS::ApiGatewayV2::Route')).some(
        (r) => r.Properties.RouteKey === 'GET /test-site/catalog/{slug}',
      ),
      reads: JSON.stringify(
        Object.entries(template.findResources('AWS::IAM::Policy')).filter(([id]) =>
          id.startsWith('TestSite'),
        ),
      ).includes('test-fixtures/*'),
    });
    expect(siteCatalog(pr)).toEqual({ route: true, reads: true });
    expect(siteCatalog(t)).toEqual({ route: false, reads: false });
  });

  it('give the visit worker the queue, one message at a time, and only what a visit writes (#372)', () => {
    const [worker] = Object.entries(t.findResources('AWS::Lambda::Function')).filter(([id]) =>
      id.startsWith('CatalogVisitsWorkerFn'),
    );
    expect(worker?.[1].Properties).toMatchObject({
      // Inside the queue's visibility timeout (15 minutes): a run has ended before its message
      // can be delivered again.
      Timeout: 600,
      MemorySize: 512,
    });
    expect(Object.keys(worker?.[1].Properties.Environment.Variables).sort()).toEqual(
      expect.arrayContaining([
        'CATALOG_BOARDS_TABLE_NAME',
        'CATALOG_JOBS_TABLE_NAME',
        'CATALOG_SWITCHES_PARAMETER',
        'CRAWL_LIMITS_PARAMETER',
        'DOCUMENTS_BUCKET_NAME',
      ]),
    );
    const [queueId, queue] =
      Object.entries(t.findResources('AWS::SQS::Queue')).find(
        ([, q]) => q.Properties.QueueName === 'jobdeputy-dev-iad-catalog-visits.fifo',
      ) ?? [];
    // The worker knows its last delivery from the queue's own count, and hides its message
    // again for the queue's own time, which is longer than a run can take.
    const env = worker?.[1].Properties.Environment.Variables;
    expect(env.CATALOG_VISIT_DELIVERIES).toBe(
      String(queue?.Properties.RedrivePolicy.maxReceiveCount),
    );
    expect(env.CATALOG_VISIT_HIDDEN_SECONDS).toBe(String(queue?.Properties.VisibilityTimeout));
    expect(queue?.Properties.VisibilityTimeout).toBeGreaterThan(worker?.[1].Properties.Timeout);
    const sources = Object.values(t.findResources('AWS::Lambda::EventSourceMapping')).filter((m) =>
      JSON.stringify(m.Properties.EventSourceArn).includes(String(queueId)),
    );
    expect(sources).toHaveLength(1);
    expect(sources[0]?.Properties).toMatchObject({
      BatchSize: 1,
      ScalingConfig: { MaximumConcurrency: 5 },
      FunctionName: { Ref: worker?.[0] },
    });
    const statements = Object.entries(t.findResources('AWS::IAM::Policy'))
      .filter(([id]) => id.startsWith('CatalogVisitsWorkerFn'))
      .flatMap(
        ([, p]) =>
          p.Properties.PolicyDocument.Statement as {
            Action: string | string[];
            Resource: unknown;
            Condition?: Record<string, Record<string, unknown>>;
          }[],
      );
    const actions = (prefix: string) =>
      [...new Set(statements.flatMap((s) => [s.Action].flat()))]
        .filter((action) => action.startsWith(prefix))
        .sort();
    // Never a scan, a delete or a batch write on the tables; never a send to the queue.
    expect(actions('dynamodb:')).toEqual([
      'dynamodb:GetItem',
      'dynamodb:PutItem',
      'dynamodb:Query',
      'dynamodb:UpdateItem',
    ]);
    expect(actions('sqs:')).toEqual([
      'sqs:ChangeMessageVisibility',
      'sqs:DeleteMessage',
      'sqs:GetQueueAttributes',
      'sqs:GetQueueUrl',
      'sqs:ReceiveMessage',
    ]);
    expect(actions('ssm:')).toEqual(['ssm:GetParameter']);
    expect(actions('s3:')).toEqual([
      's3:DeleteObject',
      's3:GetObject',
      's3:ListBucket',
      's3:PutObject',
    ]);
    // In the bucket that also holds people's files: the catalog's three prefixes only, to read,
    // write, delete and list (#463: a sitemap board's page memory, `catalog/pages/`); and (#381) its descriptions, to write,
    // and (#517) to read back for a new field's facts and list (a missing file reads as missing), never to delete;
    // and (#399) the sponsor sources, to read and list only.
    const s3 = statements.filter((s) => [s.Action].flat().some((a) => a.startsWith('s3:')));
    const objects = s3.filter((s) => ![s.Action].flat().includes('s3:ListBucket'));
    expect(objects).toHaveLength(3);
    const files = objects.filter((s) => [s.Action].flat().includes('s3:DeleteObject'));
    expect(files).toHaveLength(1);
    expect([files[0]?.Action].flat().sort()).toEqual([
      's3:DeleteObject',
      's3:GetObject',
      's3:PutObject',
    ]);
    const keys = JSON.stringify(files[0]?.Resource).match(/\/catalog\/[a-z]+\/\*/g);
    expect(keys).toEqual(['/catalog/visits/*', '/catalog/pending/*', '/catalog/pages/*']);
    expect(JSON.stringify(files[0]?.Resource).match(/\/[a-z]*\/?\*"/g)).toHaveLength(3);
    const texts = objects
      .filter((s) => ([s.Action].flat() as string[]).includes('s3:PutObject'))
      .filter((s) => !([s.Action].flat() as string[]).includes('s3:DeleteObject'));
    expect(texts.map((s) => [s.Action].flat().sort())).toEqual([['s3:GetObject', 's3:PutObject']]);
    expect(JSON.stringify(texts[0]?.Resource).match(/\/catalog\/[a-z]+\/\*/g)).toEqual([
      '/catalog/descriptions/*',
    ]);
    expect(JSON.stringify(texts[0]?.Resource).match(/\/[a-z]*\/?\*"/g)).toHaveLength(1);
    // #399: the sponsor sources, read only (the maintainer's script writes them).
    const readOnly = objects.filter(
      (s) => !([s.Action].flat() as string[]).includes('s3:PutObject'),
    );
    expect(readOnly.map((s) => [s.Action].flat())).toEqual([['s3:GetObject']]);
    expect(JSON.stringify(readOnly[0]?.Resource).match(/\/catalog\/[a-z]+\/\*/g)).toEqual([
      '/catalog/sponsors/*',
    ]);
    expect(JSON.stringify(readOnly[0]?.Resource).match(/\/[a-z]*\/?\*"/g)).toHaveLength(1);
    const listing = s3.filter((s) => [s.Action].flat().includes('s3:ListBucket'));
    expect(listing.map((s) => s.Condition)).toEqual([
      {
        StringLike: {
          's3:prefix': [
            'catalog/visits/*',
            'catalog/pending/*',
            'catalog/pages/*',
            'catalog/descriptions/*',
            'catalog/sponsors/*',
          ],
        },
      },
    ]);
  });

  it('give the publisher the jobs’ stream in order, a failure queue, and only its own files (#382)', () => {
    const [fn] = Object.entries(t.findResources('AWS::Lambda::Function')).filter(([id]) =>
      id.startsWith('CatalogPublisherFn'),
    );
    expect(fn?.[1].Properties).toMatchObject({ Timeout: 300, MemorySize: 1024 });
    expect(Object.keys(fn?.[1].Properties.Environment.Variables)).toEqual(
      expect.arrayContaining(['CATALOG_JOBS_TABLE_NAME', 'DOCUMENTS_BUCKET_NAME']),
    );
    const jobsId = catalogIds.find((id) => id.startsWith('CatalogJobsTable'));
    const sources = Object.values(t.findResources('AWS::Lambda::EventSourceMapping')).filter((m) =>
      JSON.stringify(m.Properties.EventSourceArn).includes(String(jobsId)),
    );
    // The stream's one consumer.
    expect(sources).toHaveLength(1);
    const [failuresId, failures] =
      Object.entries(t.findResources('AWS::SQS::Queue')).find(
        ([, q]) => q.Properties.QueueName === 'jobdeputy-dev-iad-catalog-publish-failures',
      ) ?? [];
    expect(failures?.Properties).toMatchObject({
      MessageRetentionPeriod: 14 * 24 * 60 * 60,
      SqsManagedSseEnabled: true,
    });
    expect(sources[0]?.Properties).toMatchObject({
      FunctionName: { Ref: fn?.[0] },
      EventSourceArn: { 'Fn::GetAtt': [jobsId, 'StreamArn'] },
      StartingPosition: 'TRIM_HORIZON',
      BatchSize: 500,
      // A shared stack gathers a batch for five minutes: each batch rewrites whole files.
      MaximumBatchingWindowInSeconds: 300,
      // In order: one batch at a time per shard, and a failed batch is not split.
      ParallelizationFactor: 1,
      BisectBatchOnFunctionError: false,
      // Bounded: a batch that keeps failing is recorded and the stream goes on.
      MaximumRetryAttempts: 40,
      DestinationConfig: { OnFailure: { Destination: { 'Fn::GetAtt': [failuresId, 'Arn'] } } },
    });
    // No age limit, which would drop every record older than it without a try.
    expect(sources[0]?.Properties).not.toHaveProperty('MaximumRecordAgeInSeconds');
    // A PR stack's test waits for the files: its batches are gathered for seconds.
    const pr = Template.fromStack(
      buildApp({ stage: 'dev', owner: 'pr123', env: {} }).node.findChild(
        'jobdeputy-dev-pr123-iad',
      ) as never,
    );
    const prSources = Object.values(pr.findResources('AWS::Lambda::EventSourceMapping')).filter(
      (m) => JSON.stringify(m.Properties.EventSourceArn).includes('CatalogJobsTable'),
    );
    expect(prSources.map((m) => m.Properties.MaximumBatchingWindowInSeconds)).toEqual([5]);
    // And only there does it publish the dev test route's boards, which the route reads back
    // from the files of a country code no country has.
    const testBoards = (template: Template) =>
      Object.entries(template.findResources('AWS::Lambda::Function'))
        .filter(([id]) => id.startsWith('CatalogPublisherFn'))
        .map(([, f]) => f.Properties.Environment.Variables.CATALOG_PUBLISH_TEST_BOARDS ?? null);
    expect(testBoards(pr)).toEqual(['1']);
    expect(testBoards(t)).toEqual([null]);
    const routeReads = (template: Template) =>
      Object.entries(template.findResources('AWS::IAM::Policy'))
        .filter(([id]) => id.startsWith('CatalogVisitsTestPlanApiFn'))
        .flatMap(([, p]) => p.Properties.PolicyDocument.Statement as { Resource: unknown }[])
        .flatMap(
          (st) => JSON.stringify(st.Resource).match(/\/catalog\/snapshots[a-z0-9/]*\*/g) ?? [],
        );
    expect(routeReads(pr)).toEqual(['/catalog/snapshots/v1/zz/*']);
    expect(routeReads(t)).toEqual([]);
    // And, of the archive, the one object that says which day the repair's archive ahead
    // of expiry got to: read only.
    const routeArchive = (template: Template) =>
      Object.entries(template.findResources('AWS::IAM::Policy'))
        .filter(([id]) => id.startsWith('CatalogVisitsTestPlanApiFn'))
        .flatMap(
          ([, p]) =>
            p.Properties.PolicyDocument.Statement as {
              Action: string | string[];
              Resource: unknown;
            }[],
        )
        .filter((st) => JSON.stringify(st.Resource).includes('/catalog/archive/'))
        .map((st) => [
          [st.Action].flat().join(','),
          ...(JSON.stringify(st.Resource).match(/\/catalog\/archive\/[a-z0-9/.*-]*/g) ?? []),
        ]);
    expect(routeArchive(pr)).toEqual([['s3:GetObject', '/catalog/archive/expiring-through.json']]);
    expect(routeArchive(t)).toEqual([]);

    const statements = Object.entries(t.findResources('AWS::IAM::Policy'))
      .filter(([id]) => id.startsWith('CatalogPublisherFn'))
      .flatMap(
        ([, p]) =>
          p.Properties.PolicyDocument.Statement as {
            Action: string | string[];
            Resource: unknown;
            Condition?: Record<string, Record<string, unknown>>;
          }[],
      );
    const actions = (prefix: string) =>
      [...new Set(statements.flatMap((s) => [s.Action].flat()))]
        .filter((action) => action.startsWith(prefix))
        .sort();
    // The stream, and one read of a job. It never writes the table.
    expect(actions('dynamodb:')).toEqual([
      'dynamodb:DescribeStream',
      'dynamodb:GetItem',
      'dynamodb:GetRecords',
      'dynamodb:GetShardIterator',
      'dynamodb:ListStreams',
    ]);
    const tables = statements.filter((s) => [s.Action].flat().includes('dynamodb:GetItem'));
    expect(JSON.stringify(tables.map((s) => s.Resource))).not.toMatch(/Boards|Users|Jobs(?!Table)/);
    expect(JSON.stringify(tables.map((s) => s.Resource))).toContain(String(jobsId));
    // Only to record a batch it gave up.
    expect(actions('sqs:')).toEqual([
      'sqs:GetQueueAttributes',
      'sqs:GetQueueUrl',
      'sqs:SendMessage',
    ]);
    expect(actions('s3:')).toEqual([
      's3:DeleteObject',
      's3:GetObject',
      's3:ListBucket',
      's3:PutObject',
    ]);
    // In the bucket that also holds people's files: it reads and writes the snapshots and the
    // archive, deletes descriptions only, and lists the snapshots only.
    const keysOf = (action: string) =>
      statements
        .filter((s) => [s.Action].flat().includes(action))
        .flatMap((s) => JSON.stringify(s.Resource).match(/\/[a-z/]*\*(?=")/g) ?? []);
    expect(keysOf('s3:PutObject')).toEqual(['/catalog/snapshots/*', '/catalog/archive/*']);
    expect(keysOf('s3:GetObject')).toEqual(['/catalog/snapshots/*']);
    expect(keysOf('s3:DeleteObject')).toEqual(['/catalog/descriptions/*']);
    const listing = statements.filter((s) => [s.Action].flat().includes('s3:ListBucket'));
    expect(listing.map((s) => s.Condition)).toEqual([
      { StringLike: { 's3:prefix': ['catalog/snapshots/*'] } },
    ]);
  });

  it('give the weekly repair reads of the jobs and the snapshot files only, on Sundays (#382)', () => {
    const fns = (template: Template) =>
      Object.entries(template.findResources('AWS::Lambda::Function')).filter(([id]) =>
        id.startsWith('CatalogRepairFn'),
      );
    const [fn] = fns(t);
    expect(fn?.[1].Properties).toMatchObject({ Timeout: 900, MemorySize: 2048 });
    expect(Object.keys(fn?.[1].Properties.Environment.Variables).sort()).toEqual(
      expect.arrayContaining([
        'ALARM_TOPIC_ARN',
        'CATALOG_JOBS_TABLE_NAME',
        // A shared stack's run does nothing while the catalog is switched off.
        'CATALOG_SWITCHES_PARAMETER',
        'DOCUMENTS_BUCKET_NAME',
        'STACK_NAME',
      ]),
    );
    expect(fn?.[1].Properties.Environment.Variables).not.toHaveProperty(
      'CATALOG_PUBLISH_TEST_BOARDS',
    );

    const statements = Object.entries(t.findResources('AWS::IAM::Policy'))
      .filter(([id]) => id.startsWith('CatalogRepairFn'))
      .flatMap(
        ([, p]) =>
          p.Properties.PolicyDocument.Statement as {
            Action: string | string[];
            Resource: unknown;
            Condition?: Record<string, Record<string, unknown>>;
          }[],
      );
    const actions = [...new Set(statements.flatMap((s) => [s.Action].flat()))].sort();
    // It reads the jobs (one pass, then job by job) and never writes a table; it reads, writes
    // and removes snapshot files; it records a failed run and emails the alarm topic.
    expect(actions).toEqual([
      'dynamodb:BatchGetItem',
      'dynamodb:Scan',
      's3:DeleteObject',
      's3:GetObject',
      's3:ListBucket',
      's3:PutObject',
      'sns:Publish',
      'sqs:GetQueueAttributes',
      'sqs:GetQueueUrl',
      'sqs:SendMessage',
      'ssm:GetParameter',
    ]);
    // Of the settings, the catalog's switches only.
    const settings = statements.filter((s) => [s.Action].flat().includes('ssm:GetParameter'));
    expect(settings).toHaveLength(1);
    expect(JSON.stringify(settings[0]?.Resource)).toContain('CatalogSwitches');
    expect(JSON.stringify(settings[0]?.Resource)).not.toContain('CrawlLimits');
    const jobsId = catalogIds.find((id) => id.startsWith('CatalogJobsTable'));
    const tables = statements.filter((s) =>
      [s.Action].flat().some((a) => a.startsWith('dynamodb:')),
    );
    expect(JSON.stringify(tables.map((s) => s.Resource))).toContain(String(jobsId));
    expect(JSON.stringify(tables.map((s) => s.Resource))).not.toMatch(/Boards|Users|Jobs(?!Table)/);
    // In the bucket that also holds people's files: the snapshots (read, written, removed);
    // the archive, written only; and of the archive the one object read back, which says
    // which day the archive ahead of expiry got to.
    const keysOf = (action: string) =>
      statements
        .filter((s) => [s.Action].flat().includes(action))
        // Any path in the bucket, not only the catalog's: a grant elsewhere shows here.
        .flatMap((s) => JSON.stringify(s.Resource).match(/\/[A-Za-z0-9/.*_-]*(?=")/g) ?? []);
    expect(keysOf('s3:PutObject')).toEqual([
      '/catalog/snapshots/*',
      // Its own files, not the publisher's of the same days.
      '/catalog/archive/*/expiring-*.jsonl.gz',
      '/catalog/archive/expiring-through.json',
      // A leg's claim, so a twice-delivered event runs once.
      '/catalog/repair/legs/*',
    ]);
    expect(keysOf('s3:GetObject')).toEqual([
      '/catalog/snapshots/*',
      '/catalog/archive/expiring-through.json',
      // A leg's claim, read back when its write is refused.
      '/catalog/repair/legs/*',
    ]);
    expect(keysOf('s3:DeleteObject')).toEqual([
      '/catalog/snapshots/*',
      // A description file no job owns (never read or written here).
      '/catalog/descriptions/*',
    ]);
    // And no other action on the bucket's objects.
    expect(actions.filter((action) => action.startsWith('s3:'))).toEqual([
      's3:DeleteObject',
      's3:GetObject',
      's3:ListBucket',
      's3:PutObject',
    ]);
    const listing = statements.filter((s) => [s.Action].flat().includes('s3:ListBucket'));
    expect(listing.map((s) => s.Condition)).toEqual([
      {
        StringLike: {
          's3:prefix': [
            'catalog/snapshots/*',
            'catalog/archive/expiring-through.json',
            'catalog/repair/legs/*',
            'catalog/descriptions/*',
          ],
        },
      },
    ]);

    // Once a week, with no retry: a run that failed is recorded in a queue that is watched.
    const rules = (template: Template) =>
      Object.values(template.findResources('AWS::Events::Rule')).filter((rule) =>
        JSON.stringify(rule.Properties.Targets).includes('CatalogRepairFn'),
      );
    expect(rules(t).map((rule) => rule.Properties.ScheduleExpression)).toEqual([
      'cron(20 14 ? * SUN *)',
    ]);
    const [failuresId, failures] =
      Object.entries(t.findResources('AWS::SQS::Queue')).find(
        ([, q]) => q.Properties.QueueName === 'jobdeputy-dev-iad-catalog-repair-failures',
      ) ?? [];
    expect(failures?.Properties).toMatchObject({
      MessageRetentionPeriod: 6 * 24 * 60 * 60,
      SqsManagedSseEnabled: true,
    });
    const invoke = Object.values(t.findResources('AWS::Lambda::EventInvokeConfig')).filter(
      (config) => JSON.stringify(config.Properties.FunctionName).includes('CatalogRepairFn'),
    );
    // Never retried: a retry is the same leg, which the leg's claim (`onceALeg`) would take
    // for one delivered twice and run nothing.
    expect(invoke.map((config) => config.Properties)).toMatchObject([
      {
        MaximumRetryAttempts: 0,
        MaximumEventAgeInSeconds: 900,
        DestinationConfig: { OnFailure: { Destination: { 'Fn::GetAtt': [failuresId, 'Arn'] } } },
      },
    ]);

    // A PR stack: the function is there, not scheduled, emails nobody, publishes the dev test
    // route's boards as its publisher does, and only the test route may start it.
    const pr = Template.fromStack(
      buildApp({ stage: 'dev', owner: 'pr123', env: {} }).node.findChild(
        'jobdeputy-dev-pr123-iad',
      ) as never,
    );
    const [prFn] = fns(pr);
    // Started by the test route, as an event: not retried there either (the claim, above).
    expect(
      Object.values(pr.findResources('AWS::Lambda::EventInvokeConfig'))
        .filter((config) =>
          JSON.stringify(config.Properties.FunctionName).includes('CatalogRepairFn'),
        )
        .map((config) => [
          config.Properties.MaximumRetryAttempts,
          config.Properties.MaximumEventAgeInSeconds,
        ]),
    ).toEqual([[0, 900]]);
    expect(prFn?.[1].Properties.Environment.Variables).toMatchObject({
      CATALOG_PUBLISH_TEST_BOARDS: '1',
    });
    expect(prFn?.[1].Properties.Environment.Variables).not.toHaveProperty('ALARM_TOPIC_ARN');
    // No gate there: the dev test route's run must run whatever the switches say.
    expect(prFn?.[1].Properties.Environment.Variables).not.toHaveProperty(
      'CATALOG_SWITCHES_PARAMETER',
    );
    expect(rules(pr)).toEqual([]);
    expect(JSON.stringify(pr.toJSON())).not.toContain('catalog-repair-failures');
    const invokers = (template: Template) =>
      Object.entries(template.findResources('AWS::IAM::Policy'))
        .filter(([, p]) =>
          (p.Properties.PolicyDocument.Statement as { Action: string | string[] }[]).some((st) =>
            [st.Action].flat().includes('lambda:InvokeFunction'),
          ),
        )
        .filter(([, p]) => JSON.stringify(p).includes('CatalogRepairFn'))
        .map(([id]) => id.replace(/[0-9A-F]{8}$/, ''));
    // The dev test route, and the function itself (below).
    expect(invokers(pr).sort()).toEqual([
      'CatalogRepairNextLeg',
      'CatalogVisitsTestPlanApiFnServiceRoleDefaultPolicy',
    ]);
    expect(invokers(t)).toEqual(['CatalogRepairNextLeg']);
    // A leg that ran out of time starts the next: the function may start itself and no
    // other function, on a PR stack too (the policy is its own, not the role's default one,
    // which the function waits for).
    for (const template of [t, pr]) {
      const [[fnId] = []] = fns(template);
      const next = Object.entries(template.findResources('AWS::IAM::Policy')).filter(([id]) =>
        id.startsWith('CatalogRepairNextLeg'),
      );
      expect(next).toHaveLength(1);
      expect(next[0]?.[1].Properties.PolicyDocument.Statement).toEqual([
        {
          Action: 'lambda:InvokeFunction',
          Effect: 'Allow',
          Resource: { 'Fn::GetAtt': [fnId, 'Arn'] },
        },
      ]);
      const role = template.findResources('AWS::Lambda::Function')[String(fnId)]?.Properties.Role;
      expect(next[0]?.[1].Properties.Roles).toEqual([{ Ref: role['Fn::GetAtt'][0] }]);
      expect(
        template.findResources('AWS::Lambda::Function')[String(fnId)]?.DependsOn,
      ).not.toContain(next[0]?.[0]);
    }

    const routeEnv = (template: Template) =>
      Object.entries(template.findResources('AWS::Lambda::Function'))
        .filter(([id]) => id.startsWith('CatalogVisitsTestPlanApiFn'))
        .map(([, f]) => 'CATALOG_REPAIR_FUNCTION_NAME' in f.Properties.Environment.Variables);
    expect(routeEnv(pr)).toEqual([true]);
    expect(routeEnv(t)).toEqual([false]);
    // And the route may write the files of the country no country has, to damage one.
    const routeWrites = Object.entries(pr.findResources('AWS::IAM::Policy'))
      .filter(([id]) => id.startsWith('CatalogVisitsTestPlanApiFn'))
      .flatMap(
        ([, p]) =>
          p.Properties.PolicyDocument.Statement as {
            Action: string | string[];
            Resource: unknown;
          }[],
      )
      .filter((st) => [st.Action].flat().includes('s3:PutObject'))
      .flatMap((st) => JSON.stringify(st.Resource).match(/\/[a-z0-9/-]*\*(?=")/g) ?? []);
    expect(routeWrites.sort()).toEqual(['/catalog/snapshots/v1/zz/*', '/test-fixtures/*']);
  });

  it('send each queued board to a FIFO queue, one message group per lane, IDs only (#371)', () => {
    t.hasResourceProperties('AWS::SQS::Queue', {
      QueueName: 'jobdeputy-dev-iad-catalog-visits.fifo',
      FifoQueue: true,
      ContentBasedDeduplication: true,
      RedrivePolicy: Match.objectLike({ maxReceiveCount: 3 }),
    });
    t.hasResourceProperties('AWS::Pipes::Pipe', {
      SourceParameters: Match.objectLike({
        FilterCriteria: {
          Filters: [
            {
              Pattern: JSON.stringify({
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
      }),
      TargetParameters: {
        SqsQueueParameters: { MessageGroupId: '$.dynamodb.NewImage.lane.S' },
        InputTemplate:
          '{"boardKey": "<$.dynamodb.Keys.boardKey.S>", "visitId": "<$.dynamodb.NewImage.visit.M.visitId.S>", "seq": <$.dynamodb.NewImage.visit.M.seq.N>}',
      },
    });
  });

  it('never build the test route in prod (#371)', () => {
    const prod = Template.fromStack(
      buildApp({ stage: 'prod', env: {} }).node.findChild('jobdeputy-prod-iad') as never,
    );
    expect(JSON.stringify(prod.toJSON())).not.toContain('catalog-plan');
    expect(JSON.stringify(prod.toJSON())).not.toContain('TestPlanApi');
  });

  it('have their switches in SSM, off at first, read by the planner, the visit worker, the crawl API and the MCP server (#370 to #372, #374)', () => {
    // Pinned exactly: a change to any property would make CloudFormation rewrite the live value
    // (the maintainer's switches) on the next deploy.
    const params = Object.entries(t.findResources('AWS::SSM::Parameter')).filter(([k]) =>
      k.startsWith('CatalogSwitches'),
    );
    // The stack-wide tags too: a new tag is a change, so it would rewrite the value as well.
    const props = params[0]?.[1].Properties ?? {};
    expect(params).toHaveLength(1);
    expect([props]).toEqual([
      {
        Name: '/jobdeputy/jobdeputy-dev-iad/catalog-switches',
        Type: 'String',
        Value: '{"enabled":false}',
        Tags: { cell: 'iad', project: 'jobdeputy', stage: 'dev' },
      },
    ]);
    expect(catalogSwitches.parse(JSON.parse('{"enabled":false}')).enabled).toBe(false);
    // #374: and the catalog answers no one's link until the maintainer turns answers on (#381).
    expect(catalogSwitches.parse(JSON.parse('{"enabled":false}')).answers).toBe(false);
    // Prod's is pinned the same way: a deploy (an auto-release too) never rewrites its switches.
    const prod = Template.fromStack(
      buildApp({ stage: 'prod', env: {} }).node.findChild('jobdeputy-prod-iad') as never,
    );
    const prodParams = Object.entries(prod.findResources('AWS::SSM::Parameter')).filter(([k]) =>
      k.startsWith('CatalogSwitches'),
    );
    expect(prodParams.map(([, r]) => r.Properties)).toEqual([
      {
        Name: '/jobdeputy/jobdeputy-prod-iad/catalog-switches',
        Type: 'String',
        Value: '{"enabled":false}',
        Tags: { cell: 'iad', project: 'jobdeputy', stage: 'prod' },
      },
    ]);
    const [id] = Object.keys(t.findResources('AWS::SSM::Parameter')).filter((k) =>
      k.startsWith('CatalogSwitches'),
    );
    expect(id).toBeDefined();
    // #371, #372: the planner and the visit worker read it; #374: the crawl API, the MCP server
    // and the crawl worker too; #382: the weekly repair, which does nothing while the catalog
    // is off. Only with GetParameter.
    const readers = Object.entries(t.findResources('AWS::IAM::Policy')).filter(([, p]) =>
      JSON.stringify(p).includes(String(id)),
    );
    expect(readers.map(([rid]) => rid.replace(/[0-9A-F]{8}$/, '')).sort()).toEqual([
      'CatalogRepairFnServiceRoleDefaultPolicy',
      'CatalogVisitsPlannerFnServiceRoleDefaultPolicy',
      'CatalogVisitsWorkerFnServiceRoleDefaultPolicy',
      'CrawlWorkerFnServiceRoleDefaultPolicy',
      'CrawlsApiFnServiceRoleDefaultPolicy',
      // #551: the daily picks do nothing while the catalog is off.
      'DailyPicksWorkerFnServiceRoleDefaultPolicy',
      // #548: the first jobs, none while the catalog is off.
      'FirstJobsApiFnServiceRoleDefaultPolicy',
      // #385: whether a brought job's match may be shown.
      'JobsApiFnServiceRoleDefaultPolicy',
      'McpApiFnServiceRoleDefaultPolicy',
    ]);
    for (const [, reader] of readers) {
      const reading = (
        reader.Properties.PolicyDocument.Statement as { Action: string | string[] }[]
      ).filter((st) => JSON.stringify(st).includes(String(id)));
      expect(reading.flatMap((st) => [st.Action].flat())).toEqual(['ssm:GetParameter']);
    }
    expect(JSON.stringify(t.findResources('AWS::IAM::Policy'))).not.toContain('catalog-switches');
  });
});
