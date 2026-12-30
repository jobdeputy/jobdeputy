import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  LOCAL_WEB_ORIGIN,
  PREFERENCE_ATTRIBUTES,
  WEB_SIGN_IN_CALLBACK_PATH,
} from '@jobdeputy/shared';
import {
  EXTENSION_API_ROUTES,
  EXTENSION_DEV_IDS,
  EXTENSION_STORE_IDS,
  extensionRedirectUrl,
  WEB_SCOPE,
} from '@jobdeputy/shared/extension';
import { ROUTE_ACTIONS } from '@jobdeputy/shared/grants';
import {
  CLIENT_DOCUMENTS,
  codexCallbackIdOf,
  codexClientDocument,
  GENERIC_MCP_CALLBACK_URLS,
} from '@jobdeputy/shared/mcp';
import { REPORT_ATTRIBUTES, REPORT_DAY_ATTRIBUTES } from '@jobdeputy/shared/reports';
import { TAILORING_DRAFT_ATTRIBUTES } from '@jobdeputy/shared/tailoring';
import { App, Stack } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { CfnUserPool } from 'aws-cdk-lib/aws-cognito';
import { CfnFunction } from 'aws-cdk-lib/aws-lambda';
import { LogGroup } from 'aws-cdk-lib/aws-logs';
import { describe, expect, it } from 'vitest';
import { MAX_RECEIVES as WORKER_MAX_RECEIVES } from '../../apps/worker/src/ping-worker.js';
import { STAGES } from '../config/stages.js';
import {
  buildApp,
  parseAlertEmails,
  prodThrottleFromContext,
  signInDomainFromContext,
} from '../lib/build-app.js';
import { MAX_RECEIVES, openRouteThrottle, STAGE_THROTTLE } from '../lib/cell-stack.js';
import { codexCallbackId } from '../lib/constructs/auth.js';
import { REPO_ROOT } from '../lib/constructs/node-function.js';
import { checkGuards } from '../lib/guards.js';

/** #586: Codex's client document for dev's MCP server and for prod's, as OpenAI serves them. */
const DEV_CODEX = 'https://chatgpt.com/oauth/codex/vZavSzYCkq-_/client.json';
const PROD_CODEX = 'https://chatgpt.com/oauth/codex/dNyoyMwpjVSQ/client.json';

/** #122 (decision 0023): the MCP server's routes, open at API Gateway; its Lambda checks tokens. */
const MCP_OPEN_ROUTES = [
  'DELETE /mcp',
  'GET /.well-known/oauth-protected-resource/mcp',
  'GET /mcp',
  'POST /mcp',
];
/** #546: the daily picks email's unsubscribe link, checked by its own signed token. */
const UNSUBSCRIBE_ROUTES = ['GET /email/unsubscribe', 'POST /email/unsubscribe'];
/** Every route open without a Cognito token at API Gateway. */
const OPEN_ROUTES = [...MCP_OPEN_ROUTES, ...UNSUBSCRIBE_ROUTES].sort();

function devTemplate(env: Record<string, string> = {}): Template {
  const app = buildApp({ stage: 'dev', env });
  const stack = app.node.findChild('jobdeputy-dev-iad');
  return Template.fromStack(stack as never);
}

describe('async pipeline (T04)', () => {
  const t = devTemplate();

  it('streams only new queued items, sending IDs only', () => {
    t.hasResourceProperties('AWS::Pipes::Pipe', {
      SourceParameters: {
        DynamoDBStreamParameters: {
          StartingPosition: 'TRIM_HORIZON',
          BatchSize: 1,
          MaximumRetryAttempts: 2,
          DeadLetterConfig: { Arn: Match.anyValue() },
        },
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
      TargetParameters: { InputTemplate: '{"id": "<$.dynamodb.Keys.id.S>"}' },
    });
  });

  // #61: a separate role policy raced the Pipe's dead-letter queue check on PR stacks.
  it('gives every Pipe role its permissions inline, never as a separate policy', () => {
    const pipes = Object.values(t.findResources('AWS::Pipes::Pipe'));
    expect(pipes.length).toBeGreaterThanOrEqual(3);
    const roles = t.findResources('AWS::IAM::Role');
    const policies = Object.values(t.findResources('AWS::IAM::Policy'));
    for (const pipe of pipes) {
      const roleId = pipe.Properties.RoleArn['Fn::GetAtt'][0] as string;
      expect([pipe.DependsOn ?? []].flat()).toContain(roleId);
      const statements = (roles[roleId]?.Properties.Policies ?? []).flatMap(
        (p: { PolicyDocument: { Statement: unknown[] } }) => p.PolicyDocument.Statement,
      );
      const resources = JSON.stringify(statements);
      const params = pipe.Properties.SourceParameters.DynamoDBStreamParameters;
      expect(resources).toContain(JSON.stringify(params.DeadLetterConfig.Arn));
      expect(resources).toContain(JSON.stringify(pipe.Properties.Target));
      expect(resources).toContain(JSON.stringify(pipe.Properties.Source));
      const attached = policies.filter((p) =>
        JSON.stringify(p.Properties.Roles ?? []).includes(`"${roleId}"`),
      );
      expect(attached, roleId).toEqual([]);
    }
  });

  it('retries 3 times, then dead-letters, and the worker agrees on the count', () => {
    expect(MAX_RECEIVES).toBe(3);
    expect(WORKER_MAX_RECEIVES).toBe(MAX_RECEIVES);
    t.hasResourceProperties('AWS::SQS::Queue', {
      QueueName: 'jobdeputy-dev-iad-ping-jobs',
      VisibilityTimeout: 180,
      RedrivePolicy: { maxReceiveCount: 3, deadLetterTargetArn: Match.anyValue() },
      SqsManagedSseEnabled: true,
    });
    t.hasResourceProperties('AWS::SQS::Queue', {
      QueueName: 'jobdeputy-dev-iad-ping-jobs-dlq',
      MessageRetentionPeriod: 14 * 86400,
    });
  });

  it('caps the worker with SQS maximum concurrency and partial batch responses', () => {
    t.hasResourceProperties('AWS::Lambda::EventSourceMapping', {
      BatchSize: 1,
      ScalingConfig: { MaximumConcurrency: 2 },
      FunctionResponseTypes: ['ReportBatchItemFailures'],
    });
  });

  it('watches dead-letter queues with the queue health check, not a CloudWatch alarm each (T08d1)', () => {
    expect(JSON.stringify(t.findResources('AWS::CloudWatch::Alarm'))).not.toContain(
      'ApproximateNumberOfMessagesVisible',
    );
  });

  it('subscribes alert emails only when given through the environment', () => {
    t.resourceCountIs('AWS::SNS::Subscription', 0);
    const withEmails = devTemplate({ JD_ALERT_EMAIL: 'a@example.com, b@example.com' });
    withEmails.resourceCountIs('AWS::SNS::Subscription', 2);
    withEmails.hasResourceProperties('AWS::SNS::Subscription', {
      Protocol: 'email',
      Endpoint: 'b@example.com',
    });
  });

  it('rejects invalid or too many alert emails', () => {
    expect(parseAlertEmails(undefined)).toEqual([]);
    expect(parseAlertEmails('a@example.com,a@example.com')).toEqual(['a@example.com']);
    expect(() => parseAlertEmails('not-an-email')).toThrow(/invalid/);
    const six = Array.from({ length: 6 }, (_, i) => `u${i}@example.com`).join(',');
    expect(() => parseAlertEmails(six)).toThrow(/at most 5/);
  });

  it('uses on-demand tables with expiry, and destroys them only outside prod', () => {
    t.hasResource('AWS::DynamoDB::Table', {
      Properties: Match.objectLike({
        TableName: 'jobdeputy-dev-iad-ping-jobs',
        StreamSpecification: { StreamViewType: 'NEW_IMAGE' },
        TimeToLiveSpecification: { AttributeName: 'ttl', Enabled: true },
      }),
      DeletionPolicy: 'Delete',
    });
    t.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'jobdeputy-dev-iad-idempotency',
      TimeToLiveSpecification: { AttributeName: 'expiration', Enabled: true },
    });
    const prod = buildApp({ stage: 'prod', env: {} }).node.findChild('jobdeputy-prod-bom');
    Template.fromStack(prod as never).hasResource('AWS::DynamoDB::Table', {
      DeletionPolicy: 'Retain',
    });
  });
});

