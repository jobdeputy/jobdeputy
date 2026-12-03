import { TEST_RESET_PATH } from '@jobdeputy/shared';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../lib/build-app.js';

const dev = Template.fromStack(
  buildApp({ stage: 'dev', env: {} }).node.findChild('jobdeputy-dev-iad') as never,
);

type Statement = { Action: string | string[]; Resource: unknown; Condition?: unknown };
const statementsFor = (tpl: Template, prefix: string): Statement[] =>
  Object.entries(tpl.findResources('AWS::IAM::Policy'))
    .filter(([id]) => id.startsWith(prefix))
    .flatMap(([, p]) => p.Properties.PolicyDocument.Statement as Statement[]);

const routeKey = `POST ${TEST_RESET_PATH}`;

describe('POST /test/reset (#232)', () => {
  it('exists on dev, behind the JWT authorizer', () => {
    const routes = Object.values(dev.findResources('AWS::ApiGatewayV2::Route')).filter(
      (r) => r.Properties.RouteKey === routeKey,
    );
    expect(routes).toHaveLength(1);
    expect(routes[0]?.Properties.AuthorizationType).toBe('JWT');
  });

  it('can erase every user table and the two user prefixes, and nothing else', () => {
    const statements = statementsFor(dev, 'TestResetApiFn');
    const actions = [...new Set(statements.flatMap((s) => [s.Action].flat()))].sort();
    // No Put/Update/DeleteItem, no Scan, and no right over the login beyond reading its email.
    expect(actions).toEqual([
      'cognito-idp:AdminGetUser',
      'dynamodb:BatchWriteItem',
      'dynamodb:GetItem',
      'dynamodb:Query',
      's3:DeleteObject*',
      's3:ListBucket',
    ]);
    const erasable = JSON.stringify(
      statements.filter((s) => [s.Action].flat().includes('dynamodb:BatchWriteItem')),
    );
    const userTableIds = Object.entries(dev.findResources('AWS::DynamoDB::Table'))
      .filter(([, r]) =>
        (r.Properties.KeySchema as { AttributeName: string; KeyType: string }[]).some(
          (k) => k.KeyType === 'HASH' && k.AttributeName === 'userId',
        ),
      )
      .map(([id]) => id);
    expect(userTableIds.length).toBeGreaterThanOrEqual(3);
    for (const id of userTableIds) expect(erasable, `${id} not erasable`).toContain(id);
    const list = statements.find((s) => [s.Action].flat().includes('s3:ListBucket'));
    expect(JSON.stringify(list?.Condition)).toContain('users/*');
  });

  it('never exists in prod: no function, no route, no mention', () => {
    for (const cell of ['iad', 'bom', 'lhr']) {
      const prod = Template.fromStack(
        buildApp({ stage: 'prod', env: {} }).node.findChild(`jobdeputy-prod-${cell}`) as never,
      );
      const functions = Object.keys(prod.findResources('AWS::Lambda::Function')).filter((id) =>
        id.startsWith('TestResetApi'),
      );
      expect(functions, cell).toEqual([]);
      const routes = Object.values(prod.findResources('AWS::ApiGatewayV2::Route')).map(
        (r) => r.Properties.RouteKey as string,
      );
      expect(routes, cell).not.toContain(routeKey);
      expect(JSON.stringify(prod.toJSON()), cell).not.toMatch(/test-reset|TestReset|\/test\/reset/);
    }
  });
});
