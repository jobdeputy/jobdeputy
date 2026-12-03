import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { buildApp, googleSignInFromContext } from '../lib/build-app.js';
import { googleSignInParameters } from '../lib/constructs/auth.js';

// #31 (decision 0025): Google on managed login, off until the maintainer turns it on per stack.

const personal = (googleSignIn: boolean) =>
  Template.fromStack(
    buildApp({ stage: 'dev', env: {}, owner: 'alice', googleSignIn }).node.findChild(
      'jobdeputy-dev-alice-iad',
    ) as never,
  );

const shared = () =>
  Template.fromStack(
    buildApp({ stage: 'dev', env: {} }).node.findChild('jobdeputy-dev-iad') as never,
  );

const oauthClients = (t: Template) =>
  Object.values(t.findResources('AWS::Cognito::UserPoolClient')).filter(
    (c) => (c.Properties as { AllowedOAuthFlows?: string[] }).AllowedOAuthFlows !== undefined,
  );

describe('Google sign-in (#31)', () => {
  it('is off by default: no provider, and every client offers only the pool', () => {
    for (const t of [shared(), personal(false)]) {
      t.resourceCountIs('Custom::GoogleSignIn', 0);
      for (const client of oauthClients(t)) {
        expect(client.Properties.SupportedIdentityProviders).toEqual(['COGNITO']);
      }
    }
  });

  it('lets the pre-sign-up trigger reach its own pool only where Google is on', () => {
    const linking = (t: Template) =>
      Object.values(t.findResources('AWS::IAM::Policy')).filter((p) =>
        JSON.stringify(p).includes('AdminLinkProviderForUser'),
      );
    expect(linking(shared())).toHaveLength(0);
    const on = personal(true);
    expect(linking(on)).toHaveLength(1);
    on.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: [
          {
            Action: [
              'cognito-idp:ListUsers',
              'cognito-idp:AdminLinkProviderForUser',
              'cognito-idp:AdminGetUser',
              'cognito-idp:AdminDeleteUser',
            ],
            Effect: 'Allow',
            Resource: { 'Fn::GetAtt': [Match.stringLikeRegexp('UserPool'), 'Arn'] },
          },
        ],
      },
    });
    const trigger = (t: Template, value: string) =>
      t.hasResourceProperties('AWS::Lambda::Function', {
        Environment: { Variables: Match.objectLike({ GOOGLE_SIGN_IN: value }) },
      });
    trigger(shared(), 'off');
    trigger(on, 'on');
  });

  it('when on, makes the provider from SSM, the secret by name only, before every client', () => {
    const t = personal(true);
    const params = googleSignInParameters('jobdeputy-dev-alice-iad');
    const [id, resource] = Object.entries(t.findResources('Custom::GoogleSignIn'))[0] ?? [];
    expect(resource?.Properties).toMatchObject({
      ClientSecretParameter: params.clientSecret,
      ClientId: { Ref: expect.stringMatching(/Parameter$/) },
      Revision: { Ref: expect.stringMatching(/Parameter$/) },
    });
    // The client ID and revision are read at deploy time; the secret never is.
    const ssmParams = Object.values(t.toJSON().Parameters as Record<string, { Default?: string }>)
      .map((p) => p.Default)
      .filter((name) => name?.includes('google-sign-in'));
    expect(ssmParams.sort()).toEqual([params.clientId, params.revision].sort());
    const clients = oauthClients(t);
    expect(clients.length).toBeGreaterThan(0);
    // Every client that signs in on managed login, so a Google-made account reaches them all.
    expect(clients.map((c) => c.Properties.ClientName).sort()).toEqual([
      'claude-code',
      'extension',
      'mcp',
      'mcp-generic',
      'web',
    ]);
    for (const client of clients) {
      expect(client.Properties.SupportedIdentityProviders).toEqual(['COGNITO', 'Google']);
      expect(client.DependsOn).toContain(id);
    }
  });

  it("gives the provider's Lambda only its secret and its own pool's providers", () => {
    const t = personal(true);
    const params = googleSignInParameters('jobdeputy-dev-alice-iad');
    t.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          {
            Action: 'ssm:GetParameter',
            Effect: 'Allow',
            Resource: {
              'Fn::Join': ['', Match.arrayWith([`:parameter${params.clientSecret}`])],
            },
          },
          {
            Action: [
              'cognito-idp:CreateIdentityProvider',
              'cognito-idp:UpdateIdentityProvider',
              'cognito-idp:DeleteIdentityProvider',
            ],
            Effect: 'Allow',
            Resource: { 'Fn::GetAtt': [Match.stringLikeRegexp('UserPool'), 'Arn'] },
          },
        ]),
      },
    });
  });

  it('is for personal stacks by context, and refused on shared ones that way', () => {
    expect(googleSignInFromContext(undefined)).toBe(false);
    expect(googleSignInFromContext('on')).toBe(true);
    expect(googleSignInFromContext('off')).toBe(false);
    expect(() => googleSignInFromContext('yes')).toThrow('Unknown googleSignIn');
    expect(() => buildApp({ app: new App(), stage: 'dev', env: {}, googleSignIn: true })).toThrow(
      'only for personal stacks',
    );
  });
});
