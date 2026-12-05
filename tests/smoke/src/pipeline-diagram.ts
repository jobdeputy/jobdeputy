/**
 * #169: the Release pipeline issue's diagrams, in Mermaid (GitHub draws it in issue bodies): the
 * newest commit in flight as a box diagram, Source → Build → Test (Dev, Soak) → Approval → Prod,
 * each stage's real steps under it and every box coloured by its state; and what runs on dev and
 * prod now. Pure, like `pipeline-view.ts`.
 */
import {
  type Commit,
  combine,
  fromConclusion,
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
} from './pipeline-view.js';

/** Box colours, set in full (fill, stroke, text) so they read the same in light and dark themes. */
const CLASSES: Record<Look, string> = {
  ok: 'fill:#dafbe1,stroke:#1a7f37,color:#0b3d1b,stroke-width:2px',
  running: 'fill:#fff8c5,stroke:#9a6700,color:#3b2300,stroke-width:2px',
  waiting: 'fill:#ddf4ff,stroke:#0969da,color:#0a2a52,stroke-width:3px',
  fail: 'fill:#ffebe9,stroke:#cf222e,color:#5c0011,stroke-width:2px',
  none: 'fill:#f6f8fa,stroke:#8c959f,color:#424a53,stroke-width:1px',
  rolled: 'fill:#fbefff,stroke:#8250df,color:#3b1a6b,stroke-width:2px',
};

type Look = 'ok' | 'running' | 'waiting' | 'fail' | 'none' | 'rolled';

const MARK: Record<Look, string> = {
  ok: '✅',
  running: '🟡',
  waiting: '⏳',
  fail: '❌',
  none: '',
  rolled: '↩',
};

function look(state: State): Look {
  switch (state) {
    case 'ok':
      return 'ok';
    case 'running':
      return 'running';
    case 'waiting':
      return 'waiting';
    case 'fail':
    case 'cancelled':
      return 'fail';
    default:
      return 'none';
  }
}

/**
 * Text from outside (titles, SHAs) made safe for a Mermaid label: no quotes, brackets, braces,
 * angle brackets, #, ;, |, backticks or ampersands (each could end the label or start markup),
 * one line, at most `max` characters.
 */
