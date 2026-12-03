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
    expect(groups.sort()).toEqual(['integration-tests', 'premium']);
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
