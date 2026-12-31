import { MONITOR_CLIENT_ID_ENV } from '@jobdeputy/shared';
import { CHAT_BASE_PATH } from '@jobdeputy/shared/chat';
import { WEB_SCOPE } from '@jobdeputy/shared/extension';
import { NestedStack } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { aiUsageUpdate } from '../../packages/db/src/ai-usage-repository.js';
import { buildApp } from '../lib/build-app.js';
import {
  CHAT_THROTTLE,
  CHAT_USAGE_ATTRIBUTES,
  PRACTICE_USAGE_ATTRIBUTES,
} from '../lib/constructs/chat.js';

/** A cell's template, and its chat's (a nested stack), where it has one. */
function cell(stage: 'dev' | 'prod', id: string, owner?: string) {
  const stack = buildApp({ stage, env: {}, ...(owner ? { owner } : {}) }).node.findChild(id);
  const chat = stack.node.findAll().find((node) => NestedStack.isNestedStack(node));
  return {
    parent: Template.fromStack(stack as never),
    chat: chat && Template.fromStack(chat as never),
  };
}

const dev = cell('dev', 'jobdeputy-dev-iad');
const pr = cell('dev', 'jobdeputy-dev-pr12-iad', 'pr12');

const only = (t: Template, type: string) => {
  const found = Object.values(t.findResources(type));
  expect(found, type).toHaveLength(1);
  // biome-ignore lint/suspicious/noExplicitAny: a synthesized template's properties.
  return found[0]?.Properties as any;
};
const webConfig = (t: Template) =>
  Object.values(t.findResources('AWS::SSM::Parameter')).find((p) =>
    String(p.Properties.Name).endsWith('/web-sign-in'),
  )?.Properties.Value;

describe('the in-app chat’s switch (#857)', () => {
  it.each(['iad', 'bom', 'lhr'])('is off in prod (%s): none of it exists', (region) => {
    const { parent, chat } = cell('prod', `jobdeputy-prod-${region}`);
    expect(chat).toBeUndefined();
    parent.resourceCountIs('AWS::ApiGateway::RestApi', 0);
    parent.resourceCountIs('AWS::CloudFormation::Stack', 0);
    expect(parent.findOutputs('Chat*')).toEqual({});
    expect(JSON.stringify(parent.toJSON())).not.toMatch(/chat\/messages|"chat"|CHAT_/);
  });

  it('is on in dev, at the API’s own address, and the web app’s config says so', () => {
    expect(dev.parent.findOutputs('ChatUrl').ChatUrl?.Value).toBe(
      'https://api.dev.jobdeputy.com/chat/messages',
    );
    expect(dev.parent.findOutputs('ChatOrigin').ChatOrigin?.Value).toBe(
      'https://dev.jobdeputy.com',
    );
    expect(JSON.stringify(webConfig(dev.parent))).toContain(
      '\\"chat\\":{\\"url\\":\\"https://api.dev.jobdeputy.com/chat/messages\\"}',
    );
    dev.parent.hasResourceProperties('AWS::ApiGatewayV2::ApiMapping', {
      ApiMappingKey: CHAT_BASE_PATH,
      DomainName: { Ref: Match.stringLikeRegexp('^ApiDomain') },
      ApiId: { 'Fn::GetAtt': [Match.stringLikeRegexp('^Chat'), Match.anyValue()] },
    });
  });

  it('is on for PR stacks, at its own address, for a web app on Vite’s dev server', () => {
    expect(pr.chat).toBeDefined();
    pr.parent.resourceCountIs('AWS::ApiGatewayV2::ApiMapping', 0);
    expect(pr.parent.findOutputs('ChatOrigin').ChatOrigin?.Value).toBe('http://localhost:5173');
  });

  it('takes no path from the HTTP API: none of its routes is under /chat', () => {
    const keys = Object.values(dev.parent.findResources('AWS::ApiGatewayV2::Route')).map(
      (r) => r.Properties.RouteKey as string,
    );
    expect(keys.length).toBeGreaterThan(10);
    expect(keys.filter((key) => new RegExp(` /${CHAT_BASE_PATH}(/|$)`).test(key))).toEqual([]);
  });
});

