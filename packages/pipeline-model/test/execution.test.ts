import { describe, expect, it } from 'vitest';
import {
  type Artifact,
  execution,
  focusCommit,
  type Job,
  type KnownRun,
  liveRelease,
  NAMES,
  PROD_WATCH_MINUTES,
  type Run,
  runLook,
  runsFor,
  type Stage,
} from '../src/index.js';

// #169: the execution model both the issue's diagram and the live site draw.

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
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

const job = (
  name: string,
  status: string,
  conclusion: string | null,
  steps: Job['steps'] = [],
  from = 0,
  to = 6,
): Job => ({
  name,
  status,
  conclusion,
  html_url: `https://github.com/o/r/job/${name.length}`,
  started_at: at(from),
  completed_at: status === 'completed' ? at(to) : null,
  steps,
});

const run = (over: Partial<Run> & Pick<Run, 'id' | 'head_sha' | 'jobs'>): Run => ({
  run_number: over.id,
  display_title: 't',
  status: 'completed',
  conclusion: 'success',
  html_url: `https://github.com/o/r/actions/runs/${over.id}`,
  created_at: T0,
  updated_at: at(20),
  ...over,
});

const devOk = run({
  id: 1,
  head_sha: A,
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
const commit = {
  sha: A,
  message: 'Add a thing (#11)',
  html_url: 'https://github.com/o/r/commit/a',
};
const byId = (stages: Stage[], id: Stage['id']) => stages.find((s) => s.id === id) as Stage;

describe('execution', () => {
  it('maps a finished dev run onto Source, Build and Dev, and waits at the soak', () => {
    const ex = execution(commit, devOk, undefined, { prodSetUp: true });
    expect(ex.stages.map((s) => s.id)).toEqual([
      'source',
      'build',
      'dev',
      'soak',
      'approval',
      'prod',
    ]);
    expect(ex.pr).toBe(11);
    expect(byId(ex.stages, 'build').look).toBe('ok');
    const dev = byId(ex.stages, 'dev');
    expect(dev.actions.map((a) => [a.name, a.look])).toEqual([
      ['Deploy', 'ok'],
      ['Smoke · monitor · alarms', 'ok'],
      ['Integration tests', 'ok'],
    ]);
    expect(dev.actions[2]?.url).toBe('https://github.com/o/r/job/14#step:7:1');
    expect(ex.at).toBe('dev');
    expect(ex.look).toBe('none');
  });

  it('says a run waiting its turn is queued', () => {
    const queued = run({ id: 2, head_sha: A, status: 'pending', conclusion: null, jobs: [] });
    const ex = execution(commit, queued, undefined);
    expect(byId(ex.stages, 'build').look).toBe('queued');
    expect(ex).toMatchObject({ at: 'build', look: 'queued' });

    // A dev job held back by concurrency reports "waiting": that is queued, never an approval.
    const held = run({
      id: 3,
      head_sha: A,
      status: 'waiting',
      conclusion: null,
      jobs: [job(NAMES.build, 'waiting', null)],
    });
    const ex2 = execution(commit, held, undefined, { prodSetUp: true });
    expect(byId(ex2.stages, 'build').look).toBe('queued');
    expect(byId(ex2.stages, 'build').actions[0]?.look).toBe('queued');
    expect(ex2.stages.some((s) => s.look === 'waiting')).toBe(false);
    expect(runLook(held, undefined).dev).toBe('queued');
  });

  it('counts the soak and the prod watch down', () => {
    const soaking = run({
      id: 10,
      head_sha: B,
      display_title: `Release prod: x (${A})`,
      status: 'in_progress',
      conclusion: null,
      jobs: [
        job(
          NAMES.soak,
          'in_progress',
          null,
          [step(NAMES.soakWait, 2, null, 18, 0, 'in_progress')],
          18,
        ),
      ],
    });
    const ex = execution(commit, devOk, soaking, { prodSetUp: true, soakMinutes: 120 });
    const wait = byId(ex.stages, 'soak').actions[0];
    expect(wait).toMatchObject({ look: 'running', startedAt: at(18), endsAt: at(138) });
    expect(ex.at).toBe('soak');

    const watching = run({
      id: 11,
      head_sha: B,
      display_title: `Release prod: x (${A})`,
      status: 'in_progress',
      conclusion: null,
      jobs: [
        job(NAMES.soak, 'completed', 'success'),
        job(
          NAMES.prodJob,
          'in_progress',
          null,
          [
            step(NAMES.prodDeploy[0], 3, 'success', 140, 142),
            step(NAMES.postChecks, 4, 'success', 142, 143),
            step(NAMES.prodAlarms[0], 5, null, 143, 0, 'in_progress'),
          ],
          140,
        ),
      ],
    });
    const ex2 = execution(commit, devOk, watching, { prodSetUp: true });
    const watch = byId(ex2.stages, 'prod').actions[2];
    expect(watch).toMatchObject({ look: 'running', endsAt: at(143 + PROD_WATCH_MINUTES) });
    expect(byId(ex2.stages, 'approval').look).toBe('ok');
    expect(ex2.at).toBe('prod');
    expect(ex2.look).toBe('running');
  });

  it('names who approved or rejected the release, once its reviews are read', () => {
    const reviewed = (state: string, jobs: Run['jobs']) =>
      run({
        id: 12,
        head_sha: B,
        display_title: `Release prod: x (${A})`,
        status: 'completed',
        conclusion: state === 'approved' ? 'success' : 'failure',
        jobs,
        approvals: [
          { state: 'approved', user: { login: 'someone-else' }, environments: [{ name: 'dev' }] },
          {
            state,
            user: { login: 'maintainer', avatar_url: 'https://avatars.githubusercontent.com/u/9' },
            environments: [{ name: 'prod' }],
          },
        ],
      });
    const shipped = reviewed('approved', [
      job(NAMES.soak, 'completed', 'success'),
      job(NAMES.prodJob, 'completed', 'success', [
        step(NAMES.prodDeploy[0], 3, 'success', 140, 142),
      ]),
    ]);
    const ok = byId(execution(commit, devOk, shipped, { prodSetUp: true }).stages, 'approval');
    expect(ok).toMatchObject({ look: 'ok', note: 'approved by @maintainer' });
    expect(ok.actions[0]?.note).toBe('approved by @maintainer');
    expect(ok.actions[0]?.by).toEqual({
      login: 'maintainer',
      avatar: 'https://avatars.githubusercontent.com/u/9',
    });

    const refused = reviewed('rejected', [
      job(NAMES.soak, 'completed', 'success'),
      job(NAMES.prodJob, 'completed', 'failure'),
    ]);
    const no = byId(execution(commit, devOk, refused, { prodSetUp: true }).stages, 'approval');
    expect(no).toMatchObject({ look: 'fail', note: 'rejected by @maintainer' });

    // Before the reviews are read, nothing is guessed.
    const { approvals: _read, ...unread } = shipped;
    expect(
      byId(execution(commit, devOk, unread, { prodSetUp: true }).stages, 'approval').note,
    ).toBeUndefined();
  });

  it('says a release with no review was approved automatically (#405)', () => {
    const auto = (approvals: Run['approvals']) =>
      run({
        id: 13,
        head_sha: B,
        display_title: `Release prod: x (${A})`,
        status: 'completed',
        conclusion: 'success',
        jobs: [
          job(NAMES.soak, 'completed', 'success'),
          job(NAMES.prodJob, 'completed', 'success', [
            step(NAMES.prodDeploy[0], 3, 'success', 140, 142),
          ]),
        ],
        ...(approvals ? { approvals } : {}),
      });
    const stage = (r: Run) =>
      byId(execution(commit, devOk, r, { prodSetUp: true }).stages, 'approval');
    // Reviews read, none for prod: automatic, with no one named.
    const read = stage(
      auto([{ state: 'approved', user: { login: 'someone' }, environments: [{ name: 'dev' }] }]),
    );
    expect(read).toMatchObject({ look: 'ok', note: 'automatic' });
    expect(read.actions[0]).toMatchObject({ name: 'Approval', note: 'automatic' });
    expect(read.actions[0]?.by).toBeUndefined();
    expect(stage(auto([])).note).toBe('automatic');
    // Before the reviews are read, nothing is guessed.
    expect(stage(auto(undefined)).note).toBeUndefined();

    // Cancelled before any step (a newer release took its place): skipped, not rejected.
    const cancelled = run({
      id: 14,
      head_sha: B,
      display_title: `Release prod: x (${A})`,
      status: 'completed',
      conclusion: 'cancelled',
      jobs: [job(NAMES.soak, 'completed', 'success'), job(NAMES.prodJob, 'completed', 'cancelled')],
      approvals: [],
    });
    expect(stage(cancelled)).toMatchObject({
      look: 'skip',
      note: 'cancelled: a newer release replaced it',
    });
  });

  it('shows a held release at the hold job: waiting, approved, rejected, replaced (#405)', () => {
    const held = (
      hold: Job,
      prodJob: Job,
      approvals?: Run['approvals'],
      status = 'completed',
    ): Run =>
      run({
        id: 15,
        head_sha: B,
        display_title: `Release prod: x (${A})`,
        status,
        conclusion: status === 'completed' ? 'success' : null,
        jobs: [job(NAMES.soak, 'completed', 'success'), hold, prodJob],
        ...(approvals ? { approvals } : {}),
      });
    const stage = (r: Run) =>
      byId(execution(commit, devOk, r, { prodSetUp: true }).stages, 'approval');
    const holdReview = (state: string) => [
      { state, user: { login: 'maintainer' }, environments: [{ name: 'prod-hold' }] },
    ];

    const waiting = held(
      job(NAMES.holdJob, 'waiting', null),
      job(NAMES.prodJob, 'pending', null),
      undefined,
      'waiting',
    );
    expect(stage(waiting)).toMatchObject({ look: 'waiting', note: 'held: waiting for a person' });
    expect(runLook(undefined, waiting, { prodSetUp: true }).prod).toBe('waiting');

    const approved = held(
      job(NAMES.holdJob, 'completed', 'success', [
        step('Approved by a person', 2, 'success', 1, 1),
      ]),
      job(NAMES.prodJob, 'completed', 'success', [
        step(NAMES.prodDeploy[0], 3, 'success', 140, 142),
      ]),
      holdReview('approved'),
    );
    expect(stage(approved)).toMatchObject({ look: 'ok', note: 'approved by @maintainer' });

    const rejected = held(
      job(NAMES.holdJob, 'completed', 'failure'),
      job(NAMES.prodJob, 'completed', 'skipped'),
      holdReview('rejected'),
    );
    expect(stage(rejected)).toMatchObject({ look: 'fail', note: 'rejected by @maintainer' });

    const replaced = held(
      job(NAMES.holdJob, 'completed', 'cancelled'),
      job(NAMES.prodJob, 'completed', 'skipped'),
      [],
    );
    expect(stage(replaced)).toMatchObject({
      look: 'skip',
      note: 'cancelled: a newer release replaced it',
    });

    // Without prodSetUp, a rejected hold (prod job skipped) still reads as set up.
    expect(byId(execution(commit, devOk, rejected).stages, 'approval').note).toBe(
      'rejected by @maintainer',
    );

    // Not held: the skipped hold job is ignored, and the release went through automatically.
    const notHeld = held(
      job(NAMES.holdJob, 'completed', 'skipped'),
      job(NAMES.prodJob, 'completed', 'success', [
        step(NAMES.prodDeploy[0], 3, 'success', 140, 142),
      ]),
      [],
    );
    expect(stage(notHeld)).toMatchObject({ look: 'ok', note: 'automatic' });
  });

  it('waits for the approval, and the prod stage stays not started', () => {
    const waiting = run({
      id: 12,
      head_sha: B,
      display_title: `Release prod: x (${A})`,
      status: 'waiting',
      conclusion: null,
      jobs: [job(NAMES.soak, 'completed', 'success'), job(NAMES.prodJob, 'waiting', null)],
    });
    const ex = execution(commit, devOk, waiting, { prodSetUp: true });
    expect(byId(ex.stages, 'approval')).toMatchObject({ look: 'waiting', url: waiting.html_url });
    expect(byId(ex.stages, 'prod').look).toBe('none');
    expect(ex).toMatchObject({ at: 'approval', look: 'waiting' });
  });

  it('marks a rollback, and prod not set up', () => {
    const rolled = run({
      id: 13,
      head_sha: B,
      display_title: `Release prod: x (${A})`,
      conclusion: 'failure',
      jobs: [
        job(NAMES.soak, 'completed', 'success'),
        job(NAMES.prodJob, 'completed', 'failure', [
          step(NAMES.prodDeploy[0], 3, 'success'),
          step(NAMES.postChecks, 4, 'failure'),
          step(NAMES.prodRollback, 9, 'success'),
        ]),
      ],
    });
    const ex = execution(commit, devOk, rolled, { prodSetUp: true });
    expect(byId(ex.stages, 'prod').look).toBe('rolled');
    expect(byId(ex.stages, 'prod').actions[3]?.look).toBe('rolled');
    expect(ex.look).toBe('rolled');

    const off = execution(commit, devOk, undefined, { prodSetUp: false });
    expect(byId(off.stages, 'prod')).toMatchObject({ look: 'none', note: 'not set up yet' });
    expect(byId(off.stages, 'approval').note).toBe('prod not set up yet');
  });
});

describe('focus, runs and what is live', () => {
  it('follows the newest commit with a run', () => {
    const input = { commits: [{ ...commit, sha: B }, commit], devRuns: [devOk], prodRuns: [] };
    expect(focusCommit(input)?.commit.sha).toBe(A);
    expect(runsFor(A, input).dev?.id).toBe(1);
    expect(runLook(devOk, undefined)).toEqual({ dev: 'ok', prod: 'none' });
    // A finished release never shows prod as passed unless prod really ran.
    const released = run({ id: 20, head_sha: B, jobs: [] });
    expect(runLook(devOk, released).prod).toBe('skip');
    expect(runLook(devOk, released, { prodSetUp: false }).prod).toBe('skip');
    expect(runLook(devOk, released, { prodSetUp: true }).prod).toBe('ok');
    const skipped = run({
      id: 21,
      head_sha: B,
      jobs: [job(NAMES.prodJob, 'completed', 'skipped')],
    });
    expect(runLook(devOk, skipped).prod).toBe('skip');
  });

  it('picks the newest good build among our own runs on main', () => {
    const art = (
      id: number,
      created: string,
      over: Partial<Artifact['workflow_run']> = {},
    ): Artifact => ({
      expired: false,
      created_at: created,
      workflow_run: {
        id,
        head_branch: 'main',
        head_sha: A,
        repository_id: 1,
        head_repository_id: 1,
        ...over,
      },
    });
    const known = new Map<number, KnownRun>([[1, { run: devOk, workflow: 'Deploy dev' }]]);
    const artifacts = [art(1, at(10)), art(99, at(30)), art(1, at(40), { head_repository_id: 2 })];
    expect(liveRelease(artifacts, known, [devOk])).toMatchObject({
      sha: A,
      runNumber: 1,
      at: at(10),
    });
    expect(liveRelease([], known, [devOk])).toBeUndefined();
  });
});