export function mermaidText(text: string, max = 40): string {
  const clean = text
    .replace(/["'`[\](){}<>#;|&%\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

/** "45s", "6m", "1h 12m". */
export function duration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

function took(from: string | null | undefined, to: string | null | undefined, now: string): string {
  if (!from) return '';
  return duration(Date.parse(to ?? now) - Date.parse(from));
}

interface Box {
  id: string;
  label: string;
  look: Look;
}

function steps(job: Job | undefined, names: readonly string[]): Step[] {
  return (job?.steps ?? []).filter((s) => names.includes(s.name));
}

/** A box for some of a job's steps: their state, and how long they took (or have taken). */
function stepBox(
  id: string,
  name: string,
  job: Job | undefined,
  names: readonly string[],
  now: string,
): Box {
  const list = steps(job, names);
  let state = combine(list.map(stepState));
  if (state === 'none' && job?.status === 'completed' && job.conclusion === 'skipped')
    state = 'skip';
  const first = list.find((s) => s.started_at);
  const last = [...list].reverse().find((s) => s.completed_at);
  const time =
    state === 'none' || state === 'skip'
      ? ''
      : took(first?.started_at, state === 'running' ? null : last?.completed_at, now);
  const l = look(state);
  return { id, label: [name, MARK[l], time].filter(Boolean).join(' '), look: l };
}

function q(text: string): string {
  return `"${text}"`;
}

/** The newest commit with a run: the one the diagram follows. */
export function focusCommit(
  input: PipelineInput,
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

export interface Diagram {
  mermaid: string;
  links: { name: string; url: string }[];
}

/** The pipeline diagram for the newest commit in flight, or undefined when nothing has run. */
export function pipelineDiagram(input: PipelineInput): Diagram | undefined {
  const focus = focusCommit(input);
  if (!focus) return undefined;
  const { commit, dev, prod } = focus;
  const now = input.now;
  const job = (run: Run | undefined, name: string) => run?.jobs.find((j) => j.name === name);
  const build = job(dev, NAMES.build);
  const devJob = job(dev, NAMES.devJob);
  const soakJob = job(prod, NAMES.soak);
  const prodJob = job(prod, NAMES.prodJob);
  const prodSetUp =
    input.prodSetUp ?? !(prodJob?.status === 'completed' && prodJob.conclusion === 'skipped');
  const soakMinutes = prodSetUp ? (input.soakMinutes ?? 120) : 0;

  const { pr } = splitTitle(commit.message);
  const source: Box = {
    id: 'src',
    label: `Source ✅<br/>${mermaidText(commit.sha.slice(0, 7))}${pr ? ` · PR #35;${pr}` : ''}`,
    look: 'ok',
  };
  const buildState = build ? fromConclusion(build.status, build.conclusion) : 'none';
  const buildBox: Box = {
    id: 'build',
    label: [
      'Build',
      MARK[look(buildState)],
      buildState === 'none' ? '' : took(build?.started_at, build?.completed_at, now),
    ]
      .filter(Boolean)
      .join(' '),
    look: look(buildState),
  };

  const devBoxes = [
    stepBox('d1', 'Deploy', devJob, NAMES.devDeploy, now),
    stepBox('d2', 'Smoke · monitor · alarms', devJob, [NAMES.postChecks], now),
    stepBox('d3', 'Integration tests', devJob, [NAMES.devIntegration], now),
  ];
  const devState = devJob ? fromConclusion(devJob.status, devJob.conclusion) : 'none';
  const devTitle = [
    'Dev',
    MARK[look(devState)],
    devState === 'none' ? '' : took(devJob?.started_at, devJob?.completed_at, now),
  ]
    .filter(Boolean)
    .join(' ');

  // The soak: its wait (time left while it runs), then dev's alarms as the gate.
  const wait = steps(soakJob, [NAMES.soakWait])[0];
  const waitBox = stepBox(
    's1',
    soakMinutes ? `Wait ${duration(soakMinutes * 60_000)}` : 'Wait (none until prod is set up)',
    soakJob,
    [NAMES.soakWait],
    now,
  );
  if (wait && stepState(wait) === 'running' && wait.started_at && soakMinutes) {
    const left = soakMinutes * 60_000 - (Date.parse(now) - Date.parse(wait.started_at));
    waitBox.label = `Wait ⏳ ${duration(Math.max(left, 0))} left`;
  }
  const soakBoxes = [waitBox, stepBox('s2', 'Dev alarm gate', soakJob, [NAMES.soakGate], now)];
  const soakState = soakJob ? fromConclusion(soakJob.status, soakJob.conclusion) : 'none';
  const soakTitle = ['Soak', MARK[look(soakState)]].filter(Boolean).join(' ');

  // The approval: the prod job waits for it before any step.
  let approval: Box;
  if (!prodSetUp)
    approval = { id: 'appr', label: 'Approval<br/>prod not set up yet', look: 'none' };
  else if (prodJob?.status === 'waiting')
    approval = { id: 'appr', label: 'Approval<br/>⏳ Approve', look: 'waiting' };
  else if ((prodJob?.steps ?? []).some((s) => stepState(s) !== 'none'))
    approval = { id: 'appr', label: 'Approval ✅', look: 'ok' };
  else if (prodJob?.status === 'completed')
    approval = { id: 'appr', label: 'Approval ❌<br/>rejected or cancelled', look: 'fail' };
  else approval = { id: 'appr', label: 'Approval', look: 'none' };

  const rollback = steps(prodJob, [NAMES.prodRollback])[0];
  const rolledBack = rollback?.conclusion === 'success';
  const prodBoxes = [
    stepBox('p1', 'Deploy', prodJob, NAMES.prodDeploy, now),
    stepBox('p2', 'Smoke · monitor · alarms', prodJob, [NAMES.postChecks], now),
    stepBox('p3', 'Alarm watch 60m', prodJob, NAMES.prodAlarms, now),
    rolledBack
      ? { id: 'p4', label: 'Auto-rollback ↩ done', look: 'rolled' as Look }
      : rollback && stepState(rollback) === 'running'
        ? { id: 'p4', label: 'Auto-rollback 🟡', look: 'running' as Look }
        : rollback && stepState(rollback) === 'fail'
          ? { id: 'p4', label: 'Auto-rollback ❌', look: 'fail' as Look }
          : { id: 'p4', label: 'Auto-rollback<br/>only on failure', look: 'none' as Look },
  ];
  const prodState: Look = !prodSetUp
    ? 'none'
    : rolledBack
      ? 'rolled'
      : prodJob &&
          prodJob.status !== 'waiting' &&
          (prodJob.steps ?? []).some((s) => stepState(s) !== 'none')
        ? look(fromConclusion(prodJob.status, prodJob.conclusion))
        : 'none';
  const prodTitle = !prodSetUp
    ? 'Prod · not set up yet'
    : [
        'Prod',
        MARK[prodState],
        prodState === 'none' ? '' : took(prodJob?.started_at, prodJob?.completed_at, now),
      ]
        .filter(Boolean)
        .join(' ');

  const node = (b: Box) => `    ${b.id}(${q(b.label)}):::${b.look}`;
  const lines = [
    'flowchart LR',
    ...Object.entries(CLASSES).map(([name, css]) => `  classDef ${name} ${css}`),
    node(source).trimStart().replace(/^/, '  '),
    node(buildBox).trimStart().replace(/^/, '  '),
    `  subgraph test[${q('Test')}]`,
    '    direction LR',
    `    subgraph dev[${q(devTitle)}]`,
    '      direction TB',
    ...devBoxes.map((b) => `  ${node(b)}`),
    `      ${devBoxes.map((b) => b.id).join(' --> ')}`,
    '    end',
    `    subgraph soak[${q(soakTitle)}]`,
    '      direction TB',
    ...soakBoxes.map((b) => `  ${node(b)}`),
    `      ${soakBoxes.map((b) => b.id).join(' --> ')}`,
    '    end',
    '    dev --> soak',
    '  end',
    node(approval).trimStart().replace(/^/, '  '),
    `  subgraph prod[${q(prodTitle)}]`,
    '    direction TB',
    ...prodBoxes.map(node),
    `    ${prodBoxes.map((b) => b.id).join(' --> ')}`,
    '  end',
    '  src --> build --> test --> appr --> prod',
    `  style test fill:none,stroke:#8c959f,stroke-width:2px,stroke-dasharray:6 4,color:#57606a`,
    `  style dev ${CLASSES[look(devState)]}`,
    `  style soak ${CLASSES[look(soakState)]}`,
    `  style prod ${CLASSES[prodState]}`,
  ];
  const links = [
    ...(build?.html_url ? [{ name: 'Build', url: build.html_url }] : []),
    ...(devJob?.html_url ? [{ name: 'Dev', url: devJob.html_url }] : []),
    ...(prod ? [{ name: 'Release', url: prod.html_url }] : []),
  ];
  return { mermaid: lines.join('\n'), links };
}

/** What runs on dev and prod now, as two boxes. */
export function liveDiagram(input: PipelineInput): string {
  const pr = (sha: string | undefined) => {
    const commit = sha ? input.commits.find((c) => c.sha === sha) : undefined;
    const n = commit ? splitTitle(commit.message).pr : undefined;
    return n ? ` · PR #35;${n}` : '';
  };
  const { dev, prod } = input.current;
  const devLabel = dev
    ? `Dev<br/>${dev.sha ? mermaidText(dev.sha.slice(0, 7)) + pr(dev.sha) : 'rolled back, see the run'}`
    : 'Dev<br/>no good build yet';
  const prodLabel =
    input.prodSetUp === false
      ? 'Prod<br/>not set up yet'
      : prod
        ? `Prod<br/>${prod.sha ? mermaidText(prod.sha.slice(0, 7)) + pr(prod.sha) : 'rolled back, see the run'}`
        : 'Prod<br/>no good build yet';
  return [
    'flowchart LR',
    `  classDef ok ${CLASSES.ok}`,
    `  classDef none ${CLASSES.none}`,
    `  live_dev(${q(devLabel)}):::${dev ? 'ok' : 'none'}`,
    `  live_prod(${q(prodLabel)}):::${prod && input.prodSetUp !== false ? 'ok' : 'none'}`,
    `  live_dev -- ${q('after soak and approval')} --> live_prod`,
  ].join('\n');
}
