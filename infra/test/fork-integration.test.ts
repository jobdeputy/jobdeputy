import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { App, Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { contributorRegionFromContext } from '../config/cells.js';
import { GITHUB_OIDC_SUBJECT_PREFIX } from '../config/github.js';
import { buildApp } from '../lib/build-app.js';
import { CicdStack, forkCicdProps } from '../lib/cicd-stack.js';
import { checkGuards } from '../lib/guards.js';

// #1228 (decision 0037): changes made in a fork, tested in the contributor's own AWS account.
const ROOT = join(__dirname, '..', '..');
// biome-ignore lint/suspicious/noExplicitAny: a plain .mjs script, without types.
const proof: any = await import(join(ROOT, 'scripts', 'fork-proof.mjs'));
const code = (name: string) =>
  readFileSync(join(ROOT, '.github', 'workflows', name), 'utf8')
    .split('\n')
    .filter((line) => !line.trim().startsWith('#'))
    .join('\n');

const sha = 'a'.repeat(40);
const run = (over: object = {}) => ({
  id: 1,
  path: proof.WORKFLOW,
  head_sha: sha,
  event: 'push',
  status: 'completed',
  conclusion: 'success',
  html_url: 'https://github.com/someone/jobdeputy/actions/runs/1',
  ...over,
});
const decide = (over: object = {}) =>
  proof.decide({ sha, files: ['apps/api/src/jobs.ts'], runs: [run()], ...over });

describe('the proof read from a fork’s run', () => {
  it('passes for a run that passed on this commit', () => {
    expect(decide()).toMatchObject({ state: 'success', url: run().html_url });
    expect(decide().description).not.toContain('REVIEW');
  });

  it('needs no run when nothing deploys', () => {
    expect(decide({ files: ['README.md', 'apps/web/src/App.tsx'], runs: [] }).state).toBe(
      'success',
    );
  });

  it.each([
    ['another commit', { head_sha: 'b'.repeat(40) }],
    ['another workflow', { path: '.github/workflows/ci.yml' }],
    ['a pull_request run, whose workflow file is not this commit’s', { event: 'pull_request' }],
  ])('does not take a run of %s', (_what, over) => {
    expect(decide({ runs: [run(over)] }).state).toBe('pending');
  });

  it('waits for a run in progress, and fails for one that did not pass', () => {
    expect(decide({ runs: [run({ status: 'in_progress', conclusion: null })] }).state).toBe(
      'pending',
    );
    for (const conclusion of ['failure', 'cancelled', 'skipped', 'timed_out']) {
      expect(decide({ runs: [run({ conclusion })] }).state, conclusion).toBe('failure');
    }
  });

  it('goes by the newest run', () => {
    expect(decide({ runs: [run(), run({ id: 2, conclusion: 'failure' })] }).state).toBe('failure');
  });

  it.each([
    '.github/workflows/fork-integration.yml',
    'scripts/ci-plan.mjs',
    'tests/integration/src/jobs.test.ts',
    'tests/integration/package.json',
    'package.json',
    '.pnpmfile.cjs',
    'infra/lib/cell-stack.ts',
    'packages/shared/src/auth.ts',
    'packages/llm/src/index.ts',
  ])('tells the reviewer when %s changed', (file) => {
    expect(decide({ files: [file, 'apps/api/src/jobs.ts'] }).description).toContain('REVIEW');
  });

  it('names both reasons when a PR changes the tests and the AI model code', () => {
    const { description } = decide({
      files: ['packages/llm/src/index.ts', 'tests/integration/src/jobs.test.ts'],
    });
    expect(description).toContain('changes the tests');
    expect(description).toContain('AI model check was not run');
    expect(description.length).toBeLessThanOrEqual(140);
  });

  it('never trusts a file list GitHub may have cut short', () => {
    expect(decide({ files: ['README.md'], truncated: true, runs: [] }).state).toBe('pending');
    expect(decide({ files: ['README.md'], truncated: true }).description).toContain('REVIEW');
  });

  it('counts a moved file under both of its paths', () => {
    expect(
      proof.changedFiles([{ filename: 'docs/a.ts', previous_filename: 'apps/api/src/a.ts' }]),
    ).toEqual(['apps/api/src/a.ts', 'docs/a.ts']);
  });

  it('fits GitHub’s 140 characters', () => {
    for (const files of [['apps/api/src/jobs.ts'], ['package.json']]) {
      expect(decide({ files }).description.length).toBeLessThanOrEqual(140);
    }
  });
});

describe('the workflows', () => {
  it('Fork proof runs main’s code only, with no AWS and no secret', () => {
    const text = code('fork-proof.yml');
    expect(text).toMatch(/^on:\n {2}workflow_run:\n/m);
    expect(text.match(/actions\/checkout@/g)).toHaveLength(1);
    expect(text).toMatch(/with:\n\s+ref: main\n\s+persist-credentials: false\n/);
    expect(text).toContain(
      'permissions:\n  contents: read\n  pull-requests: read\n  statuses: write\n',
    );
    expect(text).not.toMatch(/secrets\.|id-token|configure-aws/);
    // Values a contributor chooses (the branch's name) reach a shell only as variables.
    expect(text.slice(text.indexOf('run: '))).not.toContain('${{');
  });

  it('Fork integration never runs in this repository or on a pull request', () => {
    const text = code('fork-integration.yml');
    expect(text).toContain("if: github.repository != 'jobdeputy/jobdeputy'");
    expect(text).not.toContain('pull_request');
    expect(text).toContain("JD_FULL: '1'");
    expect(text).toContain('pnpm test:integration');
    // The stack goes in a job of its own, which a cancelled or timed-out run still starts.
    const [run, del] = text.split('\n  delete-stack:\n');
    expect(run).not.toContain('delete-pr-stack.sh');
    expect(del).toContain('delete-pr-stack.sh');
    expect(del).toContain("if: always() && needs.integration.outputs.deploying == 'true'");
    // The account-deletion test runs for the same files as in this repository's Integration.
    const deletion = (name: string) => code(name).match(/'\^\(apps\/worker[^']+'/)?.[0];
    expect(deletion('fork-integration.yml')).toBeTruthy();
    expect(deletion('fork-integration.yml')).toBe(deletion('integration.yml'));
    expect(text).toContain("deletion == 'true' && '1'");
  });
});

describe('the role in a contributor’s account', () => {
  const subject = 'repo:someone@12/jobdeputy@34';
  const template = (existingOidcProvider = false) =>
    Template.fromStack(
      new CicdStack(new App(), 'fork', {
        env: { region: 'us-east-1', account: '111111111111' },
        ...forkCicdProps(subject),
        existingOidcProvider,
      }),
    );

  it('is the PR role alone, for that fork’s environment alone', () => {
    const roles = Object.values(template().findResources('AWS::IAM::Role'));
    expect(roles).toHaveLength(1);
    expect(roles[0]?.Properties.RoleName).toBe('jobdeputy-github-pr-integration');
    expect(
      roles[0]?.Properties.AssumeRolePolicyDocument.Statement[0].Condition.StringEquals[
        'token.actions.githubusercontent.com:sub'
      ],
    ).toBe(`${subject}:environment:fork-integration`);
  });

  it('uses the account’s GitHub provider when it has one', () => {
    template().resourceCountIs('AWS::IAM::OIDCProvider', 1);
    template(true).resourceCountIs('AWS::IAM::OIDCProvider', 0);
  });

  it('refuses a pattern, and this repository', () => {
    for (const bad of ['repo:*', 'repo:someone/*', '*', 'repo:someone/jobdeputy:ref:x', '']) {
      expect(() => forkCicdProps(bad), bad).toThrow(/OIDC subject/);
    }
    expect(() => forkCicdProps(GITHUB_OIDC_SUBJECT_PREFIX)).toThrow(/itself/);
  });
});

// The status script against a stand-in `gh`: what it posts for the open pull requests.
describe('scripts/fork-proof.mjs, run', () => {
  const shas = { ours: '1', gone: '2', broken: '3', same: '4', rerun: '5' };
  const full = (digit: string) => digit.repeat(40);

  it('sets each fork’s status, past one it can’t read, and only when it changed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fork-proof-'));
    try {
      const pull = (digit: string, fork: string | null) => ({
        number: Number(digit),
        head: { sha: full(digit), repo: { full_name: fork } },
      });
      const pulls = [
        pull(shas.ours, 'jobdeputy/jobdeputy'),
        pull(shas.gone, null), // the fork was deleted
        pull(shas.broken, 'someone/jobdeputy'),
        pull(shas.same, 'someone/jobdeputy'),
        pull(shas.rerun, 'someone/jobdeputy'),
      ];
      const passed = run({ head_sha: full(shas.rerun) });
      writeFileSync(
        join(dir, 'gh'),
        `#!/usr/bin/env node
        const fs = require('node:fs');
        const path = process.argv[3];
        const out = (value) => console.log(JSON.stringify(value));
        const none = 'No Fork integration run on this commit in the fork yet';
        if (path.includes('/pulls?')) out(${JSON.stringify(pulls)});
        else if (path.includes('${full(shas.broken)}')) process.exit(1); // a 502
        else if (path.includes('/commits/')) out([
          { context: 'Other', state: 'success' },
          path.includes('${full(shas.same)}')
            ? { context: 'Fork proof', state: 'pending', description: none, target_url: null }
            : { context: 'Fork proof', state: 'failure', description: 'Fork integration ended: cancelled' },
        ]);
        else if (path.includes('/compare/')) {
          if (!process.argv.includes('--jq')) process.exit(1); // never the patches
          out([{ filename: 'apps/api/src/jobs.ts', previous_filename: null }]);
        } else if (path.includes('/statuses/')) {
          fs.appendFileSync(process.env.DIR + '/posted', path + ' ' + process.argv.find((a) => a.startsWith('state=')) + '\\n');
          out({});
        } else out({ workflow_runs: [${JSON.stringify(passed)}] });`,
        { mode: 0o755 },
      );
      execFileSync('node', ['scripts/fork-proof.mjs'], {
        cwd: ROOT,
        env: {
          ...process.env,
          PATH: `${dir}:${process.env.PATH}`,
          DIR: dir,
          REPO: 'jobdeputy/jobdeputy',
        },
        stdio: 'pipe',
        timeout: 30_000,
      });
      expect(readFileSync(join(dir, 'posted'), 'utf8')).toBe(
        `repos/jobdeputy/jobdeputy/statuses/${full(shas.rerun)} state=success\n`,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('the scan stand-in (AWS’s free plan has no GuardDuty)', () => {
  it('takes GuardDuty’s place in a contributor’s test stack, and passes every guard', () => {
    const app = buildApp({ stage: 'dev', owner: 'pr1', scanStandIn: true, env: {} });
    expect(checkGuards(app)).toEqual([]);
    const t = Template.fromStack(app.node.findChild('jobdeputy-dev-pr1-iad') as never);
    t.resourceCountIs('AWS::GuardDuty::MalwareProtectionPlan', 0);
    t.hasOutput('MalwareScan', { Value: 'stand-in' });
  });

  it('is refused in every other stack, and used by no other workflow', () => {
    for (const options of [
      { stage: 'prod' },
      { stage: 'dev' },
      { stage: 'dev', owner: 'nava' },
    ] as const) {
      expect(() => buildApp({ ...options, scanStandIn: true, env: {} })).toThrow(/only for a test/);
    }
    const users = readdirSync(join(ROOT, '.github', 'workflows')).filter((name) =>
      code(name).includes('malwareScan'),
    );
    expect(users).toEqual(['fork-integration.yml']);
  });

  it('leaves GuardDuty in dev, prod and this repository’s PR stacks', () => {
    for (const [stage, owner, name] of [
      ['dev', undefined, 'jobdeputy-dev-iad'],
      ['prod', undefined, 'jobdeputy-prod-iad'],
      ['dev', 'pr12', 'jobdeputy-dev-pr12-iad'],
    ] as const) {
      const app = buildApp({ stage, ...(owner ? { owner } : {}), env: {} });
      const t = Template.fromStack(app.node.findChild(name) as never);
      t.resourceCountIs('AWS::GuardDuty::MalwareProtectionPlan', 1);
      expect(Object.keys(t.findOutputs('MalwareScan')), name).toEqual([]);
    }
  });
});

describe('a contributor’s account locked to another Region', () => {
  const contributorRegion = 'us-east-2';
  const theirs = (over: object = {}) =>
    buildApp({
      stage: 'dev',
      owner: 'pr1',
      scanStandIn: true,
      contributorRegion,
      env: {},
      ...over,
    });
  const placed = (app: App) => app.synth().stacks.map((s) => [s.stackName, s.environment.region]);

  it('gets its test stack there, with nothing that names another Region', () => {
    const app = theirs();
    expect(placed(app)).toEqual([['jobdeputy-dev-pr1-iad', contributorRegion]]);
    expect(checkGuards(app, contributorRegion)).toEqual([]);
  });

  it('gets only the key and the test users besides, and no site', () => {
    const app = theirs({ owner: undefined, scanStandIn: false });
    expect(placed(app)).toEqual([
      ['jobdeputy-dev-iad-keys', contributorRegion],
      ['jobdeputy-dev-iad-test-users', contributorRegion],
    ]);
    expect(checkGuards(app, contributorRegion)).toEqual([]);
  });

  it('is refused for prod, personal stacks and our own pull request stacks', () => {
    for (const over of [
      { stage: 'prod', owner: undefined, scanStandIn: false },
      { owner: 'nava', scanStandIn: false },
      { owner: 'pr1', scanStandIn: false },
    ] as const) {
      expect(() => theirs(over)).toThrow(/forkRegion is only/);
    }
  });

  it('still fails the guards for every other stack, and unless it is asked for', () => {
    expect(checkGuards(theirs())).not.toEqual([]);
    for (const name of ['jobdeputy-dev-iad', 'jobdeputy-prod-iad', 'jobdeputy-dev-nava-iad']) {
      const app = new App();
      new Stack(app, name, { env: { region: contributorRegion } });
      expect(checkGuards(app, contributorRegion), name).toHaveLength(1);
    }
  });

  it('is asked for by the fork’s workflow and set-up only', () => {
    const files = readdirSync(join(ROOT, '.github', 'workflows')).filter((name) =>
      code(name).includes('forkRegion'),
    );
    expect(files).toEqual(['fork-integration.yml']);
    expect(code('fork-integration.yml')).not.toMatch(/aws-region: us-|-us-east-1/);
  });

  it('is never guessed', () => {
    expect(contributorRegionFromContext(undefined)).toBeUndefined();
    expect(contributorRegionFromContext('eu-central-1')).toBe('eu-central-1');
    for (const bad of ['', 'ohio', 'us-east-1 ', '*', true]) {
      expect(() => contributorRegionFromContext(bad), String(bad)).toThrow(/Not an AWS Region/);
    }
  });
});
