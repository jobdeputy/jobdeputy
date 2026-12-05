/**
 * The release pipeline at a glance (#169, decision 0030): one row per commit on main, one cell
 * per stage from merge to prod, like a CodePipeline view. Pure: GitHub's runs and jobs in,
 * Markdown out. `pipeline-view-run.ts` reads them and writes the body of the pinned "Release
 * pipeline" issue (`.github/workflows/pipeline-view.yml`). The diagrams are in `pipeline-diagram.ts`.
 */
import { focusCommit, liveDiagram, pipelineDiagram } from './pipeline-diagram.js';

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
  /** The soak's length in minutes once prod is set up (JD_SOAK_MINUTES, default 120). */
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

export const ICON: Record<State, string> = {
  ok: '✅',
  running: '🟡',
  waiting: '⏳ waiting for you',
  fail: '❌',
  cancelled: '⏹',
  skip: '⏭',
  none: '⬜',
};

interface Cell {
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

function stepsCell(job: Job | undefined, names: readonly string[], jobDone: boolean): Cell {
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

function jobCell(job: Job | undefined): Cell {
  if (!job) return { state: 'none' };
  return {
    state: fromConclusion(job.status, job.conclusion),
    ...(job.html_url ? { url: job.html_url } : {}),
  };
}

/** The prod job waits on the maintainer's approval before any step: started means approved. */
function approvalCell(job: Job | undefined, run: Run | undefined): Cell {
  if (!job) return { state: 'none' };
  const url = run?.html_url ?? job.html_url ?? undefined;
  const at = (state: State): Cell => ({ state, ...(url ? { url } : {}) });
  if (job.status === 'waiting') return at('waiting');
  if (job.status === 'completed' && job.conclusion === 'skipped') return at('skip');
  const started = (job.steps ?? []).some((s) => s.status !== 'queued' && s.status !== 'pending');
  if (started) return at('ok');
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
  const m = first.match(/^(.*?)\s*\(#(\d+)\)$/);
  return m ? { title: m[1] as string, pr: Number(m[2]) } : { title: first };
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
        approvalCell(prodJob, p),
        stepsCell(prodJob, NAMES.prodDeploy, prodJob?.status === 'completed'),
        stepsCell(prodJob, NAMES.prodWatch, prodJob?.status === 'completed'),
      ],
      ...(rollback?.conclusion === 'success' && prodJob?.html_url
        ? { rolledBack: `${prodJob.html_url}#step:${rollback.number}:1` }
        : {}),
    };
  });
}

