/**
 * #169: rewrites the pinned "Release pipeline" issue from GitHub's runs (`pipeline-view.ts`
 * renders it). Run by `.github/workflows/pipeline-view.yml` with GITHUB_TOKEN (issues: write,
 * actions: read, contents: read) and GITHUB_REPOSITORY. Creates the issue and its `pipeline`
 * label the first time, and pins it (a failed pin is a warning, not a failure). JD_PIPELINE_DRY=1
 * prints the body and writes nothing.
 */
import {
  type Commit,
  MARKER,
  type PipelineInput,
  type Release,
  type Run,
  releasedSha,
  render,
} from './pipeline-view.js';

const token = process.env.GITHUB_TOKEN;
const repo = process.env.GITHUB_REPOSITORY;
if (!token || !repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
  console.error('GITHUB_TOKEN and GITHUB_REPOSITORY (owner/name) must be set');
  process.exit(2);
}
const API = 'https://api.github.com';
const TITLE = 'Release pipeline';
const LABEL = 'pipeline';
const COMMITS = 15;

async function gh<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'x-github-api-version': '2022-11-28',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
    },
  });
  if (!res.ok)
    throw new Error(`${init.method ?? 'GET'} ${path}: ${res.status} ${await res.text()}`);
  return (res.status === 204 ? undefined : await res.json()) as T;
}

type RunJson = Omit<Run, 'jobs'> & { head_branch: string; event: string; path: string };

/** A workflow's runs on main, newest first, without their jobs yet. */
async function runs(workflow: string, perPage: number): Promise<Run[]> {
  const data = await gh<{ workflow_runs: RunJson[] }>(
    `/repos/${repo}/actions/workflows/${workflow}/runs?branch=main&per_page=${perPage}`,
  );
  // Only this repository's own runs on main (a fork's can't name main here, but be strict).
  return data.workflow_runs
    .filter((r) => r.head_branch === 'main')
    .map((r) => ({
      id: r.id,
      run_number: r.run_number,
      head_sha: r.head_sha,
      display_title: r.display_title,
      status: r.status,
      conclusion: r.conclusion,
      html_url: r.html_url,
      created_at: r.created_at,
      updated_at: r.updated_at,
      jobs: [],
    }));
}

/** Jobs (with their steps) only for the runs shown: one request each, so few. */
async function withJobs(list: Run[], shown: (run: Run) => boolean): Promise<void> {
  await Promise.all(
    list.filter(shown).map(async (run) => {
      const data = await gh<{ jobs: Run['jobs'] }>(
        `/repos/${repo}/actions/runs/${run.id}/jobs?per_page=30`,
      );
      run.jobs = data.jobs;
    }),
  );
}

interface Artifact {
  expired: boolean;
  created_at: string;
  workflow_run: {
    id: number;
    head_branch: string;
    head_sha: string;
    repository_id: number;
    head_repository_id: number;
  };
}

/** The newest good build of a stage among our own release runs (as last-good-release.sh). */
async function current(
  stage: 'dev' | 'prod',
  known: Map<number, { run: Run; workflow: string }>,
  devRuns: Run[],
): Promise<Release | undefined> {
  const data = await gh<{ artifacts: Artifact[] }>(
    `/repos/${repo}/actions/artifacts?name=released-${stage}&per_page=50`,
  );
  const newest = data.artifacts
    .filter((a) => !a.expired && a.workflow_run.head_branch === 'main')
    .filter((a) => a.workflow_run.head_repository_id === a.workflow_run.repository_id)
    .filter((a) => known.has(a.workflow_run.id))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  if (!newest) return undefined;
  const { run, workflow } = known.get(newest.workflow_run.id) as { run: Run; workflow: string };
  // A rollback's commit is main's tip, not the build it redeployed: say "see the run".
  const sha =
    workflow === 'Deploy dev'
      ? run.head_sha
      : workflow === 'Release prod'
        ? releasedSha(run, devRuns)
        : undefined;
  return {
    runUrl: run.html_url,
    runNumber: run.run_number,
    workflow,
    ...(sha ? { sha } : {}),
    at: newest.created_at,
  };
}