describe('Cognito (T05)', () => {
  const t = devTemplate();
  const personal = Template.fromStack(
    buildApp({ stage: 'dev', env: {}, owner: 'alice' }).node.findChild(
      'jobdeputy-dev-alice-iad',
    ) as never,
  );

  it('uses email-only sign-in on the free Essentials plan, with no SMS', () => {
    t.hasResourceProperties('AWS::Cognito::UserPool', {
      UserPoolTier: 'ESSENTIALS',
      UsernameAttributes: ['email'],
      UsernameConfiguration: { CaseSensitive: false },
      AutoVerifiedAttributes: ['email'],
      MfaConfiguration: 'OPTIONAL',
      EnabledMfas: ['SOFTWARE_TOKEN_MFA'],
      Policies: { PasswordPolicy: Match.objectLike({ MinimumLength: 12 }) },
      AccountRecoverySetting: { RecoveryMechanisms: [{ Name: 'verified_email', Priority: 1 }] },
      Schema: [Match.objectLike({ Name: 'email', Required: true })],
    });
    const pool = Object.values(t.findResources('AWS::Cognito::UserPool'))[0];
    expect(pool?.Properties.SmsConfiguration).toBeUndefined();
  });

  it('gives the web client no direct sign-in of its own (#111), and hides whether accounts exist', () => {
    t.hasResourceProperties('AWS::Cognito::UserPoolClient', {
      ClientName: 'web',
      // Only managed login's code, then refresh.
      ExplicitAuthFlows: ['ALLOW_REFRESH_TOKEN_AUTH'],
      GenerateSecret: false,
      PreventUserExistenceErrors: 'ENABLED',
    });
  });

  it("lets the web client sign in through managed login with a code, back to the site's callback (#111)", () => {
    t.hasResourceProperties('AWS::Cognito::UserPoolClient', {
      ClientName: 'web',
      EnableTokenRevocation: true,
      AllowedOAuthFlowsUserPoolClient: true,
      AllowedOAuthFlows: ['code'],
      // WEB_SCOPE: the scope every route outside the extension's reads asks for (decision 0020).
      AllowedOAuthScopes: ['openid', 'email', WEB_SCOPE],
      CallbackURLs: [
        `https://dev.jobdeputy.com${WEB_SIGN_IN_CALLBACK_PATH}`,
        `${LOCAL_WEB_ORIGIN}${WEB_SIGN_IN_CALLBACK_PATH}`,
      ],
      LogoutURLs: ['https://dev.jobdeputy.com/', `${LOCAL_WEB_ORIGIN}/`],
      SupportedIdentityProviders: ['COGNITO'],
    });
    // A personal stack has no site: only a web app on Vite's dev server may sign in to it.
    personal.hasResourceProperties('AWS::Cognito::UserPoolClient', {
      ClientName: 'web',
      CallbackURLs: [`${LOCAL_WEB_ORIGIN}${WEB_SIGN_IN_CALLBACK_PATH}`],
      LogoutURLs: [`${LOCAL_WEB_ORIGIN}/`],
    });
    // #305, decision 0032: prod's site, jobdeputy.com, and only it: never localhost.
    const prod = Template.fromStack(
      buildApp({ stage: 'prod', env: {} }).node.findChild('jobdeputy-prod-iad') as never,
    );
    prod.hasResourceProperties('AWS::Cognito::UserPoolClient', {
      ClientName: 'web',
      AllowedOAuthFlowsUserPoolClient: true,
      CallbackURLs: [`https://jobdeputy.com${WEB_SIGN_IN_CALLBACK_PATH}`],
      LogoutURLs: ['https://jobdeputy.com/'],
    });
    // Only the native MCP apps' clients return to this computer (#243, #246: RFC 8252 loopback);
    // never the web client, nor anything else in the template (CORS origins, logout URLs).
    const clients = prod.findResources('AWS::Cognito::UserPoolClient');
    const local = Object.values(clients)
      .filter((c) => JSON.stringify(c.Properties.CallbackURLs ?? []).includes('localhost'))
      .map((c) => c.Properties.ClientName)
      .sort();
    expect(local).toEqual(['claude-code', 'mcp-generic']);
    const rest = { ...prod.toJSON().Resources };
    for (const [id, c] of Object.entries(clients)) {
      if (['claude-code', 'mcp-generic'].includes(c.Properties.ClientName)) delete rest[id];
    }
    expect(JSON.stringify(rest)).not.toContain('localhost');
  });

  it('lets the extension client only sign in through managed login with a code, back to the extension (#54)', () => {
    t.hasResourceProperties('AWS::Cognito::UserPoolClient', {
      ClientName: 'extension',
      // No password or SRP flow of its own: only managed login's code, then refresh.
      ExplicitAuthFlows: ['ALLOW_REFRESH_TOKEN_AUTH'],
      GenerateSecret: false,
      PreventUserExistenceErrors: 'ENABLED',
      EnableTokenRevocation: true,
      AllowedOAuthFlowsUserPoolClient: true,
      AllowedOAuthFlows: ['code'],
      AllowedOAuthScopes: ['openid', 'email'],
      CallbackURLs: [...EXTENSION_DEV_IDS, ...EXTENSION_STORE_IDS].map(extensionRedirectUrl),
      SupportedIdentityProviders: ['COGNITO'],
      AccessTokenValidity: 60,
      RefreshTokenValidity: 43200,
    });
    const extension = Object.values(t.findResources('AWS::Cognito::UserPoolClient')).find(
      (client) => client.Properties.ClientName === 'extension',
    );
    expect(extension?.Properties.LogoutURLs).toBeUndefined();
  });

  it('signs the web app and the extension in once: the shared session lasts as their tokens do (#120)', () => {
    // Session tracking on for the pool, Cognito's cap of sessions per user kept.
    const tracking = t.findResources('AWS::Cognito::UserPoolSessionConfigurationAttachment');
    expect(Object.values(tracking).map((r) => r.Properties)).toEqual([
      {
        UserPoolId: expect.anything(),
        UserSessionTracking: 'ENABLED',
        TokenSession: { MaxPerUser: 20 },
      },
    ]);
    const [trackingId] = Object.keys(tracking);
    // Each managed-login client reuses the shared session for 30 days (its refresh tokens' life),
    // never before the pool's tracking is on.
    const clients = Object.values(
      t.findResources('AWS::Cognito::UserPoolClientSessionConfigurationAttachment'),
    );
    // The web app, the extension, the MCP server (#122), Claude Code's (#243) and other apps' (#246).
    expect(clients).toHaveLength(5);
    for (const client of clients) {
      expect(client.Properties.SSOSession).toEqual({ MaxValidityMinutes: 43200 });
      expect(client.DependsOn).toContain(trackingId);
    }
  });

  it('serves managed login (v2) on a domain from the stack ID, branded for the extension (#54)', () => {
    t.hasResourceProperties('AWS::Cognito::UserPoolDomain', {
      // `jobdeputy-` + the first part of the stack ID's UUID: never a word Cognito refuses.
      Domain: {
        'Fn::Join': [
          '',
          [
            'jobdeputy-',
            {
              'Fn::Select': [
                0,
                {
                  'Fn::Split': [
                    '-',
                    { 'Fn::Select': [2, { 'Fn::Split': ['/', { Ref: 'AWS::StackId' }] }] },
                  ],
                },
              ],
            },
          ],
        ],
      },
      ManagedLoginVersion: 2,
    });
    // Each client has its own branding, the same for both (login-branding.ts).
    const brandings = Object.values(t.findResources('AWS::Cognito::ManagedLoginBranding'));
    expect(
      brandings
        .map((b) => (b.Properties.ClientId.Ref as string).replace(/[0-9A-F]{8}$/, ''))
        .sort(),
    ).toEqual([
      'AuthUserPoolClaudeCodeClient',
      'AuthUserPoolExtensionClient',
      'AuthUserPoolGenericMcpClient',
      'AuthUserPoolMcpClient',
      'AuthUserPoolWebClient',
    ]);
    expect(new Set(brandings.map((b) => JSON.stringify(b.Properties.Settings))).size).toBe(1);
  });

  it("also serves managed login at auth.<site> on the site's cell, with its certificate and alias (#111)", () => {
    t.hasResourceProperties('AWS::Cognito::UserPoolDomain', {
      Domain: 'auth.dev.jobdeputy.com',
      CustomDomainConfig: { CertificateArn: { Ref: Match.stringLikeRegexp('SignInCertificate') } },
      ManagedLoginVersion: 2,
    });
    t.resourceCountIs('AWS::Cognito::UserPoolDomain', 2);
    // Checked in the site's zone, made first in its own stack; the cell reads the zone's ID from
    // SSM at deploy time, never through an export (one in use can't be removed).
    const zone = { Ref: Match.stringLikeRegexp('^SsmParameterValuejobdeputywebzone') };
    expect(Object.values(t.findParameters('*')).map((p) => p.Default)).toContain(
      '/jobdeputy/web-zone/dev.jobdeputy.com/id',
    );
    expect(JSON.stringify(t.toJSON())).not.toContain('jobdeputy-dev-web-dns:');
    t.hasResourceProperties('AWS::CertificateManager::Certificate', {
      DomainName: 'auth.dev.jobdeputy.com',
      ValidationMethod: 'DNS',
      DomainValidationOptions: [{ DomainName: 'auth.dev.jobdeputy.com', HostedZoneId: zone }],
    });
    t.hasResourceProperties('AWS::Route53::RecordSet', {
      Name: 'auth.dev.jobdeputy.com.',
      Type: 'A',
      HostedZoneId: zone,
      AliasTarget: Match.objectLike({
        DNSName: {
          'Fn::GetAtt': [
            Match.stringLikeRegexp('AuthUserPoolSignInDomain'),
            'CloudFrontDistribution',
          ],
        },
      }),
    });
    t.hasResourceProperties('AWS::Route53::RecordSet', {
      Name: 'auth.dev.jobdeputy.com.',
      Type: 'AAAA',
      HostedZoneId: zone,
    });
    // One managed login change at a time: the clients, then the custom domain, then the looks.
    const [customId, custom] = Object.entries(t.findResources('AWS::Cognito::UserPoolDomain')).find(
      ([, d]) => d.Properties.Domain === 'auth.dev.jobdeputy.com',
    ) ?? ['', {}];
    const after = (custom as { DependsOn?: string[] }).DependsOn ?? [];
    for (const client of [
      'AuthUserPoolWebClient',
      'AuthUserPoolExtensionClient',
      'AuthUserPoolDomain',
    ]) {
      expect(after.some((id) => id.startsWith(client))).toBe(true);
    }
    // …one look after the other.
    const looks = t.findResources('AWS::Cognito::ManagedLoginBranding');
    const [webLook, extensionLook, mcpLook] = [
      'WebBranding',
      'ExtensionBranding',
      'McpBranding',
    ].map((name) => Object.keys(looks).find((id) => id.startsWith(`Auth${name}`)) ?? '');
    expect(looks[webLook ?? '']?.DependsOn).toContain(customId);
    expect(looks[extensionLook ?? '']?.DependsOn).toContain(webLook);
    expect(looks[mcpLook ?? '']?.DependsOn).toContain(extensionLook);
    // The domain's own attribute: no lookup function.
    expect(Object.keys(t.findResources('Custom::AWS'))).toEqual([]);
    // The extension builds against it, and the web app reads it from its config.
    t.hasOutput('AuthDomain', {
      Value: {
        'Fn::Join': ['', ['https://', { Ref: Match.stringLikeRegexp('AuthUserPoolSignInDomain') }]],
      },
    });
    t.hasOutput('SignInDomain', { Value: 'auth.dev.jobdeputy.com' });
    t.hasOutput('WebCallbackUrls', {
      Value: `https://dev.jobdeputy.com${WEB_SIGN_IN_CALLBACK_PATH},${LOCAL_WEB_ORIGIN}${WEB_SIGN_IN_CALLBACK_PATH}`,
    });
  });

  it('leaves the custom domain out with -c signInDomain=off, for a first deploy (#111)', () => {
    const first = Template.fromStack(
      buildApp({ stage: 'dev', env: {}, signInDomain: false }).node.findChild(
        'jobdeputy-dev-iad',
      ) as never,
    );
    first.resourceCountIs('AWS::Cognito::UserPoolDomain', 1);
    // #359: the only certificate is the API's (api.<site> needs no parent record first).
    expect(
      Object.values(first.findResources('AWS::CertificateManager::Certificate')).map(
        (c) => c.Properties.DomainName,
      ),
    ).toEqual(['api.dev.jobdeputy.com']);
    expect(first.findOutputs('SignInDomain')).toEqual({});
    expect(signInDomainFromContext(undefined)).toBe(true);
    expect(signInDomainFromContext('on')).toBe(true);
    expect(signInDomainFromContext('off')).toBe(false);
    for (const value of ['false', '0', 'Off', true]) {
      expect(() => signInDomainFromContext(value)).toThrow(/Use on or off/);
    }
  });

  it("has the site's zone stack write the zone ID the cell reads (#111)", () => {
    const app = buildApp({ stage: 'dev', env: {} });
    const dns = Template.fromStack(app.node.findChild('jobdeputy-dev-web-dns') as never);
    dns.hasResourceProperties('AWS::SSM::Parameter', {
      Name: '/jobdeputy/web-zone/dev.jobdeputy.com/id',
      Value: { Ref: Match.stringLikeRegexp('^Zone') },
    });
    const cell = app.node.findChild('jobdeputy-dev-iad') as unknown as {
      dependencies: { stackName: string }[];
    };
    expect(cell.dependencies.map((d) => d.stackName)).toContain('jobdeputy-dev-web-dns');
  });

  it('keeps managed login on the prefix domain for personal stacks (#111)', () => {
    personal.resourceCountIs('AWS::Cognito::UserPoolDomain', 1);
    personal.resourceCountIs('AWS::CertificateManager::Certificate', 0);
    const authDomain = JSON.stringify(personal.findOutputs('AuthDomain'));
    expect(authDomain).toMatch(/https:\/\/.*AuthUserPoolDomain.*\.amazoncognito\.com/);
    expect(personal.findOutputs('SignInDomain')).toEqual({});
    personal.hasOutput('WebCallbackUrls', {
      Value: `${LOCAL_WEB_ORIGIN}${WEB_SIGN_IN_CALLBACK_PATH}`,
    });
  });

  it('gives Claude Code its own client, the only one returning to localhost, and its own platform (#243)', () => {
    const clients = Object.values(t.findResources('AWS::Cognito::UserPoolClient'));
    const byName = (name: string) => clients.find((c) => c.Properties.ClientName === name);
    expect(byName('mcp')?.Properties.CallbackURLs).toEqual([
      'https://claude.ai/api/mcp/auth_callback',
      'https://claude.com/api/mcp/auth_callback',
    ]);
    const code = byName('claude-code')?.Properties;
    expect(code?.CallbackURLs).toEqual(['http://localhost:47823/callback']);
    expect(code?.GenerateSecret).toBe(false);
    expect(code?.AllowedOAuthFlows).toEqual(['code']);
    // The MCP server takes its tokens, as the claude-code platform (its own grant).
    const mcp = Object.values(t.findResources('AWS::Lambda::Function')).find(
      (f) => f.Properties.Environment?.Variables?.MCP_CLIENT_IDS !== undefined,
    )?.Properties.Environment.Variables;
    const parts = (mcp?.AGENT_CLIENTS['Fn::Join'][1] ?? []) as unknown[];
    const at = parts.findIndex((p) =>
      String((p as { Ref?: string }).Ref).startsWith('AuthUserPoolClaudeCodeClient'),
    );
    expect(at).toBeGreaterThanOrEqual(0);
    expect(String(parts[at + 1])).toMatch(/^=claude-code(,|$)/);
    expect(JSON.stringify(mcp?.MCP_CLIENT_IDS)).toContain('AuthUserPoolClaudeCodeClient');
  });

  it('gives every other MCP app one shared client and platform, generic (#246)', () => {
    const clients = Object.values(t.findResources('AWS::Cognito::UserPoolClient'));
    const generic = clients.find((c) => c.Properties.ClientName === 'mcp-generic')?.Properties;
    expect(generic?.CallbackURLs).toEqual([...GENERIC_MCP_CALLBACK_URLS]);
    expect(generic?.GenerateSecret).toBe(false);
    expect(generic?.AllowedOAuthFlows).toEqual(['code']);
    const mcp = Object.values(t.findResources('AWS::Lambda::Function')).find(
      (f) => f.Properties.Environment?.Variables?.MCP_CLIENT_IDS !== undefined,
    )?.Properties.Environment.Variables;
    const parts = (mcp?.AGENT_CLIENTS['Fn::Join'][1] ?? []) as unknown[];
    const at = parts.findIndex((p) =>
      String((p as { Ref?: string }).Ref).startsWith('AuthUserPoolGenericMcpClient'),
    );
    expect(at).toBeGreaterThanOrEqual(0);
    expect(String(parts[at + 1])).toMatch(/^=generic(,|$)/);
    expect(JSON.stringify(mcp?.MCP_CLIENT_IDS)).toContain('AuthUserPoolGenericMcpClient');
    t.hasOutput('GenericMcpClientId', {});
  });

  it('admits the apps’ own client documents, each as its platform’s client, by exact address (#582)', () => {
    const clients = t.findResources('AWS::Cognito::UserPoolClient');
    const policies = Object.entries(t.findResources('AWS::Cognito::CIMDPolicy'));
    const rows = policies.map(([, p]) => [
      p.Properties.PolicyName,
      clients[(p.Properties.ClientId as { Ref: string }).Ref]?.Properties.ClientName,
      p.Properties.URLPatterns,
    ]);
    // One policy per platform, on that platform's own client: its scopes and its grant.
    expect(rows.sort()).toEqual([
      ['claude', 'mcp', ['https://claude.ai/oauth/mcp-oauth-client-metadata']],
      ['claude-code', 'claude-code', ['https://claude.ai/oauth/claude-code-client-metadata']],
      // #586: Codex's, on the shared client too, in a policy of their own (five addresses a
      // policy at most): the one it has for every server, and the one for this server.
      // Not the one Codex has for every server: #586's code review (see `CLIENT_DOCUMENTS`).
      ['codex', 'mcp-generic', [DEV_CODEX]],
      [
        'generic',
        'mcp-generic',
        [
          'https://vscode.dev/oauth/client-metadata.json',
          'https://insiders.vscode.dev/oauth/client-metadata.json',
        ],
      ],
    ]);
    // #586's security review: Zed's document is held out. Zed signs in for whatever server the
    // server's own metadata names, unchecked, so a server someone added to Zed could be handed a
    // token that works here. Admit it only once Zed checks (see `CLIENT_DOCUMENTS`).
    expect(JSON.stringify(t.toJSON())).not.toContain('zed.dev');
    const admitted = [...CLIENT_DOCUMENTS.map((d) => d.url), DEV_CODEX];
    expect(rows.flatMap((r) => r[2] as string[]).sort()).toEqual([...admitted].sort());
    // Cognito keeps its copy of a document for a day, the shortest it allows: the figure
    // decision 0023 and security.md give for how late a publisher's change reaches us.
    expect(policies.map(([, p]) => p.Properties.CacheDuration)).toEqual(Array(4).fill(86_400));
    // A policy holds five addresses at most, a pool ten policies.
    expect(rows.every((r) => (r[2] as string[]).length <= 5)).toBe(true);
    // One change to the pool at a time: after managed login's last change, then each in turn.
    const ids = policies.map(([id]) => id);
    const after = policies.map(([, p]) => [p.DependsOn].flat() as string[]);
    expect(after.every((deps) => deps.length === 1)).toBe(true);
    expect(after.filter(([dep]) => ids.includes(dep as string))).toHaveLength(3);
    expect(after.filter(([dep]) => /SsoSession[0-9A-F]{8}$/.test(dep as string))).toHaveLength(1);
    // The MCP server takes a document's address as its token's client, as that platform.
    const mcp = Object.values(t.findResources('AWS::Lambda::Function')).find(
      (f) => f.Properties.Environment?.Variables?.MCP_CLIENT_IDS !== undefined,
    )?.Properties.Environment.Variables;
    const agents = JSON.stringify(mcp?.AGENT_CLIENTS);
    const accepted = JSON.stringify(mcp?.MCP_CLIENT_IDS);
    for (const { url, platform } of [
      ...CLIENT_DOCUMENTS,
      { url: DEV_CODEX, platform: 'generic' },
    ]) {
      expect(agents).toMatch(new RegExp(`${url.replaceAll('.', '\\.')}=${platform}(,|")`));
      expect(accepted).toContain(url);
    }
    // Named in an output, so the integration tests ask a deployed stack for each.
    t.hasOutput('ClientDocuments', { Value: admitted.join(',') });
    // Prod's US cell the same. Clients are never registered at run time, on either shared stage.
    const prod = Template.fromStack(
      buildApp({ stage: 'prod', env: {} }).node.findChild('jobdeputy-prod-iad') as never,
    );
    prod.resourceCountIs('AWS::Cognito::CIMDPolicy', 4);
    // #586: prod's own Codex document, never dev's (its server has another address).
    expect(JSON.stringify(prod.toJSON())).toContain(PROD_CODEX);
    expect(JSON.stringify(prod.toJSON())).not.toContain(DEV_CODEX);
    for (const template of [t, prod]) {
      const pool = Object.values(template.findResources('AWS::Cognito::UserPool'))[0];
      expect(pool?.Properties).not.toHaveProperty('DcrConfiguration');
    }
  });

  it('finds Codex’s document for a server from the server’s address, as Codex does (#586)', () => {
    // The two below are what OpenAI serves for our two servers (each read on 2026-12-19: its
    // `client_id` is its own address, and it returns to `/callback/<the ID>` on a loopback port).
    expect(codexCallbackId('https://api.dev.jobdeputy.com/mcp')).toBe('vZavSzYCkq-_');
    expect(codexCallbackId('https://api.jobdeputy.com/mcp')).toBe('dNyoyMwpjVSQ');
    // The whole address, as a URL parser writes it: a fragment is no part of it, the path is.
    expect(codexCallbackId('HTTPS://API.jobdeputy.com/mcp#x')).toBe('dNyoyMwpjVSQ');
    expect(codexCallbackId('https://api.jobdeputy.com/mcp/')).not.toBe('dNyoyMwpjVSQ');
    // The address hashed for the stack is the one its resource server, its metadata and the
    // Connect page all give (`mcpUrl` in the cell stack): Codex hashes what the person pasted.
    const server = Object.values(
      t.findResources('AWS::Cognito::UserPoolResourceServer', {
        Properties: { Name: 'JobDeputy MCP server' },
      }),
    )[0]?.Properties.Identifier as string;
    expect(DEV_CODEX).toBe(codexClientDocument(codexCallbackId(server)).url);
  });

  it('admits no Codex document for one server where AWS picks the address at deploy time (#586)', () => {
    // A personal stack has no API domain: its address isn't known as the stack is built, so
    // the document Codex would ask for can't be named. The rest are admitted as on dev.
    const mine = Template.fromStack(
      buildApp({ stage: 'dev', env: {}, owner: 'alice' }).node.findChild(
        'jobdeputy-dev-alice-iad',
      ) as never,
    );
    const patterns = Object.values(mine.findResources('AWS::Cognito::CIMDPolicy')).flatMap(
      (p) => p.Properties.URLPatterns as string[],
    );
    expect([...patterns].sort()).toEqual(CLIENT_DOCUMENTS.map((d) => d.url).sort());
    expect(patterns.filter((url) => codexCallbackIdOf(url) !== undefined)).toEqual([]);
    mine.hasOutput('ClientDocuments', { Value: CLIENT_DOCUMENTS.map((d) => d.url).join(',') });
  });

  it('admits no client document on a PR stack, whose pool is shared (#582, 0026)', () => {
    const pr = Template.fromStack(
      buildApp({ stage: 'dev', env: {}, owner: 'pr123' }).node.findChild(
        'jobdeputy-dev-pr123-iad',
      ) as never,
    );
    pr.resourceCountIs('AWS::Cognito::CIMDPolicy', 0);
    expect(pr.findOutputs('ClientDocuments')).toEqual({});
    expect(JSON.stringify(pr.toJSON())).not.toContain('client-metadata');
    expect(JSON.stringify(pr.toJSON())).not.toContain('chatgpt.com');
  });

  it('lets the API accept tokens from the web, extension, (dev) tests and monitor clients only', () => {
    const authorizer = Object.values(t.findResources('AWS::ApiGatewayV2::Authorizer'))[0];
    const audience = authorizer?.Properties.JwtConfiguration.Audience as { Ref: string }[];
    expect(audience.map((ref) => ref.Ref.replace(/[0-9A-F]{8}$/, '')).sort()).toEqual(
      [
        'AuthUserPoolExtensionClient',
        'AuthUserPoolMonitorClient',
        'AuthUserPoolTestsClient',
        'AuthUserPoolWebClient',
      ].sort(),
    );
  });

  it('has a tests client only in dev, and protects prod pools from deletion', () => {
    // The web app, the extension, the MCP server (#122), Claude Code's (#243), other apps' (#246),
    // the tests, and the monitor (#250).
    t.resourceCountIs('AWS::Cognito::UserPoolClient', 7);
    const prod = buildApp({ stage: 'prod', env: {} }).node.findChild('jobdeputy-prod-lhr');
    const pt = Template.fromStack(prod as never);
    // #54: prod trusts only the store item's ID (the dev key is public); none yet, so prod has
    // no extension client, managed login, or branding until the store item exists. The web app's
    // client and the monitor's (#250).
    pt.resourceCountIs('AWS::Cognito::UserPoolClient', 2);
    pt.resourceCountIs('AWS::Cognito::UserPoolDomain', 0);
    pt.resourceCountIs('AWS::Cognito::ManagedLoginBranding', 0);
    pt.hasResource('AWS::Cognito::UserPool', {
      Properties: Match.objectLike({ DeletionProtection: 'ACTIVE' }),
      DeletionPolicy: 'Retain',
    });
  });
});

