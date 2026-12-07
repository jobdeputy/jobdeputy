/**
 * One commit's trip through the pipeline as stages and actions, like an execution in CodePipeline:
 * Source → Build → Test (Dev, Soak) → Approval → Prod. Each action has its state, when it started
 * and ended, a link to its job or step, and for the timed ones (the soak, prod's alarm watch) when
 * it is due to end, so a view can count down. The issue's diagram and the live site both draw this.
 */
import {
  type Approval,
  type Commit,
  combine,
  fromConclusion,
  gateJob,
  type Job,
  NAMES,
  newestBy,
  type PipelineInput,
  type Run,
  releasedSha,
  type State,
  type Step,
  splitTitle,
  stepState,
} from './model.js';

/** A state, plus "rolled": prod was rolled back to the last good build. */
/**
 * A state, plus "queued" (a job or run waiting for its turn: concurrency or a free runner, never
 * a person) and "rolled" (prod was rolled back to the last good build). "waiting" means only one
 * thing: a release waiting for a reviewer's approval on the prod environment (none since #405).
 */
export type Look =
  | 'ok'
  | 'running'
  | 'queued'
  | 'waiting'
  | 'fail'
  | 'cancelled'
  | 'skip'
  | 'none'
  | 'rolled';

const QUEUED = new Set(['queued', 'pending', 'waiting', 'requested']);

/** The environments a person approves a release in: prod (until #405) and prod-hold (#405). */
const GATE_ENVIRONMENTS = new Set(['prod', 'prod-hold']);

export interface Action {
  id: string;
  name: string;
  look: Look;
  startedAt?: string;
  completedAt?: string;
  /** For a timed action: when it is due to end (the soak, prod's 60-minute alarm watch). */
  endsAt?: string;
  url?: string;
  /** A short note shown under the name ("only on failure", "none until prod is set up"). */
  note?: string;
  /** Who did it (the approval's reviewer): their GitHub login, picture and profile. */
  by?: { login: string; avatar?: string; url?: string };
}

export type StageId = 'source' | 'build' | 'dev' | 'soak' | 'approval' | 'prod';

export interface Stage {
  id: StageId;
  name: string;
  look: Look;
  startedAt?: string;
  completedAt?: string;
  url?: string;
  note?: string;
  actions: Action[];
}

export interface Execution {
  commit: Commit;
  title: string;
  pr?: number;
  dev?: Run;
  prod?: Run;
  prodSetUp: boolean;
  soakMinutes: number;
  stages: Stage[];
  /** The stage the commit is in now (running or waiting), else the last one it reached. */
  at: StageId;
  /** The whole execution in one word: running, waiting, ok, fail, rolled, or none. */
  look: Look;
}

export interface ExecutionOptions {
  prodSetUp?: boolean;
  soakMinutes?: number;
}

export const PROD_WATCH_MINUTES = 60;

function timed<T extends { startedAt?: string; completedAt?: string }>(
  item: T,
  from: string | null | undefined,
  to: string | null | undefined,
): T {
  if (from) item.startedAt = from;
  if (to) item.completedAt = to;
  return item;
}

function plus(iso: string, minutes: number): string {
  return new Date(Date.parse(iso) + minutes * 60_000).toISOString();
}

function pick(job: Job | undefined, names: readonly string[]): Step[] {
  return (job?.steps ?? []).filter((s) => names.includes(s.name));
}

/** An action made of some of a job's steps: their combined state, first start and last end. */
function stepsAction(
  id: string,
  name: string,
  job: Job | undefined,
  names: readonly string[],
): Action {
  const list = pick(job, names);
  let look: Look = combine(list.map(stepState));
  if (look === 'none' && job?.status === 'completed' && job.conclusion === 'skipped') look = 'skip';
  const first = list.find((s) => s.started_at && stepState(s) !== 'none');
  const last = [...list].reverse().find((s) => s.completed_at && stepState(s) !== 'none');
  const action: Action = { id, name, look };
  if (look !== 'none' && look !== 'skip') {
    timed(action, first?.started_at, look === 'running' ? undefined : last?.completed_at);
  }
  const step = list.find((s) => stepState(s) === look) ?? list[0];
  if (job?.html_url) action.url = step ? `${job.html_url}#step:${step.number}:1` : job.html_url;
  return action;
}

