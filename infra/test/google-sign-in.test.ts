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

  it('lets the pre-sign-up trigger find and link accounts in its own pool only', () => {
    shared().hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: [
          {
            Action: ['cognito-idp:ListUsers', 'cognito-idp:AdminLinkProviderForUser'],
            Effect: 'Allow',
            Resource: { 'Fn::GetAtt': [Match.stringLikeRegexp('UserPool'), 'Arn'] },
          },
        ],
      },
    });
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
    // The web client only, for now: the others offer the pool's own sign-in.
    for (const client of clients) {
      const web = client.Properties.ClientName === 'web';
      expect(client.Properties.SupportedIdentityProviders).toEqual(
        web ? ['COGNITO', 'Google'] : ['COGNITO'],
      );
      expect(client.DependsOn).toContain(id);
    }
    expect(clients.filter((c) => c.Properties.ClientName === 'web')).toHaveLength(1);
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
