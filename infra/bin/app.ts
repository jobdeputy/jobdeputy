import { join } from 'node:path';
import { App } from 'aws-cdk-lib';
import { contributorRegionFromContext } from '../config/cells.js';
import { GITHUB_OIDC_SUBJECT_PREFIX } from '../config/github.js';
import { WEB_DIST_DIR } from '../config/web.js';
import {
  buildApp,
  googleSignInFromContext,
  prodThrottleFromContext,
  scanStandInFromContext,
  signInDomainFromContext,
  stageFromContext,
} from '../lib/build-app.js';
import { CicdStack, forkCicdProps } from '../lib/cicd-stack.js';
import { REPO_ROOT } from '../lib/constructs/node-function.js';

// One App only: the CDK CLI auto-synthesizes every App on exit.
const app = new App();
const stage = stageFromContext(app.node.tryGetContext('stage'));
const owner = app.node.tryGetContext('owner') as string | undefined;
const cliCredentials = String(app.node.tryGetContext('cliCredentials')) === 'true';

// #1228: `-c forkRegion=<Region>`, the Region of a contributor's own account.
const contributorRegion = contributorRegionFromContext(app.node.tryGetContext('forkRegion'));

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
  // #1228: `-c malwareScan=stand-in` for a contributor's test stack.
  scanStandIn: scanStandInFromContext(app.node.tryGetContext('malwareScan')),
  ...(contributorRegion ? { contributorRegion } : {}),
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

// #1228 (decision 0037): a contributor's own account, set up by scripts/contribute.sh. The role
// trusts only their fork, whose OIDC subject prefix the script reads from GitHub.
const forkSubject = app.node.tryGetContext('forkSubject') as string | undefined;
if (forkSubject) {
  new CicdStack(app, 'jobdeputy-fork-ci', {
    env: {
      region: contributorRegion ?? 'us-east-1',
      ...(process.env.JD_ACCOUNT_DEV_IAD ? { account: process.env.JD_ACCOUNT_DEV_IAD } : {}),
    },
    ...forkCicdProps(forkSubject),
    existingOidcProvider: app.node.tryGetContext('forkOidcProvider') === 'existing',
  });
}
