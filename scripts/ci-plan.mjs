#!/usr/bin/env node
// Does a PR's Integration run need a stack? From the files the PR changes (#622):
//
//   git diff --name-only --no-renames <base> <head> | node scripts/ci-plan.mjs deploys-nothing
//     "true" when no changed file is deployed to a stack or read by the integration tests: the
//     run then deploys and tests nothing. Otherwise "false".
//
// It fails safe: an empty list, or a file in no list below, means deploy and test everything.
// --no-renames, so a moved file is listed under its old path too: moving a deployed file into a
// folder below still counts as a deployed change.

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
  // Every workflow but Integration's own, here and in a fork (#1228).
  /^\.github\/(?!workflows\/(fork-)?integration\.yml$)/,
  /^docs\//,
  /^plugins\//,
];

const matches = (patterns, file) => patterns.some((pattern) => pattern.test(file));

/** True when the list is not empty and every file in it is outside what a stack deploys. */
export function deploysNothing(files) {
  return files.length > 0 && files.every((file) => matches(NOT_DEPLOYED, file));
}

/** The changed files, one a line (`git diff --name-only`), without blank lines. */
export function parseFiles(text) {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

if (process.argv[1]?.endsWith('ci-plan.mjs')) {
  if (process.argv[2] !== 'deploys-nothing') {
    console.error(
      'Usage: git diff --name-only --no-renames <base> <head> | node scripts/ci-plan.mjs deploys-nothing',
    );
    process.exit(2);
  }
  let text = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) text += chunk;
  console.log(String(deploysNothing(parseFiles(text))));
}
