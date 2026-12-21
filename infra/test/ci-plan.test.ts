import { existsSync, readdirSync, readFileSync } from 'node:fs';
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

describe('skippedFiles: the slow files a catalog-only PR leaves to the run after its merge', () => {
  const catalog = [
    'packages/catalog/src/sources/workday.ts',
    'apps/worker/src/catalog-visit.ts',
    'apps/api/src/catalog-search.ts',
    'apps/api/src/test-catalog-plan.ts',
    'packages/db/src/catalog-job-repository.ts',
    'tests/integration/src/catalog-planner.test.ts',
  ];

  it('leaves them out when everything deployed is the catalog’s', () => {
    expect(plan.skippedFiles(catalog)).toEqual(plan.SLOW_FILES);
    // With its unit tests and docs, as every catalog PR has.
    expect(
      plan.skippedFiles([
        ...catalog,
        'packages/catalog/test/workday.test.ts',
        'docs/flows/catalog.md',
        'apps/worker/test/catalog-visit.test.ts',
      ]),
    ).toEqual(plan.SLOW_FILES);
  });

  it.each([
    ['a shared package', 'packages/shared/src/jobs.ts'],
    ['the stack', 'infra/lib/cell-stack.ts'],
    ['the database package’s own code', 'packages/db/src/client.ts'],
    ['another worker', 'apps/worker/src/tailoring-worker.ts'],
    ['the MCP server', 'apps/api/src/mcp.ts'],
    ['a slow file itself', 'tests/integration/src/grants.test.ts'],
    ['an integration helper', 'tests/integration/src/stack.ts'],
    ['the lockfile', 'pnpm-lock.yaml'],
    ['this plan', 'scripts/ci-plan.mjs'],
    ['a folder named for the catalog (not one file)', 'apps/worker/src/catalog-new/index.ts'],
  ])('leaves nothing out when the PR also changes %s', (_what, file) => {
    expect(plan.skippedFiles([...catalog, file])).toEqual([]);
    expect(plan.skippedFiles([file])).toEqual([]);
  });

  it('leaves nothing out when nothing is deployed (that run deploys nothing anyway) or the list is empty', () => {
    expect(plan.skippedFiles(['README.md', 'apps/web/src/App.tsx'])).toEqual([]);
    expect(plan.skippedFiles([])).toEqual([]);
  });

  it('gives the caller its own copy of the list', () => {
    plan.skippedFiles(catalog).pop();
    expect(plan.skippedFiles(catalog)).toHaveLength(plan.SLOW_FILES.length);
  });
});

describe('the slow files', () => {
  const tests = join(ROOT, 'tests', 'integration', 'src');

  it('each name a test file', () => {
    for (const name of plan.SLOW_FILES) {
      expect(existsSync(join(tests, `${name}.test.ts`)), name).toBe(true);
    }
  });

  // Why a catalog-only PR may leave them out: neither the tests nor the code they exercise
  // (their handlers, workers and repositories) reads the catalog's.
  it('run no catalog code', () => {
    const named = (dir: string, pattern: RegExp) =>
      readdirSync(join(ROOT, dir), { recursive: true, encoding: 'utf8' })
        .filter((file) => file.endsWith('.ts') && pattern.test(file))
        .map((file) => join(dir, file));
    const area = /^(tailoring|grants?|ping)[-./]/;
    const files = [
      ...plan.SLOW_FILES.map((name: string) =>
        join('tests', 'integration', 'src', `${name}.test.ts`),
      ),
      ...named('apps/api/src', area),
      ...named('apps/worker/src', area),
      ...named('packages/db/src', area),
    ];
    expect(files.length).toBeGreaterThan(8);
    for (const file of files) {
      const text = readFileSync(join(ROOT, file), 'utf8');
      expect(text, file).not.toMatch(/from '@jobdeputy\/catalog|from '\.{1,2}\/(.*\/)?catalog-/);
    }
  });

  it('are left out only by PR Integration: never after a merge, never at night', () => {
    expect(workflow('integration.yml')).toMatch(
      /JD_SKIP: \$\{\{ steps\.changes\.outputs\.skip \}\}/,
    );
    for (const name of ['deploy-dev.yml', 'nightly.yml', 'release-prod.yml', 'rollback.yml']) {
      expect(workflow(name), name).not.toContain('JD_SKIP');
    }
  });
});

describe('the PR stack’s delete (integration.yml)', () => {
  const text = workflow('integration.yml');
  const job = (name: string) =>
    text.slice(text.indexOf(`\n  ${name}:\n`)).split(/\n {2}[a-z-]+:\n/)[1] ?? '';

  it('runs in its own job, after the required check, however that ended', () => {
    expect(job('integration')).not.toContain('delete-pr-stack.sh');
    const del = job('delete-stack');
    expect(del).toContain('needs: [lock, integration]');
    expect(del).toMatch(
      /if: always\(\) && needs\.lock\.result == 'success' && needs\.integration\.outputs\.deployed != 'false'/,
    );
    expect(del).toContain('scripts/delete-pr-stack.sh "$STACK"');
    expect(del).toContain('scripts/cleanup-log-groups.sh stack "$STACK"');
  });

  it('holds the run’s slot until the stack is gone', () => {
    expect(job('unlock')).toContain('needs: [lock, integration, delete-stack]');
    expect(job('unlock')).toContain("if: always() && needs.lock.result != 'skipped'");
  });
});
