/**
 * #169: what the release pipeline shows, worked out once for every view of it: the pinned
 * "Release pipeline" issue (tests/smoke/src/pipeline-view.ts and pipeline-diagram.ts) and the live
 * site (tools/pipeline-site). GitHub's runs, jobs and steps in; stages, actions and their states
 * out. Pure, no I/O, so both always agree.
 */

export interface Step {
  name: string;
  number: number;
  status: string;
  conclusion: string | null;
  started_at?: string | null;
  completed_at?: string | null;
}

export interface Job {
  name: string;
  status: string;
  conclusion: string | null;
  html_url: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  steps?: Step[];
}

/** A review of a run's waiting deployment (GitHub's `/actions/runs/{id}/approvals`). */
export interface Approval {
  state: 'approved' | 'rejected' | string;
  user: { login: string; html_url?: string; avatar_url?: string } | null;
  environments: { name: string }[];
}

export interface Run {
  id: number;
  run_number: number;
  head_sha: string;
  display_title: string;
  status: string | null;
  conclusion: string | null;
  html_url: string;
  created_at: string;
  updated_at: string;
  jobs: Job[];
  /** Release prod's reviews of its prod deployment, once read: who approved or rejected it. */
  approvals?: Approval[];
}

export interface Commit {
  sha: string;
  message: string;
  html_url: string;
}

/** A stage's good build now: the run holding it, and its commit when known. */
export interface Release {
  runUrl: string;
  runNumber: number;
  workflow: string;
  sha?: string;
  at: string;
}

export interface PipelineInput {
  repo: string;
  commits: Commit[];
  devRuns: Run[];
  prodRuns: Run[];
  rollbacks: Run[];
  current: { dev?: Release; prod?: Release };
  /** When the page was made (ISO), shown at the top. */
  now: string;
  /** Whether prod is set up (JD_ACCOUNT_PROD_IAD); unset: unknown, read from the runs. */
  prodSetUp?: boolean;
  /** The soak's length in minutes once prod is set up (JD_SOAK_MINUTES, default 60). */
  soakMinutes?: number;
}

/** The job and step names in deploy-dev.yml and release-prod.yml (a test pins them). */
export const NAMES = {
  build: 'Build once (dev and prod assemblies)',
  devJob: 'Deploy dev-iad',
  devDeploy: ['Deploy dev cells'],
  devChecks: ['Checks after the deploy', 'Integration tests against dev-iad'],
  soak: "Soak in dev, then dev's alarms",
  prodJob: 'Deploy prod-iad',
  /** #405: runs only when a release is held; a person approves it in prod-hold. */
  holdJob: 'Hold for review',
  prodDeploy: ['Deploy prod'],
  prodWatch: [
    'Checks after the deploy',
    "Prod's alarms, minutes 0 to 30",
    "Prod's alarms, minutes 30 to 60",
  ],
  prodRollback: 'Roll back prod to the last good build',
  soakWait: 'Soak',
  soakGate: "Dev's alarms (release gate)",
  postChecks: 'Checks after the deploy',
  devIntegration: 'Integration tests against dev-iad',
  prodAlarms: ["Prod's alarms, minutes 0 to 30", "Prod's alarms, minutes 30 to 60"],
} as const;

export const STAGES = [
  'Build',
  'Dev deploy',
  'Dev checks',
  'Soak',
  'Approval',
  'Prod deploy',
  'Prod watch',
] as const;

export type State = 'ok' | 'running' | 'waiting' | 'fail' | 'cancelled' | 'skip' | 'none';

export interface Cell {
  state: State;
  url?: string;
}

const RUNNING = new Set(['queued', 'in_progress', 'pending', 'requested']);

export function fromConclusion(status: string | null, conclusion: string | null): State {
  if (status === 'waiting') return 'waiting';
  if (status !== 'completed') return status && RUNNING.has(status) ? 'running' : 'none';
  switch (conclusion) {
    case 'success':
    case 'neutral':
      return 'ok';
    case 'skipped':
      return 'skip';
    case 'cancelled':
      return 'cancelled';
    case null:
      return 'none';
    default:
      return 'fail';
  }
}

/** A step not started yet (queued in a running job) is not reached. */
export function stepState(step: Step): State {
  if (step.status === 'queued' || step.status === 'pending') return 'none';
  return fromConclusion(step.status, step.conclusion);
}

/** Several steps as one stage: a failure wins, then running, then all done. */
export function combine(states: State[]): State {
  if (states.length === 0) return 'none';
  for (const s of ['fail', 'cancelled', 'waiting', 'running'] as const) {
    if (states.includes(s)) return s;
  }
  if (states.every((s) => s === 'skip')) return 'skip';
  if (states.includes('none')) return states.includes('ok') ? 'running' : 'none';
  return 'ok';
}

export function stepsCell(job: Job | undefined, names: readonly string[], jobDone: boolean): Cell {
  if (!job) return { state: 'none' };
  const steps = (job.steps ?? []).filter((s) => names.includes(s.name));
  let state = combine(steps.map(stepState));
  // A job that ended before these steps ran (an earlier step failed) never reached them.
  if (state === 'none' && jobDone) state = job.conclusion === 'skipped' ? 'skip' : 'none';
  const first = steps.find((s) => stepState(s) === state) ?? steps[0];
  const url = job.html_url
    ? first
      ? `${job.html_url}#step:${first.number}:1`
      : job.html_url
    : undefined;
  return { state, ...(url ? { url } : {}) };
}

