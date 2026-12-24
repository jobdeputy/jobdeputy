import { MONITOR_CLIENT_ID_ENV } from '@jobdeputy/shared';
import { CHAT_BASE_PATH, CHAT_EXPOSED_HEADERS, CHAT_MESSAGES_PATH } from '@jobdeputy/shared/chat';
import { WEB_SCOPE } from '@jobdeputy/shared/extension';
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
import type { IStringParameter } from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';
import { AppFunction } from './node-function.js';

/**
 * #857: the chat's own gateway limit, for everyone together (each person's is counted by the
 * function). It bounds the runs in flight to burst + rate × 60 seconds = 124, of the account's 1,000.
 * Dev only while the chat is off in prod: size it again before it is turned on there.
 */
export const CHAT_THROTTLE = { rate: 2, burst: 4 } as const;

export interface ChatProps {
  readonly namePrefix: string;
  readonly removalPolicy: RemovalPolicy;
  readonly userPool: IUserPool;
  /** The app clients whose tokens may chat: the web app's, and the tests' on dev. */
  readonly clients: readonly IUserPoolClient[];
  /** #250 (0029): the monitor's client, so the function refuses its tokens; shared stacks only. */
  readonly monitorClient?: IUserPoolClient;
  /** The one origin that may read an answer in a browser. */
  readonly origin: string;
  readonly usageTable: Table;
  readonly usersTable: Table;
  /** The admin's limits: the messages a day, and the cost mode. */
  readonly limits: IStringParameter;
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

    const { fn } = new AppFunction(this, 'Api', {
      entry: 'apps/api/src/chat.ts',
      // The code ends every message by 55 seconds (CHAT_TIME_LIMIT_MS).
      timeout: Duration.seconds(60),
      memorySize: 1024,
      removalPolicy: props.removalPolicy,
      environment: {
        USAGE_TABLE_NAME: props.usageTable.tableName,
        USERS_TABLE_NAME: props.usersTable.tableName,
        CRAWL_LIMITS_PARAMETER: props.limits.parameterName,
        CHAT_CLIENT_IDS: props.clients.map((client) => client.userPoolClientId).join(','),
        CHAT_ORIGIN: props.origin,
        ...(props.monitorClient
          ? { [MONITOR_CLIENT_ID_ENV]: props.monitorClient.userPoolClientId }
          : {}),
      },
    });
    // Its only write: the message counters (`countAgentCall`), and no other attribute of `usage`.
    fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['dynamodb:UpdateItem'],
        resources: [props.usageTable.tableArn],
        conditions: {
          'ForAllValues:StringEquals': {
            'dynamodb:Attributes': ['userId', 'sk', 'type', 'calls', 'ttl'],
          },
          StringEqualsIfExists: { 'dynamodb:ReturnValues': 'NONE' },
        },
      }),
    );
    // Whether the account is being deleted.
    props.usersTable.grant(fn, 'dynamodb:GetItem');
    fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['ssm:GetParameter'],
        resources: [props.limits.parameterArn],
      }),
    );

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

    const messages = this.api.root.addResource(CHAT_MESSAGES_PATH.split('/').at(-1) as string);
    // The preflight, answered by the gateway itself.
    messages.addCorsPreflight({
      allowOrigins: [props.origin],
      allowMethods: ['POST'],
      allowHeaders: ['authorization', 'content-type'],
      maxAge: Duration.hours(1),
    });
    messages.addMethod(
      'POST',
      new LambdaIntegration(fn, {
        responseTransferMode: ResponseTransferMode.STREAM,
        timeout: Duration.seconds(60),
        // #626: one permission for this API and function, not one for each method and test run.
        scopePermissionToMethod: false,
        allowTestInvoke: false,
      }),
      {
        authorizationType: AuthorizationType.COGNITO,
        authorizer: new CognitoUserPoolsAuthorizer(this, 'SignIn', {
          cognitoUserPools: [props.userPool],
        }),
        // As the HTTP API's routes: with a scope asked for, only an access token that has it passes.
        authorizationScopes: [WEB_SCOPE],
      },
    );
    this.url = this.api.urlForPath(messages.path);
  }
}
