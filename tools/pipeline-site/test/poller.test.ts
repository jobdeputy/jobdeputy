import { NAMES } from '@jobdeputy/pipeline-model';
import { describe, expect, it } from 'vitest';
import { GitHubClient, RateLimited } from '../src/github.js';
import { type ApiCommit, type ApiRun, Poller } from '../src/poller.js';
import { esc, render, safeUrl } from '../src/view.js';

// #169: the live site's poller (which request, when) and the page it draws.

const REPO = 'o/r';
const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const NOW = Date.parse('2026-12-05T10:00:00Z');

/** A fake api.github.com: answers by path, with ETags, 304s and a running allowance. */
function fakeGitHub(state: {
  runs: Record<string, ApiRun[]>;
  jobs: Record<number, unknown[]>;
  commits: ApiCommit[];
  approvals?: Record<number, unknown[]>;
}) {
  let remaining = 60;
  const paths: string[] = [];
  const body = (path: string): unknown => {
    if (path.includes('/commits?')) return state.commits;
    if (path.includes('/artifacts?')) return { artifacts: [] };
    const reviews = path.match(/\/runs\/(\d+)\/approvals/);
    if (reviews) return state.approvals?.[Number(reviews[1])] ?? [];
    const jobs = path.match(/\/runs\/(\d+)\/jobs/);
    if (jobs) return { jobs: state.jobs[Number(jobs[1])] ?? [] };
    const wf = path.match(/workflows\/([\w-]+)\.yml/)?.[1] ?? '';
    return { workflow_runs: state.runs[wf] ?? [] };
  };
  const fetchFn = (async (url: string, init?: RequestInit) => {
    const path = url.replace('https://api.github.com', '');
    paths.push(path);
    remaining -= 1; // a 304 counts too without a token
    const headers = {
      'x-ratelimit-limit': '60',
      'x-ratelimit-remaining': String(Math.max(remaining, 0)),
      'x-ratelimit-reset': String(NOW / 1000 + 3600),
    };
    if (remaining < 0) return new Response('{}', { status: 403, headers });
    const text = JSON.stringify(body(path));
    const etag = `W/"${text.length}-${[...text].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)}"`;
    const sent = (init?.headers as Record<string, string> | undefined)?.['If-None-Match'];
    if (sent === etag) return new Response(null, { status: 304, headers });
    return new Response(text, { status: 200, headers: { ...headers, etag } });
  }) as unknown as typeof fetch;
  const setRemaining = (n: number) => {
    remaining = n;
  };
  return { fetch: fetchFn, paths, setRemaining };
}

