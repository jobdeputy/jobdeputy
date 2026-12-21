import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import type { IFunction } from 'aws-cdk-lib/aws-lambda';

/**
 * #626: a Lambda behind an HTTP API. The first route to it adds the one permission that lets that
 * API (all its routes, no other API) call it; later routes add none. CDK's default is a permission
 * for every route, which nearly filled the stack (CloudFormation allows 500 resources). Use it for
 * every integration: `infra/test/resource-budget.test.ts` fails on one made another way.
 */
export function lambdaIntegration(id: string, fn: IFunction): HttpLambdaIntegration {
  return new HttpLambdaIntegration(id, fn, { scopePermissionToRoute: false });
}
