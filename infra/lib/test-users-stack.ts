import { LOCAL_WEB_ORIGIN } from '@jobdeputy/shared';
import { EXTENSION_DEV_IDS, EXTENSION_STORE_IDS } from '@jobdeputy/shared/extension';
import { Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import { type UserPool, UserPoolOperation } from 'aws-cdk-lib/aws-cognito';
import { StringParameter } from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';
import type { CellId } from '../config/cells.js';
import { Auth } from './constructs/auth.js';
import { AppFunction } from './constructs/node-function.js';

/**
 * #232 (decision 0026): the one user pool every PR stack signs its tests in to, so the fixed test
 * accounts are made once and kept, not made again in a new pool on every PR run (each new login
 * is a Cognito monthly user). Dev only, deployed from `main` with the dev cells.
 *
 * It holds what a pool has only one of: the pool, its groups, its pre-sign-up trigger, its
 * managed login domain and session settings. PR stacks import it and add only their own app
 * clients, which go when the stack does. Kept if the stack is deleted, and protected from
 * deletion: deleting it would delete the accounts.
 */
export interface TestUsersStackProps extends StackProps {
  readonly cell: CellId;
}

/** Where the pool's ID and managed login address are published; PR stacks read them at deploy. */
export function testUsersParameters(cell: CellId) {
  const base = `/jobdeputy/dev-${cell}/test-users`;
  return { userPoolId: `${base}/user-pool-id`, signInUrl: `${base}/sign-in-url` } as const;
}

export class TestUsersStack extends Stack {
  readonly auth: Auth;

  constructor(scope: Construct, id: string, props: TestUsersStackProps) {
    super(scope, id, props);
    // The same pool as a dev cell's (Auth), with a web, MCP, extension and tests client of its
    // own: managed login needs a client before the pool gets its domain and session tracking,
    // and these let someone sign in to it from a local web app or a dev extension build.
    this.auth = new Auth(this, 'Auth', {
      namePrefix: id,
      removalPolicy: RemovalPolicy.RETAIN,
      deletionProtection: true,
      testsClient: true,
      extensionIds: [...EXTENSION_DEV_IDS, ...EXTENSION_STORE_IDS],
      webOrigins: [LOCAL_WEB_ORIGIN],
    });

    // T13: reserved test domains can never become accounts, except ones an admin makes in a dev
    // pool (the tests' own). No Google here, so no linking (decision 0025).
    const preSignUp = new AppFunction(this, 'PreSignUp', {
      entry: 'apps/api/src/pre-signup.ts',
      timeout: Duration.seconds(5),
      removalPolicy: RemovalPolicy.DESTROY,
      environment: { ALLOW_TEST_USERS: 'true', GOOGLE_SIGN_IN: 'off' },
    });
    (this.auth.ownPool as UserPool).addTrigger(UserPoolOperation.PRE_SIGN_UP, preSignUp.fn);

    const parameters = testUsersParameters(props.cell);
    new StringParameter(this, 'UserPoolIdParameter', {
      parameterName: parameters.userPoolId,
      description: 'The shared test user pool (#232), read by PR stacks at deploy time.',
      stringValue: this.auth.userPool.userPoolId,
    });
    new StringParameter(this, 'SignInUrlParameter', {
      parameterName: parameters.signInUrl,
      description: 'Managed login of the shared test user pool (#232), read by PR stacks.',
      stringValue: this.auth.signInUrl as string,
    });
  }
}
