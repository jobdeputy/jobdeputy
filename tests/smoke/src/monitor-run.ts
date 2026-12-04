/**
 * #250 (layer 2): runs the monitor checks against JD_STACK (for example jobdeputy-dev-iad) with
 * the caller's AWS credentials (in CI, the stage's deploy role), prints one line per check, and
 * exits non-zero if any fail. JD_MONITOR_SKIP_ON_ACCESS_DENIED=1 turns a role that may not yet
 * read the password or sign in into a notice and exit 0 (Deploy dev only, until the maintainer's
 * step in decision 0029 is done; never in prod).
 */
import { CloudFormationClient, DescribeStacksCommand } from '@aws-sdk/client-cloudformation';
import {
  AdminInitiateAuthCommand,
  CognitoIdentityProviderClient,
} from '@aws-sdk/client-cognito-identity-provider';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { type MonitorAws, runMonitorChecks } from './monitor.js';

/** Exit code for a missing JD_STACK: no check ran (1 means a check failed). */
const USAGE = 2;

const stack = process.env.JD_STACK;
if (!stack) {
  console.error('JD_STACK must be set, for example jobdeputy-dev-iad');
  process.exit(USAGE);
}
const region = process.env.AWS_REGION ?? 'us-east-1';

const cfn = new CloudFormationClient({ region });
const ssm = new SSMClient({ region });
const cognito = new CognitoIdentityProviderClient({ region });

const aws: MonitorAws = {
  async outputs(name) {
    const res = await cfn.send(new DescribeStacksCommand({ StackName: name }));
    const outputs = res.Stacks?.[0]?.Outputs ?? [];
    return Object.fromEntries(outputs.map((o) => [o.OutputKey ?? '', o.OutputValue ?? '']));
  },
  async password(parameter) {
    const res = await ssm.send(new GetParameterCommand({ Name: parameter, WithDecryption: true }));
    return res.Parameter?.Value ?? '';
  },
  async signIn({ userPoolId, clientId, username, password }) {
    const res = await cognito.send(
      new AdminInitiateAuthCommand({
        UserPoolId: userPoolId,
        ClientId: clientId,
        AuthFlow: 'ADMIN_USER_PASSWORD_AUTH',
        AuthParameters: { USERNAME: username, PASSWORD: password },
      }),
    );
    const token = res.AuthenticationResult?.AccessToken;
    if (!token) throw new Error(`sign-in asked for ${res.ChallengeName ?? 'more'}, gave no token`);
    return token;
  },
};

const run = await runMonitorChecks({
  stack,
  aws,
  skipOnAccessDenied: process.env.JD_MONITOR_SKIP_ON_ACCESS_DENIED === '1',
});
for (const { name, ok, detail } of run.results) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${detail}`);
}
if (run.skipped) {
  console.log(`SKIP  Monitor checks: ${run.skipped}`);
  // A notice on the workflow run's summary, so a skip is seen, not just logged.
  if (process.env.GITHUB_ACTIONS === 'true') {
    console.log(`::notice title=Monitor checks skipped::${run.skipped}`);
  }
}
const failed = run.results.filter((r) => !r.ok).length;
console.log(
  failed > 0
    ? `${failed} of ${run.results.length} monitor checks failed against ${stack}`
    : run.skipped
      ? `Monitor checks skipped against ${stack}`
      : `All monitor checks passed against ${stack}`,
);
process.exitCode = failed > 0 ? 1 : 0;