function jobStage(id: StageId, name: string, job: Job | undefined, actions: Action[]): Stage {
  // Only the prod job waits for a person (the approval stage shows that); any other job that
  // hasn't started is waiting for its turn.
  const look: Look = !job
    ? 'none'
    : QUEUED.has(job.status)
      ? 'queued'
      : fromConclusion(job.status, job.conclusion);
  const stage: Stage = { id, name, look, actions };
  if (look !== 'none') timed(stage, job?.started_at, job?.completed_at);
  if (job?.html_url) stage.url = job.html_url;
  return stage;
}

/** Whether a run is still going (so its jobs are worth fetching again). */
export function active(run: Run | undefined): boolean {
  return !!run && run.status !== 'completed';
}

/** The newest commit with a run: the one a view follows by default. */
export function focusCommit(
  input: Pick<PipelineInput, 'commits' | 'devRuns' | 'prodRuns'>,
): { commit: Commit; dev?: Run; prod?: Run } | undefined {
  const dev = newestBy(input.devRuns, (r) => r.head_sha);
  const prod = newestBy(input.prodRuns, (r) => releasedSha(r, input.devRuns));
  for (const commit of input.commits) {
    const d = dev.get(commit.sha);
    const p = prod.get(commit.sha);
    if (d || p) return { commit, ...(d ? { dev: d } : {}), ...(p ? { prod: p } : {}) };
  }
  return undefined;
}

/** Each commit's own newest Deploy dev and Release prod runs. */
export function runsFor(
  sha: string,
  input: Pick<PipelineInput, 'devRuns' | 'prodRuns'>,
): { dev?: Run; prod?: Run } {
  const dev = newestBy(input.devRuns, (r) => r.head_sha).get(sha);
  const prod = newestBy(input.prodRuns, (r) => releasedSha(r, input.devRuns)).get(sha);
  return { ...(dev ? { dev } : {}), ...(prod ? { prod } : {}) };
}

