#!/usr/bin/env node
// What a PR's Integration run needs, from the files the PR changes (#622). The Integration
// workflow asks two questions:
//
//   git diff --name-only <base> <head> | node scripts/ci-plan.mjs deploys-nothing
//     "true" when no changed file is deployed to a stack or read by the integration tests: the
//     run then deploys and tests nothing. Otherwise "false".
//
//   git diff --name-only <base> <head> | node scripts/ci-plan.mjs skip
//     The integration test files this PR may leave out, comma separated (JD_SKIP), or nothing.
//     The slowest files run on a PR only when it changes more than the shared job catalog; they
//     always run after a merge (Deploy dev) and every night.
//
// Both fail safe: an empty list, or a file in no list below, means deploy and test everything.

/**
 * Files no stack deploys and no integration test reads. A file is here only when both hold:
 * anything else (a root file, a script, a package's source) counts as deployed.
 */
export const NOT_DEPLOYED = [
  /\.md$/,
  // The web app and the extension: built and tested by their own workflows; no PR stack holds them.
  /^apps\/web\//,
  /^apps\/extension\//,
  // Unit tests and their fixtures (`pnpm verify`, the CI workflow).
  /^(apps|packages)\/[^/]+\/test\//,
  /^infra\/test\//,
  /^tests\/integration\/src\/[^/]+\.unit\.test\.ts$/,
  // Run by other workflows: the smoke and monitor checks (after a shared stage's deploy), the
  // load test (by hand), the pipeline page and its model.
  /^tests\/smoke\//,
  /^tests\/integration\/load\//,
  /^tools\//,
  /^packages\/pipeline-model\//,
  // Every workflow but Integration's own.
  /^\.github\/(?!workflows\/integration\.yml$)/,
  /^docs\//,
  /^plugins\//,
];

/**
 * The shared job catalog: its package, and the files named for it in the API, the worker, the
 * database package and the integration tests. The slow files below don't run its code.
 */
export const CATALOG = [
  /^packages\/catalog\//,
  /^apps\/(api|worker)\/src\/catalog-[^/]+$/,
  /^apps\/api\/src\/test-catalog-[^/]+$/,
  /^packages\/db\/src\/catalog-[^/]+$/,
  /^tests\/integration\/src\/catalog-[^/]+\.test\.ts$/,
];

/**
 * The three slowest integration files (45% of the suite's time, measured 2026-12-20), by name:
 * `tests/integration/src/<name>.test.ts`. None of them runs catalog code.
 */
export const SLOW_FILES = ['tailoring', 'grants', 'ping-jobs'];

const matches = (patterns, file) => patterns.some((pattern) => pattern.test(file));

/** True when the list is not empty and every file in it is outside what a stack deploys. */
export function deploysNothing(files) {
  return files.length > 0 && files.every((file) => matches(NOT_DEPLOYED, file));
}

/**
 * The slow files a PR that changes these files may leave out: all of them when everything it
 * deploys is the catalog's, none otherwise.
 */
export function skippedFiles(files) {
  const deployed = files.filter((file) => !matches(NOT_DEPLOYED, file));
  const catalogOnly = deployed.length > 0 && deployed.every((file) => matches(CATALOG, file));
  return files.length > 0 && catalogOnly ? [...SLOW_FILES] : [];
}

/** The changed files, one a line (`git diff --name-only`), without blank lines. */
export function parseFiles(text) {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

if (process.argv[1]?.endsWith('ci-plan.mjs')) {
  const question = process.argv[2];
  if (question !== 'deploys-nothing' && question !== 'skip') {
    console.error(
      'Usage: git diff --name-only <base> <head> | node scripts/ci-plan.mjs deploys-nothing|skip',
    );
    process.exit(2);
  }
  let text = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) text += chunk;
  const files = parseFiles(text);
  console.log(
    question === 'deploys-nothing' ? String(deploysNothing(files)) : skippedFiles(files).join(','),
  );
}
