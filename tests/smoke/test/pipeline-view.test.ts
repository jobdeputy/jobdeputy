import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BODY_LIMIT,
  type Job,
  MARKER,
  NAMES,
  type PipelineInput,
  type Run,
  releasedSha,
  render,
  rows,
  splitTitle,
} from '../src/pipeline-view.js';

// #169: the pinned "Release pipeline" issue, rendered from fake runs.

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const REPO = 'jobdeputy/jobdeputy';

const step = (name: string, number: number, conclusion: string | null, status = 'completed') => ({
  name,
  number,
  status,
  conclusion,
});

function job(
  name: string,
  status: string,
  conclusion: string | null,
  steps: Job['steps'] = [],
): Job {
  return {
    name,
    status,
    conclusion,
    html_url: `https://github.com/${REPO}/job/${name.length}`,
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
    created_at: '2026-12-05T10:00:00Z',
    updated_at: '2026-12-05T10:20:00Z',
    ...over,
  };
}

const devOk = (id: number, sha: string) =>
  run({
    id,
    head_sha: sha,
    jobs: [
      job(NAMES.build, 'completed', 'success'),
      job(NAMES.devJob, 'completed', 'success', [
        step('Set up job', 1, 'success'),
        step(NAMES.devDeploy[0], 5, 'success'),
        step(NAMES.devChecks[0], 6, 'success'),
        step(NAMES.devChecks[1], 7, 'success'),
      ]),
    ],
  });

function input(over: Partial<PipelineInput> = {}): PipelineInput {
  return {
    repo: REPO,
    commits: [
      {
        sha: B,
        message: 'Second change (#12)\n\nbody',
        html_url: `https://github.com/${REPO}/commit/${B}`,
      },
      { sha: A, message: 'First change (#11)', html_url: `https://github.com/${REPO}/commit/${A}` },
    ],
    devRuns: [],
    prodRuns: [],
    rollbacks: [],
    current: {},
    now: '2026-12-05T12:00:00Z',
    ...over,
  };
}

describe('the job and step names', () => {
  it('match the workflows (rename one there, rename it here)', () => {
    const dev = readFileSync(
      new URL('../../../.github/workflows/deploy-dev.yml', import.meta.url),
      'utf8',
    );
    const prod = readFileSync(
      new URL('../../../.github/workflows/release-prod.yml', import.meta.url),
      'utf8',
    );
    const named = (yml: string, n: string) =>
      yml.includes(`name: ${n}\n`) || yml.includes(`name: "${n}"\n`);
    for (const n of [NAMES.build, NAMES.devJob, ...NAMES.devDeploy, ...NAMES.devChecks]) {
      expect(named(dev, n), n).toBe(true);
    }
    for (const n of [
      NAMES.soak,
      NAMES.holdJob,
      NAMES.prodJob,
      ...NAMES.prodDeploy,
      ...NAMES.prodWatch,
      NAMES.prodRollback,
    ]) {
      expect(named(prod, n), n).toBe(true);
    }
  });
});

