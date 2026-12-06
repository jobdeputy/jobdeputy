import { join } from 'node:path';
import { App } from 'aws-cdk-lib';
import { GITHUB_OIDC_SUBJECT_PREFIX } from '../config/github.js';
import { WEB_DIST_DIR } from '../config/web.js';
import {
  buildApp,
  dcrTestFromContext,
  googleSignInFromContext,
  prodThrottleFromContext,
  signInDomainFromContext,
  stageFromContext,
} from '../lib/build-app.js';
import { CicdStack } from '../lib/cicd-stack.js';
import { REPO_ROOT } from '../lib/constructs/node-function.js';

// One App only: the CDK CLI auto-synthesizes every App on exit.
const app = new App();
const stage = stageFromContext(app.node.tryGetContext('stage'));
const owner = app.node.tryGetContext('owner') as string | undefined;
// #245: `-c dcr=on` opens DCR on a personal stack's pool for a by-hand ChatGPT test; `off` closes it.
const dcrTest = dcrTestFromContext(app.node.tryGetContext('dcr'));
const cliCredentials = String(app.node.tryGetContext('cliCredentials')) === 'true';

// The web stack uploads the built app; buildApp fails if it has not been built.
buildApp({
  app,
  stage,
  cliCredentials,
  webContentDir: join(REPO_ROOT, WEB_DIST_DIR),
  // #111: `-c signInDomain=off` for a stage's first deploy (decision 0021).
  signInDomain: signInDomainFromContext(app.node.tryGetContext('signInDomain')),
  // #31: `-c googleSignIn=on` for a personal stack's by-hand check (decision 0025).
  googleSignIn: googleSignInFromContext(app.node.tryGetContext('googleSignIn')),
  // #168: `-c throttle=prod` gives a personal stack prod's API limits, for a load test.
  prodThrottle: prodThrottleFromContext(app.node.tryGetContext('throttle')),
  ...(dcrTest ? { dcrTest } : {}),
  ...(owner ? { owner } : {}),
});

// Deployed once per workload account by an admin: cdk deploy -c cicd=true
if (app.node.tryGetContext('cicd') === 'true' || app.node.tryGetContext('cicd') === true) {
  new CicdStack(app, `jobdeputy-cicd-${stage}-iad`, {
    env: { region: 'us-east-1' },
    subjectPrefix: GITHUB_OIDC_SUBJECT_PREFIX,
    githubEnvironment: stage,
    testedStackName: `jobdeputy-${stage}-iad`,
    // PR integration runs, seeding test data, model checks and the integration tests' rights exist
    // only in dev (T11, T07c, T08b, #305).
    ...(stage === 'dev'
      ? {
          prEnvironment: 'pr',
          prStackPrefix: 'jobdeputy-dev-pr',
          testDataWrites: true,
          modelChecks: true,
          // #305: prod's role keeps only what its post-deploy checks use.
          integrationTests: true,
        }
      : {}),
  });
}
