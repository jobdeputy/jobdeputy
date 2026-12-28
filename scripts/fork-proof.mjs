#!/usr/bin/env node
// #1228 (decision 0037): did a fork's pull request pass the integration tests in the contributor's
// own AWS account? For each open one, reads the fork's "Fork integration" run on its newest commit
// from GitHub's API and sets the commit status "Fork proof". Run by .github/workflows/fork-proof.yml from main.
//
// GitHub records the run, so its result can't be typed in. The code it ran is the pull request's
// own, so a change to the tests or to what runs them is named in the status for the reviewer.
import { execFileSync } from 'node:child_process';
import { deploysNothing } from './ci-plan.mjs';

export const WORKFLOW = '.github/workflows/fork-integration.yml';
const CONTEXT = 'Fork proof';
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
  const review = [
    ...(truncated || files.some((f) => TESTS_OR_CHECKS.some((p) => p.test(f)))
      ? ['this PR changes the tests or what runs them']
      : []),
    ...(files.some((f) => MODEL.test(f)) ? ['the AI model check was not run'] : []),
  ];
  return {
    state: 'success',
    description:
      review.length > 0
        ? `Passed. REVIEW: ${review.join('; ')}`
        : "Passed in the contributor's own AWS account",
    url,
  };
}

const api = (path, ...args) =>
  JSON.parse(execFileSync('gh', ['api', path, ...args], { encoding: 'utf8' }) || 'null');

/** Reads one pull request and sets its status, unless it already says the same. */
function check(repo, { number, head }) {
  const { sha } = head;
  const fork = head.repo.full_name;
  if (!/^[\w.-]+\/[\w.-]+$/.test(fork) || !/^[0-9a-f]{40}$/.test(sha)) throw new Error('Bad head');
  // GitHub lists a commit's statuses newest first.
  const now = api(`repos/${repo}/commits/${sha}/statuses?per_page=100`).find(
    (s) => s.context === CONTEXT,
  );
  if (now?.state === 'success') return;
  // GitHub keeps a fork's commits readable from this repository. Names only: the patches of a
  // large change are megabytes.
  const listed = api(
    `repos/${repo}/compare/main...${sha}`,
    '--jq',
    '[.files[]? | {filename, previous_filename}]',
  );
  const { workflow_runs: runs } = api(`repos/${fork}/actions/runs?head_sha=${sha}&per_page=100`);
  const { state, description, url } = decide({
    sha,
    files: changedFiles(listed),
    truncated: listed.length >= MAX_FILES,
    runs,
  });
  console.log(`#${number} ${state}: ${description}`);
  if (
    now?.state === state &&
    now.description === description &&
    (now.target_url ?? undefined) === url
  )
    return;
  const fields = { state, context: CONTEXT, description, ...(url ? { target_url: url } : {}) };
  api(
    `repos/${repo}/statuses/${sha}`,
    ...Object.entries(fields).flatMap(([k, v]) => ['-f', `${k}=${v}`]),
  );
}

function main() {
  const repo = process.env.REPO;
  if (!repo) throw new Error('Set REPO.');
  const pulls = api(
    `repos/${repo}/pulls?state=open&per_page=100`,
    '--jq',
    '[.[] | {number, head: {sha: .head.sha, repo: {full_name: .head.repo.full_name}}}]',
  ).filter((pull) => pull.head.repo.full_name && pull.head.repo.full_name !== repo);
  for (const pull of pulls) {
    // One that can't be read now is read again in a few minutes, and never stops the others.
    try {
      check(repo, pull);
    } catch (error) {
      console.log(`::warning::#${pull.number} could not be read: ${error.message}`);
    }
  }
}

if (process.argv[1]?.endsWith('fork-proof.mjs')) main();