describe('least privilege (T04)', () => {
  const t = devTemplate();

  function actionsFor(logicalIdPrefix: string): string[] {
    const policies = Object.entries(t.findResources('AWS::IAM::Policy')).filter(([id]) =>
      id.startsWith(logicalIdPrefix),
    );
    expect(policies.length).toBeGreaterThan(0);
    return policies.flatMap(([, p]) =>
      p.Properties.PolicyDocument.Statement.flatMap((s: { Action: string | string[] }) =>
        [s.Action].flat(),
      ),
    );
  }

  it('registers the MCP server as a resource server, its identifier the server’s URL (#122)', () => {
    // Claude sends that URL as `resource`; without it, managed login refuses the code.
    const servers = t.findResources('AWS::Cognito::UserPoolResourceServer', {
      Properties: { Name: 'JobDeputy MCP server' },
    });
    expect(Object.keys(servers)).toHaveLength(1);
    const identifier = Object.values(servers)[0]?.Properties.Identifier;
    // #359: the API's own address (api.<site>) and then exactly "/mcp".
    expect(identifier).toBe('https://api.dev.jobdeputy.com/mcp');
    // The server advertises exactly that identifier (one value, never two that could differ).
    const [mcp] = Object.values(t.findResources('AWS::Lambda::Function')).filter(
      (f) => f.Properties.Environment?.Variables?.MCP_CLIENT_IDS,
    );
    expect(mcp?.Properties.Environment.Variables.MCP_RESOURCE).toEqual(identifier);
  });

  it('offers the practice interview’s tool in dev, not in prod (#157)', () => {
    const prod = Template.fromStack(
      buildApp({ stage: 'prod', env: {} }).node.findChild('jobdeputy-prod-iad') as never,
    );
    const switchOf = (template: Template) =>
      Object.values(template.findResources('AWS::Lambda::Function'))
        .map((f) => f.Properties.Environment?.Variables)
        .filter((env) => env?.MCP_CLIENT_IDS)
        .map((env) => env.INTERVIEW_PACKET);
    expect(switchOf(t)).toEqual(['on']);
    expect(switchOf(prod)).toEqual([undefined]);
    expect(STAGES.prod.interviewPacket).toBe(false);
  });

  it('has a note on each application in dev, not in prod: the API and the web app (#1021)', () => {
    const prod = Template.fromStack(
      buildApp({ stage: 'prod', env: {} }).node.findChild('jobdeputy-prod-iad') as never,
    );
    const jobsApi = (template: Template) =>
      Object.entries(template.findResources('AWS::Lambda::Function'))
        .filter(([id]) => id.startsWith('JobsApi'))
        .map(([, f]) => f.Properties.Environment.Variables.APPLICATION_NOTES);
    const webConfig = (template: Template) =>
      JSON.stringify(
        Object.values(template.findResources('AWS::SSM::Parameter')).find((p) =>
          String(p.Properties.Name).endsWith('/web-sign-in'),
        )?.Properties.Value,
      );
    expect(jobsApi(t)).toEqual(['on']);
    expect(webConfig(t)).toContain('\\"applicationNotes\\":true');
    expect(jobsApi(prod)).toEqual([undefined]);
    expect(JSON.stringify(prod.toJSON())).not.toMatch(/APPLICATION_NOTES|applicationNotes/);
    expect(STAGES.prod.applicationNotes).toBe(false);
  });

  it('lets a job be put aside in dev, not in prod: the API and the web app (#1037)', () => {
    const prod = Template.fromStack(
      buildApp({ stage: 'prod', env: {} }).node.findChild('jobdeputy-prod-iad') as never,
    );
    const jobsApi = (template: Template) =>
      Object.entries(template.findResources('AWS::Lambda::Function'))
        .filter(([id]) => id.startsWith('JobsApi'))
        .map(([, f]) => f.Properties.Environment.Variables.PUT_ASIDE);
    const webConfig = (template: Template) =>
      JSON.stringify(
        Object.values(template.findResources('AWS::SSM::Parameter')).find((p) =>
          String(p.Properties.Name).endsWith('/web-sign-in'),
        )?.Properties.Value,
      );
    expect(jobsApi(t)).toEqual(['on']);
    expect(webConfig(t)).toContain('\\"putAside\\":true');
    expect(jobsApi(prod)).toEqual([undefined]);
    expect(JSON.stringify(prod.toJSON())).not.toMatch(/PUT_ASIDE|putAside/);
    expect(STAGES.prod.putAside).toBe(false);
  });

  it('lets the MCP server read the search settings and roles, and write only those (#498, #615)', () => {
    const onPreferences = Object.entries(t.findResources('AWS::IAM::Policy'))
      .filter(([id]) => id.startsWith('McpApi'))
      .flatMap(
        ([, policy]) => policy.Properties.PolicyDocument.Statement as Record<string, unknown>[],
      )
      .filter((st) => JSON.stringify(st.Resource).includes('PreferencesTable'));
    expect(
      onPreferences
        .filter((st) => !st.Condition)
        .flatMap((st) => [st.Action].flat())
        .sort(),
    ).toEqual(['dynamodb:DeleteItem', 'dynamodb:GetItem', 'dynamodb:Query']);
    // #615 save_search_settings and save_target_roles: a put only with those items' attributes
    // (the delete's own condition keeps it to roles: PreferencesRepository.deleteRole).
    expect(onPreferences.filter((st) => st.Condition)).toMatchObject([
      {
        Action: 'dynamodb:PutItem',
        Condition: {
          'ForAllValues:StringEquals': { 'dynamodb:Attributes': [...PREFERENCE_ATTRIBUTES] },
        },
      },
    ]);
    // Never the AI model's setting or the crawl limits, which share the table.
    for (const other of ['defaultSource', 'dailyLimit', 'companyJobsLimit']) {
      expect(PREFERENCE_ATTRIBUTES).not.toContain(other);
    }
  });

  it('lets the MCP server read, change a stage, start a search and save a draft with no AI, never reading or decrypting a key (#122, #240, #273)', () => {
    const actions = [...new Set(actionsFor('McpApi'))].sort();
    expect(actions).toEqual([
      'cognito-idp:AdminGetUser',
      'dynamodb:BatchGetItem',
      // #236 (0027): the grant's write guard, inside each agent write's transaction.
      'dynamodb:ConditionCheckItem',
      // #615 save_target_roles: a role removed (preferences only, below).
      'dynamodb:DeleteItem',
      'dynamodb:GetItem',
      // #122 write tools (0023, amended 2026-11-29): set_application_stage's own transaction.
      'dynamodb:PutItem',
      'dynamodb:Query',
      'dynamodb:UpdateItem',
      // get_tailoring (#122): a version's own files, below.
      's3:GetObject',
      // #608: the catalog's published files alone (below).
      's3:ListBucket',
      'ssm:GetParameter',
    ]);
    // No KMS at all: never the self-ID answers (`VOLUNTARY`, encrypted with the cell's key), so
    // application_packet (#273) can't carry them, whatever its code does.
    expect(actions.some((action) => action.startsWith('kms:'))).toBe(false);
    // Its writes reach only the stage change's tables (the job, its audit entry, the APPLIED#
    // usage item, the versions it was applied with), a document only in `appliedJobIds`, and
    // (find_jobs, 0023 amended 2026-11-29) a search's own (the crawl and the page it claims).
    const statements = Object.entries(t.findResources('AWS::IAM::Policy'))
      .filter(([id]) => id.startsWith('McpApi'))
      .flatMap(
        ([, policy]) => policy.Properties.PolicyDocument.Statement as Record<string, unknown>[],
      );
    const writes = statements.filter((st) =>
      [st.Action].flat().some((a) => a === 'dynamodb:PutItem' || a === 'dynamodb:UpdateItem'),
    );
    const tables = new Set(
      writes.flatMap((st) => JSON.stringify(st.Resource).match(/(\w+)Table[0-9A-F]{8}/g) ?? []),
    );
    expect([...tables].map((id) => id.replace(/Table[0-9A-F]{8}$/, '')).sort()).toEqual([
      'AgentGrants',
      'Audit',
      'Crawls',
      'Documents',
      'Jobs',
      'Preferences',
      'Sources',
      'Usage',
      'Users',
    ]);
    // #273 save_skills and save_answers: users only as an update of a profile's skills or the
    // questions' entries, never a put or a delete
    // (a put could replace any item, self-ID's or the deletion marker included).
    const userWrites = writes.filter((st) => JSON.stringify(st.Resource).includes('UsersTable'));
    expect(userWrites.map((st) => ({ action: st.Action, condition: st.Condition }))).toEqual([
      {
        action: 'dynamodb:UpdateItem',
        condition: {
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
      },
    ]);
    expect(
      statements.filter(
        (st) =>
          JSON.stringify(st.Resource).includes('UsersTable') &&
          [st.Action].flat().some((a) => a === 'dynamodb:PutItem' || a === 'dynamodb:DeleteItem'),
      ),
    ).toEqual([]);
    // A DELETION item starts the account's deletion only with `status` `queued` (and carries
    // the `username`): neither is ever an attribute this update may set.
    for (const st of userWrites) {
      const condition = st.Condition as {
        'ForAllValues:StringEquals': { 'dynamodb:Attributes': string[] };
      };
      const attributes = condition['ForAllValues:StringEquals']['dynamodb:Attributes'];
      expect(attributes).not.toContain('status');
      expect(attributes).not.toContain('username');
    }
    // Documents: an update only in `appliedJobIds` (a stage change), and (#273 save_drafts) a put
    // only with a queued version's own attributes. Never a delete.
    const documentWrites = writes.filter((st) =>
      JSON.stringify(st.Resource).includes('DocumentsTable'),
    );
    expect(documentWrites.map((st) => ({ action: st.Action, condition: st.Condition }))).toEqual(
      expect.arrayContaining([
        {
          action: 'dynamodb:UpdateItem',
          condition: {
            'ForAllValues:StringEquals': {
              'dynamodb:Attributes': ['userId', 'documentId', 'appliedJobIds', 'pruningAt'],
            },
            StringEqualsIfExists: { 'dynamodb:ReturnValues': 'NONE' },
          },
        },
      ]),
    );
    // #273: an assistant's draft is a queued version with these attributes alone, never
    // `aiSource` or `platformRun` (#240: no tool starts AI work, whatever the server's code does).
    expect(
      documentWrites
        .filter((st) => [st.Action].flat().includes('dynamodb:PutItem'))
        .map((st) => ({ action: st.Action, condition: st.Condition })),
    ).toEqual([
      {
        action: 'dynamodb:PutItem',
        condition: {
          'ForAllValues:StringEquals': {
            'dynamodb:Attributes': [...TAILORING_DRAFT_ATTRIBUTES],
          },
          StringEqualsIfExists: { 'dynamodb:ReturnValues': 'NONE' },
        },
      },
    ]);
    expect(TAILORING_DRAFT_ATTRIBUTES).not.toContain('aiSource');
    expect(TAILORING_DRAFT_ATTRIBUTES).not.toContain('platformRun');
    // No other write on documents (an unconditioned put or update would undo both limits).
    expect(documentWrites).toHaveLength(2);
    // #236 (0027): grants are written in `lastUsedOn` alone (with the keys), never put or
    // deleted, so no bug or injected call here can make, widen or revive one.
    const grantWrites = statements.filter(
      (st) =>
        JSON.stringify(st.Resource).includes('AgentGrantsTable') &&
        [st.Action]
          .flat()
          .some(
            (a) =>
              !['dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:ConditionCheckItem'].includes(
                a as string,
              ),
          ),
    );
    expect(grantWrites.map((st) => ({ action: st.Action, condition: st.Condition }))).toEqual([
      {
        action: 'dynamodb:UpdateItem',
        condition: {
          'ForAllValues:StringEquals': { 'dynamodb:Attributes': ['userId', 'sk', 'lastUsedOn'] },
          StringEqualsIfExists: { 'dynamodb:ReturnValues': 'NONE' },
        },
      },
    ]);
    // And no KMS key on it (the AWS-owned key, 0027).
    t.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'jobdeputy-dev-iad-agent-grants',
      KeySchema: [
        { AttributeName: 'userId', KeyType: 'HASH' },
        { AttributeName: 'sk', KeyType: 'RANGE' },
      ],
      SSESpecification: Match.absent(),
      StreamSpecification: Match.absent(),
    });
    // S3: a tailored version's résumé JSON, PDF and DOCX, and (#273, application_packet and
    // get_cover_letter) a cover letter's JSON, PDF and DOCX, and (#273, get_tailoring_packet) a
    // résumé's structured copy, read only; never an upload or a résumé's text.
    const s3 = statements.filter((st) =>
      ([st.Action].flat() as string[]).some((a) => a.startsWith('s3:')),
    );
    // #608 (search_jobs): the catalog's published files, read, and only their prefix listed;
    // never a description, the archive or a visit's files.
    const ofCatalog = (st: Record<string, unknown>) =>
      JSON.stringify(st).includes('catalog/snapshots/v1/*');
    const catalog = s3.filter(ofCatalog);
    expect(catalog.map((st) => ({ action: st.Action, condition: st.Condition }))).toEqual([
      { action: 's3:GetObject', condition: undefined },
      {
        action: 's3:ListBucket',
        condition: { StringLike: { 's3:prefix': ['catalog/snapshots/v1/*'] } },
      },
    ]);
    expect(JSON.stringify(catalog[0]?.Resource)).toContain('/catalog/snapshots/v1/*');
    expect(JSON.stringify(s3).match(/catalog\/[a-z]+/g)).toEqual([
      'catalog/snapshots',
      'catalog/snapshots',
    ]);
    const reads = s3.filter((st) => !ofCatalog(st));
    // Every other S3 statement: GetObject alone, on those derived files alone.
    expect(reads.flatMap((st) => [st.Action].flat())).toEqual(['s3:GetObject']);
    const files = JSON.stringify(reads.map((st) => st.Resource));
    for (const file of [
      '/resume.json',
      '/resume.pdf',
      '/resume.docx',
      '/letter.json',
      '/letter.pdf',
      '/letter.docx',
      '/documents/*/structured-*',
    ]) {
      expect(files).toContain(file);
    }
    expect(files).not.toMatch(/original|text\.txt|scanned/);
    // Every resource is under the derived prefix (no upload, scanned or not).
    for (const st of reads) {
      for (const r of [st.Resource].flat()) expect(JSON.stringify(r)).toContain('derived/users/');
    }
    // #240 (0027): nothing on the person's own AI keys (an agent never uses them).
    const aiKeys = Object.keys(t.findResources('AWS::DynamoDB::Table')).find((id) =>
      id.startsWith('AiKeysTable'),
    );
    expect(aiKeys).toBeDefined();
    expect(statements.filter((st) => JSON.stringify(st.Resource).includes(String(aiKeys)))).toEqual(
      [],
    );
  });

  it('lets the reports API put only a report in its own table, count it, audit it, and alert (#164, 0024)', () => {
    expect([...new Set(actionsFor('ReportsApi'))].sort()).toEqual([
      'dynamodb:GetItem',
      'dynamodb:PutItem',
      'dynamodb:UpdateItem',
      'sns:Publish',
    ]);
    const statements = Object.entries(t.findResources('AWS::IAM::Policy'))
      .filter(([id]) => id.startsWith('ReportsApi'))
      .flatMap(
        ([, policy]) => policy.Properties.PolicyDocument.Statement as Record<string, unknown>[],
      );
    const puts = statements.filter((st) =>
      [st.Action].flat().some((a) => a === 'dynamodb:PutItem'),
    );
    // Reports (its own table: it can write no profile or deletion record), its own attributes;
    // audit, its entry. Users is only read (the deletion record).
    const onReports = puts.find((st) => JSON.stringify(st.Resource).includes('ReportsTable'));
    expect(onReports?.Condition).toEqual({
      'ForAllValues:StringEquals': { 'dynamodb:Attributes': [...REPORT_ATTRIBUTES] },
      StringEqualsIfExists: { 'dynamodb:ReturnValues': 'NONE' },
    });
    expect(
      puts.map((st) => JSON.stringify(st.Resource).match(/(\w+)Table[0-9A-F]{8}/)?.[1]).sort(),
    ).toEqual(['Audit', 'Reports']);
    // Its one update: the day's count, in its own table (never usage, never an allowance).
    const updates = statements.filter((st) => [st.Action].flat().includes('dynamodb:UpdateItem'));
    expect(updates).toHaveLength(1);
    expect(JSON.stringify(updates[0]?.Resource)).toContain('ReportsTable');
    expect(updates[0]?.Condition).toEqual({
      'ForAllValues:StringEquals': { 'dynamodb:Attributes': [...REPORT_DAY_ATTRIBUTES] },
      StringEqualsIfExists: { 'dynamodb:ReturnValues': 'NONE' },
    });
    expect(JSON.stringify(statements)).not.toContain('UsageTable');
    // Its one topic: the cell's alarm topic (the alert email).
    const publish = statements.find((st) => [st.Action].flat().includes('sns:Publish'));
    expect(JSON.stringify(publish?.Resource)).toContain('Alarms');
  });

  it('gives each function only the DynamoDB calls it makes', () => {
    const api = actionsFor('PingApiFn').filter((a) => a.startsWith('dynamodb:'));
    // Ping table: PutItem and GetItem; users: GetItem (the T12 deletion check).
    expect([...new Set(api)].sort()).toEqual(['dynamodb:GetItem', 'dynamodb:PutItem']);
    const worker = actionsFor('PingWorkerFn').filter((a) => a.startsWith('dynamodb:'));
    for (const broad of ['dynamodb:Scan', 'dynamodb:Query', 'dynamodb:BatchWriteItem']) {
      expect(worker).not.toContain(broad);
    }
  });

  it('lets /me read the user and record a deletion request, and nothing else', () => {
    expect([...new Set(actionsFor('MeApiFn'))].sort()).toEqual([
      'cognito-idp:AdminGetUser',
      'dynamodb:GetItem',
      'dynamodb:PutItem',
    ]);
  });

  it('gives the profile API only the calls it makes on its tables', () => {
    expect([...new Set(actionsFor('ProfileApiFn'))].sort()).toEqual([
      'cognito-idp:AdminGetUser',
      'dynamodb:DeleteItem',
      'dynamodb:GetItem',
      'dynamodb:PutItem',
      'dynamodb:Query',
      // Only on usage: the role counter (exact cap under concurrent creates).
      'dynamodb:UpdateItem',
      // #53: only for voluntary answers (condition tested in ai-keys.test.ts).
      'kms:Decrypt',
      'kms:Encrypt',
      // #546: only the daily picks email's signing key, to check its unsubscribe links.
      'ssm:GetParameter',
    ]);
    const updates = Object.entries(t.findResources('AWS::IAM::Policy'))
      .filter(([id]) => id.startsWith('ProfileApiFn'))
      .flatMap(
        ([, p]) =>
          p.Properties.PolicyDocument.Statement as {
            Action: string | string[];
            Resource: unknown;
          }[],
      )
      .filter((st) => [st.Action].flat().includes('dynamodb:UpdateItem'));
    expect(JSON.stringify(updates.map((u) => u.Resource))).toMatch(/UsageTable/);
    expect(JSON.stringify(updates.map((u) => u.Resource))).not.toMatch(
      /UsersTable|PreferencesTable/,
    );
    // Query and DeleteItem (roles) only on preferences; users is get and put only.
    const policy = Object.entries(t.findResources('AWS::IAM::Policy')).find(([id]) =>
      id.startsWith('ProfileApiFn'),
    )?.[1];
    const statements = policy?.Properties.PolicyDocument.Statement as {
      Action: string | string[];
      Resource: unknown;
    }[];
    const users = statements.find((s) => JSON.stringify(s.Resource).includes('UsersTable'));
    expect([users?.Action].flat().sort()).toEqual(['dynamodb:GetItem', 'dynamodb:PutItem']);
  });

  it('keys user tables by userId and sk, with backups only in prod', () => {
    for (const name of ['jobdeputy-dev-iad-users', 'jobdeputy-dev-iad-preferences']) {
      t.hasResourceProperties('AWS::DynamoDB::Table', {
        TableName: name,
        KeySchema: [
          { AttributeName: 'userId', KeyType: 'HASH' },
          { AttributeName: 'sk', KeyType: 'RANGE' },
        ],
        PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: false },
      });
    }
    const prod = buildApp({ stage: 'prod', env: {} }).node.findChild('jobdeputy-prod-iad');
    Template.fromStack(prod as never).hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'jobdeputy-prod-iad-users',
      PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: true },
    });
  });
});

