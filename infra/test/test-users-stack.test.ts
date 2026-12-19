import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../lib/build-app.js';
import { testUsersParameters } from '../lib/test-users-stack.js';

const STACK = 'jobdeputy-dev-iad-test-users';

function stackNames(app: ReturnType<typeof buildApp>): string[] {
  return app.synth().stacks.map((s) => s.stackName);
}

describe('shared test user pool (#232, decision 0026)', () => {
  const template = Template.fromStack(
    buildApp({ stage: 'dev', env: {} }).node.findChild(STACK) as never,
  );

  it('exists in dev only, never in prod or with a personal or PR stack', () => {
    expect(stackNames(buildApp({ stage: 'dev', env: {} }))).toContain(STACK);
    expect(
      stackNames(buildApp({ stage: 'prod', env: {} })).some((n) => n.includes('test-users')),
    ).toBe(false);
    expect(stackNames(buildApp({ stage: 'dev', env: {}, owner: 'pr1' }))).toEqual([
      'jobdeputy-dev-pr1-iad',
    ]);
  });

  it('keeps the pool: retained, and protected from deletion', () => {
    template.hasResource('AWS::Cognito::UserPool', {
      DeletionPolicy: 'Retain',
      UpdateReplacePolicy: 'Retain',
      Properties: { DeletionProtection: 'ACTIVE' },
    });
  });

  it('has the groups the tests rely on', () => {
    const groups = Object.values(template.findResources('AWS::Cognito::UserPoolGroup')).map(
      (g) => g.Properties.GroupName,
    );
    expect(groups.sort()).toEqual(['admin', 'integration-tests', 'premium']);
  });

  it('refuses reserved domains except admin-made test users, with no Google', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Environment: { Variables: { ALLOW_TEST_USERS: 'true', GOOGLE_SIGN_IN: 'off' } },
    });
    template.hasResourceProperties('AWS::Cognito::UserPool', {
      LambdaConfig: { PreSignUp: {} },
    });
    expect(template.findResources('AWS::Cognito::UserPoolIdentityProvider')).toEqual({});
  });

  it('admits no client document: every PR stack signs in through this pool (#582)', () => {
    // A policy here would make the pool's discovery say it takes client documents, so VS Code
    // and Claude would send theirs to every PR stack, whose MCP server knows none of them.
    template.resourceCountIs('AWS::Cognito::CIMDPolicy', 0);
    expect(JSON.stringify(template.toJSON())).not.toContain('client-metadata');
    expect(JSON.stringify(template.toJSON())).not.toContain('chatgpt.com');
  });

  it('has managed login on its own domain, with session tracking', () => {
    template.resourceCountIs('AWS::Cognito::UserPoolDomain', 1);
    template.resourceCountIs('AWS::Cognito::UserPoolSessionConfigurationAttachment', 1);
  });

  it('publishes the pool ID and sign-in address for PR stacks', () => {
    const names = Object.values(template.findResources('AWS::SSM::Parameter')).map(
      (p) => p.Properties.Name,
    );
    const { userPoolId, signInUrl } = testUsersParameters('iad');
    expect(names.sort()).toEqual([signInUrl, userPoolId].sort());
    expect(
      Object.keys(template.toJSON().Outputs ?? {}).filter((o) => o.startsWith('Export')),
    ).toEqual([]);
  });
});

describe('PR stacks use the shared test pool (#232 B2, decision 0026)', () => {
  const pr = Template.fromStack(
    buildApp({ stage: 'dev', env: {}, owner: 'pr7' }).node.findChild(
      'jobdeputy-dev-pr7-iad',
    ) as never,
  );
  const personal = Template.fromStack(
    buildApp({ stage: 'dev', env: {}, owner: 'alice' }).node.findChild(
      'jobdeputy-dev-alice-iad',
    ) as never,
  );

  it('makes no pool, group, domain, trigger or session tracking of its own', () => {
    for (const type of [
      'AWS::Cognito::UserPool',
      'AWS::Cognito::UserPoolGroup',
      'AWS::Cognito::UserPoolDomain',
      'AWS::Cognito::UserPoolSessionConfigurationAttachment',
    ]) {
      expect(pr.findResources(type), type).toEqual({});
    }
    const functions = Object.keys(pr.findResources('AWS::Lambda::Function'));
    expect(functions.some((id) => id.startsWith('PreSignUp'))).toBe(false);
    expect(functions.some((id) => id.startsWith('TestDataReaper'))).toBe(false);
  });

  it('adds its own clients, each with its look and session setting, to the pool read from SSM', () => {
    const { userPoolId } = testUsersParameters('iad');
    const parameters = Object.values(pr.toJSON().Parameters ?? {}).map(
      (p) => (p as { Default?: string }).Default,
    );
    expect(parameters).toContain(userPoolId);
    const clients = pr.findResources('AWS::Cognito::UserPoolClient');
    const names = Object.values(clients).map((c) => c.Properties.ClientName);
    expect(names.sort()).toEqual([
      'claude-code',
      'extension',
      'integration-tests',
      'mcp',
      'mcp-generic',
      'web',
    ]);
    for (const client of Object.values(clients)) {
      expect(JSON.stringify(client.Properties.UserPoolId)).toContain('Ref');
    }
    pr.resourceCountIs('AWS::Cognito::UserPoolClientSessionConfigurationAttachment', 5);
    pr.resourceCountIs('AWS::Cognito::ManagedLoginBranding', 5);
  });

  it('leaves personal stacks with a pool of their own', () => {
    personal.resourceCountIs('AWS::Cognito::UserPool', 1);
    expect(
      Object.keys(personal.findResources('AWS::Lambda::Function')).some((id) =>
        id.startsWith('PreSignUp'),
      ),
    ).toBe(true);
  });
});