export function jobCell(job: Job | undefined): Cell {
  if (!job) return { state: 'none' };
  return {
    state: fromConclusion(job.status, job.conclusion),
    ...(job.html_url ? { url: job.html_url } : {}),
  };
}

/**
 * The job a person approves before any of its steps, so started means approved: the hold job when
 * the release was held (#405), else the prod job (whose reviewer #405 removed).
 */
export function gateJob(run: Run | undefined): Job | undefined {
  const hold = run?.jobs.find((j) => j.name === NAMES.holdJob);
  if (hold && hold.conclusion !== 'skipped') return hold;
  return run?.jobs.find((j) => j.name === NAMES.prodJob);
}

/** The approval cell, from `gateJob`. */
export function approvalCell(job: Job | undefined, run: Run | undefined): Cell {
  if (!job) return { state: 'none' };
  const url = run?.html_url ?? job.html_url ?? undefined;
  const at = (state: State): Cell => ({ state, ...(url ? { url } : {}) });
  if (job.status === 'waiting') return at('waiting');
  if (job.status === 'completed' && job.conclusion === 'skipped') return at('skip');
  const started = (job.steps ?? []).some((s) => s.status !== 'queued' && s.status !== 'pending');
  if (started) return at('ok');
  // #405: cancelled before any step with no review: a newer release replaced it, never rejected.
  const reviewed = (run?.approvals ?? []).some((a) =>
    a.environments.some((e) => e.name === 'prod' || e.name === 'prod-hold'),
  );
  if (job.status === 'completed' && job.conclusion === 'cancelled' && !reviewed) return at('skip');
  if (job.status === 'completed') return at(job.conclusion === 'cancelled' ? 'cancelled' : 'fail');
  return at('running');
}

const SHA = /\b[0-9a-f]{40}\b/;

/**
 * Which commit a Release prod run releases. Its own head_sha is main's tip when it started, not
 * the build's: newer runs name the build's commit in their title (release-prod.yml's run-name);
 * older ones are matched to the Deploy dev run that finished just before they started.
 */
export function releasedSha(run: Run, devRuns: Run[]): string | undefined {
  const named = run.display_title.match(SHA)?.[0];
  if (named) return named;
  const started = Date.parse(run.created_at);
  let best: Run | undefined;
  for (const dev of devRuns) {
    if (dev.status !== 'completed' || dev.conclusion !== 'success') continue;
    const done = Date.parse(dev.updated_at);
    if (done > started || started - done > 10 * 60_000) continue;
    if (!best || done > Date.parse(best.updated_at)) best = dev;
  }
  return best?.head_sha;
}

/** The newest run for each commit (a rerun or a later run replaces an earlier one). */
export function newestBy(runs: Run[], sha: (r: Run) => string | undefined): Map<string, Run> {
  const out = new Map<string, Run>();
  for (const run of runs) {
    const key = sha(run);
    if (!key) continue;
    const had = out.get(key);
    if (!had || run.run_number > had.run_number) out.set(key, run);
  }
  return out;
}

export interface Row {
  sha: string;
  title: string;
  pr?: number;
  url: string;
  cells: Cell[];
  rolledBack?: string;
}

/** The commit's first line, and the PR number squash merges end it with: "Title (#123)". */
export function splitTitle(message: string): { title: string; pr?: number } {
  const first = message.split('\n', 1)[0]?.trim() ?? '';
  // Only the number is matched, and the spaces before it trimmed: linear on any title.
  const m = /\(#(\d+)\)$/.exec(first);
  return m ? { title: first.slice(0, m.index).trimEnd(), pr: Number(m[1]) } : { title: first };
}

export function rows(input: PipelineInput): Row[] {
  const dev = newestBy(input.devRuns, (r) => r.head_sha);
  const prod = newestBy(input.prodRuns, (r) => releasedSha(r, input.devRuns));
  return input.commits.map((commit) => {
    const d = dev.get(commit.sha);
    const p = prod.get(commit.sha);
    const job = (run: Run | undefined, name: string) => run?.jobs.find((j) => j.name === name);
    const devJob = job(d, NAMES.devJob);
    const prodJob = job(p, NAMES.prodJob);
    const rollback = prodJob?.steps?.find((s) => s.name === NAMES.prodRollback);
    const { title, pr } = splitTitle(commit.message);
    return {
      sha: commit.sha,
      title,
      ...(pr ? { pr } : {}),
      url: commit.html_url,
      cells: [
        jobCell(job(d, NAMES.build)),
        stepsCell(devJob, NAMES.devDeploy, devJob?.status === 'completed'),
        stepsCell(devJob, NAMES.devChecks, devJob?.status === 'completed'),
        jobCell(job(p, NAMES.soak)),
        approvalCell(gateJob(p), p),
        stepsCell(prodJob, NAMES.prodDeploy, prodJob?.status === 'completed'),
        stepsCell(prodJob, NAMES.prodWatch, prodJob?.status === 'completed'),
      ],
      ...(rollback?.conclusion === 'success' && prodJob?.html_url
        ? { rolledBack: `${prodJob.html_url}#step:${rollback.number}:1` }
        : {}),
    };
  });
}
