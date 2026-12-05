import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// #305: agents get read-only access to prod, never admin or PowerUser (the maintainer's call).
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const script = read('../bootstrap/08-agent-readonly.sh');
interface Statement {
  Effect: string;
  Action: string[];
  Resource: string;
}
const deny = JSON.parse(read('../bootstrap/policies/agent-readonly-deny.json')) as {
  Statement: Statement[];
};

describe("agents' prod access (08-agent-readonly.sh)", () => {
  it('attaches only ReadOnlyAccess, and removes any other managed policy', () => {
    const attached = [...script.matchAll(/arn:aws:iam::aws:policy\/[\w-]+/g)].map((m) => m[0]);
    expect(new Set(attached)).toEqual(new Set(['arn:aws:iam::aws:policy/ReadOnlyAccess']));
    expect(script).not.toMatch(/AdministratorAccess|PowerUserAccess|IAMFullAccess/);
    expect(script).toContain('detach-role-policy');
  });

  it('is assumable by the agent user alone, and only for prod', () => {
    expect(script).toContain('Principal: {AWS: $p}');
    expect(script).toMatch(/\[\[ "\$stage" == "prod" \]\]/);
  });

  it("denies reading users' data and secrets everywhere", () => {
    expect(deny.Statement).toHaveLength(1);
    const statement = deny.Statement[0] as Statement;
    expect(statement.Effect).toBe('Deny');
    expect(statement.Resource).toBe('*');
    for (const action of [
      's3:GetObject*',
      'dynamodb:GetItem',
      'dynamodb:Query',
      'dynamodb:Scan',
      'dynamodb:ExportTableToPointInTime',
      'sqs:ReceiveMessage',
      'ssm:GetParameter',
      'ssm:GetParametersByPath',
      'secretsmanager:GetSecretValue',
      'kms:Decrypt',
      'cognito-idp:ListUsers',
      'cognito-idp:AdminGetUser',
      // Returns the Google sign-in client secret in plain text (ProviderDetails).
      'cognito-idp:DescribeIdentityProvider',
      'cognito-idp:DescribeUserPoolClient',
    ]) {
      expect(statement.Action).toContain(action);
    }
  });
});