export function execution(
  commit: Commit,
  dev: Run | undefined,
  prod: Run | undefined,
  options: ExecutionOptions = {},
): Execution {
  const job = (run: Run | undefined, name: string) => run?.jobs.find((j) => j.name === name);
  const build = job(dev, NAMES.build);
  const devJob = job(dev, NAMES.devJob);
  const soakJob = job(prod, NAMES.soak);
  const prodJob = job(prod, NAMES.prodJob);
  // A skipped prod job means prod isn't set up, unless the hold job ran (#405: rejected or
  // replaced, which skips the prod job too).
  const holdRan = gateJob(prod)?.name === NAMES.holdJob;
  const prodSetUp =
    options.prodSetUp ??
    !(prodJob?.status === 'completed' && prodJob.conclusion === 'skipped' && !holdRan);
  const soakMinutes = prodSetUp ? (options.soakMinutes ?? 60) : 0;
  const { title, pr } = splitTitle(commit.message);

  const source: Stage = {
    id: 'source',
    name: 'Source',
    look: 'ok',
    url: commit.html_url,
    actions: [
      {
        id: 'merge',
        name: pr ? `Merged PR #${pr}` : 'Pushed to main',
        look: 'ok',
        url: commit.html_url,
      },
    ],
  };
  const buildStage = jobStage('build', 'Build', build, [
    timed<Action>(
      {
        id: 'build',
        name: 'Build once (dev and prod)',
        look: build ? fromConclusion(build.status, build.conclusion) : 'none',
        ...(build?.html_url ? { url: build.html_url } : {}),
      },
      build?.started_at,
      build?.completed_at,
    ),
  ]);

  // A run waiting for its turn (concurrency) has no jobs yet: say it is queued, not "not started".
  const queued = (run: Run | undefined, first: Job | undefined) =>
    !!run && !first && run.status !== null && QUEUED.has(run.status);
  if (queued(dev, build)) buildStage.look = 'queued';
  (buildStage.actions[0] as Action).look = buildStage.look;

  const devStage = jobStage('dev', 'Dev', devJob, [
    stepsAction('dev-deploy', 'Deploy', devJob, NAMES.devDeploy),
    stepsAction('dev-checks', 'Smoke · monitor · alarms', devJob, [NAMES.postChecks]),
    stepsAction('dev-integration', 'Integration tests', devJob, [NAMES.devIntegration]),
  ]);

  const wait = stepsAction(
    'soak-wait',
    soakMinutes ? 'Soak' : 'Soak (none until prod is set up)',
    soakJob,
    [NAMES.soakWait],
  );
  if (wait.startedAt && soakMinutes) wait.endsAt = plus(wait.startedAt, soakMinutes);
  const soakStage = jobStage('soak', 'Soak', soakJob, [
    wait,
    stepsAction('soak-gate', 'Dev alarm gate', soakJob, [NAMES.soakGate]),
  ]);
  if (queued(prod, soakJob)) soakStage.look = 'queued';

  // The approval: the gate job (the hold job when held, #405; else the prod job) waits for it
  // before any step, so a started step means approved.
  const gate = gateJob(prod);
  const held = gate !== undefined && gate.name === NAMES.holdJob;
  const approved = (gate?.steps ?? []).some((s) => stepState(s) !== 'none');
  const gateReview = (a: Approval) => a.environments.some((e) => GATE_ENVIRONMENTS.has(e.name));
  // #405: a gate job cancelled before any step with no review was replaced by a newer release
  // (or stopped by hand), never rejected: skipped, not failed. A rejection has a review.
  const reviewed = (prod?.approvals ?? []).some(gateReview);
  const replaced =
    !approved && gate?.status === 'completed' && gate.conclusion === 'cancelled' && !reviewed;
  const approvalLook: Look = !prodSetUp
    ? 'none'
    : gate?.status === 'waiting'
      ? 'waiting'
      : approved
        ? 'ok'
        : gate?.status === 'completed'
          ? gate.conclusion === 'skipped' || replaced
            ? 'skip'
            : 'fail'
          : 'none';
  // Who reviewed it, once the run's reviews are read: the newest review of a gate environment.
  const review = [...(prod?.approvals ?? [])].reverse().find((a) => a.user?.login && gateReview(a));
  const reviewer = review?.user?.login;
  // #405: a release that wasn't held went through with no review: approved automatically (by the
  // soak and dev's alarm gate). Said once its reviews are read.
  const automatic = approvalLook === 'ok' && !held && prod?.approvals !== undefined && !reviewed;
  const approvalAction: Action = {
    id: 'approve',
    name: 'Approval',
    look: approvalLook,
    ...(prod ? { url: prod.html_url } : {}),
    ...(!prodSetUp
      ? { note: 'prod not set up yet' }
      : approvalLook === 'ok' && reviewer && review?.state === 'approved'
        ? { note: `approved by @${reviewer}` }
        : automatic
          ? { note: 'automatic' }
          : approvalLook === 'waiting' && held
            ? { note: 'held: waiting for a person' }
            : replaced
              ? { note: 'cancelled: a newer release replaced it' }
              : approvalLook === 'fail' && reviewer && review?.state === 'rejected'
                ? { note: `rejected by @${reviewer}` }
                : approvalLook === 'fail'
                  ? { note: 'rejected or cancelled' }
                  : {}),
  };
  if (reviewer && approvalAction.note?.includes(`@${reviewer}`)) {
    approvalAction.by = {
      login: reviewer,
      ...(review?.user?.avatar_url ? { avatar: review.user.avatar_url } : {}),
      ...(review?.user?.html_url ? { url: review.user.html_url } : {}),
    };
  }
  if (approvalLook === 'waiting' && soakJob?.completed_at)
    approvalAction.startedAt = soakJob.completed_at;
  const approvalStage: Stage = {
    id: 'approval',
    name: 'Approval',
    look: approvalLook,
    actions: [approvalAction],
    ...(prod ? { url: prod.html_url } : {}),
    ...(approvalAction.note ? { note: approvalAction.note } : {}),
  };

  const watch = stepsAction(
    'prod-watch',
    `Alarm watch ${PROD_WATCH_MINUTES}m`,
    prodJob,
    NAMES.prodAlarms,
  );
  if (watch.startedAt) watch.endsAt = plus(watch.startedAt, PROD_WATCH_MINUTES);
  const rollbackStep = pick(prodJob, [NAMES.prodRollback])[0];
  const rollback = stepsAction('prod-rollback', 'Auto-rollback', prodJob, [NAMES.prodRollback]);
  const rolledBack = rollbackStep?.conclusion === 'success';
  if (rolledBack) rollback.look = 'rolled';
  else if (rollback.look === 'none' || rollback.look === 'skip') {
    rollback.look = 'none';
    rollback.note = 'only on failure';
  }
  const prodStage = jobStage('prod', 'Prod', prodJob, [
    stepsAction('prod-deploy', 'Deploy', prodJob, NAMES.prodDeploy),
    stepsAction('prod-checks', 'Smoke · monitor · alarms', prodJob, [NAMES.postChecks]),
    watch,
    rollback,
  ]);
  if (!prodSetUp) {
    prodStage.look = 'none';
    prodStage.note = 'not set up yet';
    delete prodStage.startedAt;
    delete prodStage.completedAt;
  } else if (rolledBack) prodStage.look = 'rolled';
  else if (!approved) {
    // Waiting for approval is the approval stage's state, not prod's.
    prodStage.look = 'none';
    delete prodStage.startedAt;
    delete prodStage.completedAt;
  }

  const stages = [source, buildStage, devStage, soakStage, approvalStage, prodStage];
  const busy = stages.find(
    (s) => s.look === 'running' || s.look === 'waiting' || s.look === 'queued',
  );
  const failed = stages.find(
    (s) => s.look === 'fail' || s.look === 'cancelled' || s.look === 'rolled',
  );
  const reached = [...stages].reverse().find((s) => s.look !== 'none' && s.look !== 'skip');
  const at = (busy ?? failed ?? reached ?? source).id;
  const look: Look = busy
    ? busy.look
    : failed
      ? failed.look === 'cancelled'
        ? 'fail'
        : failed.look
      : prodStage.look === 'ok' || (!prodSetUp && soakStage.look === 'ok')
        ? 'ok'
        : 'none';

  return {
    commit,
    title,
    ...(pr ? { pr } : {}),
    ...(dev ? { dev } : {}),
    ...(prod ? { prod } : {}),
    prodSetUp,
    soakMinutes,
    stages,
    at,
    look,
  };
}