describe('HTTP API (T04)', () => {
  const t = devTemplate();

  it("lets the extension's tokens reach only the routes it uses (#54, decision 0020)", () => {
    const routes = Object.entries(t.findResources('AWS::ApiGatewayV2::Route')).filter(
      ([id, r]) => !id.startsWith('TestSiteApi') && r.Properties.AuthorizationType === 'JWT',
    );
    const keys = routes.map(([, r]) => r.Properties.RouteKey as string);
    // Every route the extension may call exists (a typo would quietly lock it out).
    for (const key of EXTENSION_API_ROUTES) expect(keys).toContain(key);
    for (const [, route] of routes) {
      const { RouteKey, AuthorizationScopes } = route.Properties;
      if (EXTENSION_API_ROUTES.includes(RouteKey))
        expect(AuthorizationScopes, RouteKey).toBeUndefined();
      else expect(AuthorizationScopes, RouteKey).toEqual([WEB_SCOPE]);
    }
    expect(keys).toContain('DELETE /me');
  });

  it("outputs the documents' download origin for the extension's host permission (#54 PR C)", () => {
    const [bucket] = Object.keys(t.findResources('AWS::S3::Bucket')).filter((id) =>
      id.startsWith('DocumentsBucket'),
    );
    expect(bucket).toBeDefined();
    expect(t.findOutputs('DocumentsOrigin').DocumentsOrigin?.Value).toEqual({
      'Fn::Join': ['', ['https://', { 'Fn::GetAtt': [bucket, 'RegionalDomainName'] }]],
    });
  });

  it("lets the extension's tokens only read, but for the writes named here (#54, decision 0020)", () => {
    // Each write is a decision of its own. PR D's one records an application (the API takes only
    // EXTENSION_STAGE_CHANGE from an extension token). #119's adds new answers only (aligned
    // 2026-11-28: "Save N new answers", never a change or delete).
    // #118's adds details only where the profile has none (aligned 2026-11-28).
    // #160's asks for AI drafts on the person's click (aligned 2026-11-28: one AI run a click):
    // it writes only the run, never the profile or the person's saved answers.
    // #164's sends the person's own report of a problem (decided 2026-11-29 on the issue).
    const writes: string[] = [
      'PUT /me/jobs/{jobId}/stage',
      'POST /me/questions/answers',
      'POST /me/profile/fill-ins',
      'POST /me/answer-drafts',
      'POST /me/reports',
    ];
    expect(EXTENSION_API_ROUTES.filter((route) => !route.startsWith('GET '))).toEqual(writes);
  });

  it('makes agents need a grant on every stack (#238, #242)', () => {
    const prod = Template.fromStack(
      buildApp({ stage: 'prod', env: {} }).node.findChild('jobdeputy-prod-iad') as never,
    );
    for (const template of [t, prod]) {
      const mcp = Object.values(template.findResources('AWS::Lambda::Function')).filter(
        (f) => f.Properties.Environment?.Variables?.MCP_CLIENT_IDS !== undefined,
      );
      for (const f of mcp) expect(f.Properties.Environment.Variables.AGENT_GRANTS).toBe('enforce');
    }
    // The shared dev stack has one to check (a prod one comes with its web app's sign-in).
    expect(
      Object.values(t.findResources('AWS::Lambda::Function')).some(
        (f) => f.Properties.Environment?.Variables?.AGENT_GRANTS === 'enforce',
      ),
    ).toBe(true);
  });

  it('keeps a query of agents’ calls by outcome, with no custom metric or alarm (#242, 0005)', () => {
    const [query] = Object.values(t.findResources('AWS::Logs::QueryDefinition')).filter((q) =>
      String(q.Properties.Name).endsWith('/agents-by-outcome'),
    );
    expect(query?.Properties.QueryString).toContain('message = "MCP tool call"');
    expect(query?.Properties.QueryString).toContain('by bin(1h) as hour, outcome');
    expect(
      Object.values(t.findResources('AWS::Logs::MetricFilter')).filter((f) =>
        JSON.stringify(f).includes('JobDeputy/Agents'),
      ),
    ).toEqual([]);
  });

  it('lets only the web app reach the grants routes, and only they and the MCP server write grants (#238)', () => {
    const routes = Object.values(t.findResources('AWS::ApiGatewayV2::Route')).filter((r) =>
      String(r.Properties.RouteKey).includes('/me/grants'),
    );
    expect(routes.map((r) => r.Properties.RouteKey).sort()).toEqual([
      'DELETE /me/grants/{platform}',
      'GET /me/grants',
      'PATCH /me/grants/{platform}',
      'POST /me/grants',
      'PUT /me/grants/{platform}/auto-apply',
      'PUT /me/grants/{platform}/auto-apply/rules',
    ]);
    for (const r of routes) expect(r.Properties.AuthorizationScopes).toEqual([WEB_SCOPE]);

    // Every policy, inline or managed; a statement on every table (`*`) counts as on this one.
    const policies = [
      ...Object.entries(t.findResources('AWS::IAM::Policy')),
      ...Object.entries(t.findResources('AWS::IAM::ManagedPolicy')),
    ];
    const grantActions = (id: string) =>
      policies
        .filter(([pid]) => pid === id)
        .flatMap(([, p]) => p.Properties.PolicyDocument.Statement as Record<string, unknown>[])
        .filter((st) => /AgentGrantsTable|"\*"/.test(JSON.stringify(st.Resource ?? '*')))
        .flatMap((st) => [st.Action].flat() as string[]);
    const isWrite = (a: string) =>
      a === '*' ||
      /^dynamodb:(PutItem|UpdateItem|DeleteItem|BatchWriteItem|PartiQL(Insert|Update|Delete))$/.test(
        a,
      ) ||
      (a.startsWith('dynamodb:') && a.includes('*'));
    const byPrefix = (prefix: string) =>
      policies.map(([id]) => id).filter((id) => id.startsWith(prefix));
    // The grants routes put, change and revoke, never delete: a revoke keeps the item.
    expect(byPrefix('GrantsApi').flatMap(grantActions).sort()).toEqual([
      'dynamodb:GetItem',
      'dynamodb:PutItem',
      'dynamodb:Query',
      'dynamodb:UpdateItem',
    ]);
    // Nothing else writes grants but the MCP server (lastUsedOn), account deletion and the dev
    // stacks' test reset (the test accounts' own data): each named by its function, exactly.
    const writers = policies
      .map(([id]) => id)
      .filter((id) => grantActions(id).some(isWrite))
      .map((id) => id.replace(/ServiceRoleDefaultPolicy[0-9A-F]{8}$/, ''))
      .sort();
    expect(writers).toEqual(['DeletionWorkerFn', 'GrantsApiFn', 'McpApiFn', 'TestResetApiFn']);
  });

  it('gives every API route an agent action, and names no route that isn’t there (#237)', () => {
    const keys = Object.entries(t.findResources('AWS::ApiGatewayV2::Route'))
      .filter(
        ([id, r]) => !id.startsWith('TestSiteApi') && r.Properties.AuthorizationType === 'JWT',
      )
      .map(([, r]) => r.Properties.RouteKey as string)
      .sort();
    expect(keys).toEqual(Object.keys(ROUTE_ACTIONS).sort());
  });

  it('takes only the web app’s token on the admin invite routes (#324)', () => {
    const admin = Object.values(t.findResources('AWS::ApiGatewayV2::Route')).filter((r) =>
      String(r.Properties.RouteKey).endsWith(' /admin/invites'),
    );
    expect(admin).toHaveLength(3);
    for (const route of admin) {
      expect(route.Properties.AuthorizationType).toBe('JWT');
      expect(route.Properties.AuthorizationScopes).toEqual([WEB_SCOPE]);
    }
  });

  it('requires a Cognito token on every product API route but the MCP server’s (#122) and the unsubscribe link’s (#546)', () => {
    // The dev test site is a separate API (see below). The product API's only open routes are the
    // MCP server's (decision 0023): its 401 must say where to sign in, so its Lambda checks the
    // token itself (tested in apps/api/test/mcp.test.ts and the integration tests).
    const routes = Object.fromEntries(
      Object.entries(t.findResources('AWS::ApiGatewayV2::Route')).filter(
        ([id]) => !id.startsWith('TestSiteApi'),
      ),
    );
    expect(
      Object.values(routes)
        .map((r) => r.Properties.RouteKey)
        .sort(),
    ).toEqual([
      'DELETE /admin/invites',
      'DELETE /mcp',
      'DELETE /me',
      'DELETE /me/ai-keys/{provider}',
      'DELETE /me/documents/{documentId}',
      'DELETE /me/grants/{platform}',
      // #385: a wrong catalog match removed from a brought job.
      'DELETE /me/jobs/{jobId}/catalog-ref',
      'DELETE /me/roles/{roleId}',
      'GET /.well-known/oauth-protected-resource/mcp',
      'GET /admin/invites',
      // #546: open, checked by the link's signed token.
      'GET /email/unsubscribe',
      'GET /mcp',
      'GET /me',
      'GET /me/ai-keys',
      'GET /me/ai-settings',
      'GET /me/ai-usage',
      'GET /me/answer-drafts/{documentId}',
      'GET /me/applicant',
      'GET /me/applications',
      'GET /me/audit',
      'GET /me/companies',
      'GET /me/cover-letters',
      'GET /me/cover-letters/{documentId}',
      'GET /me/crawl-settings',
      'GET /me/crawls',
      'GET /me/crawls/{crawlId}',
      'GET /me/documents',
      'GET /me/documents/{documentId}',
      'GET /me/documents/{documentId}/education',
      'GET /me/documents/{documentId}/structured',
      'GET /me/employer-links',
      'GET /me/first-jobs',
      'GET /me/grants',
      'GET /me/jobs',
      'GET /me/jobs/{jobId}',
      'GET /me/matches',
      'GET /me/open-jobs',
      'GET /me/own-words',
      'GET /me/preferences/search',
      'GET /me/profile',
      'GET /me/profile/suggestions',
      'GET /me/questions',
      'GET /me/roles',
      'GET /me/skill-answers',
      'GET /me/tailorings',
      'GET /me/tailorings/{documentId}',
      'GET /me/voluntary',
      'GET /ping-jobs/{id}',
      'PATCH /me/grants/{platform}',
      'POST /admin/invites',
      'POST /email/unsubscribe',
      'POST /mcp',
      'POST /me/ai-keys/{provider}/check',
      'POST /me/answer-drafts',
      'POST /me/cover-letters',
      'POST /me/crawls',
      'POST /me/documents',
      'POST /me/drafts/{documentId}/use',
      'POST /me/grants',
      // #385: a job the person brings (a search of one job, in the crawls function).
      'POST /me/jobs',
      'POST /me/profile/fill-ins',
      'POST /me/profile/skills',
      'POST /me/questions/answers',
      // #164: a report of a problem.
      'POST /me/reports',
      'POST /me/roles',
      'POST /me/tailorings',
      'POST /me/tailorings/{documentId}/edits',
      'POST /ping-jobs',
      // #371: dev only; runs the catalog planner's code on its own board (catalog.test.ts).
      'POST /test/catalog-plan',
      // #232: dev only; wipes a fixed test account's own data (test-reset.test.ts).
      'POST /test/reset',
      'PUT /me/ai-keys/{provider}',
      'PUT /me/ai-settings',
      'PUT /me/applicant',
      'PUT /me/crawl-settings',
      'PUT /me/documents/{documentId}',
      'PUT /me/documents/{documentId}/structured',
      'PUT /me/grants/{platform}/auto-apply',
      'PUT /me/grants/{platform}/auto-apply/rules',
      'PUT /me/jobs/{jobId}/follow-up',
      'PUT /me/jobs/{jobId}/sent',
      'PUT /me/jobs/{jobId}/stage',
      'PUT /me/own-words',
      'PUT /me/preferences/search',
      'PUT /me/profile',
      'PUT /me/questions',
      'PUT /me/roles/{roleId}',
      'PUT /me/skill-answers',
      'PUT /me/tailorings/{documentId}/approval',
      'PUT /me/voluntary',
    ]);
    for (const route of Object.values(routes)) {
      const open =
        route.Properties.RouteKey === 'GET /test-site/{page}' ||
        OPEN_ROUTES.includes(route.Properties.RouteKey);
      expect(route.Properties.AuthorizationType, route.Properties.RouteKey).toBe(
        open ? 'NONE' : 'JWT',
      );
    }
    t.hasResourceProperties('AWS::ApiGatewayV2::Authorizer', {
      AuthorizerType: 'JWT',
      IdentitySource: ['$request.header.Authorization'],
    });
  });

  it('deploys every route the API code handles (a handled route without one is unreachable)', () => {
    // Found in T06c: a handler case existed, but no API Gateway route, so the call was a 404.
    const dir = join(REPO_ROOT, 'apps', 'api', 'src');
    const handled = new Set(
      readdirSync(dir)
        .filter((f) => f.endsWith('.ts'))
        .flatMap((f) =>
          [
            ...readFileSync(join(dir, f), 'utf8').matchAll(
              /'((?:GET|POST|PUT|PATCH|DELETE) \/[^']*)'/g,
            ),
          ].map((m) => m[1] as string),
        ),
    );
    const deployed = new Set(
      Object.values(t.findResources('AWS::ApiGatewayV2::Route')).map(
        (r) => r.Properties.RouteKey as string,
      ),
    );
    expect(handled.size).toBeGreaterThan(10);
    expect([...handled].filter((key) => !deployed.has(key))).toEqual([]);
  });

  it('serves the dev test site from its own API, which no alarm watches', () => {
    const apis = Object.entries(t.findResources('AWS::ApiGatewayV2::Api'));
    const site = apis.find(([id]) => id.startsWith('TestSiteApi'));
    expect(site?.[1].Properties.Name).toBe('jobdeputy-dev-iad-test-site');
    const siteRoutes = Object.entries(t.findResources('AWS::ApiGatewayV2::Route')).filter(([id]) =>
      id.startsWith('TestSiteApi'),
    );
    expect(
      siteRoutes.map(([, r]) => [r.Properties.RouteKey, r.Properties.AuthorizationType]),
    ).toEqual([['GET /test-site/{page}', 'NONE']]);
    // Its deliberate 503 ("a site that is down") must never reach an alarm.
    const alarms = JSON.stringify(t.findResources('AWS::CloudWatch::Alarm'));
    expect(alarms).not.toContain(site?.[0] ?? 'missing');
  });

  it('deploys the ping scaffolding in dev stacks only (it keeps user IDs outside the user tables)', () => {
    const prod = Template.fromStack(
      buildApp({ stage: 'prod', env: {} }).node.findChild('jobdeputy-prod-iad') as never,
    );
    const names = (tpl: Template) =>
      Object.values(tpl.findResources('AWS::DynamoDB::Table')).map(
        (r) => r.Properties.TableName as string,
      );
    expect(names(prod).filter((n) => /ping-jobs|idempotency/.test(n))).toEqual([]);
    expect(JSON.stringify(prod.toJSON())).not.toMatch(/ping-jobs|ping-worker|PingPipeline/);
    // #375: the catalog probe calls real boards by hand; never in any prod cell, nor on a PR stack.
    const prodApp = buildApp({ stage: 'prod', env: {} });
    for (const cell of STAGES.prod.cells) {
      const stack = prodApp.node.findChild(`jobdeputy-prod-${cell}`) as never;
      expect(JSON.stringify(Template.fromStack(stack).toJSON())).not.toMatch(/CatalogProbe/);
    }
    const prStack = buildApp({ stage: 'dev', env: {}, owner: 'pr123' }).node.findChild(
      'jobdeputy-dev-pr123-iad',
    ) as never;
    expect(JSON.stringify(Template.fromStack(prStack).toJSON())).not.toMatch(/CatalogProbe/);
    expect(JSON.stringify(t.toJSON())).toMatch(/CatalogProbe/);
    expect(
      names(t)
        .filter((n) => /ping-jobs|idempotency/.test(n))
        .sort(),
    ).toEqual(['jobdeputy-dev-iad-idempotency', 'jobdeputy-dev-iad-ping-jobs']);
  });

  it('has no route without a token in prod but the MCP server’s and the unsubscribe link’s (no test site)', () => {
    const prod = Template.fromStack(
      buildApp({ stage: 'prod', env: {} }).node.findChild('jobdeputy-prod-iad') as never,
    );
    const routes = Object.values(prod.findResources('AWS::ApiGatewayV2::Route'));
    expect(routes.length).toBeGreaterThan(0);
    for (const route of routes) expect(route.Properties.RouteKey).not.toContain('test-site');
    // #305: prod has a site, so the MCP server (#122), which checks its own tokens
    // (docs/security.md), and nothing else.
    expect(
      routes
        .filter((route) => route.Properties.AuthorizationType !== 'JWT')
        .map((route) => route.Properties.RouteKey)
        .sort(),
    ).toEqual(OPEN_ROUTES);
    expect(JSON.stringify(prod.toJSON())).not.toContain('test-site.ts');
    // #373: nor the fake catalog board: no function is told of a test site, and nothing may
    // read or write its lists.
    expect(JSON.stringify(prod.toJSON())).not.toContain('TEST_SITE_URL');
    expect(JSON.stringify(prod.toJSON())).not.toContain('test-fixtures');
    expect(JSON.stringify(prod.toJSON())).not.toContain('CATALOG_VISIT_CHECK');
    // #382: nor does prod's publisher publish a test board, nor may anything but the weekly
    // schedule start its repair.
    expect(JSON.stringify(prod.toJSON())).not.toContain('CATALOG_PUBLISH_TEST_BOARDS');
    expect(JSON.stringify(prod.toJSON())).not.toContain('CATALOG_REPAIR_FUNCTION_NAME');
  });

  it('throttles the dev stage', () => {
    t.hasResourceProperties('AWS::ApiGatewayV2::Stage', {
      StageName: '$default',
      DefaultRouteSettings: { ThrottlingRateLimit: 5, ThrottlingBurstLimit: 10 },
    });
  });

  it("gives prod's limits to a personal stack only when asked, for load tests (#168)", () => {
    const personal = Template.fromStack(
      buildApp({ stage: 'dev', owner: 'load', env: {}, prodThrottle: true }).node.findChild(
        'jobdeputy-dev-load-iad',
      ) as never,
    );
    const [stage] = Object.values(personal.findResources('AWS::ApiGatewayV2::Stage')).filter(
      (r) => r.Properties.StageName === '$default',
    );
    expect(stage?.Properties.DefaultRouteSettings).toEqual({
      ThrottlingRateLimit: STAGE_THROTTLE.prod.rate,
      ThrottlingBurstLimit: STAGE_THROTTLE.prod.burst,
    });
    expect(stage?.Properties.RouteSettings['POST /mcp']).toEqual({
      ThrottlingRateLimit: 10,
      ThrottlingBurstLimit: 20,
    });
    // Never a shared or PR stack: those keep their stage's limits.
    expect(() => buildApp({ stage: 'dev', env: {}, prodThrottle: true })).toThrow(/personal/);
    expect(() => buildApp({ stage: 'dev', owner: 'pr12', env: {}, prodThrottle: true })).toThrow(
      /personal/,
    );
    expect(prodThrottleFromContext(undefined)).toBe(false);
    expect(prodThrottleFromContext('prod')).toBe(true);
    expect(() => prodThrottleFromContext('max')).toThrow(/Unknown throttle/);
  });

  it('holds each route open without a token to its own limit, made after the route (#209)', () => {
    const [id, stage] = Object.entries(t.findResources('AWS::ApiGatewayV2::Stage')).find(
      ([, r]) => r.Properties.StageName === '$default',
    ) ?? [undefined, undefined];
    expect(id).toBeDefined();
    expect(stage?.Properties.RouteSettings).toEqual({
      'POST /mcp': { ThrottlingRateLimit: 2, ThrottlingBurstLimit: 4 },
      'GET /mcp': { ThrottlingRateLimit: 1, ThrottlingBurstLimit: 2 },
      'DELETE /mcp': { ThrottlingRateLimit: 1, ThrottlingBurstLimit: 2 },
      'GET /.well-known/oauth-protected-resource/mcp': {
        ThrottlingRateLimit: 1,
        ThrottlingBurstLimit: 2,
      },
      // #546: a new open route starts small.
      'GET /email/unsubscribe': { ThrottlingRateLimit: 1, ThrottlingBurstLimit: 2 },
      'POST /email/unsubscribe': { ThrottlingRateLimit: 1, ThrottlingBurstLimit: 2 },
    });
    // Each route exists before the stage that names it (else: route not found).
    const routeIds = Object.entries(t.findResources('AWS::ApiGatewayV2::Route'))
      .filter(([, r]) => OPEN_ROUTES.includes(r.Properties.RouteKey))
      .map(([routeId]) => routeId);
    expect(routeIds).toHaveLength(OPEN_ROUTES.length);
    expect(stage?.DependsOn).toEqual(expect.arrayContaining(routeIds));
  });

  it('keeps all open routes together within the stage rate, in prod and dev (#209)', () => {
    for (const stage of ['prod', 'dev'] as const) {
      const limits = [...MCP_OPEN_ROUTES, 'POST /mcp/other'].map((key) =>
        openRouteThrottle(stage, key),
      );
      for (const limit of limits) {
        expect(limit.burst).toBeLessThanOrEqual(STAGE_THROTTLE[stage].burst);
      }
      // Each bucket adds to the stage's, so today's four together stay within its rate.
      const sum = MCP_OPEN_ROUTES.reduce(
        (total, key) => total + openRouteThrottle(stage, key).rate,
        0,
      );
      expect(sum).toBeLessThanOrEqual(STAGE_THROTTLE[stage].rate);
    }
    expect(openRouteThrottle('prod', 'POST /mcp')).toEqual({ rate: 10, burst: 20 });
    // Only the routes named get more; GET /mcp (always 405) and a new open route start small.
    expect(openRouteThrottle('prod', 'GET /mcp')).toEqual({ rate: 2, burst: 4 });
    expect(openRouteThrottle('prod', 'POST /mcp/other')).toEqual({ rate: 2, burst: 4 });
  });

  it('bounds what the open routes can hold of the account’s Lambda concurrency (#209)', () => {
    // A token bucket admits at most burst + rate × T requests in any T seconds, so the open routes
    // can keep at most Σ(burst + rate × timeout) runs of their functions in flight, even if every
    // run hangs to its timeout. The gateway, not a reservation (guards.ts forbids those), is what
    // keeps an anonymous flood off the other functions' share: it must stay well under the 1,000
    // concurrent executions docs/runbooks/prod-launch.md has prod's account request. AWS applies
    // throttles on a best-effort basis (targets, not ceilings), hence the wide margin.
    const ACCOUNT_CONCURRENCY = 1000;
    const worstCase = (template: Template): number => {
      const [stage] = Object.values(template.findResources('AWS::ApiGatewayV2::Stage')).filter(
        (r) => r.Properties.StageName === '$default',
      );
      const settings = stage?.Properties.RouteSettings as Record<
        string,
        { ThrottlingRateLimit: number; ThrottlingBurstLimit: number }
      >;
      // The app's API only (dev's test site is an API of its own, with its own stage).
      const api = JSON.stringify(stage?.Properties.ApiId);
      const routes = Object.values(template.findResources('AWS::ApiGatewayV2::Route')).filter(
        (r) =>
          JSON.stringify(r.Properties.ApiId) === api && r.Properties.AuthorizationType !== 'JWT',
      );
      const integrations = template.findResources('AWS::ApiGatewayV2::Integration');
      const functions = template.findResources('AWS::Lambda::Function');
      expect(routes.map((r) => r.Properties.RouteKey).sort()).toEqual(OPEN_ROUTES);
      return routes.reduce((total, route) => {
        const key = route.Properties.RouteKey as string;
        const limit = settings[key];
        // Target: integrations/<integration>; the integration's URI: the function's ARN.
        const integrationId = JSON.stringify(route.Properties.Target).match(
          /"Ref":"([A-Za-z0-9]+)"/,
        )?.[1];
        const fnId = integrations[integrationId ?? '']?.Properties.IntegrationUri['Fn::GetAtt'][0];
        const timeout = functions[fnId]?.Properties.Timeout;
        expect(limit, key).toBeDefined();
        expect(typeof timeout, key).toBe('number');
        if (!limit) return total;
        return total + limit.ThrottlingBurstLimit + limit.ThrottlingRateLimit * timeout;
      }, 0);
    };
    const prod = Template.fromStack(
      buildApp({ stage: 'prod', env: {} }).node.findChild('jobdeputy-prod-iad') as never,
    );
    // Today: prod 38 + 19 × 15 s = 323, dev 10 + 5 × 15 s = 85; #546's two unsubscribe routes
    // add 2 × (4 + 2 × 10 s) = 48 in prod and 2 × (2 + 1 × 10 s) = 24 in dev.
    expect(worstCase(prod)).toBe(371);
    expect(worstCase(t)).toBe(109);
    expect(worstCase(prod)).toBeLessThanOrEqual(0.4 * ACCOUNT_CONCURRENCY);
  });

  it('runs Node 22 on ARM64', () => {
    t.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs22.x',
      Architectures: ['arm64'],
    });
  });
});