const [commitsJson, devRuns, prodRuns, rollbacks] = await Promise.all([
  gh<{ sha: string; commit: { message: string }; html_url: string }[]>(
    `/repos/${repo}/commits?sha=main&per_page=${COMMITS}`,
  ),
  runs('deploy-dev.yml', 40),
  runs('release-prod.yml', 40),
  runs('rollback.yml', 10),
]);
const commits: Commit[] = commitsJson.map((c) => ({
  sha: c.sha,
  message: c.commit.message,
  html_url: c.html_url,
}));
const shas = new Set(commits.map((c) => c.sha));
const recentRollbacks = new Set(rollbacks.slice(0, 5));
await Promise.all([
  withJobs(devRuns, (r) => shas.has(r.head_sha)),
  withJobs(prodRuns, (r) => shas.has(releasedSha(r, devRuns) ?? '')),
  withJobs(rollbacks, (r) => recentRollbacks.has(r)),
]);
const known = new Map<number, { run: Run; workflow: string }>();
for (const [list, workflow] of [
  [devRuns, 'Deploy dev'],
  [prodRuns, 'Release prod'],
  [rollbacks, 'Rollback'],
] as const) {
  for (const run of list) known.set(run.id, { run, workflow });
}
const [dev, prod] = await Promise.all([
  current('dev', known, devRuns),
  current('prod', known, devRuns),
]);
const input: PipelineInput = {
  repo,
  commits,
  devRuns,
  prodRuns,
  rollbacks,
  current: { ...(dev ? { dev } : {}), ...(prod ? { prod } : {}) },
  now: new Date().toISOString(),
  // From the workflow (repository variables): unset when run by hand, then read from the runs.
  ...(process.env.JD_PROD_SET_UP ? { prodSetUp: process.env.JD_PROD_SET_UP === 'true' } : {}),
  ...(/^\d{1,3}$/.test(process.env.JD_SOAK_MINUTES ?? '')
    ? { soakMinutes: Number(process.env.JD_SOAK_MINUTES) }
    : {}),
};
const body = render(input);
// JD_PIPELINE_DRY=1: print the body, write nothing (to try it locally).
if (process.env.JD_PIPELINE_DRY === '1') {
  console.log(body);
  process.exit(0);
}

// The issue: ours carries the marker. Created (with its label) the first time.
interface Issue {
  number: number;
  node_id: string;
  title: string;
  body: string | null;
  html_url: string;
  pull_request?: unknown;
}
const open = await gh<Issue[]>(`/repos/${repo}/issues?labels=${LABEL}&state=open&per_page=20`);
let issue = open.find((i) => !i.pull_request && i.title === TITLE && i.body?.startsWith(MARKER));
if (issue) {
  await gh(`/repos/${repo}/issues/${issue.number}`, {
    method: 'PATCH',
    body: JSON.stringify({ body }),
  });
} else {
  try {
    await gh(`/repos/${repo}/labels/${LABEL}`);
  } catch {
    await gh(`/repos/${repo}/labels`, {
      method: 'POST',
      body: JSON.stringify({
        name: LABEL,
        color: '1d76db',
        description: 'The release pipeline view (#169)',
      }),
    });
  }
  issue = await gh<Issue>(`/repos/${repo}/issues`, {
    method: 'POST',
    body: JSON.stringify({ title: TITLE, body, labels: [LABEL] }),
  });
}
try {
  const pinned = await gh<{ errors?: { message: string }[] }>('/graphql', {
    method: 'POST',
    body: JSON.stringify({
      query: 'mutation($id: ID!) { pinIssue(input: { issueId: $id }) { issue { number } } }',
      variables: { id: issue.node_id },
    }),
  });
  // Pinning one already pinned answers an error too: harmless.
  if (pinned.errors?.length) throw new Error(pinned.errors.map((e) => e.message).join('; '));
} catch (error) {
  console.log(
    `::warning::Couldn't pin the issue: ${error instanceof Error ? error.message : error}`,
  );
}
console.log(`Release pipeline: ${issue.html_url}`);
