import {
  APPLIED_INDEX,
  crawlKeys,
  DEFAULT_CRAWL_LIMITS,
  DERIVED_PREFIX,
  DEV_POOL_MAX_LOGINS,
  LOCAL_WEB_ORIGIN,
  MONITOR_CLIENT_ID_ENV,
  PICKS_EMAIL_UNSUBSCRIBE_PATH,
  PREFERENCE_ATTRIBUTES,
  SCANNED_PREFIX,
  TEST_CATALOG_PLAN_PATH,
  TEST_FIXTURES_PREFIX,
  TEST_RESET_PATH,
  VERSION_FACT_FIELDS,
  VOLUNTARY_KMS_PURPOSE,
} from '@jobdeputy/shared';
import { ADMIN_INVITES_PATH } from '@jobdeputy/shared/admin';
import { CHAT_BASE_PATH, CHAT_MESSAGES_PATH } from '@jobdeputy/shared/chat';
import {
  EXTENSION_API_ROUTES,
  EXTENSION_DEV_IDS,
  EXTENSION_STORE_IDS,
  WEB_SCOPE,
} from '@jobdeputy/shared/extension';
import { MCP_PATH, MCP_RESOURCE_METADATA_PATH } from '@jobdeputy/shared/mcp';
import {
  REPORT_ALERT_FAILED,
  REPORT_ATTRIBUTES,
  REPORT_DAY_ATTRIBUTES,
} from '@jobdeputy/shared/reports';
import { TAILORING_DRAFT_ATTRIBUTES } from '@jobdeputy/shared/tailoring';
import {
  Aspects,
  CfnOutput,
  Duration,
  Fn,
  RemovalPolicy,
  Stack,
  type StackProps,
  Tags,
  Token,
} from 'aws-cdk-lib';
import {
  ApiMapping,
  CfnApiMapping,
  CfnRoute,
  type CfnStage,
  CorsHttpMethod,
  DomainName,
  HttpApi,
  HttpMethod,
  HttpNoneAuthorizer,
  type HttpRoute,
  HttpStage,
} from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpUserPoolAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { Certificate, CertificateValidation } from 'aws-cdk-lib/aws-certificatemanager';
import {
  Alarm,
  ComparisonOperator,
  type IMetric,
  TreatMissingData,
} from 'aws-cdk-lib/aws-cloudwatch';
import { SnsAction } from 'aws-cdk-lib/aws-cloudwatch-actions';
import { ResourceServerScope, UserPoolOperation } from 'aws-cdk-lib/aws-cognito';
import {
  AttributeType,
  BillingMode,
  ProjectionType,
  StreamViewType,
  Table,
} from 'aws-cdk-lib/aws-dynamodb';
import { Rule, Schedule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction } from 'aws-cdk-lib/aws-events-targets';
import {
  AnyPrincipal,
  Effect,
  type IRole,
  Policy,
  PolicyDocument,
  PolicyStatement,
} from 'aws-cdk-lib/aws-iam';
import { FilterPattern, MetricFilter, QueryDefinition, QueryString } from 'aws-cdk-lib/aws-logs';

import { ARecord, HostedZone, RecordTarget, TxtRecord } from 'aws-cdk-lib/aws-route53';
import { ApiGatewayv2DomainProperties } from 'aws-cdk-lib/aws-route53-targets';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { EmailSubscription } from 'aws-cdk-lib/aws-sns-subscriptions';
import { CfnQueuePolicy, Queue } from 'aws-cdk-lib/aws-sqs';
import { StringParameter } from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';
import type { CellId } from '../config/cells.js';
import { STAGES, type StageName } from '../config/stages.js';
import { AiKeys } from './constructs/ai-keys.js';
import { lambdaIntegration } from './constructs/api-integration.js';
import { AsyncPipeline } from './constructs/async-pipeline.js';
import { Auth, googleSignInParameters } from './constructs/auth.js';
import { CatalogMonitoring } from './constructs/catalog-monitoring.js';
import { CatalogPublisher } from './constructs/catalog-publisher.js';
import { CatalogRepair } from './constructs/catalog-repair.js';
import { CatalogVisits } from './constructs/catalog-visits.js';
import { Chat } from './constructs/chat.js';
import { DailyPicks, picksEmailKeyParameter } from './constructs/daily-picks.js';
import { Documents } from './constructs/documents.js';
import { LlmMonitoring } from './constructs/llm-monitoring.js';
import { AppFunction } from './constructs/node-function.js';
import { QueueHealth } from './constructs/queue-health.js';
import { Relevance } from './constructs/relevance.js';
import { Tailoring } from './constructs/tailoring.js';
import { aiKeysKeyParameter } from './keys-stack.js';
import { testUsersParameters } from './test-users-stack.js';

/** #374: what a pasted link's visit request (`requestUserVisit`) writes or checks on a board. */
const CATALOG_USER_VISIT_ATTRIBUTES = [
  'boardKey',
  'visit',
  'status',
  'lastVisitAt',
  'revivedAt',
  'nextVisitAt',
  'failures',
  'tier',
  'lastError',
  'failingSince',
  'failingFrom',
  'notNows',
  'etag',
  'listHash',
] as const;
/** #374: the attributes of a board a person's crawl adds (`addBoard`), and nothing else. */
const CATALOG_ADDED_BOARD_ATTRIBUTES = [
  'boardKey',
  'adapter',
  'ref',
  'lane',
  'discoveredBy',
  'name',
  'homeCountry',
  'status',
  'tier',
  'visit',
  'nextVisitAt',
  'failures',
  'counts',
  'discoveredAt',
  'schemaVersion',
] as const;
/** #374: what `addBoard` writes on the board count (`META#boards`). */
const CATALOG_BOARD_COUNT_ATTRIBUTES = ['boardKey', 'count', 'updatedAt', 'schemaVersion'] as const;

export interface CellStackProps extends StackProps {
  readonly stage: StageName;
  readonly cell: CellId;
  /** Set for personal developer stacks, for example "nava". */
  readonly owner?: string;
  /**
   * #232 (decision 0026): PR stacks sign in to the shared test pool (`TestUsersStack`), read from
   * SSM at deploy time, and add only their own app clients to it.
   */
  readonly sharedTestPool?: boolean;
  /** #1228: a stand-in for GuardDuty's scan, in a contributor's test stack only. */
  readonly scanStandIn?: boolean;
  /**
   * The site's origin (https://<domain>), for the cell the site signs people in to: its API and
   * documents bucket answer CORS for that origin only (#33). Left out, no browser may call them.
   */
  readonly siteOrigin?: string;
  /**
   * #111 (decision 0021): managed login's address in the site's zone (auth.<site>), for the cell
   * the site signs people in to. Left out, managed login stays on the pool's Cognito prefix domain.
   */
  readonly signInDomain?: {
    /** For example auth.dev.jobdeputy.com. */
    readonly name: string;
    /** The site's zone (its web DNS stack), and the SSM parameter holding its ID. */
    readonly zoneName: string;
    readonly zoneIdParameter: string;
  };
  /**
   * #359: the API's own address in the site's zone (api.<site>), for the cell the site signs
   * people in to. Its URL is the API's one address: the web app's, the extension's, the tests'
   * and the MCP server's (what a directory listing names). Left out, the API is reached at its
   * execute-api address.
   */
  readonly apiDomain?: {
    /** For example api.dev.jobdeputy.com. */
    readonly name: string;
    readonly zoneName: string;
    readonly zoneIdParameter: string;
    /** #789: published at `_glama-claim.<name>`; left out, no such record. */
    readonly glamaClaim?: string;
  };
  /** Receive alarm emails. Come from JD_ALERT_EMAIL (comma-separated), never from the repository. */
  readonly alertEmails?: readonly string[];
  /**
   * #31 (decision 0025): Google on managed login. Only where the Google OAuth client lists this
   * stack's sign-in address and `scripts/google-sign-in.sh` has written its settings.
   */
  readonly googleSignIn?: boolean;
  /** #168: prod's API limits on a personal dev stack (`-c throttle=prod`), for load tests. */
  readonly prodThrottle?: boolean;
}

const WORKER_TIMEOUT = Duration.seconds(30);
/**
 * A fetch takes at most 20 s (0007); a crawl can make several (a page, then its job
 * board's feed; T07c adds feed pages within 150 s), then saves up to 500 jobs (0008).
 */
const CRAWL_WORKER_TIMEOUT = Duration.seconds(180);
/** T04 decision: 3 tries, then the dead-letter queue. Must match the worker's MAX_RECEIVES. */
export const MAX_RECEIVES = 3;

interface Throttle {
  readonly rate: number;
  readonly burst: number;
}

/**
 * #209: the API stage's limit. It is one bucket for every route that has no limit of its own
 * (load-tested on a personal stack: a flood on one route refused another route's requests).
 */
export const STAGE_THROTTLE: Record<'prod' | 'dev', Throttle> = {
  prod: { rate: 50, burst: 100 },
  dev: { rate: 5, burst: 10 },
};

/**
 * #209: the limit of a route open without a token (the MCP server's, which checks its own). Each
 * has its own gateway bucket, apart from the stage's: a flood on one stays off the signed-in
 * routes' share (load-tested). They also bound the MCP function's runs in flight to
 * Σ(burst + rate × its timeout), which an infra test keeps well under the account's Lambda
 * concurrency, so it needs no reserved concurrency (docs/security.md). Requests the stage
 * refuses before any route (no or a bad token, unknown paths, preflights) never used the stage's
 * bucket either.
 * POST /mcp carries the assistants' calls and the metadata is read on every connect and expired
 * token; GET and DELETE always answer 405 on this stateless server, so they, and any open route
 * added later, start small. All of them together stay within the stage's own rate (decision
 * 0005: buckets add up, they are not shared).
 */
export function openRouteThrottle(stage: 'prod' | 'dev', routeKey: string): Throttle {
  const prod = stage === 'prod';
  if (routeKey === `POST ${MCP_PATH}`)
    return prod ? { rate: 10, burst: 20 } : { rate: 2, burst: 4 };
  if (routeKey === `GET ${MCP_RESOURCE_METADATA_PATH}${MCP_PATH}`) {
    return prod ? { rate: 5, burst: 10 } : { rate: 1, burst: 2 };
  }
  return prod ? { rate: 2, burst: 4 } : { rate: 1, burst: 2 };
}

/**
 * #321: the stack's invite list for sign-up (SecureString, addresses separated by commas), written
 * by `scripts/sign-up-invites.sh`, never by the template: the repo is public and addresses are
 * personal data.
 */
export function signUpInvitesParameter(stackId: string): string {
  return `/jobdeputy/${stackId}/sign-up-invites`;
}

/**
 * #324: the ARN of the management account's jobdeputy.com SES identity, which lets this account send
 * as admin@ (written by infra/bootstrap/09-invite-sender.sh; until then invites aren't emailed).
 */
export const INVITE_SENDER_IDENTITY_PARAMETER = '/jobdeputy/mail/invite-sender-identity-arn';

/** The SSM parameter that holds a shared cell's web sign-in config (its user pool and client). */
export function webSignInParameter(stage: StageName, cell: CellId): string {
  return `/jobdeputy/jobdeputy-${stage}-${cell}/web-sign-in`;
}

/** The SSM parameter that holds the origins a shared cell's web app calls (for the site's CSP). */
export function webConnectParameter(stage: StageName, cell: CellId): string {
  return `/jobdeputy/jobdeputy-${stage}-${cell}/web-connect-src`;
}

/** The names of the SSM parameters a site reads from its cell (see CellStack.webConfig). */
export interface WebConfig {
  /** The site's /config.json: sign-in IDs and the API's address. */
  readonly config: string;
  /** The origins the site's CSP lets it call in the cell (its API, its documents bucket). */
  readonly connectSrc: string;
}

/** Everything one Region cell needs. Tables follow docs/data-model.md. */
export class CellStack extends Stack {
  /**
   * The SSM parameters a site reads from this cell (shared stacks only): its config (#14) and
   * the origins its CSP lets it call here (#33).
   */
  readonly webConfig?: WebConfig;

