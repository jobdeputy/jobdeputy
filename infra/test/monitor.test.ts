import { MONITOR_CLIENT_ID_ENV, MONITOR_EMAIL, MONITOR_GROUP } from '@jobdeputy/shared';
import type { Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../lib/build-app.js';

// #250 (decision 0029): the monitor account, its client, and its password's SecureString exist on
// shared stacks (every prod cell and dev-iad) and nowhere else; its client signs in only through
// the admin flow, and every function behind the API knows it.

const stackOf = (stage: 'dev' | 'prod', id: string, owner?: string) =>
  Template.fromStack(
    buildApp({ stage, env: {}, ...(owner ? { owner } : {}) }).node.findChild(id) as Stack,
  );

const shared: [string, Template][] = [
  ['jobdeputy-dev-iad', stackOf('dev', 'jobdeputy-dev-iad')],
  ...(['iad', 'bom', 'lhr'] as const).map((cell): [string, Template] => [
    `jobdeputy-prod-${cell}`,
    stackOf('prod', `jobdeputy-prod-${cell}`),
  ]),
];
const without: [string, Template][] = [
  ['a PR stack', stackOf('dev', 'jobdeputy-dev-pr12-iad', 'pr12')],
  ['a personal stack', stackOf('dev', 'jobdeputy-dev-nava-iad', 'nava')],
];

type Resource = { Properties: Record<string, unknown> };
const resources = (tpl: Template, type: string) =>
  Object.entries(tpl.findResources(type)) as [string, Resource][];

function monitorClient(tpl: Template): [string, Resource] {
  const clients = resources(tpl, 'AWS::Cognito::UserPoolClient').filter(
    ([, r]) => r.Properties.ClientName === 'monitor',
  );
  expect(clients).toHaveLength(1);
  return clients[0] as [string, Resource];
}

describe.each(shared)('the monitor on %s (#250)', (_, tpl) => {
  it('has a client that signs in only through the admin flow, with no OAuth and short tokens', () => {
    const [, client] = monitorClient(tpl);
    expect(client.Properties.ExplicitAuthFlows).toEqual([
      'ALLOW_ADMIN_USER_PASSWORD_AUTH',
      'ALLOW_REFRESH_TOKEN_AUTH',
    ]);
    expect(client.Properties.AllowedOAuthFlowsUserPoolClient).toBe(false);
    expect(client.Properties.AllowedOAuthFlows).toBeUndefined();
    expect(client.Properties.CallbackURLs).toBeUndefined();
    expect(client.Properties.GenerateSecret).toBe(false);
    expect(client.Properties).toMatchObject({
      AccessTokenValidity: 5,
      IdTokenValidity: 5,
      RefreshTokenValidity: 60,
      TokenValidityUnits: { AccessToken: 'minutes', IdToken: 'minutes', RefreshToken: 'minutes' },
    });
  });

  it('makes the account in the monitor group, with only the password parameter named', () => {
    const groups = resources(tpl, 'AWS::Cognito::UserPoolGroup').map(
      ([, r]) => r.Properties.GroupName,
    );
    expect(groups).toContain(MONITOR_GROUP);
    const accounts = resources(tpl, 'Custom::MonitorAccount');
    expect(accounts).toHaveLength(1);
    const props = accounts[0]?.[1].Properties ?? {};
    expect(props.Email).toBe(MONITOR_EMAIL);
    expect(Object.keys(props).sort()).toEqual([
      'Email',
      'PasswordParameter',
      'Revision',
      'ServiceToken',
      'UserPoolId',
    ]);
    expect(JSON.stringify(props.PasswordParameter)).toMatch(
      /\/jobdeputy\/jobdeputy-[a-z]+-[a-z]+\/monitor\//,
    );
  });

  it("lets the account's Lambda make only the monitor's login and its own parameters", () => {
    const policies = resources(tpl, 'AWS::IAM::Policy').filter(([id]) =>
      id.includes('MonitorAccountFn'),
    );
    const statements = policies.flatMap(
      ([, p]) =>
        (p.Properties.PolicyDocument as { Statement: { Action: unknown; Resource: unknown }[] })
          .Statement,
    );
    const actions = statements.flatMap((s) => [s.Action].flat()).sort();
    expect(actions).toEqual([
      'cognito-idp:AdminAddUserToGroup',
      'cognito-idp:AdminCreateUser',
      'cognito-idp:AdminListGroupsForUser',
      'cognito-idp:AdminSetUserPassword',
      'ssm:DeleteParameter',
      'ssm:GetParameter',
      'ssm:PutParameter',
    ]);
    // Never AdminDeleteUser, never kms (the AWS managed key), never every parameter.
    const ssm = JSON.stringify(
      statements.find((s) => [s.Action].flat().includes('ssm:PutParameter')),
    );
    expect(ssm).toMatch(/parameter\/jobdeputy\/jobdeputy-[a-z]+-[a-z]+\/monitor\/\*/);
  });

  it("is accepted by the API's authorizer", () => {
    const [clientId] = monitorClient(tpl);
    const authorizers = resources(tpl, 'AWS::ApiGatewayV2::Authorizer').filter(
      ([, r]) => r.Properties.AuthorizerType === 'JWT',
    );
    expect(authorizers).toHaveLength(1);
    expect(JSON.stringify(authorizers[0]?.[1].Properties.JwtConfiguration)).toContain(clientId);
  });

  it('is known to every function behind the API, so each refuses its tokens for anyone else', () => {
    const [clientId] = monitorClient(tpl);
    const api = resources(tpl, 'AWS::ApiGatewayV2::Api').find(([id]) => id.startsWith('HttpApi'));
    expect(api).toBeDefined();
    const invoked = new Set(
      resources(tpl, 'AWS::Lambda::Permission')
        .filter(([, r]) => r.Properties.Principal === 'apigateway.amazonaws.com')
        .filter(([, r]) => JSON.stringify(r.Properties.SourceArn).includes(`"${api?.[0]}"`))
        .map(([, r]) => (r.Properties.FunctionName as { 'Fn::GetAtt': string[] })['Fn::GetAtt'][0]),
    );
    expect(invoked.size).toBeGreaterThanOrEqual(10);
    const functions = Object.fromEntries(resources(tpl, 'AWS::Lambda::Function'));
    for (const id of invoked) {
      const env = (
        functions[id as string]?.Properties.Environment as {
          Variables?: Record<string, unknown>;
        }
      )?.Variables;
      expect(env?.[MONITOR_CLIENT_ID_ENV], id).toEqual({ Ref: clientId });
    }
  });

  it('names its client and password parameter in the outputs, never a password', () => {
    const outputs = tpl.toJSON().Outputs as Record<string, unknown>;
    expect(outputs).toHaveProperty('MonitorClientId');
    expect(outputs).toHaveProperty('MonitorPasswordParameter');
    expect(JSON.stringify(tpl.toJSON())).not.toMatch(/"Password"\s*:/);
  });
});

describe.each(without)('no monitor on %s (#250)', (_, tpl) => {
  it('has no monitor client, group, account, parameter, or environment', () => {
    const clients = resources(tpl, 'AWS::Cognito::UserPoolClient').map(
      ([, r]) => r.Properties.ClientName,
    );
    expect(clients).not.toContain('monitor');
    expect(resources(tpl, 'Custom::MonitorAccount')).toEqual([]);
    const json = JSON.stringify(tpl.toJSON());
    expect(json).not.toContain(MONITOR_CLIENT_ID_ENV);
    expect(json).not.toMatch(/MonitorClient|MonitorPassword|MonitorGroup|\/monitor\//);
  });
});
