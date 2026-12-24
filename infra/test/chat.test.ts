import { MONITOR_CLIENT_ID_ENV } from '@jobdeputy/shared';
import { CHAT_BASE_PATH } from '@jobdeputy/shared/chat';
import { WEB_SCOPE } from '@jobdeputy/shared/extension';
import { NestedStack } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../lib/build-app.js';
import { CHAT_THROTTLE } from '../lib/constructs/chat.js';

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

  it('has one route, streamed, for an access token of this pool with the web scope', () => {
    const methods = Object.values(t.findResources('AWS::ApiGateway::Method')).map(
      (m) => m.Properties,
    );
    expect(methods.map((m) => m.HttpMethod).sort()).toEqual(['OPTIONS', 'POST']);
    const post = methods.find((m) => m.HttpMethod === 'POST');
    expect(post).toMatchObject({
      AuthorizationType: 'COGNITO_USER_POOLS',
      AuthorizationScopes: [WEB_SCOPE],
      Integration: { Type: 'AWS_PROXY', ResponseTransferMode: 'STREAM', TimeoutInMillis: 60_000 },
    });
    expect(JSON.stringify(post?.Integration.Uri)).toContain('/response-streaming-invocations');
    // The preflight never reaches the function.
    const options = methods.find((m) => m.HttpMethod === 'OPTIONS');
    expect(options).toMatchObject({ AuthorizationType: 'NONE', Integration: { Type: 'MOCK' } });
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

  it('lets it write its counters and nothing else, and use no key and no model', () => {
    const { PolicyDocument } = only(t, 'AWS::IAM::Policy') as {
      PolicyDocument: { Statement: { Action: string | string[]; Condition?: unknown }[] };
    };
    const statements = PolicyDocument.Statement;
    // The whole of its rights: no kms, no bedrock, no s3, and one write.
    expect(statements.flatMap((s) => [s.Action].flat()).sort()).toEqual([
      'dynamodb:GetItem',
      'dynamodb:UpdateItem',
      'ssm:GetParameter',
    ]);
    const write = statements.find((s) => s.Action === 'dynamodb:UpdateItem');
    expect(JSON.stringify(write)).toContain('UsageTable');
    expect(write?.Condition).toEqual({
      'ForAllValues:StringEquals': {
        'dynamodb:Attributes': ['userId', 'sk', 'type', 'calls', 'ttl'],
      },
      StringEqualsIfExists: { 'dynamodb:ReturnValues': 'NONE' },
    });
    expect(JSON.stringify(statements.find((s) => s.Action === 'dynamodb:GetItem'))).toContain(
      'UsersTable',
    );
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
