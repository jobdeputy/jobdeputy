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
    type Pinned = {
      actions: string[];
      table: string | undefined;
      attributes?: string[];
      keys?: string[];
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
        { actions: ['dynamodb:GetItem', 'dynamodb:Query'], table: catalogTable('CatalogJobs') },
      ],
    };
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
            return {
              actions: [st.Action].flat().sort() as string[],
              table: catalogIds.find((id) => JSON.stringify(st.Resource).includes(id)),
              ...(attributes ? { attributes: [...attributes].sort() } : {}),
              ...(keys ? { keys: [...keys].sort() } : {}),
            };
          })
          .sort(
            (a, b) =>
              String(a.table).localeCompare(String(b.table)) ||
              a.actions.join().localeCompare(b.actions.join()),
          );
        const expected = [...pinned].sort(
          (a, b) =>
            String(a.table).localeCompare(String(b.table)) ||
            a.actions.join().localeCompare(b.actions.join()),
        );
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
    // #374: the crawl API and the MCP server. No role grants a table wildcard that would reach
    // the catalog.
    expect(touching.map((d) => name(d.id)).sort()).toEqual(
      [
        'CatalogVisitsPipeRole',
        'CatalogVisitsPlannerFnServiceRoleDefaultPolicy',
        'CatalogVisitsTestPlanApiFnServiceRoleDefaultPolicy',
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
    // The route's Pipe check takes its own message off the visit queue: on personal and PR
    // stacks only (the shared queue is the worker's), and it can never send.
    const routeSqs = (template: Template) => {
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
      return {
        actions: actions.sort(),
        queue: 'CATALOG_VISIT_QUEUE_URL' in (fn?.[1].Properties.Environment.Variables ?? {}),
      };
    };
    expect(routeSqs(pr)).toEqual({
      actions: ['sqs:DeleteMessage', 'sqs:ReceiveMessage'],
      queue: true,
    });
    expect(routeSqs(t)).toEqual({ actions: [], queue: false });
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

  it('have their switches in SSM, off at first, read by the planner, the crawl API and the MCP server (#370, #371, #374)', () => {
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
    const [id] = Object.keys(t.findResources('AWS::SSM::Parameter')).filter((k) =>
      k.startsWith('CatalogSwitches'),
    );
    expect(id).toBeDefined();
    // #371: the planner reads it; #374: the crawl API, the MCP server and the crawl worker too.
    // Only with GetParameter.
    const readers = Object.entries(t.findResources('AWS::IAM::Policy')).filter(([, p]) =>
      JSON.stringify(p).includes(String(id)),
    );
    expect(readers.map(([rid]) => rid.replace(/[0-9A-F]{8}$/, '')).sort()).toEqual([
      'CatalogVisitsPlannerFnServiceRoleDefaultPolicy',
      'CrawlWorkerFnServiceRoleDefaultPolicy',
      'CrawlsApiFnServiceRoleDefaultPolicy',
      'McpApiFnServiceRoleDefaultPolicy',
    ]);
    expect(JSON.stringify(t.findResources('AWS::IAM::Policy'))).not.toContain('catalog-switches');
  });
});