const apiRun = (
  id: number,
  sha: string,
  status = 'completed',
  over: Partial<ApiRun> = {},
): ApiRun => ({
  id,
  run_number: id,
  head_sha: sha,
  display_title: 'x',
  status,
  conclusion: status === 'completed' ? 'success' : null,
  html_url: `https://github.com/${REPO}/actions/runs/${id}`,
  created_at: '2026-12-05T09:00:00Z',
  updated_at: '2026-12-05T09:10:00Z',
  ...over,
});
const apiCommit = (sha: string, message: string): ApiCommit => ({
  sha,
  html_url: `https://github.com/${REPO}/commit/${sha}`,
  commit: { message, author: { name: 'Dev', date: '2026-12-05T08:59:00Z' } },
  author: { login: 'dev', avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4' },
});

const buildJob = (status: string) => ({
  name: NAMES.build,
  status,
  conclusion: status === 'completed' ? 'success' : null,
  html_url: `https://github.com/${REPO}/actions/runs/2/job/1`,
  started_at: '2026-12-05T09:00:00Z',
  completed_at: status === 'completed' ? '2026-12-05T09:04:00Z' : null,
  steps: [],
});

function setup() {
  const state = {
    commits: [apiCommit(B, 'Newest <b>change</b> (#12)'), apiCommit(A, 'Older (#11)')],
    runs: {
      'deploy-dev': [apiRun(2, B, 'in_progress'), apiRun(1, A)],
      'release-prod': [] as ApiRun[],
      rollback: [] as ApiRun[],
    } as Record<string, ApiRun[]>,
    jobs: { 1: [buildJob('completed')], 2: [buildJob('in_progress')] } as Record<number, unknown[]>,
    approvals: {} as Record<number, unknown[]>,
  };
  const gh = fakeGitHub(state);
  const client = new GitHubClient({ fetch: gh.fetch, now: () => NOW });
  return { state, gh, client, poller: new Poller(client, REPO) };
}

describe('Poller', () => {
  it('reads who approved a release once, after the approval, and keeps it', async () => {
    const { state, gh, poller } = setup();
    state.runs['release-prod'] = [
      apiRun(5, B, 'completed', { display_title: `Release prod: x (${A})` }),
    ];
    state.jobs[5] = [
      { ...buildJob('completed'), name: NAMES.soak },
      {
        ...buildJob('completed'),
        name: NAMES.prodJob,
        steps: [
          {
            name: NAMES.prodDeploy[0],
            number: 3,
            status: 'completed',
            conclusion: 'success',
            started_at: '2026-12-05T09:20:00Z',
            completed_at: '2026-12-05T09:40:00Z',
          },
        ],
      },
    ];
    state.approvals = {
      5: [
        {
          state: 'approved',
          user: {
            login: 'maintainer',
            html_url: 'https://github.com/maintainer',
            avatar_url: 'https://avatars.githubusercontent.com/u/9?v=4',
          },
          environments: [{ name: 'prod' }],
        },
      ],
    };
    poller.selected = A;
    await poller.load();
    expect(poller.needs()).toEqual([{ kind: 'approvals', runId: 5 }]);
    await poller.fetch({ kind: 'approvals', runId: 5 });
    expect(poller.snapshot().prodRuns[0]?.approvals?.[0]?.user?.login).toBe('maintainer');
    expect(poller.needs()).toEqual([]);
    expect(gh.paths.filter((p) => p.endsWith('/approvals'))).toHaveLength(1);
    // The approval shows the reviewer's GitHub picture and links their profile.
    const html = render(poller.snapshot(), { repo: REPO, selected: A, prodSetUp: true, now: NOW });
    expect(html).toContain(
      '<img class="avatar" src="https://avatars.githubusercontent.com/u/9?v=4&#38;s=40"',
    );
    expect(html).toContain('approved by <a href="https://github.com/maintainer"');
    expect(html).toContain('>@maintainer</a>');
  });

  it('loads everything once, then only the shown run in progress', async () => {
    const { gh, poller } = setup();
    await poller.load();
    // 3 run lists, commits, 2 "what's live", then the newest commit's (in progress) run's jobs.
    expect(gh.paths.filter((p) => p.includes('/jobs'))).toEqual([
      `/repos/${REPO}/actions/runs/2/jobs?per_page=30`,
    ]);
    expect(gh.paths).toHaveLength(7);
    expect(poller.needs()).toEqual([{ kind: 'jobs', runId: 2 }]);
    const snap = poller.snapshot();
    expect(snap.devRuns[0]?.jobs[0]?.status).toBe('in_progress');
  });

  it("doesn't fetch a finished run's jobs again", async () => {
    const { gh, poller } = setup();
    poller.selected = A;
    await poller.load();
    expect(gh.paths.filter((p) => p.includes('/jobs'))).toEqual([
      `/repos/${REPO}/actions/runs/1/jobs?per_page=30`,
    ]);
    expect(poller.needs()).toEqual([]);
  });

  it('alternates between what is needed and the run lists, one request a tick', async () => {
    const { gh, poller } = setup();
    await poller.load();
    const before = gh.paths.length;
    const kinds: string[] = [];
    for (let i = 0; i < 4; i++) {
      const need = poller.next();
      kinds.push(need.kind === 'runs' ? `runs:${need.workflow}` : need.kind);
      await poller.fetch(need);
    }
    expect(kinds).toEqual(['jobs', 'runs:dev', 'jobs', 'runs:prod']);
    expect(gh.paths.length - before).toBe(4);
  });

  it('sees a run end: reads its jobs once more, then what is live', async () => {
    const { state, poller } = setup();
    await poller.load();
    state.runs['deploy-dev'] = [
      apiRun(2, B, 'completed', { updated_at: '2026-12-05T09:20:00Z' }),
      apiRun(1, A),
    ];
    state.jobs[2] = [buildJob('completed')];
    expect(await poller.fetch({ kind: 'runs', workflow: 'dev' })).toBe(true);
    const needs = poller.needs();
    expect(needs).toContainEqual({ kind: 'jobs', runId: 2 });
    expect(needs).toContainEqual({ kind: 'live', stage: 'dev' });
    await poller.fetch({ kind: 'jobs', runId: 2 });
    expect(poller.needs().some((n) => n.kind === 'jobs')).toBe(false);
  });

  it('answers unchanged lists from its copy (a 304)', async () => {
    const { poller } = setup();
    await poller.load();
    expect(await poller.fetch({ kind: 'runs', workflow: 'dev' })).toBe(false);
  });

  it('fetches commits again only for a new merge', async () => {
    const { state, poller } = setup();
    await poller.load();
    expect(poller.needs().some((n) => n.kind === 'commits')).toBe(false);
    const C = 'c'.repeat(40);
    state.runs['deploy-dev'] = [apiRun(3, C, 'queued'), ...(state.runs['deploy-dev'] ?? [])];
    await poller.fetch({ kind: 'runs', workflow: 'dev' });
    expect(poller.needs()).toContainEqual({ kind: 'commits' });
  });

  it('shows a new merge from its run at once, then asks for the commit list next', async () => {
    const { state, poller } = setup();
    await poller.load();
    const C = 'c'.repeat(40);
    state.runs['deploy-dev'] = [
      apiRun(3, C, 'queued', {
        head_commit: { message: 'Brand new (#13)', timestamp: '2026-12-05T10:00:00Z' },
        actor: { login: 'someone', avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4' },
      }),
      ...(state.runs['deploy-dev'] ?? []),
    ];
    await poller.fetch({ kind: 'runs', workflow: 'dev' });
    const newest = poller.snapshot().commits[0];
    expect(newest).toMatchObject({ sha: C, message: 'Brand new (#13)', author: 'someone' });
    expect(poller.next()).toEqual({ kind: 'commits' });
  });

  it('stops when the allowance is used up', async () => {
    const { gh, poller } = setup();
    await poller.load();
    gh.setRemaining(0);
    await expect(poller.tick()).rejects.toBeInstanceOf(RateLimited);
  });
});

describe('the page', () => {
  it('draws the stages, the strip and what is live, escaping commit text', async () => {
    const { poller } = setup();
    await poller.load();
    const html = render(poller.snapshot(), {
      repo: REPO,
      selected: undefined,
      prodSetUp: false,
      now: NOW,
    });
    expect(html).toContain('Newest &#60;b&#62;change&#60;/b&#62;');
    expect(html).not.toContain('<b>change</b>');
    expect(html).toContain('aria-label="Build: In progress"');
    expect(html).toContain('aria-current="step"');
    expect(html.match(/<button type="button" class="exec-item/g)).toHaveLength(2);
    // The list: newest first and tagged, the shown one marked, titles without the PR number.
    expect(html).toContain('<span class="tag">Newest</span><span class="tag on">Showing</span>');
    expect(html).toContain('<span class="pr">#12</span>');
    expect(html).toContain(
      '<span class="env-name">Prod</span><span class="muted">not set up yet</span>',
    );
    expect(html).toContain('data-since=');
  });

  it("lists only the changes the picker's words and state match", async () => {
    const { poller } = setup();
    await poller.load();
    const base = { repo: REPO, selected: undefined, prodSetUp: false, now: NOW };
    const rows = (html: string) => html.match(/class="exec-item[ "]/g)?.length ?? 0;
    expect(rows(render(poller.snapshot(), base))).toBe(2);
    const byPr = render(poller.snapshot(), { ...base, filter: { query: '#11', state: 'all' } });
    expect(rows(byPr)).toBe(1);
    expect(byPr).toContain('value="#11"');
    const none = render(poller.snapshot(), { ...base, filter: { query: 'nothing', state: 'all' } });
    expect(none).toContain('No change matches.');
    const failed = render(poller.snapshot(), { ...base, filter: { query: '', state: 'failed' } });
    expect(failed).toContain('data-filter="failed" aria-pressed="true"');
  });

  it('says "Loading…" until GitHub answers, and "No runs yet" only when it really has none', () => {
    const empty = { commits: [], devRuns: [], prodRuns: [], rollbacks: [], live: {} };
    const base = { repo: REPO, selected: undefined, now: NOW };
    const loading = render(empty, { ...base, phase: 'loading' });
    expect(loading).toContain('Loading the pipeline from GitHub…');
    expect(loading).toContain('Loading…');
    expect(loading).not.toContain('No runs yet');
    expect(loading).not.toContain('no good build yet');
    const failed = render(empty, { ...base, phase: 'failed' });
    expect(failed).toContain("Couldn't reach GitHub yet");
    expect(failed).not.toContain('No runs yet');
    const ready = render(empty, { ...base, phase: 'ready' });
    expect(ready).toContain('No runs yet.');
    expect(ready).toContain('no good build yet');
    // Prod not set up is known from the config, so it shows even while loading.
    expect(render(empty, { ...base, phase: 'loading', prodSetUp: false })).toContain(
      'not set up yet',
    );
  });

  it("says the steps are loading while a shown run's jobs are on their way", async () => {
    const { poller } = setup();
    await poller.load();
    expect(poller.ready()).toBe(true);
    poller.selected = A; // its finished run's jobs haven't been read yet
    expect(poller.stepsPending()).toBe(true);
    const html = render(poller.snapshot(), {
      repo: REPO,
      selected: A,
      now: NOW,
      stepsPending: poller.stepsPending(),
    });
    expect(html).toContain('Loading steps…');
    await poller.fetch({ kind: 'jobs', runId: 1 });
    expect(poller.stepsPending()).toBe(false);
  });

  it('only links to GitHub', () => {
    expect(safeUrl('javascript:alert(1)')).toBeUndefined();
    expect(safeUrl('https://evil.example/x')).toBeUndefined();
    expect(safeUrl('https://github.com/o/r/actions/runs/1')).toBe(
      'https://github.com/o/r/actions/runs/1',
    );
    expect(esc(`"'<>&`)).toBe('&#34;&#39;&#60;&#62;&#38;');
  });
});
