import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// #622: what a PR's Integration run deploys and tests, from the files the PR changes
// (scripts/ci-plan.mjs, asked by .github/workflows/integration.yml).
const ROOT = join(__dirname, '..', '..');
// biome-ignore lint/suspicious/noExplicitAny: a plain .mjs script, without types.
const plan: any = await import(join(ROOT, 'scripts', 'ci-plan.mjs'));
const workflow = (name: string) => readFileSync(join(ROOT, '.github', 'workflows', name), 'utf8');

describe('deploysNothing: a PR with nothing for a stack or the integration tests', () => {
  it.each([
    ['Markdown', ['README.md', 'docs/testing.md', 'apps/api/README.md']],
    ['the web app', ['apps/web/src/App.tsx', 'apps/web/e2e/landing.spec.ts']],
    ['the extension', ['apps/extension/src/popup.tsx', 'apps/extension/wxt.config.ts']],
    [
      'unit tests and their fixtures',
      [
        'apps/worker/test/crawl-worker.test.ts',
        'packages/catalog/test/fixtures/workday-list.json',
        'infra/test/guards.test.ts',
      ],
    ],
    ['the integration helpers’ own unit tests', ['tests/integration/src/cleanup.unit.test.ts']],
    [
      'the smoke checks, the load test, the pipeline page',
      [
        'tests/smoke/src/smoke.ts',
        'tests/integration/load/mix.k6.js',
        'tools/pipeline-site/src/main.ts',
        'packages/pipeline-model/src/model.ts',
      ],
    ],
    [
      'other workflows and GitHub files',
      [
        '.github/workflows/web.yml',
        '.github/workflows/ci.yml',
        '.github/pull_request_template.md',
        '.github/actions/deploy-assembly/action.yml',
      ],
    ],
    [
      'docs that are not Markdown, and the plugin',
      ['docs/flows/crawl.png', 'plugins/jobdeputy/plugin.json'],
    ],
  ])('%s: no deploy', (_what, files) => {
    expect(plan.deploysNothing(files)).toBe(true);
  });

  it.each([
    ['an API handler', ['apps/api/src/jobs.ts']],
    ['a worker', ['apps/worker/src/crawl-worker.ts']],
    ['a package’s source', ['packages/shared/src/auth.ts']],
    ['the stack', ['infra/lib/cell-stack.ts']],
    ['an integration test', ['tests/integration/src/jobs.test.ts']],
    ['an integration helper', ['tests/integration/src/stack.ts']],
    ['the integration tests’ config', ['tests/integration/vitest.config.ts']],
    ['the fixtures package the integration tests use', ['packages/test-fixtures/src/index.ts']],
    ['Integration’s own workflow', ['.github/workflows/integration.yml']],
    ['a script (Integration runs several)', ['scripts/delete-pr-stack.sh']],
    ['this plan', ['scripts/ci-plan.mjs']],
    ['a root file', ['package.json']],
    ['the lockfile', ['pnpm-lock.yaml']],
    ['a file of a kind nobody listed', ['something/new.ts']],
    ['a source file named like a test folder', ['apps/api/src/test/helper.ts']],
  ])('%s: deploys', (_what, files) => {
    expect(plan.deploysNothing(files)).toBe(false);
    // And one deployed file among harmless ones still deploys.
    expect(plan.deploysNothing(['README.md', 'apps/web/src/App.tsx', ...files])).toBe(false);
  });

  it('fails safe on an empty list (a diff that could not be read)', () => {
    expect(plan.deploysNothing([])).toBe(false);
  });
});

