#!/usr/bin/env node
// #1228 (decision 0037): did a fork's pull request pass the integration tests in the contributor's
// own AWS account? Reads the fork's "Fork integration" run on the exact commit from GitHub's API
// and sets the commit status "Fork proof". Run by .github/workflows/fork-proof.yml from main.
//
// GitHub records the run, so its result can't be typed in. The code it ran is the pull request's
// own, so a change to the tests or to what runs them is named in the status for the reviewer.
import { execFileSync } from 'node:child_process';
import { deploysNothing } from './ci-plan.mjs';

export const WORKFLOW = '.github/workflows/fork-integration.yml';
/** GitHub's compare lists at most this many files: at the limit, some may be missing. */
export const MAX_FILES = 300;

/**
 * Files whose code runs on the runner with the tests, or decides what they check: a pass that
 * changed one needs a closer look.
 */
const TESTS_OR_CHECKS = [
  /^\.github\//,
  /^scripts\//,
  /^tests\/integration\//,
  // The tests import these.
  /^packages\/(test-fixtures|shared|db)\//,
  /(^|\/)package\.json$/,
  // Root files: the lockfile, pnpm's settings and hooks (.pnpmfile.cjs), shared configuration.
  /^[^/]+$/,
  // Run by `cdk deploy`.
  /^infra\//,
];

/** The model eval (integration.yml) needs JobDeputy's own model access, so no fork runs it. */
const MODEL = /^packages\/llm\/(src\/|eval\/|package\.json$)|^packages\/shared\/src\/ai\.ts$/;

/** Both paths of each file in a compare answer, as `git diff --no-renames` lists a move. */
export function changedFiles(files) {
  return files.flatMap((f) =>
    f.previous_filename ? [f.previous_filename, f.filename] : [f.filename],
  );
}

/** The status for a commit: `files` it changes, `runs` GitHub lists for it in the fork. */
export function decide({ sha, files, truncated = false, runs }) {
  if (!truncated && deploysNothing(files)) {
    return { state: 'success', description: 'Nothing here needs the AWS integration tests' };
  }
  // A pull_request run is left out: its workflow file comes from a merge, not from this commit.
  const run = runs
    .filter(
      (r) =>
        r.path === WORKFLOW &&
        r.head_sha === sha &&
        (r.event === 'push' || r.event === 'workflow_dispatch'),
    )
    .sort((a, b) => b.id - a.id)[0];
  if (!run) {
    return {
      state: 'pending',
      description: 'No Fork integration run on this commit in the fork yet',
    };
  }
  const url = run.html_url;
  if (run.status !== 'completed') {
    return { state: 'pending', description: 'Fork integration is running in the fork', url };
  }
  if (run.conclusion !== 'success') {
    return { state: 'failure', description: `Fork integration ended: ${run.conclusion}`, url };
  }
  if (files.some((f) => MODEL.test(f))) {
    return {
      state: 'success',
      description: 'Passed. REVIEW: the AI model check was not run, and this PR changes that code',
      url,
    };
  }
  const changed = truncated || files.some((f) => TESTS_OR_CHECKS.some((p) => p.test(f)));
  return {
    state: 'success',
    description: changed
      ? 'Passed. REVIEW: this PR changes the tests or what runs them'
      : "Passed in the contributor's own AWS account",
    url,
  };
}

const api = (path, ...args) =>
  JSON.parse(execFileSync('gh', ['api', path, ...args], { encoding: 'utf8' }) || 'null');

async function main() {
  const { REPO, FORK, HEAD_SHA } = process.env;
  if (!/^[\w.-]+\/[\w.-]+$/.test(FORK ?? '') || !/^[0-9a-f]{40}$/.test(HEAD_SHA ?? '') || !REPO) {
    throw new Error('Set REPO, FORK (owner/name) and HEAD_SHA (a full commit).');
  }
  const post = ({ state, description, url }) => {
    console.log(`${state}: ${description}${url ? ` (${url})` : ''}`);
    const fields = {
      state,
      context: 'Fork proof',
      description,
      ...(url ? { target_url: url } : {}),
    };
    api(
      `repos/${REPO}/statuses/${HEAD_SHA}`,
      ...Object.entries(fields).flatMap(([k, v]) => ['-f', `${k}=${v}`]),
    );
  };
  const until = Date.now() + 90 * 60_000;
  let last = '';
  let listed;
  // To the deadline even after a failure: the contributor may re-run it in the fork, and nothing
  // here would hear of that. A read that fails (a GitHub error) is tried again a minute later.
  for (;;) {
    let status;
    try {
      // GitHub keeps a fork's commits readable from this repository. Names only: the patches of
      // a large change are megabytes.
      listed ??= api(
        `repos/${REPO}/compare/main...${HEAD_SHA}`,
        '--jq',
        '[.files[]? | {filename, previous_filename}]',
      );
      const { workflow_runs: runs } = api(
        `repos/${FORK}/actions/runs?head_sha=${HEAD_SHA}&per_page=100`,
      );
      status = decide({
        sha: HEAD_SHA,
        files: changedFiles(listed),
        truncated: listed.length >= MAX_FILES,
        runs,
      });
      const now = `${status.state} ${status.description} ${status.url}`;
      if (now !== last) {
        post(status);
        last = now;
      }
      if (status.state === 'success') return;
    } catch (error) {
      console.log(`::warning::GitHub could not be read, trying again: ${error.message}`);
    }
    if (Date.now() > until) break;
    await new Promise((resolve) => setTimeout(resolve, 60_000));
  }
  if (!last.startsWith('failure')) {
    post({
      state: 'failure',
      description: 'No finished run after 90 minutes. Once it passes, close and reopen the PR',
    });
  }
}

if (process.argv[1]?.endsWith('fork-proof.mjs')) await main();
