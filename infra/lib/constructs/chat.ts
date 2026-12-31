import { APPLIED_INDEX, MONITOR_CLIENT_ID_ENV } from '@jobdeputy/shared';
import { CHAT_BASE_PATH, CHAT_EXPOSED_HEADERS, CHAT_MESSAGES_PATH } from '@jobdeputy/shared/chat';
import { WEB_SCOPE } from '@jobdeputy/shared/extension';
import { PRACTICE_PATH } from '@jobdeputy/shared/practice';
import { Duration, NestedStack, type RemovalPolicy } from 'aws-cdk-lib';
import {
  AuthorizationType,
  CognitoUserPoolsAuthorizer,
  EndpointType,
  LambdaIntegration,
  MethodLoggingLevel,
  ResponseTransferMode,
  ResponseType,
  RestApi,
} from 'aws-cdk-lib/aws-apigateway';
import type { IUserPool, IUserPoolClient } from 'aws-cdk-lib/aws-cognito';
import type { Table } from 'aws-cdk-lib/aws-dynamodb';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import type { Bucket } from 'aws-cdk-lib/aws-s3';
import type { IStringParameter } from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';
import type { CellId } from '../../config/cells.js';
import type { StageName } from '../../config/stages.js';
import type { AiKeys } from './ai-keys.js';
import { llmMetricsEnvironment } from './llm-monitoring.js';
import { AppFunction } from './node-function.js';

/**
 * #857: the chat's own gateway limit, for everyone together (each person's is counted by the
 * function). It bounds the runs in flight to burst + rate × 60 seconds = 124, of the account's 1,000.
 * Dev only while the chat is off in prod: size it again before it is turned on there.
 */
export const CHAT_THROTTLE = { rate: 2, burst: 4 } as const;

/** The `AI#` token item's attributes (`aiUsageUpdate`), its totals and those of one task. */
const usageAttributes = (task: 'chat' | 'practice') => [
  'userId',
  'sk',
  'type',
  'keySource',
  'provider',
  'modelId',
  'month',
  'calls',
  'inputTokens',
  'outputTokens',
  'runs',
  `task_${task}_calls`,
  `task_${task}_inputTokens`,
  `task_${task}_outputTokens`,
  'createdAt',
  'updatedAt',
  'schemaVersion',
];
export const CHAT_USAGE_ATTRIBUTES: readonly string[] = usageAttributes('chat');
/** #1213: interview practice's, a task of its own. */
export const PRACTICE_USAGE_ATTRIBUTES: readonly string[] = usageAttributes('practice');

export interface ChatProps {
  readonly namePrefix: string;
  readonly stage: StageName;
  readonly cell: CellId;
  readonly removalPolicy: RemovalPolicy;
  readonly userPool: IUserPool;
  /** The app clients whose tokens may chat: the web app's, and the tests' on dev. */
  readonly clients: readonly IUserPoolClient[];
  /** #250 (0029): the monitor's client, so the function refuses its tokens; shared stacks only. */
  readonly monitorClient?: IUserPoolClient;
  /** The one origin that may read an answer in a browser. */
  readonly origin: string;
  /** The person's own data, which the read tools' GET routes read. */
  readonly tables: {
    readonly usage: Table;
    readonly users: Table;
    readonly preferences: Table;
    readonly jobs: Table;
    readonly documents: Table;
    readonly crawls: Table;
    /** Named to the routes' code, which asks for them; no right is given to either. */
    readonly sources: Table;
    readonly audit: Table;
  };
  readonly aiKeys: AiKeys;
  /** The cell's KMS key, only named: the profile API's code asks for it (no right is given). */
  readonly voluntaryKeyArn: string;
  readonly documentsBucket: Bucket;
  /** A tailored version's résumé JSON (`Tailoring.versionText`). */
  readonly versionText: string;
  /** #1213: an uploaded résumé's structured copies (`structuredKey`), for interview practice. */
  readonly structuredText: string;
  /** The admin's limits: the messages a day, and the cost mode. */
  readonly limits: IStringParameter;
  readonly catalogSwitches: IStringParameter;
}