describe('new guards', () => {
  it('reject the paid Cognito plan and SMS', () => {
    const app = new App();
    const stack = new Stack(app, 'probe', { env: { region: 'us-east-1' } });
    new CfnUserPool(stack, 'P', {
      userPoolTier: 'PLUS',
      smsConfiguration: { snsCallerArn: 'arn:aws:iam::111111111111:role/r' },
    });
    const messages = checkGuards(app).map((v) => v.message);
    expect(messages.some((m) => m.includes('Plus plan'))).toBe(true);
    expect(messages.some((m) => m.includes('SMS'))).toBe(true);
  });

  it('reject reserved concurrency and unbounded log retention', () => {
    const app = new App();
    const stack = new Stack(app, 'probe', { env: { region: 'us-east-1' } });
    new CfnFunction(stack, 'F', {
      code: { zipFile: 'x' },
      role: 'arn:aws:iam::111111111111:role/r',
      reservedConcurrentExecutions: 1,
    });
    new LogGroup(stack, 'L');
    const messages = checkGuards(app).map((v) => v.message);
    expect(messages.some((m) => m.includes('reserved concurrency'))).toBe(true);
    expect(messages.some((m) => m.includes('log retention'))).toBe(true);
  });
});

describe('the API at api.<site> (#359)', () => {
  const shared = (stage: 'dev' | 'prod', id: string) =>
    Template.fromStack(buildApp({ stage, env: {} }).node.findChild(id) as never);

  it.each([
    [
      'dev',
      'jobdeputy-dev-iad',
      'api.dev.jobdeputy.com',
      '/jobdeputy/web-zone/dev.jobdeputy.com/id',
    ],
    ['prod', 'jobdeputy-prod-iad', 'api.jobdeputy.com', '/jobdeputy/web-zone/jobdeputy.com/id'],
  ] as const)(
    '%s: a custom domain, its mapping and records in the site zone',
    (stage, id, name, zone) => {
      const t = shared(stage, id);
      t.hasResourceProperties('AWS::CertificateManager::Certificate', {
        DomainName: name,
        ValidationMethod: 'DNS',
      });
      t.resourceCountIs('AWS::ApiGatewayV2::DomainName', 1);
      t.hasResourceProperties('AWS::ApiGatewayV2::DomainName', {
        DomainName: name,
        DomainNameConfigurations: [Match.objectLike({ EndpointType: 'REGIONAL' })],
      });
      t.hasResourceProperties('AWS::ApiGatewayV2::ApiMapping', {
        ApiId: { Ref: Match.stringLikeRegexp('^HttpApi') },
        DomainName: { Ref: Match.stringLikeRegexp('^ApiDomain') },
        Stage: '$default',
      });
      for (const type of ['A']) {
        t.hasResourceProperties('AWS::Route53::RecordSet', {
          Name: `${name}.`,
          Type: type,
          AliasTarget: Match.objectLike({
            DNSName: { 'Fn::GetAtt': [Match.stringLikeRegexp('^ApiDomain'), 'RegionalDomainName'] },
          }),
        });
      }
      // The zone's ID from the site's zone stack, through SSM.
      expect(JSON.stringify(t.toJSON().Parameters)).toContain(zone);
      // Every address handed out is the custom one.
      expect(t.findOutputs('ApiUrl').ApiUrl?.Value).toBe(`https://${name}/`);
      const params = Object.values(t.findResources('AWS::SSM::Parameter'));
      const connect = params.find((p) => String(p.Properties.Name).endsWith('/web-connect-src'));
      expect(JSON.stringify(connect?.Properties.Value)).toContain(`https://${name}`);
      expect(JSON.stringify(connect?.Properties.Value)).not.toContain('ApiEndpoint');
    },
  );

  it('leaves personal and PR stacks on the execute-api address', () => {
    for (const owner of ['nava', 'pr123']) {
      const t = Template.fromStack(
        buildApp({ stage: 'dev', env: {}, owner }).node.findChild(
          `jobdeputy-dev-${owner}-iad`,
        ) as never,
      );
      t.resourceCountIs('AWS::ApiGatewayV2::DomainName', 0);
      t.resourceCountIs('AWS::ApiGatewayV2::ApiMapping', 0);
      expect(JSON.stringify(t.findOutputs('ApiUrl'))).toContain('execute-api');
      t.resourcePropertiesCountIs('AWS::Route53::RecordSet', { Type: 'AAAA' }, 0);
      // The MCP server's URL: the execute-api stage URL (ending in "/") and then exactly "mcp".
      const servers = t.findResources('AWS::Cognito::UserPoolResourceServer');
      const identifier = Object.values(servers)[0]?.Properties.Identifier;
      const parts: unknown[] = identifier?.['Fn::Join']?.[1] ?? [];
      expect(parts[0]).toBe('https://');
      expect(parts.at(-1)).toMatch(/\/mcp$/);
      expect(String(parts.at(-1))).not.toMatch(/\/\/mcp$|\/mcp\/$/);
      const [mcp] = Object.values(t.findResources('AWS::Lambda::Function')).filter(
        (f) => f.Properties.Environment?.Variables?.MCP_CLIENT_IDS,
      );
      expect(mcp?.Properties.Environment.Variables.MCP_RESOURCE).toEqual(identifier);
    }
  });
});