/**
 * A commit's state from its runs alone, for a list of recent executions. Dev: the Deploy dev run.
 * Prod: the prod job when its jobs are known, else the release run, but never "ok" when prod is
 * not set up (the release then succeeds with its prod job skipped).
 */
export function runLook(
  dev: Run | undefined,
  prod: Run | undefined,
  options: { prodSetUp?: boolean } = {},
): { dev: Look; prod: Look } {
  const fromRun = (run: Run | undefined): Look =>
    !run
      ? 'none'
      : run.status && QUEUED.has(run.status) && run.status !== 'waiting'
        ? 'queued'
        : fromConclusion(run.status, run.conclusion);
  let devLook = fromRun(dev);
  if (devLook === 'waiting') devLook = 'queued'; // dev never waits for a person
  let prodLook: Look;
  const prodJob = prod?.jobs.find((j) => j.name === NAMES.prodJob);
  if (options.prodSetUp === false) prodLook = 'skip';
  else if (gateJob(prod)?.status === 'waiting')
    prodLook = 'waiting'; // #405: held for a person
  else if (prodJob) {
    prodLook =
      QUEUED.has(prodJob.status) && prodJob.status !== 'waiting'
        ? 'queued'
        : fromConclusion(prodJob.status, prodJob.conclusion);
    if (prodJob.steps?.some((st) => st.name === NAMES.prodRollback && st.conclusion === 'success'))
      prodLook = 'rolled';
  } else if (prod && prod.status === 'completed' && options.prodSetUp !== true) {
    // Finished, but whether prod itself ran is unknown without its jobs: don't claim it did.
    prodLook = prod.conclusion === 'success' ? 'skip' : fromRun(prod);
  } else prodLook = fromRun(prod);
  return { dev: devLook, prod: prodLook };
}