/**
 * #857 (decision 0036, docs/flows/chat.md): the in-app chat's endpoint. A REST API beside the HTTP
 * API, because only a REST API streams an answer. API Gateway checks the sign-in and the web
 * scope, and throttles, before the function runs. Nothing here costs money while idle.
 *
 * A nested stack: it deploys and goes with the cell's stack but counts as one of its resources, and
 * dev's has no room for more (docs/testing.md, "Room in the cell stack"). It holds no data.
 */
export class Chat extends NestedStack {
  readonly api: RestApi;
  /** The API's own address for a message; the cell gives out its custom domain's where it has one. */
  readonly url: string;

  constructor(scope: Construct, id: string, props: ChatProps) {
    super(scope, id);

    const { tables } = props;
    const { fn } = new AppFunction(this, 'Api', {
      entry: 'apps/api/src/chat.ts',
      // The code ends every message by 55 seconds (CHAT_TIME_LIMIT_MS).
      timeout: Duration.seconds(60),
      memorySize: 1024,
      removalPolicy: props.removalPolicy,
      environment: {
        ...props.aiKeys.env,
        ...llmMetricsEnvironment(props.stage),
        USAGE_TABLE_NAME: tables.usage.tableName,
        USERS_TABLE_NAME: tables.users.tableName,
        PREFERENCES_TABLE_NAME: tables.preferences.tableName,
        JOBS_TABLE_NAME: tables.jobs.tableName,
        DOCUMENTS_TABLE_NAME: tables.documents.tableName,
        DOCUMENTS_BUCKET_NAME: props.documentsBucket.bucketName,
        CRAWLS_TABLE_NAME: tables.crawls.tableName,
        SOURCES_TABLE_NAME: tables.sources.tableName,
        AUDIT_TABLE_NAME: tables.audit.tableName,
        USER_POOL_ID: props.userPool.userPoolId,
        CELL: props.cell,
        VOLUNTARY_KMS_KEY_ARN: props.voluntaryKeyArn,
        CRAWL_LIMITS_PARAMETER: props.limits.parameterName,
        CATALOG_SWITCHES_PARAMETER: props.catalogSwitches.parameterName,
        CHAT_CLIENT_IDS: props.clients.map((client) => client.userPoolClientId).join(','),
        CHAT_ORIGIN: props.origin,
        ...(props.monitorClient
          ? { [MONITOR_CLIENT_ID_ENV]: props.monitorClient.userPoolClientId }
          : {}),
      },
    });
    // Its only writes, all in `usage`, each with its item's own attributes and no others: the
    // counters (`countMinuteCall`, `countDayCall`), and the month's tokens on the person's key
    // (`recordAiUsage`), as the chat's or (#1213) interview practice's.
    for (const attributes of [
      ['userId', 'sk', 'type', 'calls', 'ttl'],
      CHAT_USAGE_ATTRIBUTES,
      PRACTICE_USAGE_ATTRIBUTES,
    ]) {
      fn.addToRolePolicy(
        new PolicyStatement({
          actions: ['dynamodb:UpdateItem'],
          resources: [tables.usage.tableArn],
          conditions: {
            'ForAllValues:StringEquals': { 'dynamodb:Attributes': [...attributes] },
            StringEqualsIfExists: { 'dynamodb:ReturnValues': 'NONE' },
          },
        }),
      );
    }
    // The rest only reads: what the nine tools' GET routes read (READ_ROUTES in read-tools.ts).
    const read = (actions: string[], ...resources: string[]) =>
      fn.addToRolePolicy(new PolicyStatement({ actions, resources }));
    // The profile and the skill answers; whether the account is being deleted.
    read(['dynamodb:GetItem'], tables.users.tableArn);
    // The search settings, the jobs per company, the AI model chosen; and the target roles.
    read(['dynamodb:GetItem', 'dynamodb:Query'], tables.preferences.tableArn);
    // Matches: each company's jobs shown and applied to, and the daily picks. The free runs used.
    read(['dynamodb:GetItem', 'dynamodb:Query'], tables.usage.tableArn);
    // Matches and applications: the jobs by ID, the latter from their index.
    read(['dynamodb:BatchGetItem'], tables.jobs.tableArn);
    read(['dynamodb:Query'], `${tables.jobs.tableArn}/index/${APPLIED_INDEX}`);
    // The résumés, a company's tailored ones, and one of those with its text: no other file.
    read(['dynamodb:GetItem', 'dynamodb:Query'], tables.documents.tableArn);
    // #1213: and the default résumé's sections, to practise with where no tailored one was sent.
    read(['s3:GetObject'], props.versionText, props.structuredText);
    // The person's searches (get_overview).
    read(['dynamodb:Query'], tables.crawls.tableArn);
    read(['ssm:GetParameter'], props.limits.parameterArn, props.catalogSwitches.parameterArn);
    // search_jobs: the catalog's published files, as the MCP server reads them. Listing that prefix
    // alone tells a file that is not there yet from a refusal (`CatalogSnapshotStore`).
    read(['s3:GetObject'], props.documentsBucket.arnForObjects('catalog/snapshots/v1/*'));
    fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['s3:ListBucket'],
        resources: [props.documentsBucket.bucketArn],
        conditions: { StringLike: { 's3:prefix': ['catalog/snapshots/v1/*'] } },
      }),
    );
    // A profile not saved yet shows the sign-in email (as GET /me/profile does).
    read(['cognito-idp:AdminGetUser'], props.userPool.userPoolArn);
    // The person's own key (0036): read, and decrypted only as this user's and provider's.
    read(['dynamodb:GetItem'], props.aiKeys.table.tableArn);
    props.aiKeys.grantDecrypt(fn);

    this.api = new RestApi(this, 'RestApi', {
      restApiName: `${props.namePrefix}-chat`,
      endpointConfiguration: { types: [EndpointType.REGIONAL] },
      // No account-wide logging role, and never a request or an answer in a log.
      cloudWatchRole: false,
      deployOptions: {
        // The stage's name is in the execute-api address, so the path is the same on every stack.
        stageName: CHAT_BASE_PATH,
        throttlingRateLimit: CHAT_THROTTLE.rate,
        throttlingBurstLimit: CHAT_THROTTLE.burst,
        loggingLevel: MethodLoggingLevel.OFF,
        dataTraceEnabled: false,
      },
    });
    // The gateway's own refusals (no sign-in, too many requests) must be readable by the web app.
    for (const [name, type] of [
      ['ClientErrors', ResponseType.DEFAULT_4XX],
      ['ServerErrors', ResponseType.DEFAULT_5XX],
    ] as const) {
      this.api.addGatewayResponse(name, {
        type,
        responseHeaders: {
          'access-control-allow-origin': `'${props.origin}'`,
          'access-control-expose-headers': `'${CHAT_EXPOSED_HEADERS.join(',')}'`,
        },
      });
    }

    const integration = new LambdaIntegration(fn, {
      responseTransferMode: ResponseTransferMode.STREAM,
      timeout: Duration.seconds(60),
      // #626: one permission for this API and function, not one for each method and test run.
      scopePermissionToMethod: false,
      allowTestInvoke: false,
    });
    const authorizer = new CognitoUserPoolsAuthorizer(this, 'SignIn', {
      cognitoUserPools: [props.userPool],
    });
    const route = (path: string) => {
      const resource = this.api.root.addResource(path.split('/').at(-1) as string);
      // The preflight, answered by the gateway itself.
      resource.addCorsPreflight({
        allowOrigins: [props.origin],
        allowMethods: ['POST'],
        allowHeaders: ['authorization', 'content-type'],
        maxAge: Duration.hours(1),
      });
      resource.addMethod('POST', integration, {
        authorizationType: AuthorizationType.COGNITO,
        authorizer,
        // As the HTTP API's routes: with a scope asked for, only an access token that has it passes.
        authorizationScopes: [WEB_SCOPE],
      });
      return resource;
    };
    const messages = route(CHAT_MESSAGES_PATH);
    // #1213 (0038): interview practice, by the same function.
    route(PRACTICE_PATH);
    this.url = this.api.urlForPath(messages.path);
  }
}
