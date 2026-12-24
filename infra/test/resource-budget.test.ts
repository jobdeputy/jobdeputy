import { describe, expect, it } from 'vitest';
import { buildApp } from '../lib/build-app.js';

// #626: CloudFormation refuses a template of more than 500 resources, so a stack must not get there
// unnoticed.

/**
 * 50 below CloudFormation's 500. A large feature adds about 13 (#551), so when this fails there is
 * still room for about three while someone makes more.
 */
const RESOURCE_BUDGET = 450;

interface Resource {
  Type: string;
  Properties: Record<string, unknown>;
  DeletionPolicy?: string;
  UpdateReplacePolicy?: string;
}

/** Every stack of an app, by name, as synthesized. */
function stacksOf(stage: 'dev' | 'prod', owner?: string): [string, Record<string, Resource>][] {
  const app = buildApp({ stage, env: {}, ...(owner ? { owner } : {}) });
  return app.synth().stacks.map((s) => [s.stackName, s.template.Resources ?? {}]);
}

const stacks = [
  ...stacksOf('dev'),
  ...stacksOf('prod'),
  ...stacksOf('dev', 'pr12'),
  ...stacksOf('dev', 'nava'),
];
const withApi = stacks.filter(([, r]) =>
  Object.values(r).some((x) => x.Type === 'AWS::ApiGatewayV2::Api'),
);

const ofType = (resources: Record<string, Resource>, type: string) =>
  Object.values(resources).filter((r) => r.Type === type);

/** An ARN's parts as one string, with each `{ Ref: X }` as `<X>`. */
const flat = (arn: unknown) =>
  ((arn as { 'Fn::Join': [string, (string | { Ref: string })[]] })['Fn::Join'][1] ?? [])
    .map((part) => (typeof part === 'string' ? part : `<${part.Ref}>`))
    .join('');

describe('the resource budget (#626)', () => {
  it.each(stacks)('%s stays well below 500 resources', (name, resources) => {
    const count = Object.keys(resources).length;
    expect(
      count,
      `${name} has ${count} resources; the budget is ${RESOURCE_BUDGET} and CloudFormation stops ` +
        'at 500. Make room before adding more: see "Room in the cell stack" in docs/testing.md. ' +
        'Do not raise the budget to pass.',
    ).toBeLessThanOrEqual(RESOURCE_BUDGET);
  });
});

describe('API Gateway may call each Lambda behind an API through one permission (#626)', () => {
  it('covers the dev, prod, PR, and personal cells', () => {
    expect(withApi.map(([name]) => name).sort()).toEqual([
      'jobdeputy-dev-iad',
      'jobdeputy-dev-nava-iad',
      'jobdeputy-dev-pr12-iad',
      'jobdeputy-prod-bom',
      'jobdeputy-prod-iad',
      'jobdeputy-prod-lhr',
    ]);
  });

  it.each(withApi)('%s', (_, resources) => {
    // Each route's API and the exact address its integration calls (a version or alias included).
    const called = new Map<string, { api: string; fn: unknown }>();
    for (const { Properties: route } of ofType(resources, 'AWS::ApiGatewayV2::Route')) {
      // The permission covers `<stage>/<method>/<path>`; a `$default` route has no path.
      expect(route.RouteKey).toMatch(/^[A-Z]+ \/./);
      const target = JSON.stringify(route.Target).match(/"Ref":"(\w+)"/)?.[1] ?? '';
      const api = (route.ApiId as { Ref: string }).Ref;
      const fn = resources[target]?.Properties.IntegrationUri;
      expect(fn, `${route.RouteKey}`).toBeDefined();
      called.set(JSON.stringify([api, fn]), { api, fn });
    }
    expect(called.size).toBeGreaterThanOrEqual(10);

    const permissions = ofType(resources, 'AWS::Lambda::Permission')
      .map((r) => r.Properties)
      .filter((p) => p.Principal === 'apigateway.amazonaws.com');
    for (const { api, fn } of called.values()) {
      const own = permissions.filter(
        (p) =>
          JSON.stringify(p.FunctionName) === JSON.stringify(fn) &&
          flat(p.SourceArn).includes(`:<${api}>/`),
      );
      expect(
        own,
        `${JSON.stringify(fn)}: make its integration with lambdaIntegration (constructs/api-integration.ts)`,
      ).toHaveLength(1);
      expect(own[0]).toEqual({
        Action: 'lambda:InvokeFunction',
        FunctionName: fn,
        Principal: 'apigateway.amazonaws.com',
        SourceArn: expect.anything(),
      });
      // Any stage, method, and path of this one API (`<apiId>/<stage>/<method>/<path>`).
      expect(flat(own[0]?.SourceArn)).toMatch(
        new RegExp(
          `^arn:(aws|<AWS::Partition>):execute-api:[a-z0-9-]+:<AWS::AccountId>:<${api}>/\\*/\\*/\\*$`,
        ),
      );
    }
    // And no permission for a function no route calls.
    expect(permissions).toHaveLength(called.size);
  });
});

describe('each queue policy is kept when it leaves the template (#1009, step 1 of 2)', () => {
  // Deleting an AWS::SQS::QueuePolicy clears its queue's policy, and CloudFormation deletes the old
  // policies after it has written the shared one that replaces them. Kept, they go without a request.
  const withQueues = stacks.filter(([, r]) => ofType(r, 'AWS::SQS::QueuePolicy').length > 0);

  it('covers the dev, prod, PR, and personal cells', () => {
    expect(withQueues.map(([name]) => name).sort()).toEqual(
      expect.arrayContaining([
        'jobdeputy-dev-iad',
        'jobdeputy-dev-nava-iad',
        'jobdeputy-dev-pr12-iad',
        'jobdeputy-prod-iad',
      ]),
    );
  });

  it.each(withQueues)('%s keeps every queue policy', (_name, resources) => {
    const policies = ofType(resources, 'AWS::SQS::QueuePolicy');
    expect(policies.length).toBeGreaterThan(0);
    for (const policy of policies) {
      expect(policy.DeletionPolicy).toBe('Retain');
      expect(policy.UpdateReplacePolicy).toBe('Retain');
    }
  });
});
