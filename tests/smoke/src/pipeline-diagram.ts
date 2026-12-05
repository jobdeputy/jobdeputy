/**
 * #169: the Release pipeline issue's diagrams, in Mermaid (GitHub draws it in issue bodies): the
 * newest commit in flight as a box diagram, Source → Build → Test (Dev, Soak) → Approval → Prod,
 * each stage's real steps under it and every box coloured by its state; and what runs on dev and
 * prod now. Drawn from `execution()` in @jobdeputy/pipeline-model, the same model the live site
 * (tools/pipeline-site) draws, so the two never disagree. Pure.
 */
import {
  type Action,
  type Execution,
  execution,
  focusCommit,
  type Look,
  type PipelineInput,
  type Stage,
  splitTitle,
} from '@jobdeputy/pipeline-model';

export { focusCommit };

type Colour = 'ok' | 'running' | 'waiting' | 'fail' | 'none' | 'rolled';

/** Box colours, set in full (fill, stroke, text) so they read the same in light and dark themes. */
const CLASSES: Record<Colour, string> = {
  ok: 'fill:#dafbe1,stroke:#1a7f37,color:#0b3d1b,stroke-width:2px',
  running: 'fill:#fff8c5,stroke:#9a6700,color:#3b2300,stroke-width:2px',
  waiting: 'fill:#ddf4ff,stroke:#0969da,color:#0a2a52,stroke-width:3px',
  fail: 'fill:#ffebe9,stroke:#cf222e,color:#5c0011,stroke-width:2px',
  none: 'fill:#f6f8fa,stroke:#8c959f,color:#424a53,stroke-width:1px',
  rolled: 'fill:#fbefff,stroke:#8250df,color:#3b1a6b,stroke-width:2px',
};

const MARK: Record<Look, string> = {
  ok: '✅',
  running: '🟡',
  queued: '🕒 queued',
  waiting: '⏳',
  fail: '❌',
  cancelled: '⏹',
  skip: '⏭',
  none: '',
  rolled: '↩',
};

function colour(look: Look): Colour {
  if (look === 'cancelled') return 'fail';
  if (look === 'skip') return 'none';
  if (look === 'queued') return 'running';
  return look;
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

function took(item: { startedAt?: string; completedAt?: string }, now: string): string {
  if (!item.startedAt) return '';
  return duration(Date.parse(item.completedAt ?? now) - Date.parse(item.startedAt));
}

function label(parts: (string | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

function actionLabel(a: Action, now: string): string {
  if (a.id === 'soak-wait' && a.look === 'running' && a.endsAt) {
    const left = Math.max(Date.parse(a.endsAt) - Date.parse(now), 0);
    return `Wait ⏳ ${duration(left)} left`;
  }
  if (a.id === 'prod-rollback') {
    if (a.look === 'rolled') return 'Auto-rollback ↩ done';
    if (a.look === 'none') return 'Auto-rollback<br/>only on failure';
    return label(['Auto-rollback', MARK[a.look]]);
  }
  return label([a.name, MARK[a.look], a.look === 'none' || a.look === 'skip' ? '' : took(a, now)]);
}

function q(text: string): string {
  return `"${text}"`;
}

export interface Diagram {
  mermaid: string;
  links: { name: string; url: string }[];
}

function stage(ex: Execution, id: Stage['id']): Stage {
  return ex.stages.find((s) => s.id === id) as Stage;
}

/** The pipeline diagram for the newest commit in flight, or undefined when nothing has run. */
export function pipelineDiagram(input: PipelineInput): Diagram | undefined {
  const focus = focusCommit(input);
  if (!focus) return undefined;
  const ex = execution(focus.commit, focus.dev, focus.prod, {
    ...(input.prodSetUp !== undefined ? { prodSetUp: input.prodSetUp } : {}),
    ...(input.soakMinutes !== undefined ? { soakMinutes: input.soakMinutes } : {}),
  });
  const now = input.now;
  const build = stage(ex, 'build');
  const dev = stage(ex, 'dev');
  const soak = stage(ex, 'soak');
  const approval = stage(ex, 'approval');
  const prod = stage(ex, 'prod');

  const node = (id: string, text: string, look: Look, indent: string) =>
    `${indent}${id}(${q(text)}):::${colour(look)}`;
  const box = (a: Action, id: string, indent: string) =>
    node(id, actionLabel(a, now), a.look, indent);
  // The wait's name says how long the soak is.
  const soakWait = soak.actions[0] as Action;
  const waitText =
    soakWait.look === 'running' && soakWait.endsAt
      ? actionLabel(soakWait, now)
      : label([
          ex.soakMinutes
            ? `Wait ${duration(ex.soakMinutes * 60_000)}`
            : 'Wait (none until prod is set up)',
          MARK[soakWait.look],
          soakWait.look === 'none' || soakWait.look === 'skip' ? '' : took(soakWait, now),
        ]);

  const approvalText =
    approval.look === 'waiting'
      ? 'Approval<br/>⏳ Approve'
      : approval.note
        ? `${label(['Approval', MARK[approval.look]])}<br/>${approval.note}`
        : label(['Approval', MARK[approval.look]]);
  const stageTitle = (s: Stage) =>
    label([s.name, MARK[s.look], s.look === 'none' || s.look === 'skip' ? '' : took(s, now)]);

  const lines = [
    'flowchart LR',
    ...Object.entries(CLASSES).map(([name, css]) => `  classDef ${name} ${css}`),
    node(
      'src',
      `Source ✅<br/>${mermaidText(ex.commit.sha.slice(0, 7))}${ex.pr ? ` · PR #35;${ex.pr}` : ''}`,
      'ok',
      '  ',
    ),
    node('build', stageTitle(build), build.look, '  '),
    `  subgraph test[${q('Test')}]`,
    '    direction LR',
    `    subgraph dev[${q(stageTitle(dev))}]`,
    '      direction TB',
    ...dev.actions.map((a, i) => box(a, `d${i + 1}`, '      ')),
    `      ${dev.actions.map((_, i) => `d${i + 1}`).join(' --> ')}`,
    '    end',
    `    subgraph soak[${q(label(['Soak', MARK[soak.look]]))}]`,
    '      direction TB',
    node('s1', waitText, soakWait.look, '      '),
    box(soak.actions[1] as Action, 's2', '      '),
    '      s1 --> s2',
    '    end',
    '    dev --> soak',
    '  end',
    node('appr', approvalText, approval.look, '  '),
    `  subgraph prod[${q(ex.prodSetUp ? stageTitle(prod) : 'Prod · not set up yet')}]`,
    '    direction TB',
    ...prod.actions.map((a, i) => box(a, `p${i + 1}`, '    ')),
    `    ${prod.actions.map((_, i) => `p${i + 1}`).join(' --> ')}`,
    '  end',
    '  src --> build --> test --> appr --> prod',
    '  style test fill:none,stroke:#8c959f,stroke-width:2px,stroke-dasharray:6 4,color:#57606a',
    `  style dev ${CLASSES[colour(dev.look)]}`,
    `  style soak ${CLASSES[colour(soak.look)]}`,
    `  style prod ${CLASSES[colour(prod.look)]}`,
  ];
  const links = [
    ...(build.url ? [{ name: 'Build', url: build.url }] : []),
    ...(dev.url ? [{ name: 'Dev', url: dev.url }] : []),
    ...(ex.prod ? [{ name: 'Release', url: ex.prod.html_url }] : []),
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