describe('a moved file (integration.yml asks git for both of its paths)', () => {
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, encoding: 'utf8' });

  it('still deploys when a deployed file moves into a folder no stack holds', () => {
    const repo = mkdtempSync(join(tmpdir(), 'ci-plan-'));
    try {
      git(repo, 'init', '-q');
      git(repo, 'config', 'user.email', 'test@example.com');
      git(repo, 'config', 'user.name', 'Test');
      mkdirSync(join(repo, 'apps/worker/src'), { recursive: true });
      mkdirSync(join(repo, 'apps/worker/test'), { recursive: true });
      writeFileSync(join(repo, 'apps/worker/src/template.html'), '<p>read at run time</p>\n');
      git(repo, 'add', '-A');
      git(repo, 'commit', '-q', '-m', 'one');
      git(repo, 'mv', 'apps/worker/src/template.html', 'apps/worker/test/template.html');
      git(repo, 'commit', '-q', '-m', 'two');

      // What git lists by default: only the new path, which nothing deploys.
      const renamed = plan.parseFiles(git(repo, 'diff', '--name-only', '-M', 'HEAD~1', 'HEAD'));
      expect(renamed).toEqual(['apps/worker/test/template.html']);
      expect(plan.deploysNothing(renamed)).toBe(true);

      // What the workflow asks for: the old path too.
      const both = plan.parseFiles(
        git(repo, 'diff', '--name-only', '--no-renames', 'HEAD~1', 'HEAD'),
      );
      expect(both).toContain('apps/worker/src/template.html');
      expect(plan.deploysNothing(both)).toBe(false);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it('is how every list of changed files in integration.yml is read', () => {
    const diffs = workflow('integration.yml').match(/git diff --name-only[^\n]*/g) ?? [];
    expect(diffs.length).toBeGreaterThanOrEqual(2);
    for (const diff of diffs) expect(diff, diff).toContain('--name-only --no-renames');
  });
});

it('Integration counts only the PR’s own changes, not what main got since (#1051)', () => {
  const text = workflow('integration.yml');
  expect(text).toContain('fork=$(git merge-base "$BASE" "$HEAD_SHA")');
  // BASE, main as it is now, is used for nothing else.
  expect(text.match(/\$\{?BASE\b/g)).toHaveLength(1);
  expect(text).toContain('if deploys_nothing "$fork" "$HEAD_SHA"; then');
  expect(text).toMatch(/FORK: \$\{\{ steps\.changes\.outputs\.fork \}\}/);
});

it('no workflow leaves an integration test file out of a run (JD_SKIP is gone)', () => {
  for (const name of readdirSync(join(ROOT, '.github', 'workflows'))) {
    expect(workflow(name), name).not.toContain('JD_SKIP');
  }
});

describe('the PR stack’s delete (integration.yml)', () => {
  const text = workflow('integration.yml');
  const job = (name: string) =>
    text.slice(text.indexOf(`\n  ${name}:\n`)).split(/\n {2}[a-z-]+:\n/)[1] ?? '';

  it('runs in its own job, after the required check, however that ended', () => {
    expect(job('integration')).not.toContain('delete-pr-stack.sh');
    const del = job('delete-stack');
    expect(del).toContain('needs: [lock, integration]');
    expect(del).toMatch(/if: >-\n\s+always\(\) && needs\.lock\.result == 'success' &&/);
    expect(del).toContain("needs.integration.outputs.deployed != 'false'");
    expect(del).toContain('scripts/delete-pr-stack.sh "$STACK"');
    expect(del).toContain('scripts/cleanup-log-groups.sh stack "$STACK"');
  });

  it('never runs for a PR that Integration’s gates refused (it runs the PR’s scripts with AWS access)', () => {
    expect(job('delete-stack')).toContain("needs.integration.outputs.gates == 'true'");
    const run = job('integration');
    expect(run).toContain('gates: ${' + '{ steps.changes.outputs.gates }}');
    // The output is written only after every gate: a refused run ends before this line.
    const written = run.indexOf('echo "gates=true" >> "$GITHUB_OUTPUT"');
    expect(written).toBeGreaterThan(0);
    expect(run.match(/gates=true/g)).toHaveLength(1);
    for (const gate of [
      'Refuse PRs from forks',
      "Dependabot PRs need a maintainer's safe-to-test label",
      'Check this run holds its Integration slot',
    ]) {
      const at = run.indexOf(`- name: ${gate}`);
      expect(at, gate).toBeGreaterThan(0);
      expect(at, gate).toBeLessThan(written);
    }
    // And no step before it reaches AWS.
    expect(run.slice(0, written)).not.toContain('configure-aws-credentials');
  });

  it('has time for every try of the delete, inside the time a slot is held', () => {
    const minutes = (text: string) => Number(text.match(/timeout-minutes: (\d+)/)?.[1]);
    const script = readFileSync(join(ROOT, 'scripts', 'delete-pr-stack.sh'), 'utf8');
    const attempts = Number(script.match(/^ATTEMPTS=(\d+)$/m)?.[1]);
    expect(attempts).toBeGreaterThan(0);
    // A delete takes about 4 minutes and a failed one about 5; then a 30-second pause.
    expect(minutes(job('delete-stack'))).toBeGreaterThanOrEqual(attempts * 6);
    const lock = readFileSync(join(ROOT, 'scripts', 'integration-lock.sh'), 'utf8');
    const stale = Number(lock.match(/LOCK_STALE_MINUTES:-(\d+)/)?.[1]);
    expect(minutes(job('integration')) + minutes(job('delete-stack'))).toBeLessThan(stale);
  });

  it('writes the lock only with main’s copy of the lock script and slot count (#456)', () => {
    for (const name of ['lock', 'unlock']) {
      const steps = job(name);
      expect(steps, name).toContain('contents: write');
      expect(steps, name).toMatch(
        /- uses: actions\/checkout@[0-9a-f]{40} # v[\d.]+\n\s+with:\n\s+ref: main\n\s+persist-credentials: false\n/,
      );
      expect(steps.match(/actions\/checkout@/g), name).toHaveLength(1);
    }
  });

  it('holds the run’s slot until the stack is gone', () => {
    expect(job('unlock')).toContain('needs: [lock, integration, delete-stack]');
    expect(job('unlock')).toContain("if: always() && needs.lock.result != 'skipped'");
  });
});