  constructor(scope: Construct, id: string, props: CellStackProps) {
    super(scope, id, props);

    Tags.of(this).add('project', 'jobdeputy');
    Tags.of(this).add('stage', props.stage);
    Tags.of(this).add('cell', props.cell);
    if (props.owner) Tags.of(this).add('owner', props.owner);

    const isProd = props.stage === 'prod';
    const removalPolicy = isProd ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY;
    if (props.prodThrottle && (isProd || !props.owner || props.sharedTestPool)) {
      throw new Error('prodThrottle is only for personal dev stacks (#168).');
    }
    if (props.scanStandIn && (isProd || !props.sharedTestPool)) {
      throw new Error('scanStandIn is only for a test stack made for one run (#1228).');
    }

    // Free (standard tier). Lets a deploy be verified end to end.
    new StringParameter(this, 'CellInfo', {
      parameterName: `/jobdeputy/${id}/cell-info`,
      stringValue: JSON.stringify({
        stage: props.stage,
        cell: props.cell,
        region: this.region,
        owner: props.owner ?? null,
      }),
    });

    // Free until it sends (email notifications are free up to 1,000 a month).
    const alarmTopic = new Topic(this, 'Alarms', { topicName: `${id}-alarms` });
    for (const email of props.alertEmails ?? []) {
      alarmTopic.addSubscription(new EmailSubscription(email));
    }
    /**
     * Shared stacks only (no owner): personal and PR stacks have no subscribers, and
     * this keeps the account within CloudWatch's 10 free alarms (T13). The queue
     * workers' alarms follow the same rule (sharedAlarms).
     */
    const sharedAlarms = props.owner ? undefined : alarmTopic;
    // T08d1: one scheduled check watches every worker queue, instead of an alarm per queue.
    const queueHealth = sharedAlarms
      ? new QueueHealth(this, 'QueueHealth', {
          namePrefix: id,
          alarmTopic: sharedAlarms,
          removalPolicy,
        })
      : undefined;
    const alarm = (logicalId: string, metric: IMetric, description: string) =>
      new Alarm(this, logicalId, {
        alarmDescription: description,
        metric,
        threshold: 1,
        evaluationPeriods: 1,
        comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: TreatMissingData.NOT_BREACHING,
      }).addAlarmAction(new SnsAction(alarmTopic));

    // #54: the extension IDs this cell trusts: the dev ID's key is public, so only dev stacks.
    const trustedExtensionIds =
      props.stage === 'dev' ? [...EXTENSION_DEV_IDS, ...EXTENSION_STORE_IDS] : EXTENSION_STORE_IDS;
    const auth = new Auth(this, 'Auth', {
      namePrefix: id,
      removalPolicy,
      deletionProtection: isProd,
      testsClient: props.stage === 'dev',
      // #250 (decision 0029): the monitor account and its client on shared stacks only (prod,
      // and dev-iad, which Deploy dev checks after every merge); never on PR or personal stacks.
      monitor: !props.owner,
      // #582: Claude, Claude Code and VS Code sign in with the address alone, on a pool of this
      // cell's own (dev, prod, a personal stack); never on the pool PR stacks share (0026).
      clientDocuments: !props.sharedTestPool,
      // #586: Codex's document is one per server address, so only where ours is known now (an
      // API domain of our own). The same address as `mcpUrl` below; a test holds them equal.
      ...(props.apiDomain
        ? { mcpUrl: `https://${props.apiDomain.name}/${MCP_PATH.slice(1)}` }
        : {}),
      ...(props.googleSignIn ? { google: googleSignInParameters(id) } : {}),
      ...(props.sharedTestPool
        ? {
            sharedPool: {
              userPoolId: StringParameter.valueForStringParameter(
                this,
                testUsersParameters(props.cell).userPoolId,
              ),
              signInUrl: StringParameter.valueForStringParameter(
                this,
                testUsersParameters(props.cell).signInUrl,
              ),
            },
          }
        : {}),
      // #111: the web app signs in through managed login and comes back to its own origin; dev
      // stacks also let a web app on Vite's dev server sign in.
      webOrigins: [
        ...(props.siteOrigin ? [props.siteOrigin] : []),
        ...(props.stage === 'dev' ? [LOCAL_WEB_ORIGIN] : []),
      ],
      ...(props.signInDomain
        ? {
            signInDomain: {
              name: props.signInDomain.name,
              zone: HostedZone.fromHostedZoneAttributes(this, 'SiteZone', {
                zoneName: props.signInDomain.zoneName,
                hostedZoneId: StringParameter.valueForStringParameter(
                  this,
                  props.signInDomain.zoneIdParameter,
                ),
              }),
            },
          }
        : {}),
      // #54: the dev ID's key is public, so only dev stacks trust it.
      extensionIds: trustedExtensionIds,
    });

    // User data tables (docs/data-model.md): keyed by userId, never shared across cells.
    const userTable = (
      logicalId: string,
      name: string,
      sortKey = 'sk',
      ttl?: string,
      stream = false,
    ) =>
      new Table(this, logicalId, {
        ...(stream ? { stream: StreamViewType.NEW_IMAGE } : {}),
        tableName: `${id}-${name}`,
        partitionKey: { name: 'userId', type: AttributeType.STRING },
        sortKey: { name: sortKey, type: AttributeType.STRING },
        ...(ttl ? { timeToLiveAttribute: ttl } : {}),
        billingMode: BillingMode.PAY_PER_REQUEST,
        // Same-Region backups in prod only (0004); dev data is disposable.
        pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: isProd },
        removalPolicy,
      });
    // Stream: a DELETION item starts the account-deletion worker (T12); ttl expires that item.
    const usersTable = userTable('UsersTable', 'users', 'sk', 'ttl', true);
    // #551: stream → the daily picks (only a new role, or the first search settings).
    const preferencesTable = userTable('PreferencesTable', 'preferences', 'sk', undefined, true);
    // Pending uploads that never arrive expire (ttl). #51: stream → the tailoring worker (only
    // generated versions inserted `queued`; decision 0015).
    const documentsTable = userTable('DocumentsTable', 'documents', 'documentId', 'ttl', true);
    // T06b (0007): pages the user saved; crawl runs (stream → crawl worker; kept 180 days);
    // the user's audit history (kept a year).
    const sourcesTable = userTable('SourcesTable', 'sources', 'sourceId');
    const crawlsTable = userTable('CrawlsTable', 'crawls', 'crawlId', 'ttl', true);
    const auditTable = userTable('AuditTable', 'audit', 'auditId', 'ttl');
    // T06c: counters (DAY# items expire after a week).
    const usageTable = userTable('UsageTable', 'usage', 'sk', 'ttl');
    // T07b (0008): jobs found for the user, one item per posting. T08c: hidden jobs, and
    // closed ones the user never acted on, expire (`ttl`, free deletes).
    const jobsTable = userTable('JobsTable', 'jobs', 'jobId', 'ttl');
    // #52: the jobs applied to, newest first. Sparse (only jobs with `appliedAt`) and keys
    // only (an index may copy at most 20 attributes; a list shows more): Applications reads
    // the page's jobs in one batch, and never the hidden jobs.
    jobsTable.addGlobalSecondaryIndex({
      indexName: APPLIED_INDEX,
      partitionKey: { name: 'userId', type: AttributeType.STRING },
      sortKey: { name: 'appliedAt', type: AttributeType.STRING },
      projectionType: ProjectionType.KEYS_ONLY,
    });
    // T08b2 (0009): the user's own AI keys, encrypted (stream → key-check worker).
    const aiKeysTable = userTable('AiKeysTable', 'ai-keys', 'provider', undefined, true);
    // #164 (0024): reports of a problem, a table of their own, so the only role that writes them
    // can write nothing else (in `users` it could have written a DELETION or a PROFILE item).
    const reportsTable = userTable('ReportsTable', 'reports', 'reportId', 'ttl');
    // #236 (0027): what each AI agent may do for the person, a table of their own, so the MCP
    // server's role can read and check grants but write only `lastUsedOn`. No ttl: an expired
    // grant is kept until reconnected or the account is deleted.
    const agentGrantsTable = userTable('AgentGrantsTable', 'agent-grants');
    /**
     * Every table keyed by userId. Account deletion erases all of them; an infra test
     * fails if a table keyed by userId is missing here (T12).
     */
    const userTables = [
      { table: usersTable, sortKey: 'sk' },
      { table: preferencesTable, sortKey: 'sk' },
      { table: documentsTable, sortKey: 'documentId' },
      { table: sourcesTable, sortKey: 'sourceId' },
      { table: crawlsTable, sortKey: 'crawlId' },
      { table: auditTable, sortKey: 'auditId' },
      { table: usageTable, sortKey: 'sk' },
      { table: jobsTable, sortKey: 'jobId' },
      { table: aiKeysTable, sortKey: 'provider' },
      { table: reportsTable, sortKey: 'reportId' },
      { table: agentGrantsTable, sortKey: 'sk' },
    ];
    // #369 (0034): the shared job catalog. Public postings only, no user ID, so neither table is
    // on the deletion list (an infra test checks). No backups: the next visits rebuild them, and
    // the backup charge would grow with their size. #374: the crawl API reads them.
    const catalogBoardsTable = new Table(this, 'CatalogBoardsTable', {
      tableName: `${id}-catalog-boards`,
      partitionKey: { name: 'boardKey', type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      // A board written `queued` is a visit request (#371); ROBOTS# and LANE# items expire.
      stream: StreamViewType.NEW_IMAGE,
      timeToLiveAttribute: 'ttl',
      removalPolicy,
    });
    const catalogJobsTable = new Table(this, 'CatalogJobsTable', {
      tableName: `${id}-catalog-jobs`,
      partitionKey: { name: 'boardKey', type: AttributeType.STRING },
      sortKey: { name: 'jobId', type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      // The publisher (#382) reads both images; a closed job expires 14 days after closing.
      stream: StreamViewType.NEW_AND_OLD_IMAGES,
      timeToLiveAttribute: 'ttl',
      removalPolicy,
    });
    const documents = new Documents(this, 'Documents', {
      namePrefix: id,
      table: documentsTable,
      auditTable,
      removalPolicy,
      health: queueHealth,
      ...(props.siteOrigin ? { siteOrigin: props.siteOrigin } : {}),
      ...(props.scanStandIn ? { scanStandIn: true } : {}),
    });
    // Where the documents' download links point: the web app's CSP allows it, and the extension
    // asks for it as a host (#54 PR C: the links answer the site's origin only, not the extension's).
    const documentsOrigin = `https://${documents.bucket.bucketRegionalDomainName}`;

    // #232: a shared test pool has its trigger in its own stack (TestUsersStack).
    const ownPool = auth.ownPool;
    // #321: invite-only sign-up, prod only (dev and test pools sign up as before).
    const inviteOnly = props.stage === 'prod';
    const invitesParameter = signUpInvitesParameter(id);
    if (ownPool) {
      // T13, every stage: reserved test domains (example.com, *.test, …) can never become
      // real accounts. Admin-created test users are allowed only in dev pools.
      const preSignUp = new AppFunction(this, 'PreSignUp', {
        entry: 'apps/api/src/pre-signup.ts',
        timeout: Duration.seconds(5),
        removalPolicy,
        environment: {
          ALLOW_TEST_USERS: props.stage === 'dev' ? 'true' : 'false',
          // #31: only where the pool has Google does a password sign-up look for a Google account.
          GOOGLE_SIGN_IN: auth.google ? 'on' : 'off',
          // #321: prod is a closed private beta until the maintainer opens sign-up here.
          INVITE_ONLY: inviteOnly ? 'on' : 'off',
          ...(inviteOnly ? { SIGN_UP_INVITES_PARAMETER: invitesParameter } : {}),
        },
      });
      ownPool.addTrigger(UserPoolOperation.PRE_SIGN_UP, preSignUp.fn);

      // #321: the trigger reads the invite list (a SecureString with the AWS managed key, which
      // needs no KMS right) and nothing else. Its own policy, for the reason PreSignUpLinking gives.
      if (inviteOnly) {
        new Policy(this, 'PreSignUpInvites', {
          roles: [preSignUp.fn.role as IRole],
          statements: [
            new PolicyStatement({
              actions: ['ssm:GetParameter'],
              resources: [
                this.formatArn({
                  service: 'ssm',
                  resource: 'parameter',
                  resourceName: invitesParameter.slice(1),
                }),
              ],
            }),
          ],
        });
      }

      // #31, only where the pool has Google: the trigger finds an address's accounts, links a
      // Google sign-in to the one it belongs to (reading it back after a retried run), and removes
      // unconfirmed sign-ups a Google sign-in replaces. Its own policy, attached after the pool:
      // the function's default policy would make the pool (which names the trigger) depend on itself.
      if (auth.google) {
        new Policy(this, 'PreSignUpLinking', {
          roles: [preSignUp.fn.role as IRole],
          statements: [
            new PolicyStatement({
              actions: [
                'cognito-idp:ListUsers',
                'cognito-idp:AdminLinkProviderForUser',
                'cognito-idp:AdminGetUser',
                'cognito-idp:AdminDeleteUser',
              ],
              resources: [auth.userPool.userPoolArn],
            }),
          ],
        });
      }
    }

    /**
     * T04's test scaffolding (the async pattern with a forced-failure flag): dev stacks
     * only, like the reaper and the test site. It stores the caller's user ID outside the
     * user tables, so account deletion does not reach it; in dev there are only test users
     * and items expire after a day (deep check, 2026-09-29). Prod has no ping at all.
     */
    let ping: { table: Table; api: AppFunction; pipeline: AsyncPipeline } | undefined;
    if (props.stage === 'dev') {
      const pingTable = new Table(this, 'PingJobsTable', {
        tableName: `${id}-ping-jobs`,
        partitionKey: { name: 'id', type: AttributeType.STRING },
        billingMode: BillingMode.PAY_PER_REQUEST,
        stream: StreamViewType.NEW_IMAGE,
        timeToLiveAttribute: 'ttl',
        removalPolicy,
      });

      const idempotencyTable = new Table(this, 'IdempotencyTable', {
        tableName: `${id}-idempotency`,
        partitionKey: { name: 'id', type: AttributeType.STRING },
        billingMode: BillingMode.PAY_PER_REQUEST,
        timeToLiveAttribute: 'expiration',
        removalPolicy,
      });

      const api = new AppFunction(this, 'PingApi', {
        entry: 'apps/api/src/ping-jobs.ts',
        timeout: Duration.seconds(10),
        removalPolicy,
        environment: {
          PING_TABLE_NAME: pingTable.tableName,
          STAGE: props.stage,
          USERS_TABLE_NAME: usersTable.tableName,
        },
      });
      usersTable.grant(api.fn, 'dynamodb:GetItem');
      // Least privilege: only the calls each function makes.
      pingTable.grant(api.fn, 'dynamodb:PutItem', 'dynamodb:GetItem');

      const worker = new AppFunction(this, 'PingWorker', {
        entry: 'apps/worker/src/ping-worker.ts',
        timeout: WORKER_TIMEOUT,
        removalPolicy,
        environment: {
          PING_TABLE_NAME: pingTable.tableName,
          IDEMPOTENCY_TABLE_NAME: idempotencyTable.tableName,
          STAGE: props.stage,
        },
      });
      pingTable.grant(worker.fn, 'dynamodb:UpdateItem');
      // What Powertools idempotency needs.
      idempotencyTable.grant(
        worker.fn,
        'dynamodb:GetItem',
        'dynamodb:PutItem',
        'dynamodb:UpdateItem',
        'dynamodb:DeleteItem',
      );

      const pipeline = new AsyncPipeline(this, 'PingPipeline', {
        table: pingTable,
        idAttribute: 'id',
        worker: worker.fn,
        workerTimeout: WORKER_TIMEOUT,
        maxReceives: MAX_RECEIVES,
        maxConcurrency: 2,
        health: queueHealth,
        queueName: `${id}-ping-jobs`,
      });
      ping = { table: pingTable, api, pipeline };

      // #375: run by hand (docs/runbooks/catalog.md): a dozen requests to real boards from
      // AWS, through the real fetcher. No trigger, no table, no grant: it only answers. Not on
      // PR stacks: nobody runs it there, and every PR would deploy it.
      if (!props.sharedTestPool) {
        new AppFunction(this, 'CatalogProbe', {
          entry: 'apps/worker/src/catalog-probe.ts',
          timeout: Duration.minutes(5),
          // Two answers of up to 25 MB each (a list's limit), as text and parsed again to compare
          // them; Greenhouse's list with descriptions was 3.6 MB for 233 jobs. Run by hand only.
          memorySize: 1024,
          // No reserved concurrency (the guards forbid it): the runbook says one run at a time.
          removalPolicy,
          environment: { STAGE: props.stage },
        });
      }
    }

    const me = new AppFunction(this, 'MeApi', {
      entry: 'apps/api/src/me.ts',
      timeout: Duration.seconds(10),
      removalPolicy,
      environment: {
        USER_POOL_ID: auth.userPool.userPoolId,
        CELL: props.cell,
        USERS_TABLE_NAME: usersTable.tableName,
      },
    });
    // Least privilege: read one user's attributes (the email) in this cell's pool only,
    // and record or check a deletion request (T12).
    auth.userPool.grant(me.fn, 'cognito-idp:AdminGetUser');
    usersTable.grant(me.fn, 'dynamodb:GetItem', 'dynamodb:PutItem');

    // #164 (0024): a person's report of a problem: stored in its own table (deleted with the
    // account), counted per day there, and sent to the alert email. Only that: a report and the
    // day's count in `reports`, its audit entry, the alarm topic; `users` only read (the deletion
    // record). Never `usage`.
    const reports = new AppFunction(this, 'ReportsApi', {
      entry: 'apps/api/src/reports.ts',
      timeout: Duration.seconds(10),
      removalPolicy,
      environment: {
        USERS_TABLE_NAME: usersTable.tableName,
        REPORTS_TABLE_NAME: reportsTable.tableName,
        AUDIT_TABLE_NAME: auditTable.tableName,
        ALERT_TOPIC_ARN: alarmTopic.topicArn,
        STACK_NAME: id,
        // Shared stacks email people: the integration tests' reports aren't sent there.
        ...(props.owner ? {} : { QUIET_TEST_REPORTS: 'true' }),
      },
    });
    // The deletion record (writes refused while it exists).
    usersTable.grant(reports.fn, 'dynamodb:GetItem');
    reports.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['dynamodb:PutItem'],
        resources: [reportsTable.tableArn],
        conditions: {
          'ForAllValues:StringEquals': { 'dynamodb:Attributes': [...REPORT_ATTRIBUTES] },
          StringEqualsIfExists: { 'dynamodb:ReturnValues': 'NONE' },
        },
      }),
    );
    // The day's count, in the reports table itself (`DAY#<date>`): the role never touches usage.
    reports.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['dynamodb:UpdateItem'],
        resources: [reportsTable.tableArn],
        conditions: {
          'ForAllValues:StringEquals': { 'dynamodb:Attributes': [...REPORT_DAY_ATTRIBUTES] },
          StringEqualsIfExists: { 'dynamodb:ReturnValues': 'NONE' },
        },
      }),
    );
    auditTable.grant(reports.fn, 'dynamodb:PutItem');
    alarmTopic.grantPublish(reports.fn);
    if (!props.owner) {
      // A report stored but not emailed: still seen.
      const notSent = new MetricFilter(this, 'ReportAlertNotSentFilter', {
        logGroup: reports.fn.logGroup,
        filterPattern: FilterPattern.stringValue('$.message', '=', REPORT_ALERT_FAILED),
        metricNamespace: 'JobDeputy/Reports',
        metricName: 'AlertNotSent',
        metricValue: '1',
      });
      alarm(
        'ReportAlertNotSentAlarm',
        notSent.metric({ period: Duration.minutes(5), statistic: 'Sum' }),
        'A report of a problem was stored but its email was not sent. See docs/runbooks/alarms.md.',
      );
    }

    const userTablesJson = Stack.of(this).toJsonString(
      userTables.map(({ table, sortKey }) => ({ name: table.tableName, sortKey })),
    );
    const deletionWorker = new AppFunction(this, 'DeletionWorker', {
      entry: 'apps/worker/src/deletion-worker.ts',
      timeout: Duration.seconds(120),
      removalPolicy,
      environment: {
        USERS_TABLE_NAME: usersTable.tableName,
        USER_TABLES: userTablesJson,
        DOCUMENTS_BUCKET_NAME: documents.bucket.bucketName,
        USER_POOL_ID: auth.userPool.userPoolId,
      },
    });
    for (const { table } of userTables) {
      table.grant(deletionWorker.fn, 'dynamodb:Query', 'dynamodb:BatchWriteItem');
    }
    usersTable.grant(deletionWorker.fn, 'dynamodb:GetItem', 'dynamodb:UpdateItem');
    auth.userPool.grant(
      deletionWorker.fn,
      'cognito-idp:AdminUserGlobalSignOut',
      'cognito-idp:AdminDeleteUser',
    );
    // List only under the two user prefixes; delete only there.
    deletionWorker.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['s3:ListBucket'],
        resources: [documents.bucket.bucketArn],
        conditions: { StringLike: { 's3:prefix': [`${SCANNED_PREFIX}*`, `${DERIVED_PREFIX}*`] } },
      }),
    );
    documents.bucket.grantDelete(deletionWorker.fn, `${SCANNED_PREFIX}*`);
    documents.bucket.grantDelete(deletionWorker.fn, `${DERIVED_PREFIX}*`);
    const deletionPipeline = new AsyncPipeline(this, 'DeletionPipeline', {
      table: usersTable,
      idAttribute: 'userId',
      newImageFilter: { sk: { S: ['DELETION'] } },
      worker: deletionWorker.fn,
      workerTimeout: Duration.seconds(120),
      maxReceives: 3,
      maxConcurrency: 2,
      health: queueHealth,
      // Deletion is a legal obligation. Normal worst case: 3 attempts, 12-minute
      // visibility each, and the final sweep's 15-minute delay.
      backlogAfter: Duration.hours(1),
      queueName: `${id}-account-deletions`,
    });
    // The worker schedules its one final sweep on its own queue.
    deletionWorker.fn.addEnvironment('QUEUE_URL', deletionPipeline.queue.queueUrl);
    deletionPipeline.queue.grantSendMessages(deletionWorker.fn);

    // #232, dev stacks only (never prod): POST /test/reset wipes a fixed integration-test
    // account's own data before each test file, so the tests reuse a few logins instead of
    // making new ones (each new login is a Cognito monthly user). The handler also refuses
    // outside dev, callers outside the test-users group, and any account but the fixed ones.
    let testReset: AppFunction | undefined;
    if (props.stage === 'dev') {
      testReset = new AppFunction(this, 'TestResetApi', {
        entry: 'apps/api/src/test-reset.ts',
        timeout: Duration.seconds(60),
        removalPolicy,
        environment: {
          STAGE: props.stage,
          USER_POOL_ID: auth.userPool.userPoolId,
          USERS_TABLE_NAME: usersTable.tableName,
          USER_TABLES: userTablesJson,
          DOCUMENTS_BUCKET_NAME: documents.bucket.bucketName,
        },
      });
      // The same erase rights as the deletion worker, without any right over the login.
      for (const { table } of userTables) {
        table.grant(testReset.fn, 'dynamodb:Query', 'dynamodb:BatchWriteItem');
      }
      usersTable.grant(testReset.fn, 'dynamodb:GetItem');
      auth.userPool.grant(testReset.fn, 'cognito-idp:AdminGetUser');
      testReset.fn.addToRolePolicy(
        new PolicyStatement({
          actions: ['s3:ListBucket'],
          resources: [documents.bucket.bucketArn],
          conditions: { StringLike: { 's3:prefix': [`${SCANNED_PREFIX}*`, `${DERIVED_PREFIX}*`] } },
        }),
      );
      documents.bucket.grantDelete(testReset.fn, `${SCANNED_PREFIX}*`);
      documents.bucket.grantDelete(testReset.fn, `${DERIVED_PREFIX}*`);
    }

    // #232: not on PR stacks with the shared pool: they last an hour, and their reaper would
    // reach into the pool every PR shares.
    if (props.stage === 'dev' && !props.sharedTestPool) {
      // T13, dev stacks only: once a day, request deletion (T12) of test logins older than
      // a day and of data whose login is gone. It deletes nothing itself.
      // #303: it also counts the logins of this stack's pool, and on the shared stack those of the
      // pool PR stacks sign in to, whose own stacks run no reaper.
      const testPoolId = props.owner
        ? undefined
        : StringParameter.valueForStringParameter(this, testUsersParameters(props.cell).userPoolId);
      const reaper = new AppFunction(this, 'TestDataReaper', {
        entry: 'apps/worker/src/test-data-reaper.ts',
        timeout: Duration.seconds(60),
        removalPolicy,
        environment: {
          USERS_TABLE_NAME: usersTable.tableName,
          USER_TABLES: userTablesJson,
          USER_POOL_ID: auth.userPool.userPoolId,
          ALARM_TOPIC_ARN: alarmTopic.topicArn,
          POOL_LIMITS: this.toJsonString([
            {
              name: `${id}-users`,
              userPoolId: auth.userPool.userPoolId,
              max: props.owner ? DEV_POOL_MAX_LOGINS.personal : DEV_POOL_MAX_LOGINS.shared,
            },
            ...(testPoolId
              ? [
                  {
                    name: `${id}-test-users`,
                    userPoolId: testPoolId,
                    max: DEV_POOL_MAX_LOGINS.testPool,
                  },
                ]
              : []),
          ]),
        },
      });
      auth.userPool.grant(
        reaper.fn,
        'cognito-idp:ListUsersInGroup',
        'cognito-idp:ListUsers',
        'cognito-idp:DescribeUserPool',
      );
      alarmTopic.grantPublish(reaper.fn);
      if (testPoolId) {
        reaper.fn.addToRolePolicy(
          new PolicyStatement({
            actions: ['cognito-idp:DescribeUserPool'],
            resources: [
              this.formatArn({
                service: 'cognito-idp',
                resource: 'userpool',
                resourceName: testPoolId,
              }),
            ],
          }),
        );
      }
      for (const { table } of userTables) table.grant(reaper.fn, 'dynamodb:Scan');
      usersTable.grant(reaper.fn, 'dynamodb:GetItem', 'dynamodb:PutItem');
      new Rule(this, 'TestDataReaperSchedule', {
        schedule: Schedule.cron({ minute: '30', hour: '4' }),
        targets: [new LambdaFunction(reaper.fn, { retryAttempts: 2 })],
      });
      if (!props.owner) {
        // Fails when the reaper breaks or finds leftovers (it reports those as an error).
        alarm(
          'TestDataReaperAlarm',
          reaper.fn.metricErrors({ period: Duration.minutes(5) }),
          'The test-data reaper failed or found leftover data. See docs/runbooks/alarms.md.',
        );
      }
    }

    // The cell's one KMS key (keys stack, decision 0009), also used for #53's voluntary answers.
    const cellKeyArn = StringParameter.valueForStringParameter(
      this,
      aiKeysKeyParameter(props.stage, props.cell),
    );
    const profile = new AppFunction(this, 'ProfileApi', {
      entry: 'apps/api/src/profile.ts',
      timeout: Duration.seconds(10),
      removalPolicy,
      environment: {
        USERS_TABLE_NAME: usersTable.tableName,
        PREFERENCES_TABLE_NAME: preferencesTable.tableName,
        AUDIT_TABLE_NAME: auditTable.tableName,
        USAGE_TABLE_NAME: usageTable.tableName,
        USER_POOL_ID: auth.userPool.userPoolId,
        CELL: props.cell,
        VOLUNTARY_KMS_KEY_ARN: cellKeyArn,
        // #546: checks the daily picks email's unsubscribe links (GET and POST /email/unsubscribe).
        PICKS_EMAIL_KEY_PARAMETER: picksEmailKeyParameter(id),
      },
    });
    // The links' key alone (a SecureString under the AWS managed key, read through SSM).
    profile.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['ssm:GetParameter'],
        resources: [
          this.formatArn({
            service: 'ssm',
            resource: 'parameter',
            resourceName: picksEmailKeyParameter(id).slice(1),
          }),
        ],
      }),
    );
    // #53 (decision 0019): only the profile API encrypts and decrypts the voluntary
    // self-identification answers, and only with exactly the user + this purpose as encryption
    // context; so it can't touch AI keys (context user + provider), and the functions allowed
    // AI keys can't touch these.
    profile.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['kms:Encrypt', 'kms:Decrypt'],
        resources: [cellKeyArn],
        conditions: {
          'ForAllValues:StringEquals': { 'kms:EncryptionContextKeys': ['userId', 'purpose'] },
          StringEquals: { 'kms:EncryptionContext:purpose': VOLUNTARY_KMS_PURPOSE },
          Null: { 'kms:EncryptionContext:userId': 'false' },
        },
      }),
    );
    // T06d: every change is recorded in the user's audit history, in the same transaction.
    auditTable.grant(profile.fn, 'dynamodb:PutItem');
    // The role counter (exact cap under concurrent creates): counted in the transaction,
    // read and corrected when it disagrees with the roles that exist.
    usageTable.grant(profile.fn, 'dynamodb:GetItem', 'dynamodb:UpdateItem');
    usersTable.grant(profile.fn, 'dynamodb:GetItem', 'dynamodb:PutItem');
    preferencesTable.grant(
      profile.fn,
      'dynamodb:GetItem',
      'dynamodb:PutItem',
      'dynamodb:Query',
      'dynamodb:DeleteItem',
    );
    auth.userPool.grant(profile.fn, 'cognito-idp:AdminGetUser');

    const documentsApi = new AppFunction(this, 'DocumentsApi', {
      entry: 'apps/api/src/documents.ts',
      timeout: Duration.seconds(10),
      removalPolicy,
      environment: {
        DOCUMENTS_TABLE_NAME: documentsTable.tableName,
        DOCUMENTS_BUCKET_NAME: documents.bucket.bucketName,
        USERS_TABLE_NAME: usersTable.tableName,
        AUDIT_TABLE_NAME: auditTable.tableName,
        USAGE_TABLE_NAME: usageTable.tableName,
      },
    });
    usersTable.grant(documentsApi.fn, 'dynamodb:GetItem');
    auditTable.grant(documentsApi.fn, 'dynamodb:PutItem');
    // The document counter and default marker (exact cap, one default).
    usageTable.grant(documentsApi.fn, 'dynamodb:GetItem', 'dynamodb:UpdateItem');
    documentsTable.grant(
      documentsApi.fn,
      'dynamodb:Query',
      'dynamodb:GetItem',
      'dynamodb:PutItem',
      'dynamodb:UpdateItem',
      'dynamodb:DeleteItem',
    );
    // Presigned POST (upload) and GET (download) of uploads only; deletes uploads and derived files.
    documents.bucket.grantPut(documentsApi.fn, `${SCANNED_PREFIX}*`);
    // #227: GetObject only, not CDK's grantRead (s3:List* on the whole bucket: every user's keys).
    documentsApi.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['s3:GetObject'],
        resources: [documents.bucket.arnForObjects(`${SCANNED_PREFIX}*`)],
      }),
    );
    documents.bucket.grantDelete(documentsApi.fn, `${SCANNED_PREFIX}*`);
    documents.bucket.grantDelete(documentsApi.fn, `${DERIVED_PREFIX}*`);
    // #124: a résumé's structured copy, read and the user's edit of it written: those files
    // only (structuredKey, editedStructuredKey), never a version's or a crawl's.
    documentsApi.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['s3:GetObject'],
        resources: [documents.bucket.arnForObjects(`${DERIVED_PREFIX}*/documents/*/structured-*`)],
      }),
    );
    documents.bucket.grantPut(
      documentsApi.fn,
      `${DERIVED_PREFIX}*/documents/*/structured-*-edited-*`,
    );
    if (documentsApi.fn.role) documents.denyUnscannedDownloads(documentsApi.fn.role);

    const crawlTablesEnv = {
      CRAWLS_TABLE_NAME: crawlsTable.tableName,
      SOURCES_TABLE_NAME: sourcesTable.tableName,
      AUDIT_TABLE_NAME: auditTable.tableName,
      USERS_TABLE_NAME: usersTable.tableName,
      USAGE_TABLE_NAME: usageTable.tableName,
    };
    /**
     * T06c: the admin's daily crawl limits for this cell (free standard parameter). Edit
     * it to change them without a deploy (docs/runbooks/crawl-limits.md). The value here
     * is only the initial one: CloudFormation rewrites it whenever any property here changes
     * (the description too), which would wipe the admin's fields, the cost mode (#275)
     * included. Leave this resource as it is.
     */
    const crawlLimits = new StringParameter(this, 'CrawlLimits', {
      parameterName: `/jobdeputy/${id}/crawl-limits`,
      description:
        'Crawl limits: {"dailyDefault": N, "dailyMax": N, "maxActive": N, "platformRunsPerWeek": N, "platformRunsPerMonth": N, "companyJobsDefault": N, "companyJobsMax": N, "jobExpiryDays": N, "applyCompanyLimit": N, "applyCooldownDays": N}. Read live by the API and the crawl worker (5-minute cache).',
      // Unchanged since T06c on purpose: a new value here would overwrite the admin's live
      // setting on the next deploy. Fields added later (the platform runs, T08b3) take
      // their defaults until the admin sets them.
      stringValue: JSON.stringify({
        dailyDefault: DEFAULT_CRAWL_LIMITS.dailyDefault,
        dailyMax: DEFAULT_CRAWL_LIMITS.dailyMax,
        maxActive: DEFAULT_CRAWL_LIMITS.maxActive,
      }),
    });

    /**
     * #370 (0034): the shared catalog's switches (docs/runbooks/catalog.md). The value here is
     * only the first one, the catalog off; as with the crawl limits, CloudFormation rewrites it
     * whenever a property here changes, which would switch the catalog off. Leave it as it is.
     * The planner reads it (#371); the visit worker (#372) will.
     */
    const catalogSwitches = new StringParameter(this, 'CatalogSwitches', {
      parameterName: `/jobdeputy/${id}/catalog-switches`,
      // A literal, and no description: no edit elsewhere can change a property here. The
      // fields are in the runbook; an infra test pins this exact value.
      stringValue: '{"enabled":false}',
    });
    new CfnOutput(this, 'CatalogSwitchesParameter', { value: catalogSwitches.parameterName });

    // #371 (docs/flows/catalog.md, "Planner", "Lanes"): the planner, its schedule, and the visit
    // queue (one message group per host) fed by the boards' stream.
    const catalogVisits = new CatalogVisits(this, 'CatalogVisits', {
      namePrefix: id,
      boards: catalogBoardsTable,
      jobs: catalogJobsTable,
      bucket: documents.bucket,
      health: queueHealth,
      switches: catalogSwitches,
      crawlLimits,
      stage: props.stage,
      removalPolicy,
      alarmTopic: sharedAlarms,
    });
    new CfnOutput(this, 'CatalogVisitQueueUrl', { value: catalogVisits.queue.queueUrl });

    // #382 (docs/flows/catalog.md, "Publishing"): the jobs' stream kept as files for readers.
    const catalogPublisher = new CatalogPublisher(this, 'CatalogPublisher', {
      namePrefix: id,
      jobs: catalogJobsTable,
      bucket: documents.bucket,
      health: queueHealth,
      testBoards: catalogVisits.visitCheck,
      removalPolicy,
    });
    new CfnOutput(this, 'CatalogPublishFailuresUrl', {
      value: catalogPublisher.failureQueue.queueUrl,
    });
    // #382: the weekly repair of those files against the table. Scheduled on the shared
    // stacks; on a personal or PR stack only the dev test route starts it.
    const catalogRepair = new CatalogRepair(this, 'CatalogRepair', {
      namePrefix: id,
      jobs: catalogJobsTable,
      bucket: documents.bucket,
      shared:
        sharedAlarms && queueHealth
          ? { health: queueHealth, alarmTopic: sharedAlarms, switches: catalogSwitches }
          : undefined,
      testBoards: catalogVisits.visitCheck,
      removalPolicy,
    });
    if (catalogVisits.visitCheck && catalogVisits.testRoute) {
      catalogRepair.fn.fn.grantInvoke(catalogVisits.testRoute.fn);
      catalogVisits.testRoute.fn.addEnvironment(
        'CATALOG_REPAIR_FUNCTION_NAME',
        catalogRepair.fn.fn.functionName,
      );
    }

    const aiKeys = new AiKeys(this, 'AiKeys', {
      namePrefix: id,
      stage: props.stage,
      cell: props.cell,
      table: aiKeysTable,
      usageTable,
      preferencesTable,
      auditTable,
      usersTable,
      removalPolicy,
      maxReceives: MAX_RECEIVES,
      health: queueHealth,
      limitsParameter: crawlLimits,
    });
    // #383: the catalog's dashboard and daily report, in shared stacks only.
    if (sharedAlarms && queueHealth) {
      new CatalogMonitoring(this, 'CatalogMonitoring', {
        namePrefix: id,
        stage: props.stage,
        visits: catalogVisits,
        publisher: catalogPublisher,
        repair: catalogRepair,
        boards: catalogBoardsTable,
        alarmTopic: sharedAlarms,
        health: queueHealth,
        removalPolicy,
      });
    }
    // T08b3: the LLM dashboard and alarms, in shared stacks only (like the other alarms).
    if (sharedAlarms) {
      new LlmMonitoring(this, 'LlmMonitoring', {
        namePrefix: id,
        stage: props.stage,
        alarmTopic: sharedAlarms,
      });
    }

    // T06b: POST /me/crawls → crawls table (queued) → stream → Pipe → queue → worker.
    const crawlsApi = new AppFunction(this, 'CrawlsApi', {
      entry: 'apps/api/src/crawls.ts',
      timeout: Duration.seconds(10),
      removalPolicy,
      environment: {
        ...crawlTablesEnv,
        PREFERENCES_TABLE_NAME: preferencesTable.tableName,
        CRAWL_LIMITS_PARAMETER: crawlLimits.parameterName,
        ...aiKeys.env,
        // #374: a pasted link checks the catalog first.
        CATALOG_BOARDS_TABLE_NAME: catalogBoardsTable.tableName,
        CATALOG_JOBS_TABLE_NAME: catalogJobsTable.tableName,
        CATALOG_SWITCHES_PARAMETER: catalogSwitches.parameterName,
      },
    });
    // #374 (docs/flows/catalog.md, "Who may do what"): the API reads the catalog, and on
    // catalog-boards writes only a pasted link's visit request (`requestUserVisit`). Never
    // catalog-jobs, and nothing about the person (only the board's own attributes).
    catalogBoardsTable.grant(crawlsApi.fn, 'dynamodb:GetItem');
    // Only the attributes `requestUserVisit` writes or checks. `status` is among them (its
    // conditions read it, and a revive sets `removed` back to `new`): the method's conditions,
    // not IAM, keep it from touching an opt-out. Never counts, `discoveredBy`, or an adapter's trip.
    crawlsApi.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['dynamodb:UpdateItem'],
        resources: [catalogBoardsTable.tableArn],
        conditions: {
          'ForAllValues:StringEquals': {
            'dynamodb:Attributes': [...CATALOG_USER_VISIT_ATTRIBUTES],
          },
          StringEqualsIfExists: { 'dynamodb:ReturnValues': 'NONE' },
        },
      }),
    );
    catalogJobsTable.grant(crawlsApi.fn, 'dynamodb:GetItem');
    // T08b2: a key chosen for a crawl must exist and not be invalid (its status only, #122:
    // the same status-only read as the MCP server's, which shares these deps).
    aiKeys.grantStatusRead(crawlsApi.fn);
    usersTable.grant(crawlsApi.fn, 'dynamodb:GetItem');
    // Counting (in the request transaction) and reading today's use.
    usageTable.grant(crawlsApi.fn, 'dynamodb:GetItem', 'dynamodb:UpdateItem');
    // The user's own limit (CRAWL_SETTINGS), saved with its audit entry.
    preferencesTable.grant(crawlsApi.fn, 'dynamodb:GetItem', 'dynamodb:PutItem');
    // #374: and the catalog's switches.
    crawlsApi.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['ssm:GetParameter'],
        resources: [crawlLimits.parameterArn, catalogSwitches.parameterArn],
      }),
    );
    sourcesTable.grant(crawlsApi.fn, 'dynamodb:GetItem', 'dynamodb:UpdateItem');
    // UpdateItem: ending a stale crawl before replacing it.
    crawlsTable.grant(
      crawlsApi.fn,
      'dynamodb:PutItem',
      'dynamodb:GetItem',
      'dynamodb:Query',
      'dynamodb:UpdateItem',
    );
    auditTable.grant(crawlsApi.fn, 'dynamodb:PutItem');

    const crawlWorker = new AppFunction(this, 'CrawlWorker', {
      entry: 'apps/worker/src/crawl-worker.ts',
      timeout: CRAWL_WORKER_TIMEOUT,
      removalPolicy,
      environment: {
        ...crawlTablesEnv,
        JOBS_TABLE_NAME: jobsTable.tableName,
        DOCUMENTS_BUCKET_NAME: documents.bucket.bucketName,
        PREFERENCES_TABLE_NAME: preferencesTable.tableName,
        CRAWL_LIMITS_PARAMETER: crawlLimits.parameterName,
        // #374: answers from the catalog, checks a board before reading it, adds a new board.
        CATALOG_BOARDS_TABLE_NAME: catalogBoardsTable.tableName,
        CATALOG_JOBS_TABLE_NAME: catalogJobsTable.tableName,
        CATALOG_SWITCHES_PARAMETER: catalogSwitches.parameterName,
      },
    });
    // #374 (docs/flows/catalog.md, "Who may do what"): the crawl worker reads a board's row and
    // the catalog's jobs, and adds a board it read with the board count
    // (`addBoard`: one transaction). Nothing about the person: only a board's own attributes.
    catalogBoardsTable.grant(crawlWorker.fn, 'dynamodb:GetItem');
    catalogJobsTable.grant(crawlWorker.fn, 'dynamodb:GetItem', 'dynamodb:Query');
    // #385: a brought job that matched nothing counts its site (`MISSING#<site>`, `countMissing`):
    // only those items, only their count, never anything about the person.
    crawlWorker.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['dynamodb:UpdateItem'],
        resources: [catalogBoardsTable.tableArn],
        conditions: {
          'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['MISSING#*'] },
          'ForAllValues:StringEquals': {
            'dynamodb:Attributes': ['boardKey', 'count', 'updatedAt'],
          },
          StringEqualsIfExists: { 'dynamodb:ReturnValues': 'NONE' },
        },
      }),
    );
    // The method's condition (`attribute_not_exists(boardKey)`), not IAM, keeps a board that is
    // there (an opt-out) from being replaced; IAM keeps the write to a new board's attributes.
    crawlWorker.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['dynamodb:PutItem'],
        resources: [catalogBoardsTable.tableArn],
        conditions: {
          'ForAllValues:StringEquals': {
            'dynamodb:Attributes': [...CATALOG_ADDED_BOARD_ATTRIBUTES],
          },
          // Never the table's other items (the board count, an adapter's trip, a lane, robots).
          'ForAllValues:StringNotLike': {
            'dynamodb:LeadingKeys': ['META#*', 'ADAPTER#*', 'LANE#*', 'ROBOTS#*', 'MISSING#*'],
          },
          StringEqualsIfExists: { 'dynamodb:ReturnValues': 'NONE' },
        },
      }),
    );
    crawlWorker.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['dynamodb:UpdateItem'],
        resources: [catalogBoardsTable.tableArn],
        conditions: {
          'ForAllValues:StringEquals': {
            'dynamodb:LeadingKeys': ['META#boards'],
            'dynamodb:Attributes': [...CATALOG_BOARD_COUNT_ATTRIBUTES],
          },
          StringEqualsIfExists: { 'dynamodb:ReturnValues': 'NONE' },
        },
      }),
    );
    // T07b: creates or updates each job it read (one idempotent update per job); T07c:
    // closes jobs a page no longer lists (updates too, never deletes; T08c: expiry does).
    // T08d3: reads which candidates already have a description (BatchGetItem).
    jobsTable.grant(crawlWorker.fn, 'dynamodb:UpdateItem', 'dynamodb:BatchGetItem');
    // The deletion record, and (T08c) the profile's headline and skills for the filter.
    usersTable.grant(crawlWorker.fn, 'dynamodb:GetItem');
    // #50: a list run reads itself and its company crawls (GetItem), and queues each company
    // crawl (PutItem, in the transaction that moves the list on).
    crawlsTable.grant(
      crawlWorker.fn,
      'dynamodb:UpdateItem',
      'dynamodb:GetItem',
      'dynamodb:PutItem',
    );
    // Frees the crawl's active slot when it ends (same transaction). T08c: each company's
    // shown jobs (`COMPANY#`): read, replaced at the version read, places freed.
    usageTable.grant(crawlWorker.fn, 'dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem');
    // T08c: the user's roles (Query), search settings, and own limits, for the filter.
    preferencesTable.grant(crawlWorker.fn, 'dynamodb:GetItem', 'dynamodb:Query');
    // T08c: the admin's jobs-per-company limit and expiry days; #374: the catalog's switches.
    crawlWorker.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['ssm:GetParameter'],
        resources: [crawlLimits.parameterArn, catalogSwitches.parameterArn],
      }),
    );
    // T07c: reads which jobs the page listed before (GetItem), to close the ones now gone.
    sourcesTable.grant(crawlWorker.fn, 'dynamodb:GetItem', 'dynamodb:UpdateItem');
    auditTable.grant(crawlWorker.fn, 'dynamodb:PutItem');
    // Writes fetched pages only (tagged for the 30-day expiry); reads nothing from S3.
    crawlWorker.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['s3:PutObject', 's3:PutObjectTagging'],
        resources: [documents.bucket.arnForObjects(crawlKeys('*', '*').page)],
      }),
    );
    new AsyncPipeline(this, 'CrawlPipeline', {
      table: crawlsTable,
      idAttribute: 'crawlId',
      messageKeys: ['userId', 'crawlId'],
      worker: crawlWorker.fn,
      workerTimeout: CRAWL_WORKER_TIMEOUT,
      maxReceives: MAX_RECEIVES,
      maxConcurrency: 2,
      health: queueHealth,
      // Normal worst case: about 6 minutes (3 attempts with 30 s and 120 s waits).
      backlogAfter: Duration.minutes(15),
      queueName: `${id}-crawls`,
    });

    // #551 (0035): the daily top 3, off until its own setting switches it on.
    const dailyPicks = new DailyPicks(this, 'DailyPicks', {
      namePrefix: id,
      tables: {
        preferences: preferencesTable,
        users: usersTable,
        usage: usageTable,
        jobs: jobsTable,
        audit: auditTable,
        catalogJobs: catalogJobsTable,
        catalogBoards: catalogBoardsTable,
      },
      bucket: documents.bucket,
      userPool: auth.userPool,
      catalogSwitches,
      crawlLimits,
      maxReceives: MAX_RECEIVES,
      health: queueHealth,
      removalPolicy,
      siteOrigin: props.siteOrigin,
      senderIdentityParameter: INVITE_SENDER_IDENTITY_PARAMETER,
    });

    // T08d: LLM scoring of each AI crawl's candidates (a second Pipe on the crawls stream).
    new Relevance(this, 'Relevance', {
      namePrefix: id,
      stage: props.stage,
      tables: {
        crawls: crawlsTable,
        sources: sourcesTable,
        jobs: jobsTable,
        usage: usageTable,
        audit: auditTable,
        users: usersTable,
        preferences: preferencesTable,
        documents: documentsTable,
      },
      documentsBucket: documents.bucket,
      aiKeys,
      limitsParameter: crawlLimits,
      removalPolicy,
      maxReceives: MAX_RECEIVES,
      health: queueHealth,
    });

    // #51 (decision 0015): tailored résumés: the API, and the worker on the documents stream.
    const tailoring = new Tailoring(this, 'Tailoring', {
      namePrefix: id,
      stage: props.stage,
      tables: {
        documents: documentsTable,
        jobs: jobsTable,
        usage: usageTable,
        audit: auditTable,
        users: usersTable,
        preferences: preferencesTable,
      },
      documentsBucket: documents.bucket,
      aiKeys,
      limitsParameter: crawlLimits,
      removalPolicy,
      maxReceives: MAX_RECEIVES,
      health: queueHealth,
    });

    // #324: the private beta's invites, for admins: reads and writes #321's invite list, and
    // emails each new invitee from admin@jobdeputy.com as the management account's verified
    // jobdeputy.com identity (#318), which lets this account send as it
    // (infra/bootstrap/09-invite-sender.sh writes that identity's ARN here).
    const adminInvitesApi = new AppFunction(this, 'AdminInvitesApi', {
      entry: 'apps/api/src/admin-invites.ts',
      timeout: Duration.seconds(10),
      removalPolicy,
      environment: {
        SIGN_UP_INVITES_PARAMETER: invitesParameter,
        INVITE_SENDER_PARAMETER: INVITE_SENDER_IDENTITY_PARAMETER,
        ...(props.siteOrigin ? { SITE_URL: props.siteOrigin } : {}),
      },
    });
    adminInvitesApi.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['ssm:GetParameter', 'ssm:PutParameter'],
        resources: [
          this.formatArn({
            service: 'ssm',
            resource: 'parameter',
            resourceName: invitesParameter.slice(1),
          }),
        ],
      }),
    );
    adminInvitesApi.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['ssm:GetParameter'],
        resources: [
          this.formatArn({
            service: 'ssm',
            resource: 'parameter',
            resourceName: INVITE_SENDER_IDENTITY_PARAMETER.slice(1),
          }),
        ],
      }),
    );
    // Only as admin@jobdeputy.com, and only through jobdeputy.com's identity in this Region (the
    // management account's; its sending policy names this account).
    adminInvitesApi.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['ses:SendEmail'],
        resources: [`arn:aws:ses:${this.region}:*:identity/jobdeputy.com`],
        conditions: { StringEquals: { 'ses:FromAddress': 'admin@jobdeputy.com' } },
      }),
    );

    const auditApi = new AppFunction(this, 'AuditApi', {
      entry: 'apps/api/src/audit.ts',
      timeout: Duration.seconds(10),
      removalPolicy,
      environment: { AUDIT_TABLE_NAME: auditTable.tableName },
    });
    // Read-only: audit entries are never changed through the API.
    auditTable.grant(auditApi.fn, 'dynamodb:Query');

    // #237: which agent platform each client is (one grant per person per platform): the MCP
    // client is Claude's (0023); on dev, the tests' client acts as a test agent. The MCP server
    // checks grants by it; the grants routes (#238) grant only the platforms named here.
    const agentClientsEnv = [
      ...(auth.mcpClient ? [`${auth.mcpClient.userPoolClientId}=claude`] : []),
      ...(auth.claudeCodeClient ? [`${auth.claudeCodeClient.userPoolClientId}=claude-code`] : []),
      ...(auth.genericMcpClient ? [`${auth.genericMcpClient.userPoolClientId}=generic`] : []),
      ...(auth.testsClient ? [`${auth.testsClient.userPoolClientId}=test`] : []),
      // #582: a token got through one of Claude's own client documents names the document's
      // address as its client: the same platform, and so the same grant, as that app's client ID.
      ...auth.clientDocuments.map(({ url, platform }) => `${url}=${platform}`),
    ].join(',');

    // #238 (0027): the person's grants: list, approve (the consent page), change, revoke. Web
    // scope only. Writes are transactions with their audit entry (PutItem): connect puts the
    // grant, a change or revoke updates it, each on a condition; refused while the account is
    // being deleted (the users table's marker). Never deletes a grant (account deletion does).
    const grantsApi = new AppFunction(this, 'GrantsApi', {
      entry: 'apps/api/src/grants.ts',
      timeout: Duration.seconds(10),
      removalPolicy,
      environment: {
        AGENT_GRANTS_TABLE_NAME: agentGrantsTable.tableName,
        AUDIT_TABLE_NAME: auditTable.tableName,
        USERS_TABLE_NAME: usersTable.tableName,
        USAGE_TABLE_NAME: usageTable.tableName,
        AGENT_CLIENTS: agentClientsEnv,
      },
    });
    agentGrantsTable.grant(
      grantsApi.fn,
      'dynamodb:GetItem',
      'dynamodb:Query',
      'dynamodb:PutItem',
      'dynamodb:UpdateItem',
    );
    auditTable.grant(grantsApi.fn, 'dynamodb:PutItem');
    usersTable.grant(grantsApi.fn, 'dynamodb:GetItem');
    // #248 (0028): auto-apply's progress (`GRANT#<grantId>#AUTO`, `AUTO_APPLY_RESET`), read with
    // the grants and checked unchanged in the transaction that turns it on. Never written here.
    // #249: its reservations listed (Query), so one that ran out reads as paused.
    usageTable.grant(
      grantsApi.fn,
      'dynamodb:GetItem',
      'dynamodb:Query',
      'dynamodb:ConditionCheckItem',
    );

    const jobsApi = new AppFunction(this, 'JobsApi', {
      entry: 'apps/api/src/jobs.ts',
      timeout: Duration.seconds(10),
      removalPolicy,
      environment: {
        JOBS_TABLE_NAME: jobsTable.tableName,
        DOCUMENTS_TABLE_NAME: documentsTable.tableName,
        USAGE_TABLE_NAME: usageTable.tableName,
        PREFERENCES_TABLE_NAME: preferencesTable.tableName,
        CRAWL_LIMITS_PARAMETER: crawlLimits.parameterName,
        USERS_TABLE_NAME: usersTable.tableName,
        AUDIT_TABLE_NAME: auditTable.tableName,
        // #385: a brought job's catalog match, and its board's status, read when the job is opened.
        CATALOG_JOBS_TABLE_NAME: catalogJobsTable.tableName,
        CATALOG_BOARDS_TABLE_NAME: catalogBoardsTable.tableName,
        CATALOG_SWITCHES_PARAMETER: catalogSwitches.parameterName,
        // #1021: a note on each application, where the stage has them on.
        ...(STAGES[props.stage].applicationNotes ? { APPLICATION_NOTES: 'on' } : {}),
        // #1037: putting a job aside, where the stage has it on.
        ...(STAGES[props.stage].putAside ? { PUT_ASIDE: 'on' } : {}),
      },
    });
    // #385: one catalog job (GetItem): a brought job's match, its title and whether it closed.
    catalogJobsTable.grant(jobsApi.fn, 'dynamodb:GetItem');
    // #385: and its board's status and adapter alone, so a match to a board that gives nothing
    // out (opted out, paused, removed, its adapter off) is withheld.
    jobsApi.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['dynamodb:GetItem'],
        resources: [catalogBoardsTable.tableArn],
        conditions: {
          'ForAllValues:StringEquals': {
            'dynamodb:Attributes': ['boardKey', 'status', 'adapter'],
          },
          StringEqualsIfExists: { 'dynamodb:Select': 'SPECIFIC_ATTRIBUTES' },
        },
      }),
    );
    // #49: GET /me/companies reads the `COMPANY#` usage items, then the page's jobs in a batch,
    // capped at the user's jobs per company (their setting, within the admin's limits).
    // #52: Matches reads the same; Applications queries the `applied` index; the user's one
    // change to a job, its stage, is an UpdateItem with its audit entry (PutItem) in one
    // transaction, refused while the account is being deleted (the users table's marker).
    // #52 PR E: applying or undoing one also replaces the company's `APPLIED#` usage item in
    // that transaction (read first, consistently: GetItem; Matches queries them). IAM cannot
    // narrow a grant to one sort-key prefix; as for the other APIs that write `usage`, the code
    // writes only its own item kind, through packages/db.
    jobsTable.grant(
      jobsApi.fn,
      'dynamodb:Query',
      'dynamodb:GetItem',
      'dynamodb:BatchGetItem',
      'dynamodb:UpdateItem',
    );
    usersTable.grant(jobsApi.fn, 'dynamodb:GetItem');
    auditTable.grant(jobsApi.fn, 'dynamodb:PutItem');
    // #248: also auto-apply's progress (`GRANT#<grantId>#AUTO`), put in a stage change's own
    // transaction when an undone apply leaves a streak (GetItem, then PutItem at the version read).
    usageTable.grant(jobsApi.fn, 'dynamodb:Query', 'dynamodb:GetItem', 'dynamodb:PutItem');
    preferencesTable.grant(jobsApi.fn, 'dynamodb:GetItem');
    // #125: the stage change also marks the tailored versions it records (UpdateItem in the
    // same transaction), so pruning keeps them. Only that set (`appliedJobIds`), returning
    // nothing: it never reads, deletes, or otherwise changes a document.
    jobsApi.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['dynamodb:UpdateItem'],
        resources: [documentsTable.tableArn],
        conditions: {
          'ForAllValues:StringEquals': {
            // `pruningAt` only in its condition (never marks a version being pruned).
            'dynamodb:Attributes': ['userId', 'documentId', 'appliedJobIds', 'pruningAt'],
          },
          StringEqualsIfExists: { 'dynamodb:ReturnValues': 'NONE' },
        },
      }),
    );
    // #125: changing what a job was sent with checks the version first: a projection of
    // VERSION_FACT_FIELDS only (never a résumé's text or files), enforced here.
    jobsApi.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['dynamodb:GetItem'],
        resources: [documentsTable.tableArn],
        conditions: {
          'ForAllValues:StringEquals': { 'dynamodb:Attributes': [...VERSION_FACT_FIELDS] },
          StringEqualsIfExists: { 'dynamodb:Select': 'SPECIFIC_ATTRIBUTES' },
        },
      }),
    );
    // #385: and the catalog's switches (a match is shown only while the catalog answers people).
    jobsApi.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['ssm:GetParameter'],
        resources: [crawlLimits.parameterArn, catalogSwitches.parameterArn],
      }),
    );

    const httpApi = new HttpApi(this, 'HttpApi', {
      apiName: id,
      createDefaultStage: false,
      // The site's own origin only (#33), answered by API Gateway before the authorizer.
      ...(props.siteOrigin
        ? {
            corsPreflight: {
              allowOrigins: [props.siteOrigin],
              allowMethods: [
                CorsHttpMethod.GET,
                CorsHttpMethod.POST,
                CorsHttpMethod.PUT,
                // #238: a grant's scopes change with PATCH (at the version the page saw).
                CorsHttpMethod.PATCH,
                CorsHttpMethod.DELETE,
              ],
              allowHeaders: ['authorization', 'content-type'],
              // Read by the app on a 429 (the crawl and AI routes send it); #164: each call's
              // requestId, which a report of a problem attaches.
              exposeHeaders: ['retry-after', 'apigw-requestid'],
              maxAge: Duration.hours(1),
            },
          }
        : {}),
      // Every route needs a valid token from this cell's pool (T05). API Gateway
      // rejects missing, invalid, or expired tokens before any Lambda runs.
      defaultAuthorizer: new HttpUserPoolAuthorizer('Cognito', auth.userPool, {
        userPoolClients: [
          auth.webClient,
          ...(auth.extension ? [auth.extension.client] : []),
          ...(auth.testsClient ? [auth.testsClient] : []),
          // #250 (decision 0029): the monitor's admin sign-in. The functions below hold its
          // tokens to the monitor account and its read routes (`callerFromEvent`).
          ...(auth.monitor ? [auth.monitor.client] : []),
        ],
      }),
    });
    // #250 (decision 0029): every function behind this API is told the monitor's client, so
    // `callerFromEvent` refuses that client's tokens for anyone but the monitor (an infra test
    // checks that none is left out).
    const behindApi = (id: string, fn: AppFunction['fn']) => {
      if (auth.monitor) {
        fn.addEnvironment(MONITOR_CLIENT_ID_ENV, auth.monitor.client.userPoolClientId);
      }
      return lambdaIntegration(id, fn);
    };
    // #54 (decision 0020): the extension's tokens reach only the routes it uses. Every other
    // route with a token asks for the scope a direct sign-in gives (the web app's and the tests'),
    // which managed login never gives the extension. An aspect, so routes added anywhere count.
    Aspects.of(httpApi).add({
      visit(node) {
        if (!(node instanceof CfnRoute) || node.authorizationType !== 'JWT') return;
        if (!EXTENSION_API_ROUTES.includes(node.routeKey)) node.authorizationScopes = [WEB_SCOPE];
      },
    });
    if (!props.owner) {
      alarm(
        'ApiServerErrorAlarm',
        httpApi.metricServerError({ period: Duration.minutes(5) }),
        'The API returned server errors (5xx). See docs/runbooks/alarms.md.',
      );
    }
    // #168: a personal stack may take prod's limits (`-c throttle=prod`) to be load-tested.
    const throttleStage = isProd || props.prodThrottle ? 'prod' : 'dev';
    const stageThrottle = STAGE_THROTTLE[throttleStage];
    const stage = new HttpStage(this, 'DefaultStage', {
      httpApi,
      stageName: '$default',
      autoDeploy: true,
      throttle: { rateLimit: stageThrottle.rate, burstLimit: stageThrottle.burst },
    });
    // #857 (0036): the in-app chat, where the stage has it on (none of it exists elsewhere). A stack
    // with no site of its own answers a web app on Vite's dev server.
    const chatOrigin = props.siteOrigin ?? (isProd ? undefined : LOCAL_WEB_ORIGIN);
    const chat =
      STAGES[props.stage].chat && chatOrigin
        ? new Chat(this, 'Chat', {
            namePrefix: id,
            removalPolicy,
            userPool: auth.userPool,
            clients: [auth.webClient, ...(auth.testsClient ? [auth.testsClient] : [])],
            ...(auth.monitor ? { monitorClient: auth.monitor.client } : {}),
            origin: chatOrigin,
            stage: props.stage,
            cell: props.cell,
            tables: {
              usage: usageTable,
              users: usersTable,
              preferences: preferencesTable,
              jobs: jobsTable,
              documents: documentsTable,
              crawls: crawlsTable,
              sources: sourcesTable,
              audit: auditTable,
            },
            aiKeys,
            voluntaryKeyArn: cellKeyArn,
            documentsBucket: documents.bucket,
            versionText: tailoring.versionText,
            structuredText: documents.bucket.arnForObjects(
              `${DERIVED_PREFIX}*/documents/*/structured-*`,
            ),
            limits: crawlLimits,
            catalogSwitches,
          })
        : undefined;
    let chatUrl = chat?.url;
    // #359: on a shared stack with a site, the API answers at api.<site>, a regional custom
    // domain (free, as its ACM certificate), mapped to the one stage. The execute-api address
    // still answers, but nothing hands it out. Personal and PR stacks keep the execute-api
    // address, from the same expressions as before (so their resource server isn't replaced).
    let apiEndpoint = httpApi.apiEndpoint;
    let apiUrl = stage.url;
    if (props.apiDomain) {
      const zone = HostedZone.fromHostedZoneAttributes(this, 'ApiZone', {
        zoneName: props.apiDomain.zoneName,
        hostedZoneId: StringParameter.valueForStringParameter(
          this,
          props.apiDomain.zoneIdParameter,
        ),
      });
      const certificate = new Certificate(this, 'ApiCertificate', {
        domainName: props.apiDomain.name,
        validation: CertificateValidation.fromDns(zone),
      });
      const domain = new DomainName(this, 'ApiDomain', {
        domainName: props.apiDomain.name,
        certificate,
      });
      new ApiMapping(this, 'ApiDomainMapping', { api: httpApi, domainName: domain, stage });
      const target = RecordTarget.fromAlias(
        new ApiGatewayv2DomainProperties(domain.regionalDomainName, domain.regionalHostedZoneId),
      );
      // IPv4 only: a regional API Gateway domain serves no IPv6 unless made dual-stack, so an
      // AAAA record would point at nothing.
      new ARecord(this, 'ApiRecord', { zone, recordName: props.apiDomain.name, target });
      // #789: claims our entry in the Glama MCP directory; removing it loses the claim.
      if (props.apiDomain.glamaClaim) {
        new TxtRecord(this, 'GlamaClaimRecord', {
          zone,
          recordName: `_glama-claim.${props.apiDomain.name}`,
          values: [props.apiDomain.glamaClaim],
        });
      }
      apiEndpoint = `https://${props.apiDomain.name}`;
      // With a trailing slash (paths are joined onto it).
      apiUrl = `${apiEndpoint}/`;
      // #857: the chat's API under the same address. The longest matching path wins, so everything
      // under /chat goes there and all else to the HTTP API.
      if (chat) {
        new CfnApiMapping(this, 'ChatDomainMapping', {
          apiId: chat.api.restApiId,
          domainName: domain.name,
          stage: chat.api.deploymentStage.stageName,
          apiMappingKey: CHAT_BASE_PATH,
        });
        chatUrl = `${apiEndpoint}${CHAT_MESSAGES_PATH}`;
      }
    }
    // #122: the MCP server's URL: its resource server's identifier, what its metadata advertises,
    // and what the web app's Connect page shows, from one value so they never differ (Cognito
    // matches `resource` exactly). #359: under api.<site> where the stack has one, so a directory
    // listing names an address that outlives the API.
    const mcpUrl = `${apiUrl}${MCP_PATH.slice(1)}`;

    // What the web app needs from this cell, read by the web stack at deploy time (#14, #33):
    // its /config.json (sign-in IDs and the API's address) and the origins its CSP lets it call
    // (this API, and the documents bucket for résumé uploads). Through SSM, not stack exports, so
    // the pool, client, API and bucket stay free to be replaced. Shared stacks only: personal and
    // PR stacks have no site.
    if (!props.owner) {
      this.webConfig = {
        config: webSignInParameter(props.stage, props.cell),
        connectSrc: webConnectParameter(props.stage, props.cell),
      };
      new StringParameter(this, 'WebSignIn', {
        parameterName: this.webConfig.config,
        description: 'The web app’s config (read by the web stack).',
        stringValue: this.toJsonString({
          userPoolId: auth.userPool.userPoolId,
          userPoolClientId: auth.webClient.userPoolClientId,
          // No trailing slash: the app adds paths that start with one.
          apiUrl: apiEndpoint,
          // #111: managed login's host, where the web app signs in (auth.<site>): a bare host
          // name, as Amplify's oauth.domain takes. Only where the web client may sign in there:
          // without it the app says sign-in isn't available, never sends anyone to a dead end.
          ...(auth.signInUrl && auth.webCallbackUrls.length > 0
            ? { authDomain: Fn.select(2, Fn.split('/', auth.signInUrl)) }
            : {}),
          // #54 PR D: the extensions the web app may hand a job to (Auto apply): the ones this
          // cell trusts, and only where it has the extension's sign-in.
          ...(auth.extension ? { extensionIds: [...trustedExtensionIds] } : {}),
          // #857: where the web app sends a chat message; absent where the chat is off.
          ...(chatUrl ? { chat: { url: chatUrl } } : {}),
          // #1021: whether an application has a note; absent where that is off.
          ...(STAGES[props.stage].applicationNotes ? { applicationNotes: true } : {}),
          // #1037: whether a job can be put aside; absent where that is off.
          ...(STAGES[props.stage].putAside ? { putAside: true } : {}),
          // #122: the Connect page's two values for an assistant: the MCP server and its public
          // OAuth client (PKCE, no secret), where the cell has one.
          ...(auth.mcpClient
            ? {
                mcp: {
                  url: mcpUrl,
                  clientId: auth.mcpClient.userPoolClientId,
                  // #243: Claude Code's own (its command names it).
                  ...(auth.claudeCodeClient
                    ? { claudeCodeClientId: auth.claudeCodeClient.userPoolClientId }
                    : {}),
                  // #246: the one any other MCP app takes.
                  ...(auth.genericMcpClient
                    ? { genericClientId: auth.genericMcpClient.userPoolClientId }
                    : {}),
                  // #582: the client documents this pool admits. Their apps sign in with the
                  // address alone, so the Connect page asks them for no client ID; the
                  // after-deploy check asks managed login for exactly these, whichever build
                  // it runs from.
                  ...(auth.clientDocuments.length > 0
                    ? { clientDocuments: auth.clientDocuments.map(({ url }) => url) }
                    : {}),
                },
              }
            : {}),
        }),
      });
      new StringParameter(this, 'WebConnectSrc', {
        parameterName: this.webConfig.connectSrc,
        description:
          'The origins the web app calls in this cell, for its CSP (read by the web stack).',
        // #111: managed login's token and revoke endpoints too (the web app calls them).
        stringValue: [
          apiEndpoint,
          documentsOrigin,
          ...(auth.signInUrl ? [auth.signInUrl] : []),
        ].join(' '),
      });
    }
    if (ping) {
      const integration = behindApi('PingIntegration', ping.api.fn);
      httpApi.addRoutes({ path: '/ping-jobs', methods: [HttpMethod.POST], integration });
      httpApi.addRoutes({ path: '/ping-jobs/{id}', methods: [HttpMethod.GET], integration });
    }
    if (catalogVisits.testRoute) {
      httpApi.addRoutes({
        path: TEST_CATALOG_PLAN_PATH,
        methods: [HttpMethod.POST],
        integration: behindApi('TestCatalogPlanIntegration', catalogVisits.testRoute.fn),
      });
    }
    if (testReset) {
      httpApi.addRoutes({
        path: TEST_RESET_PATH,
        methods: [HttpMethod.POST],
        integration: behindApi('TestResetIntegration', testReset.fn),
      });
    }
    httpApi.addRoutes({
      path: '/me',
      methods: [HttpMethod.GET, HttpMethod.DELETE],
      integration: behindApi('MeIntegration', me.fn),
    });
    httpApi.addRoutes({
      path: '/me/reports',
      methods: [HttpMethod.POST],
      integration: behindApi('ReportsIntegration', reports.fn),
    });
    const profileIntegration = behindApi('ProfileIntegration', profile.fn);
    const profileRoutes: [string, HttpMethod[]][] = [
      ['/me/profile', [HttpMethod.GET, HttpMethod.PUT]],
      ['/me/profile/skills', [HttpMethod.POST]],
      ['/me/profile/fill-ins', [HttpMethod.POST]],
      ['/me/applicant', [HttpMethod.GET, HttpMethod.PUT]],
      ['/me/voluntary', [HttpMethod.GET, HttpMethod.PUT]],
      ['/me/questions', [HttpMethod.GET, HttpMethod.PUT]],
      ['/me/questions/answers', [HttpMethod.POST]],
      ['/me/skill-answers', [HttpMethod.GET, HttpMethod.PUT]],
      ['/me/own-words', [HttpMethod.GET, HttpMethod.PUT]],
      ['/me/preferences/search', [HttpMethod.GET, HttpMethod.PUT]],
      ['/me/roles', [HttpMethod.GET, HttpMethod.POST]],
      ['/me/roles/{roleId}', [HttpMethod.PUT, HttpMethod.DELETE]],
    ];
    for (const [path, methods] of profileRoutes) {
      httpApi.addRoutes({ path, methods, integration: profileIntegration });
    }
    const documentsIntegration = behindApi('DocumentsIntegration', documentsApi.fn);
    httpApi.addRoutes({
      path: '/me/documents',
      methods: [HttpMethod.GET, HttpMethod.POST],
      integration: documentsIntegration,
    });
    httpApi.addRoutes({
      path: '/me/documents/{documentId}',
      methods: [HttpMethod.GET, HttpMethod.PUT, HttpMethod.DELETE],
      integration: documentsIntegration,
    });
    // #124: the base résumé's structured copy, to edit it.
    httpApi.addRoutes({
      path: '/me/documents/{documentId}/structured',
      methods: [HttpMethod.GET, HttpMethod.PUT],
      integration: documentsIntegration,
    });
    // #159: the résumé's education only, for the extension's education rows (decision 0020).
    httpApi.addRoutes({
      path: '/me/documents/{documentId}/education',
      methods: [HttpMethod.GET],
      integration: documentsIntegration,
    });
    // #479: what the newest résumé says, for the set-up's last screen (read only).
    httpApi.addRoutes({
      path: '/me/profile/suggestions',
      methods: [HttpMethod.GET],
      integration: documentsIntegration,
    });

    // #324: the private beta's invites (admins only, checked by the function).
    httpApi.addRoutes({
      path: ADMIN_INVITES_PATH,
      methods: [HttpMethod.GET, HttpMethod.POST, HttpMethod.DELETE],
      integration: behindApi('AdminInvitesIntegration', adminInvitesApi.fn),
    });

    const crawlsIntegration = behindApi('CrawlsIntegration', crawlsApi.fn);
    httpApi.addRoutes({
      path: '/me/crawls',
      methods: [HttpMethod.GET, HttpMethod.POST],
      integration: crawlsIntegration,
    });
    httpApi.addRoutes({
      path: '/me/crawls/{crawlId}',
      methods: [HttpMethod.GET],
      integration: crawlsIntegration,
    });
    httpApi.addRoutes({
      path: '/me/crawl-settings',
      methods: [HttpMethod.GET, HttpMethod.PUT],
      integration: crawlsIntegration,
    });
    // #385: a job the person brings is a search of one job (a crawl of kind `paste`).
    httpApi.addRoutes({
      path: '/me/jobs',
      methods: [HttpMethod.POST],
      integration: crawlsIntegration,
    });

    const aiIntegration = behindApi('AiIntegration', aiKeys.api.fn);
    const aiRoutes: [string, HttpMethod[]][] = [
      ['/me/ai-keys', [HttpMethod.GET]],
      ['/me/ai-keys/{provider}', [HttpMethod.PUT, HttpMethod.DELETE]],
      ['/me/ai-keys/{provider}/check', [HttpMethod.POST]],
      ['/me/ai-settings', [HttpMethod.GET, HttpMethod.PUT]],
      ['/me/ai-usage', [HttpMethod.GET]],
    ];
    for (const [path, methods] of aiRoutes) {
      httpApi.addRoutes({ path, methods, integration: aiIntegration });
    }

    const grantsIntegration = behindApi('GrantsIntegration', grantsApi.fn);
    httpApi.addRoutes({
      path: '/me/grants',
      methods: [HttpMethod.GET, HttpMethod.POST],
      integration: grantsIntegration,
    });
    httpApi.addRoutes({
      path: '/me/grants/{platform}',
      methods: [HttpMethod.PATCH, HttpMethod.DELETE],
      integration: grantsIntegration,
    });
    httpApi.addRoutes({
      path: '/me/grants/{platform}/auto-apply',
      methods: [HttpMethod.PUT],
      integration: grantsIntegration,
    });
    // #249: the person's rules for automatic applications.
    httpApi.addRoutes({
      path: '/me/grants/{platform}/auto-apply/rules',
      methods: [HttpMethod.PUT],
      integration: grantsIntegration,
    });

    httpApi.addRoutes({
      path: '/me/audit',
      methods: [HttpMethod.GET],
      integration: behindApi('AuditIntegration', auditApi.fn),
    });

    // #548: the empty Matches tab's first jobs. A function of its own, which only reads: the
    // person's roles, settings, profile and right-to-work answers, the catalog's switches and
    // its published files. Listing that prefix alone tells a file that is not there yet from a
    // refusal (`CatalogSnapshotStore`).
    const firstJobsApi = new AppFunction(this, 'FirstJobsApi', {
      entry: 'apps/api/src/first-jobs.ts',
      timeout: Duration.seconds(15),
      // As the MCP server's (#608): a country's published jobs are in memory while filtered.
      memorySize: 1024,
      removalPolicy,
      environment: {
        USERS_TABLE_NAME: usersTable.tableName,
        PREFERENCES_TABLE_NAME: preferencesTable.tableName,
        DOCUMENTS_BUCKET_NAME: documents.bucket.bucketName,
        CATALOG_SWITCHES_PARAMETER: catalogSwitches.parameterName,
        USAGE_TABLE_NAME: usageTable.tableName,
        CRAWL_LIMITS_PARAMETER: crawlLimits.parameterName,
      },
    });
    // #875: counting a typed search is its only write.
    usageTable.grant(firstJobsApi.fn, 'dynamodb:UpdateItem');
    usersTable.grant(firstJobsApi.fn, 'dynamodb:GetItem');
    preferencesTable.grant(firstJobsApi.fn, 'dynamodb:GetItem', 'dynamodb:Query');
    for (const statement of [
      {
        actions: ['ssm:GetParameter'],
        resources: [crawlLimits.parameterArn, catalogSwitches.parameterArn],
      },
      {
        actions: ['s3:GetObject'],
        resources: [documents.bucket.arnForObjects('catalog/snapshots/v1/*')],
      },
      {
        actions: ['s3:ListBucket'],
        resources: [documents.bucket.bucketArn],
        conditions: { StringLike: { 's3:prefix': ['catalog/snapshots/v1/*'] } },
      },
    ]) {
      firstJobsApi.fn.addToRolePolicy(new PolicyStatement(statement));
    }
    const firstJobsIntegration = behindApi('FirstJobsIntegration', firstJobsApi.fn);
    // #875: and the open jobs with the words typed on Find jobs, from the jobs already in memory.
    for (const path of ['/me/first-jobs', '/me/open-jobs']) {
      httpApi.addRoutes({ path, methods: [HttpMethod.GET], integration: firstJobsIntegration });
    }

    const jobsIntegration = behindApi('JobsIntegration', jobsApi.fn);
    httpApi.addRoutes({
      path: '/me/companies',
      methods: [HttpMethod.GET],
      integration: jobsIntegration,
    });
    httpApi.addRoutes({
      path: '/me/jobs',
      methods: [HttpMethod.GET],
      integration: jobsIntegration,
    });
    httpApi.addRoutes({
      path: '/me/jobs/{jobId}',
      methods: [HttpMethod.GET],
      integration: jobsIntegration,
    });
    // #52: the Matches and Applications tabs, and a job's stage.
    httpApi.addRoutes({
      path: '/me/matches',
      methods: [HttpMethod.GET],
      integration: jobsIntegration,
    });
    // #634: large US employers' own career sites to link to, a few at a time (web only).
    httpApi.addRoutes({
      path: '/me/employer-links',
      methods: [HttpMethod.GET],
      integration: jobsIntegration,
    });
    httpApi.addRoutes({
      path: '/me/applications',
      methods: [HttpMethod.GET],
      integration: jobsIntegration,
    });
    httpApi.addRoutes({
      path: '/me/jobs/{jobId}/stage',
      methods: [HttpMethod.PUT],
      integration: jobsIntegration,
    });
    // #125: what an applied job was sent with (web only: not an extension route).
    httpApi.addRoutes({
      path: '/me/jobs/{jobId}/sent',
      methods: [HttpMethod.PUT],
      integration: jobsIntegration,
    });
    // #555: when to follow up on an applied job, and its contact (web only).
    httpApi.addRoutes({
      path: '/me/jobs/{jobId}/follow-up',
      methods: [HttpMethod.PUT],
      integration: jobsIntegration,
    });
    // #385: a wrong catalog match removed from a brought job (web only).
    httpApi.addRoutes({
      path: '/me/jobs/{jobId}/catalog-ref',
      methods: [HttpMethod.DELETE],
      integration: jobsIntegration,
    });

    const tailoringIntegration = behindApi('TailoringIntegration', tailoring.api.fn);
    httpApi.addRoutes({
      path: '/me/tailorings',
      methods: [HttpMethod.GET, HttpMethod.POST],
      integration: tailoringIntegration,
    });
    httpApi.addRoutes({
      path: '/me/tailorings/{documentId}',
      methods: [HttpMethod.GET],
      integration: tailoringIntegration,
    });
    // #124: a ready version edited by the user (a new version, rendered by the worker).
    httpApi.addRoutes({
      path: '/me/tailorings/{documentId}/edits',
      methods: [HttpMethod.POST],
      integration: tailoringIntegration,
    });
    // #249: the person approves a tailored résumé for automatic applications.
    httpApi.addRoutes({
      path: '/me/tailorings/{documentId}/approval',
      methods: [HttpMethod.PUT],
      integration: tailoringIntegration,
    });
    // #51 PR D: cover letters, in the tailoring function.
    httpApi.addRoutes({
      path: '/me/cover-letters',
      methods: [HttpMethod.GET, HttpMethod.POST],
      integration: tailoringIntegration,
    });
    httpApi.addRoutes({
      path: '/me/cover-letters/{documentId}',
      methods: [HttpMethod.GET],
      integration: tailoringIntegration,
    });
    // #287: the person uses an assistant's draft (web only: not an extension route).
    httpApi.addRoutes({
      path: '/me/drafts/{documentId}/use',
      methods: [HttpMethod.POST],
      integration: tailoringIntegration,
    });
    // #160: AI-drafted answers to a form's open questions (the extension asks, on a click).
    httpApi.addRoutes({
      path: '/me/answer-drafts',
      methods: [HttpMethod.POST],
      integration: tailoringIntegration,
    });
    httpApi.addRoutes({
      path: '/me/answer-drafts/{documentId}',
      methods: [HttpMethod.GET],
      integration: tailoringIntegration,
    });

    // The dev test site's host, whose list pages are lists (#50): the searches API's and the MCP
    // server's (find_jobs), so a link starts the same search from either.
    let testListHost: string | undefined;
    if (props.stage === 'dev') {
      // T06b, dev stacks only: fixed public pages for the crawl integration tests, holding
      // and reading no data. Its own API, apart from the product API, so that (1) its
      // deliberate errors (a "site that is down" answers 503) never reach the API 5xx
      // alarm, and (2) every product API route needs a token in every stage. Infra tests
      // keep it out of prod and out of alarms.
      const testSite = new AppFunction(this, 'TestSite', {
        entry: 'apps/api/src/test-site.ts',
        timeout: Duration.seconds(5),
        removalPolicy,
        // #373: it reads the fake catalog board's lists (`test-fixtures/`), and nothing else.
        environment: { STAGE: props.stage },
      });
      if (catalogVisits.visitCheck) {
        testSite.fn.addToRolePolicy(
          new PolicyStatement({
            actions: ['s3:GetObject'],
            resources: [documents.bucket.arnForObjects(`${TEST_FIXTURES_PREFIX}*`)],
          }),
        );
        // So that a missing list reads as NoSuchKey (a 404), not AccessDenied.
        testSite.fn.addToRolePolicy(
          new PolicyStatement({
            actions: ['s3:ListBucket'],
            resources: [documents.bucket.bucketArn],
            conditions: { StringLike: { 's3:prefix': [`${TEST_FIXTURES_PREFIX}*`] } },
          }),
        );
        testSite.fn.addEnvironment('DOCUMENTS_BUCKET_NAME', documents.bucket.bucketName);
      }
      const testSiteApi = new HttpApi(this, 'TestSiteApi', {
        apiName: `${id}-test-site`,
        createDefaultStage: false,
      });
      const testSiteStage = new HttpStage(this, 'TestSiteStage', {
        httpApi: testSiteApi,
        stageName: '$default',
        autoDeploy: true,
        throttle: { rateLimit: 5, burstLimit: 10 },
      });
      testSiteApi.addRoutes({
        path: '/test-site/{page}',
        methods: [HttpMethod.GET],
        integration: lambdaIntegration('TestSiteIntegration', testSite.fn),
      });
      // #373: the fake catalog board's list, on a route of its own: its throttle is apart from the
      // crawl tests' pages, whose bursts would otherwise answer a visit 429 and hold its lane.
      if (catalogVisits.visitCheck)
        testSiteApi.addRoutes({
          path: '/test-site/catalog/{slug}',
          methods: [HttpMethod.GET],
          integration: lambdaIntegration('TestSiteCatalogIntegration', testSite.fn),
        });
      new CfnOutput(this, 'TestSiteUrl', { value: testSiteStage.url });
      // #373: the visit worker reads the fake board (test boards only) on this site, and the test
      // route puts test boards in its lane.
      // Personal and PR stacks only: the shared stack's worker never reads a test board.
      if (catalogVisits.visitCheck) {
        catalogVisits.worker.fn.addEnvironment('TEST_SITE_URL', testSiteStage.url);
        catalogVisits.testRoute?.fn.addEnvironment('TEST_SITE_URL', testSiteStage.url);
      }
      // #50: this test site's list pages are lists (integration tests); no other host is.
      testListHost = `${testSiteApi.apiId}.execute-api.${this.region}.${this.urlSuffix}`;
      crawlsApi.fn.addEnvironment('TEST_LIST_HOST', testListHost);
    }

    // #209: routes open without a token at API Gateway, each with its own limit (below).
    const open = new HttpNoneAuthorizer();
    const openRoutes: HttpRoute[] = [
      // #546: the daily picks email's unsubscribe link (its signed token is the proof): GET asks,
      // POST (the page's button, or a mail app's one-click, RFC 8058) turns the email off.
      ...httpApi.addRoutes({
        path: PICKS_EMAIL_UNSUBSCRIBE_PATH,
        methods: [HttpMethod.GET, HttpMethod.POST],
        integration: profileIntegration,
        authorizer: open,
      }),
    ];
    dailyPicks.emailLinksTo(apiEndpoint);

    // #122 (decision 0023): the MCP server, where people sign in through managed login. Open at
    // API Gateway (its 401 must say where to sign in, RFC 9728); the Lambda checks every token on
    // /mcp itself: from this pool, issued to the MCP client (and on dev, the tests' client), never
    // the web app's or the extension's. Its tools call the app's own code in-process: reads, and
    // the write tools' own transactions (a stage change, a search with no AI, #240), whose
    // writes alone are granted below. Nothing of the AI-keys table and no KMS (self-identification
    // answers and keys are never read).
    if (auth.mcpClient) {
      const mcpResource = mcpUrl;
      const mcpApi = new AppFunction(this, 'McpApi', {
        entry: 'apps/api/src/mcp.ts',
        timeout: Duration.seconds(15),
        // #608: search_jobs holds a country's published jobs in memory while it filters them.
        memorySize: 1024,
        removalPolicy,
        environment: {
          MCP_CLIENT_IDS: [
            ...[
              auth.mcpClient,
              ...(auth.claudeCodeClient ? [auth.claudeCodeClient] : []),
              ...(auth.genericMcpClient ? [auth.genericMcpClient] : []),
              ...(auth.testsClient ? [auth.testsClient] : []),
            ].map((client) => client.userPoolClientId),
            // #582: Claude's own client documents (their addresses are their tokens' client).
            ...auth.clientDocuments.map(({ url }) => url),
          ].join(','),
          MCP_RESOURCE: mcpResource,
          // #122: the person's searches (get_overview) and starting one (find_jobs), as the
          // searches API does (never with AI, #240: no right to the AI-keys table).
          CRAWLS_TABLE_NAME: crawlsTable.tableName,
          SOURCES_TABLE_NAME: sourcesTable.tableName,
          // The AI-keys table's name, and on dev the `stub` provider (as the searches API).
          ...aiKeys.env,
          ...(testListHost ? { TEST_LIST_HOST: testListHost } : {}),
          // Links to the app's pages in tool answers (none where the stack has no site).
          ...(props.siteOrigin ? { SITE_URL: props.siteOrigin } : {}),
          USER_POOL_ID: auth.userPool.userPoolId,
          CELL: props.cell,
          VOLUNTARY_KMS_KEY_ARN: cellKeyArn,
          USERS_TABLE_NAME: usersTable.tableName,
          PREFERENCES_TABLE_NAME: preferencesTable.tableName,
          AUDIT_TABLE_NAME: auditTable.tableName,
          USAGE_TABLE_NAME: usageTable.tableName,
          JOBS_TABLE_NAME: jobsTable.tableName,
          DOCUMENTS_TABLE_NAME: documentsTable.tableName,
          DOCUMENTS_BUCKET_NAME: documents.bucket.bucketName,
          CRAWL_LIMITS_PARAMETER: crawlLimits.parameterName,
          // #374: find_jobs checks the shared catalog first, as the searches API does, but only
          // reads it (no visit request).
          CATALOG_BOARDS_TABLE_NAME: catalogBoardsTable.tableName,
          CATALOG_JOBS_TABLE_NAME: catalogJobsTable.tableName,
          CATALOG_SWITCHES_PARAMETER: catalogSwitches.parameterName,
          CATALOG_READ_ONLY: 'true',
          AGENT_GRANTS_TABLE_NAME: agentGrantsTable.tableName,
          // #237: which agent platform each client is (one grant per person per platform):
          // the MCP client is Claude's (0023); on dev, the tests' client acts as a test agent.
          // Every stack enforces (below, #242).
          AGENT_CLIENTS: agentClientsEnv,
          // #238, #242 (0027, 0023 amended): agents need a grant (the person's yes on the
          // consent page) for every tool, on every stack. Someone connected before is refused
          // once (consent_required, with the link) and carries on after saying yes.
          AGENT_GRANTS: 'enforce',
          // #157: the practice interview's tool, where the stage has it on.
          ...(STAGES[props.stage].interviewPacket ? { INTERVIEW_PACKET: 'on' } : {}),
        },
      });
      // #236 (0027): grants are read and checked (the write guard, a ConditionCheck in each
      // write's transaction), and written only in `lastUsedOn` with the keys: an attribute policy
      // counts a condition's attributes too, so `touch` names nothing else. Never a put or delete.
      agentGrantsTable.grant(
        mcpApi.fn,
        'dynamodb:GetItem',
        'dynamodb:Query',
        'dynamodb:ConditionCheckItem',
      );
      mcpApi.fn.addToRolePolicy(
        new PolicyStatement({
          actions: ['dynamodb:UpdateItem'],
          resources: [agentGrantsTable.tableArn],
          conditions: {
            'ForAllValues:StringEquals': {
              'dynamodb:Attributes': ['userId', 'sk', 'lastUsedOn'],
            },
            StringEqualsIfExists: { 'dynamodb:ReturnValues': 'NONE' },
          },
        }),
      );
      usersTable.grant(mcpApi.fn, 'dynamodb:GetItem');
      // #498: Query too, for the person's target roles (their bridge links' keywords). #615: and
      // DeleteItem, for a role removed (save_target_roles). IAM can't pin the sort key (0024): the
      // delete's own condition (`type` is `role`, PreferencesRepository.deleteRole) keeps it to roles.
      preferencesTable.grant(
        mcpApi.fn,
        'dynamodb:GetItem',
        'dynamodb:Query',
        'dynamodb:DeleteItem',
      );
      // One grant for all it does with `usage` (each write is explained below): a statement each
      // would take the role past an inline policy's size, and CDK would add a managed policy.
      usageTable.grant(
        mcpApi.fn,
        'dynamodb:Query',
        'dynamodb:GetItem',
        'dynamodb:PutItem',
        'dynamodb:UpdateItem',
      );
      jobsTable.grant(mcpApi.fn, 'dynamodb:Query', 'dynamodb:GetItem', 'dynamodb:BatchGetItem');
      documentsTable.grant(mcpApi.fn, 'dynamodb:Query', 'dynamodb:GetItem');
      crawlsTable.grant(mcpApi.fn, 'dynamodb:Query');
      // #122 write tools: changing a job's stage (set_application_stage) is the jobs API's own
      // transaction (jobs.changeStage): the job (UpdateItem), its audit entry (PutItem), the
      // company's APPLIED# usage item (PutItem), and the versions it was applied with marked
      // (only `appliedJobIds`, returning nothing), with the same limits as the jobs function.
      // record_application (#273) is the same transaction (with `appliedPacket` on the job) after a
      // usage GetItem of the packet: no new right.
      jobsTable.grant(mcpApi.fn, 'dynamodb:UpdateItem');
      auditTable.grant(mcpApi.fn, 'dynamodb:PutItem');
      // save_skills and save_answers (#273): an update of a profile's `skills`, conditioned on
      // `type` being `profile` (ProfileRepository.setSkills), or of the questions' `entries`,
      // conditioned on `type` being `questions` or on there being no item yet (addAgentAnswers:
      // the first save sets `type`, `createdAt` and `schemaVersion`). save_skill_answers (#614):
      // the same update of the skill answers' `entries` (`type` `skill_answers`). Never a put or a delete: no
      // write from here can replace or erase an item (self-ID, the applicant answers, a
      // deletion's marker), and no other attribute can be set. IAM can't pin the sort key (0024).
      // Never `status`: a DELETION item starts a deletion only with `status` `queued`.
      mcpApi.fn.addToRolePolicy(
        new PolicyStatement({
          actions: ['dynamodb:UpdateItem'],
          resources: [usersTable.tableArn],
          conditions: {
            'ForAllValues:StringEquals': {
              'dynamodb:Attributes': [
                'userId',
                'sk',
                'type',
                'skills',
                'entries',
                'version',
                'createdAt',
                'updatedAt',
                'schemaVersion',
              ],
            },
            StringEqualsIfExists: { 'dynamodb:ReturnValues': 'NONE' },
          },
        }),
      );
      mcpApi.fn.addToRolePolicy(
        new PolicyStatement({
          actions: ['dynamodb:UpdateItem'],
          resources: [documentsTable.tableArn],
          conditions: {
            'ForAllValues:StringEquals': {
              'dynamodb:Attributes': ['userId', 'documentId', 'appliedJobIds', 'pruningAt'],
            },
            StringEqualsIfExists: { 'dynamodb:ReturnValues': 'NONE' },
          },
        }),
      );
      // #615 save_search_settings and save_target_roles: the profile API's own transactions on
      // `preferences`: a put of the search settings or a role, only with their attributes (never
      // `AI_SETTINGS`' or `CRAWL_SETTINGS`'), a role's delete (above), the roles' count (usage
      // UpdateItem, above), the audit entry (PutItem, above) and the grant's guard.
      mcpApi.fn.addToRolePolicy(
        new PolicyStatement({
          actions: ['dynamodb:PutItem'],
          resources: [preferencesTable.tableArn],
          conditions: {
            'ForAllValues:StringEquals': { 'dynamodb:Attributes': [...PREFERENCE_ATTRIBUTES] },
            StringEqualsIfExists: { 'dynamodb:ReturnValues': 'NONE' },
          },
        }),
      );
      // find_jobs: starting a search is the searches API's own transaction (crawls.startCrawl):
      // the crawl (PutItem; GetItem and UpdateItem to find and end a stale one), the page it
      // claims (sources GetItem, UpdateItem), the day's and free runs' counts (usage UpdateItem),
      // its audit entry (PutItem, above).
      crawlsTable.grant(mcpApi.fn, 'dynamodb:PutItem', 'dynamodb:GetItem', 'dynamodb:UpdateItem');
      // #240: no tool starts AI work (start_tailoring is gone: tailoring with AI is the person's,
      // in the app). #273 save_drafts: an assistant's own résumé draft, checked by the API's code
      // first, is the edit path's transaction (TailoringRepository.request): the queued version
      // (documents PutItem with `tailoring.agent`, which the worker scores and renders with no
      // model call), the company's lock and the grant's day count (usage UpdateItem, above), its
      // audit entry (PutItem, above) and the grant's guard. Only with a draft's attributes
      // (TAILORING_DRAFT_ATTRIBUTES): a queued version's own, but never `aiSource` or
      // `platformRun`, so whatever this server's code does, nothing it puts names a model or a
      // free run (the worker starts no model run for a version without `aiSource`), and no item
      // carries an upload's text or default flag. (A policy can't stop a put from replacing an
      // item: the transaction's attribute_not_exists condition does.)
      mcpApi.fn.addToRolePolicy(
        new PolicyStatement({
          actions: ['dynamodb:PutItem'],
          resources: [documentsTable.tableArn],
          conditions: {
            'ForAllValues:StringEquals': {
              'dynamodb:Attributes': [...TAILORING_DRAFT_ATTRIBUTES],
            },
            StringEqualsIfExists: { 'dynamodb:ReturnValues': 'NONE' },
          },
        }),
      );
      sourcesTable.grant(mcpApi.fn, 'dynamodb:GetItem', 'dynamodb:UpdateItem');
      // #240 (0027): no right to the AI-keys table at all, nor KMS: an agent never uses the
      // person's own key (or the platform's model), so this server never asks whether one works.
      mcpApi.fn.addToRolePolicy(
        new PolicyStatement({
          actions: ['ssm:GetParameter'],
          resources: [crawlLimits.parameterArn, catalogSwitches.parameterArn],
        }),
      );
      // #374: find_jobs reads the catalog (never writes it).
      catalogBoardsTable.grant(mcpApi.fn, 'dynamodb:GetItem');
      catalogJobsTable.grant(mcpApi.fn, 'dynamodb:GetItem');
      // get_tailoring: a ready version's résumé (to show) and its two downloads (presigned GET),
      // as the tailoring API reads them: a version's own files only, never an upload.
      // application_packet (#273): also a cover letter's two downloads (the packet links the
      // files; it never reads them). get_cover_letter (#273): a letter's JSON too (its text, as
      // GET /me/cover-letters/{documentId} reads it) and its downloads.
      // get_tailoring_packet (#273): the default résumé's structured copy, as the documents API
      // reads it (structuredKey, or the person's edit of it): read only, never written. #157:
      // get_interview_packet reads the same copy.
      mcpApi.fn.addToRolePolicy(
        new PolicyStatement({
          actions: ['s3:GetObject'],
          resources: [
            ...tailoring.versionFiles,
            ...tailoring.letterFiles,
            documents.bucket.arnForObjects(`${DERIVED_PREFIX}*/documents/*/structured-*`),
          ],
        }),
      );
      // #608: search_jobs reads the catalog's published files, and nothing else of the catalog in
      // S3. Listing that prefix alone tells a file that is not there yet from a real refusal
      // (`CatalogSnapshotStore`).
      mcpApi.fn.addToRolePolicy(
        new PolicyStatement({
          actions: ['s3:GetObject'],
          resources: [documents.bucket.arnForObjects('catalog/snapshots/v1/*')],
        }),
      );
      mcpApi.fn.addToRolePolicy(
        new PolicyStatement({
          actions: ['s3:ListBucket'],
          resources: [documents.bucket.bucketArn],
          conditions: { StringLike: { 's3:prefix': ['catalog/snapshots/v1/*'] } },
        }),
      );
      // A profile not saved yet shows the sign-in email (as GET /me/profile does).
      auth.userPool.grant(mcpApi.fn, 'cognito-idp:AdminGetUser');
      // #242: how agents fare, from the server's audit line per tool call (its `outcome`): a
      // saved Logs Insights query, per hour and outcome (consent_required, rate_limited,
      // limit_reached, grant_check_unavailable, ...). No custom metric or alarm (0005): an
      // outage of the grant check is a 503, which the API's 5xx alarm already counts.
      new QueryDefinition(this, 'AgentOutcomesQuery', {
        queryDefinitionName: `${id}/agents-by-outcome`,
        logGroups: [mcpApi.fn.logGroup],
        queryString: new QueryString({
          filterStatements: ['message = "MCP tool call"'],
          statsStatements: ['count(*) as calls by bin(1h) as hour, outcome'],
          sort: 'hour desc',
        }),
      });
      const mcpIntegration = behindApi('McpIntegration', mcpApi.fn);
      openRoutes.push(
        ...httpApi.addRoutes({
          path: MCP_PATH,
          methods: [HttpMethod.POST, HttpMethod.GET, HttpMethod.DELETE],
          integration: mcpIntegration,
          authorizer: open,
        }),
        // Its protected-resource metadata, for /mcp (RFC 9728).
        ...httpApi.addRoutes({
          path: MCP_RESOURCE_METADATA_PATH + MCP_PATH,
          methods: [HttpMethod.GET],
          integration: mcpIntegration,
          authorizer: open,
        }),
      );
      // #122: Claude sends the MCP server's URL as `resource` (RFC 8707), and managed login
      // refuses the code (invalid_grant) unless that URL is one of the pool's resource servers.
      // Registered, the access token is bound to it (`aud`, checked by the server), refreshes
      // included. The scope is the server's own and is never given to a client (tested by hand:
      // Cognito binds the token with openid and email alone).
      const mcpServer = auth.userPool.addResourceServer('McpResourceServer', {
        identifier: mcpResource,
        userPoolResourceServerName: 'JobDeputy MCP server',
        scopes: [
          new ResourceServerScope({ scopeName: 'mcp', scopeDescription: 'JobDeputy tools' }),
        ],
      });
      // #31: one change to the pool's sign-in at a time: the resource server, then Google (which
      // comes before the clients, the domains and their look).
      auth.google?.node.addDependency(mcpServer);
      // The client ID people paste into Claude by hand until JobDeputy is listed (#122).
      new CfnOutput(this, 'McpClientId', { value: auth.mcpClient.userPoolClientId });
      if (auth.claudeCodeClient) {
        new CfnOutput(this, 'ClaudeCodeClientId', {
          value: auth.claudeCodeClient.userPoolClientId,
        });
      }
      if (auth.genericMcpClient) {
        new CfnOutput(this, 'GenericMcpClientId', {
          value: auth.genericMcpClient.userPoolClientId,
        });
      }
      // #582: the client documents this pool admits (the integration tests ask managed login for
      // each); no output where it admits none (a PR stack).
      if (auth.clientDocuments.length > 0) {
        new CfnOutput(this, 'ClientDocuments', {
          value: auth.clientDocuments.map(({ url }) => url).join(','),
        });
      }
    }

    // #209: these routes take requests without a token, so each has its own limit
    // (openRouteThrottle). The stage names each route by its key, so it is made after them;
    // the keys come from the routes themselves, so the two never differ. Merged into any
    // route settings already there.
    const cfnStage = stage.node.defaultChild as CfnStage;
    if (Token.isUnresolved(cfnStage.routeSettings)) {
      throw new Error('The stage route settings are a token; set them in one place.');
    }
    const existing = (cfnStage.routeSettings ?? {}) as Record<string, unknown>;
    cfnStage.routeSettings = {
      ...existing,
      ...Object.fromEntries(
        openRoutes.map((route) => {
          const key = (route.node.defaultChild as CfnRoute).routeKey;
          const limit = openRouteThrottle(throttleStage, key);
          // Raw CloudFormation (the property is free-form JSON), so its own key names.
          return [key, { ThrottlingRateLimit: limit.rate, ThrottlingBurstLimit: limit.burst }];
        }),
      ),
    };
    for (const route of openRoutes) cfnStage.node.addDependency(route);

    // With a trailing slash (the integration tests join paths onto it); the web app's apiUrl is
    // the endpoint without one (its paths start with a slash).
    new CfnOutput(this, 'ApiUrl', { value: apiUrl });
    // #857, for the tests: the chat's address, and the origin it answers in a browser.
    if (chatUrl && chatOrigin) {
      new CfnOutput(this, 'ChatUrl', { value: chatUrl });
      new CfnOutput(this, 'ChatOrigin', { value: chatOrigin });
    }
    new CfnOutput(this, 'UserPoolId', { value: auth.userPool.userPoolId });
    new CfnOutput(this, 'DocumentsBucketName', { value: documents.bucket.bucketName });
    // #369: for the catalog's workers and tests to come.
    new CfnOutput(this, 'CatalogBoardsTableName', { value: catalogBoardsTable.tableName });
    new CfnOutput(this, 'CatalogJobsTableName', { value: catalogJobsTable.tableName });
    // #54 PR C: the extension's host for downloads; PR C2 writes it into its build
    // (scripts/extension-config.mjs).
    new CfnOutput(this, 'DocumentsOrigin', { value: documentsOrigin });
    if (documents.malwarePlan) {
      new CfnOutput(this, 'MalwareProtectionPlanId', {
        value: documents.malwarePlan.attrMalwareProtectionPlanId,
      });
    } else {
      new CfnOutput(this, 'MalwareScan', { value: 'stand-in' });
    }
    new CfnOutput(this, 'WebClientId', { value: auth.webClient.userPoolClientId });
    // The extension's build settings (#54), with AuthDomain below.
    if (auth.extension) {
      new CfnOutput(this, 'ExtensionClientId', { value: auth.extension.client.userPoolClientId });
    }
    // Managed login's address (#54, #111): auth.<site> where the cell has one, else the pool's
    // prefix domain. The extension builds against it; the web app reads it from its config.
    if (auth.signInUrl) new CfnOutput(this, 'AuthDomain', { value: auth.signInUrl });
    // #111, for the tests: auth.<site> where the cell serves it, and where the web client's
    // managed login may return.
    if (auth.signInDomainName) {
      new CfnOutput(this, 'SignInDomain', { value: auth.signInDomainName });
    }
    if (auth.webCallbackUrls.length > 0) {
      new CfnOutput(this, 'WebCallbackUrls', { value: auth.webCallbackUrls.join(',') });
    }
    if (auth.testsClient) {
      new CfnOutput(this, 'TestsClientId', { value: auth.testsClient.userPoolClientId });
    }
    // #250: what the monitor checks read (tests/smoke `monitor`): its client, and the name (never
    // the value) of the SecureString holding its password.
    if (auth.monitor) {
      new CfnOutput(this, 'MonitorClientId', { value: auth.monitor.client.userPoolClientId });
      new CfnOutput(this, 'MonitorPasswordParameter', { value: auth.monitor.passwordParameter });
    }
    if (ping) {
      new CfnOutput(this, 'PingTableName', { value: ping.table.tableName });
      new CfnOutput(this, 'PingQueueUrl', { value: ping.pipeline.queue.queueUrl });
      new CfnOutput(this, 'PingDeadLetterQueueUrl', {
        value: ping.pipeline.deadLetterQueue.queueUrl,
      });
    }
    // #1009: plain HTTP is refused on every queue of this stack. A queue holds one policy, so a
    // queue with a policy of its own (EventBridge may send to it) gets the refusal in that policy;
    // the others share one policy, in place of one each (`enforceSSL`), which used 24 of the
    // stack's resources in dev. Found here, last, so a queue added anywhere is covered; an infra
    // test checks that each is, in exactly one policy.
    const refusePlainHttp = (resources: string[]) =>
      new PolicyStatement({
        effect: Effect.DENY,
        principals: [new AnyPrincipal()],
        actions: ['sqs:*'],
        resources,
        conditions: { Bool: { 'aws:SecureTransport': 'false' } },
      });
    const queues = this.node
      .findAll()
      .filter((c): c is Queue => c instanceof Queue && Stack.of(c) === this);
    const shared: Queue[] = [];
    for (const queue of queues) {
      // CDK keeps a queue's own policy as its child `Policy`.
      if (queue.node.tryFindChild('Policy')) {
        queue.addToResourcePolicy(refusePlainHttp([queue.queueArn]));
      } else shared.push(queue);
    }
    if (shared.length > 0) {
      new CfnQueuePolicy(this, 'QueuesRefusePlainHttp', {
        queues: shared.map((q) => q.queueUrl),
        policyDocument: new PolicyDocument({
          // SQS takes one resource a statement, so not a list of the queues: every queue here.
          statements: [refusePlainHttp([this.formatArn({ service: 'sqs', resource: '*' })])],
        }),
      });
    }
  }
}