describe.each([
  ['dev', dev],
  ['a PR stack', pr],
] as const)('the chat’s API on %s (#857)', (_, { chat }) => {
  const t = chat as Template;

  it('has the chat’s route and practice’s, streamed, for an access token of this pool with the web scope', () => {
    const methods = Object.values(t.findResources('AWS::ApiGateway::Method')).map(
      (m) => m.Properties,
    );
    const paths = Object.values(t.findResources('AWS::ApiGateway::Resource'));
    expect(paths.map((r) => r.Properties.PathPart).sort()).toEqual(['messages', 'practice']);
    expect(methods.map((m) => m.HttpMethod).sort()).toEqual(['OPTIONS', 'OPTIONS', 'POST', 'POST']);
    for (const post of methods.filter((m) => m.HttpMethod === 'POST')) {
      expect(post).toMatchObject({
        AuthorizationType: 'COGNITO_USER_POOLS',
        AuthorizationScopes: [WEB_SCOPE],
        Integration: { Type: 'AWS_PROXY', ResponseTransferMode: 'STREAM', TimeoutInMillis: 60_000 },
      });
      expect(JSON.stringify(post.Integration.Uri)).toContain('/response-streaming-invocations');
    }
    // The preflight never reaches the function.
    for (const options of methods.filter((m) => m.HttpMethod === 'OPTIONS')) {
      expect(options).toMatchObject({ AuthorizationType: 'NONE', Integration: { Type: 'MOCK' } });
    }
    expect(only(t, 'AWS::ApiGateway::Authorizer')).toMatchObject({
      Type: 'COGNITO_USER_POOLS',
      ProviderARNs: [expect.anything()],
    });
  });

  it('has a limit of its own, and logs no request', () => {
    expect(only(t, 'AWS::ApiGateway::Stage')).toMatchObject({
      StageName: CHAT_BASE_PATH,
      MethodSettings: [
        {
          HttpMethod: '*',
          ResourcePath: '/*',
          ThrottlingRateLimit: CHAT_THROTTLE.rate,
          ThrottlingBurstLimit: CHAT_THROTTLE.burst,
          LoggingLevel: 'OFF',
          DataTraceEnabled: false,
        },
      ],
    });
    t.resourceCountIs('AWS::ApiGateway::Account', 0);
  });

  it('runs one function: arm64, 1 GB, 60 seconds, called by this API alone', () => {
    const fn = only(t, 'AWS::Lambda::Function');
    expect(fn).toMatchObject({ Architectures: ['arm64'], MemorySize: 1024, Timeout: 60 });
    // Its runs in flight at worst, of the account's 1,000 (docs/security.md).
    expect(CHAT_THROTTLE.burst + CHAT_THROTTLE.rate * 60).toBeLessThanOrEqual(200);
    expect(only(t, 'AWS::Lambda::Permission')).toMatchObject({
      Principal: 'apigateway.amazonaws.com',
      SourceArn: expect.anything(),
    });
  });

  /** Two resources that come from an SSM parameter: every stack's KMS key, a PR stack's user pool. */
  const NAMES: Record<string, string> = {
    SsmParameterValue: 'the AI keys’ KMS key',
    userpool: 'UserPool',
  };
  /** Every right of the function: its actions, on what (by name), and under which condition. */
  const rights = () => {
    const { PolicyDocument } = only(t, 'AWS::IAM::Policy') as {
      PolicyDocument: {
        Statement: { Effect: string; Action: unknown; Resource: unknown; Condition?: unknown }[];
      };
    };
    return PolicyDocument.Statement.map((s) => ({
      effect: s.Effect,
      actions: [s.Action].flat() as string[],
      on: [s.Resource].flat().map((resource) => {
        const text = JSON.stringify(resource);
        // A nested stack gets another's resource as a parameter named after it; what is added to
        // its ARN (an index, a file's path) is a literal.
        const [name = text] =
          /\w+Table|DocumentsBucket|userpool|UserPool|CrawlLimits|CatalogSwitches|SsmParameterValue/.exec(
            text.replace(/referenceto\w*?iad/g, ''),
          ) ?? [];
        const parts = (resource as { 'Fn::Join'?: [string, unknown[]] })['Fn::Join']?.[1] ?? [];
        const path = parts.findLast((part) => typeof part === 'string' && part.startsWith('/'));
        return `${NAMES[name] ?? name}${path ?? ''}`;
      }),
      ...(s.Condition ? { condition: s.Condition } : {}),
    }));
  };

  it('lets it read what its tools read, and nothing else', () => {
    const reads = rights().filter((r) => !r.actions.includes('dynamodb:UpdateItem'));
    expect(reads.map(({ effect, actions, on }) => [effect, actions.join(), on.join()])).toEqual([
      ['Allow', 'dynamodb:GetItem', 'UsersTable'],
      ['Allow', 'dynamodb:GetItem,dynamodb:Query', 'PreferencesTable'],
      ['Allow', 'dynamodb:GetItem,dynamodb:Query', 'UsageTable'],
      ['Allow', 'dynamodb:BatchGetItem', 'JobsTable'],
      ['Allow', 'dynamodb:Query', 'JobsTable/index/applied'],
      ['Allow', 'dynamodb:GetItem,dynamodb:Query', 'DocumentsTable'],
      [
        'Allow',
        's3:GetObject',
        'DocumentsBucket/derived/users/*/documents/*/resume.json,DocumentsBucket/derived/users/*/documents/*/structured-*',
      ],
      ['Allow', 'dynamodb:Query', 'CrawlsTable'],
      ['Allow', 'ssm:GetParameter', 'CrawlLimits,CatalogSwitches'],
      ['Allow', 's3:GetObject', 'DocumentsBucket/catalog/snapshots/v1/*'],
      ['Allow', 's3:ListBucket', 'DocumentsBucket'],
      ['Allow', 'cognito-idp:AdminGetUser', 'UserPool'],
      ['Allow', 'dynamodb:GetItem', 'AiKeysTable'],
      ['Allow', 'kms:Decrypt', 'the AI keys’ KMS key'],
    ]);
    expect(reads.find((r) => r.actions.includes('s3:ListBucket'))?.condition).toEqual({
      StringLike: { 's3:prefix': ['catalog/snapshots/v1/*'] },
    });
  });

  it('lets it write its counters and the month’s tokens, attribute by attribute', () => {
    const attributes = (names: readonly string[]) => ({
      effect: 'Allow',
      actions: ['dynamodb:UpdateItem'],
      on: ['UsageTable'],
      condition: {
        'ForAllValues:StringEquals': { 'dynamodb:Attributes': names },
        StringEqualsIfExists: { 'dynamodb:ReturnValues': 'NONE' },
      },
    });
    expect(rights().filter((r) => r.actions.includes('dynamodb:UpdateItem'))).toEqual([
      attributes(['userId', 'sk', 'type', 'calls', 'ttl']),
      attributes(CHAT_USAGE_ATTRIBUTES),
      attributes(PRACTICE_USAGE_ATTRIBUTES),
    ]);
  });

  it.each([
    ['chat', CHAT_USAGE_ATTRIBUTES],
    ['practice', PRACTICE_USAGE_ATTRIBUTES],
  ])('gives the tokens of %s every attribute the write names, and no more', (task, allowed) => {
    const { Update } = aiUsageUpdate('Usage', 'u', new Date(), {
      ...{ keySource: 'own', provider: 'openai', modelId: 'm', task },
      ...{ calls: 1, inputTokens: 1, outputTokens: 1 },
    });
    const plain = ['createdAt', 'updatedAt', 'schemaVersion'];
    for (const name of plain) expect(Update.UpdateExpression).toContain(name);
    expect([...allowed].sort()).toEqual(
      ['userId', 'sk', ...plain, ...Object.values(Update.ExpressionAttributeNames)].sort(),
    );
  });

  it('has no other write, no model of JobDeputy’s, and no wildcard', () => {
    const actions = rights().flatMap((r) => r.actions);
    // Whatever the lists above come to say: only these kinds of action, `UpdateItem` apart.
    for (const action of actions.filter((a) => a !== 'dynamodb:UpdateItem')) {
      expect(action).toMatch(/:(Get\w+|BatchGetItem|Query|ListBucket|AdminGetUser|Decrypt)$/);
    }
    expect(actions.join()).not.toMatch(/bedrock|\*|Put|Delete|Encrypt|TransactWrite|Scan/);
    expect(JSON.stringify(rights())).not.toMatch(/AuditTable|SourcesTable|AgentGrants/);
    const role = only(t, 'AWS::IAM::Role');
    expect(role.ManagedPolicyArns).toHaveLength(1);
    expect(JSON.stringify(role.ManagedPolicyArns)).toContain('AWSLambdaBasicExecutionRole');
  });

  it('lets the web app read the gateway’s own refusals', () => {
    const responses = Object.values(t.findResources('AWS::ApiGateway::GatewayResponse')).map(
      (r) => r.Properties,
    );
    expect(responses.map((r) => r.ResponseType).sort()).toEqual(['DEFAULT_4XX', 'DEFAULT_5XX']);
    for (const { ResponseParameters: headers } of responses) {
      expect(headers['gatewayresponse.header.access-control-allow-origin']).toMatch(/^'https?:/);
    }
  });
});

describe('the monitor and the chat (#250)', () => {
  it('is known to the function where there is one, which so refuses it', () => {
    const env = (t: Template | undefined) =>
      only(t as Template, 'AWS::Lambda::Function').Environment.Variables;
    expect(env(dev.chat)).toHaveProperty(MONITOR_CLIENT_ID_ENV);
    expect(env(pr.chat)).not.toHaveProperty(MONITOR_CLIENT_ID_ENV);
  });
});