describe('rows', () => {
  it('shows a commit not deployed yet as not reached', () => {
    const [row] = rows(input());
    expect(row?.cells.map((c) => c.state)).toEqual(Array(7).fill('none'));
    expect(row?.title).toBe('Second change');
    expect(row?.pr).toBe(12);
  });

  it('follows a build through dev, and links each step', () => {
    const [, row] = rows(input({ devRuns: [devOk(1, A)] }));
    expect(row?.cells.slice(0, 3).map((c) => c.state)).toEqual(['ok', 'ok', 'ok']);
    expect(row?.cells[1]?.url).toMatch(/#step:5:1$/);
  });

  it('shows a dev deploy still running, and checks not reached', () => {
    const devRun = run({
      id: 2,
      head_sha: B,
      status: 'in_progress',
      conclusion: null,
      jobs: [
        job(NAMES.build, 'completed', 'success'),
        job(NAMES.devJob, 'in_progress', null, [
          step(NAMES.devDeploy[0], 5, null, 'in_progress'),
          step(NAMES.devChecks[0], 6, null, 'queued'),
          step(NAMES.devChecks[1], 7, null, 'queued'),
        ]),
      ],
    });
    const [row] = rows(input({ devRuns: [devRun] }));
    expect(row?.cells.slice(0, 3).map((c) => c.state)).toEqual(['ok', 'running', 'none']);
  });

  it('a failed check fails its stage', () => {
    const devRun = devOk(3, A);
    const steps = devRun.jobs[1]?.steps ?? [];
    (steps[3] as { conclusion: string }).conclusion = 'failure';
    const [, row] = rows(input({ devRuns: [devRun] }));
    expect(row?.cells[2]?.state).toBe('fail');
  });

  it('waits for the approval, linking the run', () => {
    const release = run({
      id: 10,
      head_sha: B,
      display_title: `Release prod: First change (${A})`,
      status: 'waiting',
      conclusion: null,
      jobs: [job(NAMES.soak, 'completed', 'success'), job(NAMES.prodJob, 'waiting', null)],
    });
    const [, row] = rows(input({ devRuns: [devOk(1, A)], prodRuns: [release] }));
    expect(row?.cells[3]?.state).toBe('ok');
    expect(row?.cells[4]).toEqual({ state: 'waiting', url: release.html_url });
    expect(row?.cells[5]?.state).toBe('none');
    const body = render(input({ devRuns: [devOk(1, A)], prodRuns: [release] }));
    expect(body).toContain(`[⏳ waiting for you](${release.html_url})`);
  });

  it('skips prod while prod is not set up', () => {
    const release = run({
      id: 11,
      head_sha: A,
      display_title: `Release prod: x (${A})`,
      jobs: [job(NAMES.soak, 'completed', 'success'), job(NAMES.prodJob, 'completed', 'skipped')],
    });
    const [, row] = rows(input({ devRuns: [devOk(1, A)], prodRuns: [release] }));
    expect(row?.cells.slice(4).map((c) => c.state)).toEqual(['skip', 'skip', 'skip']);
  });

  it('marks a prod rollback', () => {
    const release = run({
      id: 12,
      head_sha: A,
      display_title: `Release prod: x (${A})`,
      conclusion: 'failure',
      jobs: [
        job(NAMES.soak, 'completed', 'success'),
        job(NAMES.prodJob, 'completed', 'failure', [
          step(NAMES.prodDeploy[0], 8, 'success'),
          step(NAMES.prodWatch[0], 10, 'failure'),
          step(NAMES.prodWatch[1], 11, 'skipped'),
          step(NAMES.prodWatch[2], 13, 'skipped'),
          step(NAMES.prodRollback, 20, 'success'),
        ]),
      ],
    });
    const [, row] = rows(input({ devRuns: [devOk(1, A)], prodRuns: [release] }));
    expect(row?.cells.slice(4).map((c) => c.state)).toEqual(['ok', 'ok', 'fail']);
    expect(row?.rolledBack).toMatch(/#step:20:1$/);
  });
});

describe('releasedSha', () => {
  it('reads the commit from the run title', () => {
    expect(
      releasedSha(
        run({ id: 1, head_sha: B, display_title: `Release prod: x (${A})`, jobs: [] }),
        [],
      ),
    ).toBe(A);
  });

  it('matches an older run to the Deploy dev run that finished just before it', () => {
    const release = run({
      id: 5,
      head_sha: B,
      display_title: 'Release prod',
      created_at: '2026-12-05T10:21:00Z',
      jobs: [],
    });
    const older = { ...devOk(1, A), updated_at: '2026-12-05T10:20:30Z' };
    const unrelated = { ...devOk(2, B), updated_at: '2026-12-05T09:00:00Z' };
    expect(releasedSha(release, [unrelated, older])).toBe(A);
    expect(releasedSha(release, [unrelated])).toBeUndefined();
  });
});

describe('render', () => {
  it('starts with the marker, says what runs where and has a legend', () => {
    const body = render(
      input({
        current: {
          dev: {
            runUrl: 'https://x/r/1',
            runNumber: 9,
            workflow: 'Deploy dev',
            sha: A,
            at: '2026-12-05T10:20:00Z',
          },
        },
      }),
    );
    expect(body.startsWith(MARKER)).toBe(true);
    expect(body).toContain('- **Dev:** [`aaaaaaa`]');
    expect(body).toContain('- **Prod:** no good build yet');
    expect(body).toContain('**Legend:**');
    expect(body).toContain(
      '| Commit | Change | Build | Dev deploy | Dev checks | Soak | Approval | Prod deploy | Prod watch |',
    );
  });

  it('escapes commit messages: no table breaks, links or mentions', () => {
    const body = render(
      input({
        commits: [
          { sha: A, message: 'Fix | the [link](http://x) for @someone <b>', html_url: 'u' },
        ],
      }),
    );
    expect(body).toContain('Fix \\| the \\[link\\](http://x) for @​someone \\<b\\>');
  });

  it('stays under the issue body limit, keeping the newest rows', () => {
    // 300 commits with runs: at a few hundred characters of links a row, so they can't all fit.
    const shas = Array.from({ length: 300 }, (_, i) =>
      `${String(i).padStart(4, '0')}abc`.padEnd(40, '0'),
    );
    const commits = shas.map((sha) => ({
      sha,
      message: 'x'.repeat(200),
      html_url: `https://github.com/${REPO}/commit/${sha}`,
    }));
    const devRuns = shas.map((sha, i) => devOk(i + 1, sha));
    const body = render(input({ commits, devRuns }));
    expect(body.length).toBeLessThanOrEqual(BODY_LIMIT);
    expect(body).toContain(shas[0]?.slice(0, 7));
    expect(body).not.toContain(`[\`${shas[299]?.slice(0, 7)}\`]`);
    expect(body).toContain('_Updated ');
  });

  it('splits a squash title from its PR number', () => {
    expect(splitTitle('Title (#5) (#7)\nbody')).toEqual({ title: 'Title (#5)', pr: 7 });
    expect(splitTitle('No number')).toEqual({ title: 'No number' });
  });

  it('stays fast on a commit title built to slow the split down', () => {
    const title = `a${'\t'.repeat(100_000)}b`;
    const started = performance.now();
    expect(splitTitle(title)).toEqual({ title });
    expect(performance.now() - started).toBeLessThan(200);
  });
});
