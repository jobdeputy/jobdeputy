import { describe, expect, it } from 'vitest';
import {
  duration,
  focusCommit,
  liveDiagram,
  mermaidText,
  pipelineDiagram,
} from '../src/pipeline-diagram.js';
import {
  BODY_LIMIT,
  type Job,
  NAMES,
  type PipelineInput,
  type Run,
  render,
} from '../src/pipeline-view.js';

// #169: the Release pipeline issue's diagrams, from fake runs.

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const REPO = 'jobdeputy/jobdeputy';
const T0 = '2026-12-05T10:00:00Z';
const at = (min: number) => new Date(Date.parse(T0) + min * 60_000).toISOString();

const step = (
  name: string,
  number: number,
  conclusion: string | null,
  from = 0,
  to = 1,
  status = 'completed',
) => ({
  name,
  number,
  status,
  conclusion,
  started_at: at(from),
  completed_at: status === 'completed' ? at(to) : null,
});

function job(
  name: string,
  status: string,
  conclusion: string | null,
  steps: Job['steps'] = [],
  from = 0,
  to = 6,
): Job {
  return {
    name,
    status,
    conclusion,
    html_url: `https://github.com/${REPO}/job/${name.length}`,
    started_at: at(from),
    completed_at: status === 'completed' ? at(to) : null,
    steps,
  };
}

function run(over: Partial<Run> & Pick<Run, 'id' | 'head_sha' | 'jobs'>): Run {
  return {
    run_number: over.id,
    display_title: 'title',
    status: 'completed',
    conclusion: 'success',
    html_url: `https://github.com/${REPO}/actions/runs/${over.id}`,
    created_at: T0,
    updated_at: at(20),
    ...over,
  };
}

const devOk = (sha: string) =>
  run({
    id: 1,
    head_sha: sha,
    jobs: [
      job(NAMES.build, 'completed', 'success', [], 0, 4),
      job(
        NAMES.devJob,
        'completed',
        'success',
        [
          step(NAMES.devDeploy[0], 5, 'success', 4, 5),
          step(NAMES.postChecks, 6, 'success', 5, 6),
          step(NAMES.devIntegration, 7, 'success', 6, 13),
        ],
        4,
        13,
      ),
    ],
  });

const release = (jobs: Job[], over: Partial<Run> = {}) =>
  run({
    id: 10,
    head_sha: B,
    display_title: `Release prod: x (${A})`,
    status: 'in_progress',
    conclusion: null,
    jobs,
    ...over,
  });

function input(over: Partial<PipelineInput> = {}): PipelineInput {
  return {
    repo: REPO,
    commits: [
      { sha: B, message: 'Newer, no run yet (#12)', html_url: 'u' },
      { sha: A, message: 'Add "the" [thing] #x; done (#11)', html_url: 'u' },
    ],
    devRuns: [devOk(A)],
    prodRuns: [],
    rollbacks: [],
    current: {},
    now: at(30),
    prodSetUp: true,
    soakMinutes: 120,
    ...over,
  };
}

describe('mermaidText', () => {
  it('drops what could end a label or start markup', () => {
    expect(mermaidText('a "b" [c] (d) {e} <f> #g; h|i `j` &k %l \\m')).toBe(
      'a b c d e f g h i j k l m',
    );
  });
  it('is one line and capped', () => {
    expect(mermaidText('one\ntwo')).toBe('one two');
    expect(mermaidText('x'.repeat(100), 10)).toBe(`${'x'.repeat(9)}…`);
  });
});

describe('duration', () => {
  it('reads like a person would say it', () => {
    expect(duration(45_000)).toBe('45s');
    expect(duration(6 * 60_000)).toBe('6m');
    expect(duration(72 * 60_000)).toBe('1h 12m');
    expect(duration(-1)).toBe('');
  });
});