/** Markdown-safe text: no table breaks, links or mentions from a commit message. */
export function mdText(text: string, max = 90): string {
  const clean = text
    .replace(/[\\|[\]<>*_`~]/g, (c) => `\\${c}`)
    .replace(/@/g, '@​')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

function cellText(cell: Cell): string {
  const icon = ICON[cell.state];
  return cell.url ? `[${icon}](${cell.url})` : icon;
}

function releaseLine(stage: string, r: Release | undefined, repo: string): string {
  if (!r) return `- **${stage}:** no good build yet`;
  const commit = r.sha
    ? `[\`${r.sha.slice(0, 7)}\`](https://github.com/${repo}/commit/${r.sha})`
    : 'see the run';
  return `- **${stage}:** ${commit}, from [${r.workflow} #${r.runNumber}](${r.runUrl}) (${r.at.slice(0, 16).replace('T', ' ')} UTC)`;
}

function rollbackLine(run: Run): string {
  const job = run.jobs[0];
  const stage = job?.name.match(/Roll back (\S+)/)?.[1] ?? 'a stage';
  const state = ICON[fromConclusion(run.status, run.conclusion)];
  return `- ${state} [Rollback #${run.run_number}](${run.html_url}): ${mdText(stage)}, ${run.created_at.slice(0, 16).replace('T', ' ')} UTC`;
}

export const MARKER = '<!-- release-pipeline: written by .github/workflows/pipeline-view.yml -->';
export const BODY_LIMIT = 65_536;
/** Older commits with no run, listed under the table at most. */
const FOLDED_MAX = 20;

/** Whether any run reached this commit (rows without one fold away under the table). */
function reached(row: Row): boolean {
  return row.cells.some((c) => c.state !== 'none');
}

function tableRow(row: Row, repo: string): string {
  const pr = row.pr ? ` [#${row.pr}](https://github.com/${repo}/pull/${row.pr})` : '';
  const back = row.rolledBack ? ` [↩](${row.rolledBack})` : '';
  return `| [\`${row.sha.slice(0, 7)}\`](${row.url}) | ${mdText(row.title, 60)}${pr} | ${row.cells
    .map(cellText)
    .join(' | ')}${back} |`;
}

export function render(input: PipelineInput): string {
  const flow = pipelineDiagram(input);
  const focus = focusCommit(input);
  const head = [
    MARKER,
    '## Release pipeline',
    '',
    `Every merge to main is built once, deployed to dev and tested, soaked, approved by the maintainer, then the same build goes to prod, watched for 60 minutes and rolled back on failure ([0030](https://github.com/${input.repo}/blob/main/docs/decisions/0030-release-path-dev-soak-prod.md)). A workflow rewrites this issue after every run; don't edit it by hand.`,
    '',
    ...(flow && focus
      ? [
          `### Newest change: \`${focus.commit.sha.slice(0, 7)}\` ${mdText(splitTitle(focus.commit.message).title, 60)}`,
          '',
          '```mermaid',
          flow.mermaid,
          '```',
          '',
          ...(flow.links.length
            ? [`**Open:** ${flow.links.map((l) => `[${l.name}](${l.url})`).join(' · ')}`, '']
            : []),
        ]
      : ['_No runs yet._', '']),
    "### What's live",
    '',
    '```mermaid',
    liveDiagram(input),
    '```',
    '',
    releaseLine('Dev', input.current.dev, input.repo),
    input.prodSetUp === false && !input.current.prod
      ? '- **Prod:** not set up yet'
      : releaseLine('Prod', input.current.prod, input.repo),
    '',
    '### Recent changes',
    '',
    `**Legend:** ✅ passed · 🟡 running · ⏳ waiting for your approval · ❌ failed · ⏹ cancelled · ⏭ skipped · ⬜ not reached · ↩ prod rolled back. Each mark links to its job.`,
    '',
    `| Commit | Change | ${STAGES.join(' | ')} |`,
    `|---|---|${STAGES.map(() => ':-:').join('|')}|`,
  ];
  const all = rows(input);
  const lines = all.filter(reached).map((row) => tableRow(row, input.repo));
  const quiet = all.filter((row) => !reached(row));
  const tail = [
    ...(quiet.length
      ? [
          '',
          `<details><summary>${quiet.length} older commit${quiet.length === 1 ? '' : 's'} with no run of their own (deployed together with a later one)</summary>`,
          '',
          ...quiet.slice(0, FOLDED_MAX).map((row) => {
            const pr = row.pr
              ? ` [#${row.pr}](https://github.com/${input.repo}/pull/${row.pr})`
              : '';
            return `- [\`${row.sha.slice(0, 7)}\`](${row.url}) ${mdText(row.title, 60)}${pr}`;
          }),
          '',
          '</details>',
        ]
      : []),
    '',
    '### Recent rollbacks',
    ...(input.rollbacks.length ? input.rollbacks.slice(0, 5).map(rollbackLine) : ['- none']),
    '',
    `_Updated ${input.now.slice(0, 16).replace('T', ' ')} UTC._`,
  ];
  // Never past GitHub's limit: keep the newest rows that fit (one pass), then cut as a last resort.
  let size = [...head, ...tail].join('\n').length;
  const kept: string[] = [];
  for (const line of lines) {
    if (kept.length > 0 && size + line.length + 1 > BODY_LIMIT) break;
    kept.push(line);
    size += line.length + 1;
  }
  const body = [...head, ...kept, ...tail].join('\n');
  return body.length > BODY_LIMIT ? body.slice(0, BODY_LIMIT) : body;
}