describe('the Glama claim (#789)', () => {
  /** Every TXT record in every stack of the app, with the template it is in. */
  const txtRecords = (app: App) =>
    app.node
      .findAll()
      .filter((node): node is Stack => node instanceof Stack)
      .flatMap((stack) => {
        const t = Template.fromStack(stack);
        const found = t.findResources('AWS::Route53::RecordSet', { Properties: { Type: 'TXT' } });
        return Object.values(found).map((record) => ({ t, properties: record.Properties }));
      });

  it("prod publishes the token under the API's address, in the site's zone", () => {
    const records = txtRecords(buildApp({ stage: 'prod', env: {} }));
    expect(records).toHaveLength(1);
    const [record] = records;
    // Written out, not read from the config: Glama looks for exactly this name and value.
    expect(record?.properties).toMatchObject({
      Name: '_glama-claim.api.jobdeputy.com.',
      ResourceRecords: ['"glama_claim_Cbuym8o8iiAmMAh6iXUDM6z59KDpyzeT"'],
    });
    const zoneParameter = record?.t.toJSON().Parameters[record.properties.HostedZoneId.Ref];
    expect(zoneParameter.Default).toBe('/jobdeputy/web-zone/jobdeputy.com/id');
  });

  it.each([
    ['the shared dev stack', undefined],
    ['a PR stack', 'pr123'],
    ['a personal stack', 'nava'],
  ])('%s has no such record', (_name, owner) => {
    const app = buildApp({ stage: 'dev', env: {}, ...(owner ? { owner } : {}) });
    expect(txtRecords(app)).toEqual([]);
  });
});