describe('pipelineDiagram', () => {
  it('follows the newest commit with a run', () => {
    expect(focusCommit(input())?.commit.sha).toBe(A);
    expect(pipelineDiagram(input({ devRuns: [] }))).toBeUndefined();
  });

  it('draws the stages with their steps, coloured by state', () => {
    const d = pipelineDiagram(input());
    const m = d?.mermaid ?? '';
    expect(m.startsWith('flowchart LR')).toBe(true);
    expect(m).toContain('src("Source ✅<br/>aaaaaaa · PR #35;11"):::ok');
    expect(m).toContain('build("Build ✅ 4m"):::ok');
    expect(m).toContain('subgraph dev["Dev ✅ 9m"]');
    expect(m).toContain('d3("Integration tests ✅ 7m"):::ok');
    expect(m).toContain('subgraph test["Test"]');
    expect(m).toContain('stroke-dasharray');
    expect(m).toContain('src --> build --> test --> appr --> prod');
    expect(m).toContain('appr("Approval"):::none');
    expect(d?.links.map((l) => l.name)).toEqual(['Build', 'Dev']);
  });

  it('shows the soak time left, then the approval waiting for you', () => {
    const soaking = release([
      job(
        NAMES.soak,
        'in_progress',
        null,
        [
          step(NAMES.soakWait, 2, null, 18, 0, 'in_progress'),
          step(NAMES.soakGate, 5, null, 0, 0, 'queued'),
        ],
        18,
      ),
    ]);
    expect(pipelineDiagram(input({ prodRuns: [soaking] }))?.mermaid).toContain(
      's1("Wait ⏳ 1h 48m left"):::running',
    );

    const waiting = release(
      [
        job(NAMES.soak, 'completed', 'success', [
          step(NAMES.soakWait, 2, 'success'),
          step(NAMES.soakGate, 5, 'success'),
        ]),
        job(NAMES.prodJob, 'waiting', null),
      ],
      { status: 'waiting' },
    );
    const d = pipelineDiagram(input({ prodRuns: [waiting] }));
    expect(d?.mermaid).toContain('appr("Approval<br/>⏳ Approve"):::waiting');
    expect(d?.links.at(-1)).toEqual({ name: 'Release', url: waiting.html_url });
  });

  it('marks a failed step red and a rollback purple', () => {
    const rolled = release(
      [
        job(NAMES.soak, 'completed', 'success'),
        job(NAMES.prodJob, 'completed', 'failure', [
          step(NAMES.prodDeploy[0], 8, 'success'),
          step(NAMES.postChecks, 10, 'failure'),
          step(NAMES.prodAlarms[0], 11, 'skipped'),
          step(NAMES.prodRollback, 20, 'success'),
        ]),
      ],
      { status: 'completed', conclusion: 'failure' },
    );
    const m = pipelineDiagram(input({ prodRuns: [rolled] }))?.mermaid ?? '';
    expect(m).toMatch(/p2\("Smoke · monitor · alarms ❌[^"]*"\):::fail/);
    expect(m).toContain('p4("Auto-rollback ↩ done"):::rolled');
    expect(m).toContain('subgraph prod["Prod ↩');
    expect(m).toContain('style prod fill:#fbefff');
  });

  it('says prod is not set up yet', () => {
    const m = pipelineDiagram(input({ prodSetUp: false }))?.mermaid ?? '';
    expect(m).toContain('appr("Approval<br/>prod not set up yet"):::none');
    expect(m).toContain('subgraph prod["Prod · not set up yet"]');
  });
});

describe('liveDiagram', () => {
  it('shows dev and prod', () => {
    const live = liveDiagram(
      input({
        prodSetUp: false,
        current: { dev: { runUrl: 'r', runNumber: 1, workflow: 'Deploy dev', sha: A, at: T0 } },
      }),
    );
    expect(live).toContain('live_dev("Dev<br/>aaaaaaa · PR #35;11"):::ok');
    expect(live).toContain('live_prod("Prod<br/>not set up yet"):::none');
  });
});

describe('render', () => {
  it('puts both diagrams before the table, and folds commits with no run', () => {
    const body = render(input());
    expect(body.indexOf('```mermaid')).toBeLessThan(body.indexOf('| Commit |'));
    expect(body.match(/```mermaid/g)).toHaveLength(2);
    expect(body).toContain('<details><summary>1 older commit with no run');
    expect(body).toContain('[Watch it live](https://jobdeputy.github.io/jobdeputy/)');
  });

  it('keeps a hostile title out of the Mermaid labels and under the size limit', () => {
    const evil = `x"]) --> evil[("pwn") ; click x href "javascript:alert(1)" #${'"'.repeat(70_000)} (#11)`;
    const body = render(input({ commits: [{ sha: A, message: evil, html_url: 'u' }] }));
    const blocks = body.match(/```mermaid\n([\s\S]*?)```/g) ?? [];
    for (const block of blocks) {
      expect(block).not.toContain('javascript');
      expect(block).not.toContain('pwn');
    }
    expect(body.length).toBeLessThanOrEqual(BODY_LIMIT);
  });
});
