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
  /** Paths GitHub answers with a 500 (a failure partway through). */
  fail?: ((path: string) => boolean) | undefined;
  /** #405: the open release-hold issues (and pull requests, which don't count). */
  holds?: unknown[];
}) {
  let remaining = 60;
  const paths: string[] = [];
  const body = (path: string): unknown => {
    if (path.includes('/commits?')) return state.commits;
    if (path.includes('/artifacts?')) return { artifacts: [] };
    if (path.includes('/issues?')) return state.holds ?? [];
    const reviews = path.match(/\/runs\/(\d+)\/approvals/);
    if (reviews) return state.approvals?.[Number(reviews[1])] ?? [];
    const jobs = path.match(/\/runs\/(\d+)\/jobs/);
    if (jobs) return { jobs: state.jobs[Number(jobs[1])] ?? [] };
    const one = path.match(/\/actions\/runs\/(\d+)$/);
    if (one)
      return Object.values(state.runs)
        .flat()
        .find((r) => r.id === Number(one[1]));
    // A workflow's runs, newest first: a page of them, or the one for a commit (head_sha).
    const wf = path.match(/workflows\/([\w-]+)\.yml/)?.[1] ?? '';
    const query = new URLSearchParams(path.split('?')[1] ?? '');
    const sha = query.get('head_sha');
    // created=<from>..<to>: the runs started in that time.
    const [from, to] = (query.get('created') ?? '..').split('..');
    const list = (state.runs[wf] ?? []).filter(
      (r) =>
        (!sha || r.head_sha === sha) &&
        (!from || r.created_at >= from) &&
        (!to || r.created_at <= to),
    );
    const per = Number(query.get('per_page') ?? 30);
    const page = Number(query.get('page') ?? 1);
    return { total_count: list.length, workflow_runs: list.slice((page - 1) * per, page * per) };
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
    if (state.fail?.(path)) return new Response('{}', { status: 500, headers });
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

/** Commit n's SHA, and when it merged: one a minute, the 1000th at NOW. */
const shaOf = (n: number) => n.toString(16).padStart(40, '0');
const mergedAt = (n: number, seconds = 0) =>
  new Date(NOW - (1000 - n) * 60_000 + seconds * 1000).toISOString().replace('.000Z', 'Z');
/** Commit n's finished Deploy dev run (id n), with its commit as GitHub sends it on a run. */
const devRun = (n: number, status = 'completed') =>
  apiRun(n, shaOf(n), status, {
    created_at: mergedAt(n),
    updated_at: mergedAt(n, 20),
    head_commit: {
      message: `Change ${n} (#${n})`,
      timestamp: mergedAt(n),
      author: { name: 'Dev' },
    },
    actor: { login: 'dev' },
  });
/** Commit n's Release prod run (id 1000 + n), started half a minute after its dev run. */
const prodRun = (n: number, head: number) =>
  apiRun(1000 + n, shaOf(head), 'completed', {
    display_title: `Release prod: Change ${n} (${shaOf(n)})`,
    created_at: mergedAt(n, 30),
    updated_at: mergedAt(n, 50),
  });
/** Commits `from` down to `to`, newest first. */
const down = (from: number, to: number) =>
  Array.from({ length: from - to + 1 }, (_, i) => from - i);

/** A long history: 40 changes, a release for every second one, the 20 newest commits listed. */
function longHistory() {
  const state = {
    commits: down(40, 21).map((n): ApiCommit => {
      const message = `Change ${n} (#${n})`;
      return {
        ...apiCommit(shaOf(n), message),
        commit: { message, author: { name: 'Dev', date: mergedAt(n) } },
      };
    }),
    runs: {
      'deploy-dev': down(40, 1).map((n) => devRun(n)),
      'release-prod': down(40, 1)
        .filter((n) => n % 2 === 0)
        .map((n) => prodRun(n, 40)),
      rollback: [] as ApiRun[],
    } as Record<string, ApiRun[]>,
    jobs: {} as Record<number, unknown[]>,
    fail: undefined as ((path: string) => boolean) | undefined,
  };
  const gh = fakeGitHub(state);
  const kept = new Map<string, string>();
  const store = {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
  };
  const client = new GitHubClient({ fetch: gh.fetch, now: () => NOW, store });
  const pages = () =>
    gh.paths
      .filter((p) => p.includes('&page='))
      .map((p) => p.replace(/^.*workflows\/([\w-]+)\.yml.*&page=(\d+)$/, '$1 $2'));
  return { state, gh, kept, pages, poller: new Poller(client, REPO) };
}
const rowCount = (html: string) => html.match(/class="exec-item[ "]/g)?.length ?? 0;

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
    holds: [] as unknown[],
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
    // 3 run lists, commits, the release-hold issues, 2 "what's live", then the newest commit's
    // (in progress) run's jobs.
    expect(gh.paths.filter((p) => p.includes('/jobs'))).toEqual([
      `/repos/${REPO}/actions/runs/2/jobs?per_page=30`,
    ]);
    expect(gh.paths).toHaveLength(8);
    expect(poller.needs()).toEqual([{ kind: 'jobs', runId: 2 }]);
    const snap = poller.snapshot();
    expect(snap.devRuns[0]?.jobs[0]?.status).toBe('in_progress');
  });

  it('shows prod releases automatic or blocked, with the switch (#405)', async () => {
    const { state, poller } = setup();
    await poller.load();
    const page = () => render(poller.snapshot(), { repo: REPO, selected: A, now: NOW });
    expect(page()).toContain('Prod releases: <strong>not blocked</strong>');
    expect(page()).toContain(
      `href="https://github.com/${REPO}/issues/new?labels=release-hold&#38;title=`,
    );
    expect(page()).toContain('>Block releases</a>');

    state.holds = [
      {
        number: 7,
        title: 'Hold: <b>incident</b>',
        html_url: `https://github.com/${REPO}/issues/7`,
      },
      { number: 8, title: 'a PR', html_url: 'x', pull_request: {} },
    ];
    // The issues take a turn in the rotation, so blocking shows without reloading.
    for (let i = 0; i < 12 && !poller.snapshot().hold?.length; i += 1) await poller.tick();
    expect(poller.snapshot().hold).toEqual([
      {
        number: 7,
        title: 'Hold: <b>incident</b>',
        html_url: `https://github.com/${REPO}/issues/7`,
      },
    ]);
    const blocked = page();
    expect(blocked).toContain('<strong>Prod releases are blocked</strong>');
    expect(blocked).toContain('#7 Hold: &#60;b&#62;incident&#60;/b&#62;');
    expect(blocked).toContain(`href="https://github.com/${REPO}/issues/7"`);
    expect(blocked).toContain('>Unblock (close #7)</a>');
    // The pipeline's Approval card says Blocked too, with the issue and the way out, for a change
    // that can still reach its approval: here B, the newest, still in dev.
    const newest = render(poller.snapshot(), { repo: REPO, selected: B, now: NOW });
    expect(newest).toMatch(
      /class="stage l-none blocked"[^>]*aria-label="Approval: Blocked, releases held by #7"/,
    );
    expect(newest).toContain('<p class="stage-state">Blocked · releases held by #7</p>');
    expect(newest).toContain(`class="unblock" href="https://github.com/${REPO}/issues/7"`);
    // Not for A: an older change with no release never reaches the approval.
    expect(blocked).not.toContain('class="unblock"');
    // B's release, held and waiting: Blocked, still saying it waits, with Review and Unblock.
    const release = (
      status: string,
      holdJob: Record<string, unknown>,
      prodJob: Record<string, unknown>,
    ) => {
      const snap = poller.snapshot();
      const done = status === 'completed';
      return {
        ...snap,
        prodRuns: [
          {
            id: 3,
            run_number: 3,
            head_sha: B,
            display_title: `Release prod: x (${B})`,
            status,
            conclusion: done ? 'success' : null,
            html_url: `https://github.com/${REPO}/actions/runs/3`,
            created_at: '2026-12-05T09:30:00Z',
            updated_at: '2026-12-05T10:30:00Z',
            jobs: [
              { ...buildJob('completed'), name: NAMES.soak },
              { ...buildJob('completed'), name: NAMES.holdJob, ...holdJob },
              { ...buildJob('completed'), name: NAMES.prodJob, ...prodJob },
            ],
          },
        ],
      } as typeof snap;
    };
    const held = render(
      release(
        'waiting',
        { status: 'waiting', conclusion: null, steps: [] },
        { status: 'pending', conclusion: null, steps: [] },
      ),
      { repo: REPO, selected: B, prodSetUp: true, now: NOW },
    );
    expect(held).toContain(
      '<p class="stage-state">Blocked · releases held by #7 · held: waiting for a person</p>',
    );
    expect(held).toContain('>Review in GitHub: approve or reject</a>');
    expect(held).toContain('class="unblock"');
    // Past its approval (shipped): no block shown on it.
    const shipped = render(
      release(
        'completed',
        { conclusion: 'skipped', steps: [] },
        {
          steps: [
            { name: NAMES.prodDeploy[0], number: 3, status: 'completed', conclusion: 'success' },
          ],
        },
      ),
      { repo: REPO, selected: B, prodSetUp: true, now: NOW },
    );
    expect(shipped).not.toContain('class="unblock"');
    // Once the issue is closed, the block is gone.
    state.holds = [];
    for (let i = 0; i < 12 && poller.snapshot().hold?.length; i += 1) await poller.tick();
    expect(render(poller.snapshot(), { repo: REPO, selected: B, now: NOW })).not.toContain(
      'class="unblock"',
    );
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

  it('reads older changes a page at a time, with releases back to the same time', async () => {
    const { poller, pages, kept } = longHistory();
    await poller.load();
    expect(poller.snapshot().devRuns).toHaveLength(15);
    expect(poller.hasOlder()).toBe(true);

    // Dev runs 25..11; the 15 releases read reach back to change 12 only, so one more page.
    await poller.older();
    expect(pages()).toEqual(['deploy-dev 2', 'release-prod 2']);
    expect(poller.snapshot().devRuns.map((r) => r.id)).toEqual(down(40, 11));
    expect(poller.hasOlder()).toBe(true);

    await poller.older();
    expect(pages()).toEqual(['deploy-dev 2', 'release-prod 2', 'deploy-dev 3']);
    expect(poller.snapshot().devRuns).toHaveLength(40);
    expect(poller.hasOlder()).toBe(false);
    await poller.older(); // nothing older: no request
    expect(pages()).toHaveLength(3);

    // Every change is a row, each from its run's own commit, and old ones have their release.
    const html = render(poller.snapshot(), {
      repo: REPO,
      selected: undefined,
      now: NOW,
      prodSetUp: true,
    });
    expect(rowCount(html)).toBe(40);
    expect(html).toContain('Change 2 (#2), 0000000: dev Succeeded, prod Succeeded');
    expect(html).toContain('Change 1 (#1), 0000000: dev Succeeded, prod Not started');
    // Older pages are large: none is kept in localStorage.
    expect([...kept.keys()].some((k) => k.includes('&page='))).toBe(false);
  });

  it('keeps its rows as new merges push runs off the newest page', async () => {
    const { state, poller } = longHistory();
    await poller.load();
    await poller.older();
    state.runs['deploy-dev'] = [devRun(42), devRun(41), ...(state.runs['deploy-dev'] ?? [])];
    await poller.fetch({ kind: 'runs', workflow: 'dev' });
    expect(poller.snapshot().devRuns.map((r) => r.id)).toEqual(down(42, 11));
    // The next page is counted from what is here: it overlaps (runs 12, 11), never skips.
    await poller.older();
    expect(poller.snapshot().devRuns.map((r) => r.id)).toEqual(down(42, 1));

    // A newest page with nothing we know (the tab slept for days): start again from it.
    state.runs['deploy-dev'] = down(90, 61).map((n) => devRun(n));
    await poller.fetch({ kind: 'runs', workflow: 'dev' });
    expect(poller.snapshot().devRuns.map((r) => r.id)).toEqual(down(90, 76));
    expect(poller.hasOlder()).toBe(true);
  });

  it('finds a linked change from before the list by its commit, once', async () => {
    const { poller, gh, pages } = longHistory();
    poller.selected = shaOf(4);
    await poller.load();
    const lookups = () => gh.paths.filter((p) => p.includes('head_sha='));
    expect(lookups()).toHaveLength(1);
    expect(lookups()[0]).toContain(`head_sha=${shaOf(4)}`);
    // Its release started when its dev run ended: the releases started from then on are read,
    // in one request however far back the change is, not page by page.
    const windows = gh.paths.filter((p) => p.includes('created='));
    expect(windows).toHaveLength(1);
    expect(windows[0]).toContain(`release-prod.yml/runs?`);
    expect(windows[0]).toContain(`created=${mergedAt(4)}..`);
    expect(pages()).toEqual([]);
    const snap = poller.snapshot();
    expect(snap.detached).toEqual([shaOf(4)]);
    expect(poller.shownRuns(snap).map((r) => r.id)).toEqual([4, 1004]);
    expect(poller.ready()).toBe(true);

    // Below the list's end, apart from the 15 newest; changes read only by their release
    // (26..22 are in the commit list, 14..2 came with the older releases) aren't rows yet.
    const html = render(snap, { repo: REPO, selected: shaOf(4), now: NOW, older: 'more' });
    expect(rowCount(html)).toBe(16);
    expect(html).toMatch(/data-older[\s\S]*Further back[\s\S]*Change 4/);
    expect(html).toContain('<h1 id="exec-title">Change 4</h1>');

    // Once the pages reach it, it is a row like any other. The releases read for it don't count
    // as pages read: the releases between are still read, back to the dev runs.
    await poller.older();
    expect(pages()).toEqual(['deploy-dev 2', 'release-prod 2']);
    expect(poller.snapshot().detached).toEqual([shaOf(4)]);
    await poller.older();
    expect(poller.snapshot().detached).toEqual([]);
    expect(lookups()).toHaveLength(1);
  });

  it('asks again when a lookup failed halfway, rather than showing no release', async () => {
    const { state, poller } = longHistory();
    poller.selected = shaOf(4);
    state.fail = (path) => path.includes('created=');
    await expect(poller.load()).rejects.toThrow('GitHub answered 500');
    // Its dev run was found, but not its release: it isn't shown half-read.
    expect(poller.shownRuns()).toEqual([]);
    expect(poller.lookup(shaOf(4))).toBeUndefined();
    const find = poller.needs().find((n) => n.kind === 'find');
    expect(find).toEqual({ kind: 'find', sha: shaOf(4) });
    state.fail = undefined;
    await poller.fetch(find as NonNullable<typeof find>);
    expect(poller.shownRuns().map((r) => r.id)).toEqual([4, 1004]);
  });

  it('reads on past a page of runs it already has, instead of calling it the end', async () => {
    const { state, poller, pages } = longHistory();
    await poller.load();
    await poller.older(); // 40..11
    // 14 merges arrive and are polled; a 15th hasn't been polled yet.
    state.runs['deploy-dev'] = [
      ...down(54, 41).map((n) => devRun(n)),
      ...(state.runs['deploy-dev'] ?? []),
    ];
    await poller.fetch({ kind: 'runs', workflow: 'dev' });
    state.runs['deploy-dev'] = [devRun(55), ...(state.runs['deploy-dev'] ?? [])];
    expect(poller.snapshot().devRuns).toHaveLength(44);
    // Page 3 is now runs 25..11, all here already: the next page has the older ones.
    await poller.older();
    expect(pages().filter((p) => p.startsWith('deploy-dev'))).toEqual([
      'deploy-dev 2',
      'deploy-dev 3',
      'deploy-dev 4',
    ]);
    expect(poller.snapshot().devRuns.at(-1)?.id).toBe(1);
    expect(poller.hasOlder()).toBe(false);
  });

  it("keeps the shown change's steps moving while several old runs are unfinished", async () => {
    const { state, gh, poller } = longHistory();
    const going = new Set([40, 20, 19, 18]);
    state.runs['deploy-dev'] = down(40, 1).map((n) =>
      devRun(n, going.has(n) ? 'in_progress' : 'completed'),
    );
    await poller.load();
    await poller.older();
    const from = gh.paths.length;
    for (let i = 0; i < 12; i += 1) await poller.tick();
    const sent = gh.paths.slice(from);
    // Every other tick is the shown run's jobs; the old runs take turns in what is left.
    expect(sent.filter((p) => p.includes('/runs/40/jobs'))).toHaveLength(6);
    expect(sent.filter((p) => /\/actions\/runs\/(20|19|18)$/.test(p))).toHaveLength(2);
    expect(sent.filter((p) => p.includes('/workflows/'))).toHaveLength(4);
  });

  it('adds a linked change merged since the last check to the list, not apart from it', async () => {
    const { state, poller } = longHistory();
    await poller.load();
    state.runs['deploy-dev'] = [devRun(41), ...(state.runs['deploy-dev'] ?? [])];
    poller.selected = shaOf(41);
    const find = poller.needs().find((n) => n.kind === 'find');
    expect(find).toEqual({ kind: 'find', sha: shaOf(41) });
    const found = poller.fetch(find as NonNullable<typeof find>);
    // While it is on its way it says so, and isn't asked for a second time.
    expect(poller.lookup(shaOf(41))).toBe('finding');
    expect(poller.needs().some((n) => n.kind === 'find')).toBe(false);
    await found;
    expect(poller.lookup(shaOf(41))).toBeUndefined();
    expect(poller.snapshot().detached).toEqual([]);
    expect(poller.snapshot().devRuns[0]?.id).toBe(41);
  });

  it('says so when a linked commit has no run, and asks only once', async () => {
    const { poller, gh } = longHistory();
    const stray = 'c'.repeat(40);
    poller.selected = stray;
    await poller.load();
    expect(poller.lookup(stray)).toBe('none');
    for (let i = 0; i < 6; i += 1) await poller.tick();
    expect(gh.paths.filter((p) => p.includes('head_sha='))).toHaveLength(1);
    const html = render(poller.snapshot(), {
      repo: REPO,
      selected: stray,
      now: NOW,
      phase: 'ready',
      lookup: 'none',
    });
    expect(html).toContain('The pipeline has no run for commit <span class="sha">ccccccc</span>');
    expect(html).toContain(`href="https://github.com/${REPO}/commit/${stray}"`);
    expect(html).toContain('data-follow');
    expect(html).not.toContain('No runs yet');
    expect(
      render(poller.snapshot(), { repo: REPO, selected: stray, now: NOW, lookup: 'finding' }),
    ).toContain('Looking for change ccccccc on GitHub…');
    // Anything but a full SHA is never sent to GitHub.
    poller.selected = '../../x';
    expect(poller.needs().some((n) => n.kind === 'find')).toBe(false);
  });

  it('reads an unfinished run again on its own once it is off the newest page', async () => {
    const { state, poller } = longHistory();
    state.runs['deploy-dev'] = down(40, 1).map((n) =>
      devRun(n, n === 20 ? 'in_progress' : 'completed'),
    );
    await poller.load();
    expect(poller.needs().some((n) => n.kind === 'run')).toBe(false);
    await poller.older(); // brings run 20, still going: the newest page will never update it
    const again = { kind: 'run', workflow: 'dev', runId: 20 } as const;
    expect(poller.needs()).toContainEqual(again);
    await poller.fetch(again);
    // Still going: not asked again straight away, only every few ticks.
    expect(poller.needs()).not.toContainEqual(again);
    for (let i = 0; i < 6; i += 1) await poller.tick();
    expect(poller.needs()).toContainEqual(again);
    state.runs['deploy-dev'] = down(40, 1).map((n) => devRun(n));
    await poller.fetch(again);
    expect(poller.snapshot().devRuns.find((r) => r.id === 20)?.status).toBe('completed');
    // It ended: what's live is read again, as when a run in the newest page ends.
    expect(poller.needs()).toContainEqual({ kind: 'live', stage: 'prod' });
    for (let i = 0; i < 12; i += 1) await poller.tick();
    expect(poller.needs().some((n) => n.kind === 'run')).toBe(false);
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
    // A table: the columns are named once, and each row says its states in words.
    expect(html.match(/class="list-head"/g)).toHaveLength(1);
    expect(html).toContain('title="Dev: In progress"');
    expect(html).toContain('<span class="pip-word">In progress</span>');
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

  it('ends the list with a way to older changes, or says there are none', async () => {
    const { poller } = setup();
    await poller.load();
    const base = { repo: REPO, selected: undefined, prodSetUp: false, now: NOW };
    const more = render(poller.snapshot(), { ...base, older: 'more' });
    expect(more).toContain('<button type="button" class="older" data-older>Load older changes');
    const loading = render(poller.snapshot(), { ...base, older: 'loading' });
    expect(loading).toContain('disabled aria-busy="true">Loading older changes…');
    const limited = render(poller.snapshot(), { ...base, older: 'limited' });
    expect(limited).toContain("Older changes can load once GitHub's hourly limit resets.");
    expect(limited).not.toContain('data-older');
    expect(render(poller.snapshot(), { ...base, older: 'end' })).toContain(
      "That's every change so far.",
    );
    // A search that finds nothing says how far it looked, and still offers older changes.
    const none = render(poller.snapshot(), {
      ...base,
      older: 'more',
      filter: { query: 'nothing', state: 'all' },
    });
    expect(none).toContain('No change matches in the 2 loaded so far.');
    expect(none).not.toContain('class="list-head"');
    expect(none).toContain('data-older');
  });

  it('tags the stage a change is at: here now while it moves, stopped here once it failed', async () => {
    const { state, poller } = setup();
    await poller.load();
    const base = { repo: REPO, selected: undefined, prodSetUp: false, now: NOW };
    expect(render(poller.snapshot(), base)).toContain('<span class="here-tag">Here now</span>');

    state.runs['deploy-dev'] = [apiRun(2, B, 'completed', { conclusion: 'failure' }), apiRun(1, A)];
    state.jobs[2] = [{ ...buildJob('completed'), conclusion: 'failure' }];
    await poller.fetch({ kind: 'runs', workflow: 'dev' });
    await poller.fetch({ kind: 'jobs', runId: 2 });
    const failed = render(poller.snapshot(), base);
    expect(failed).toContain('<span class="here-tag">Stopped here</span>');
    expect(failed).not.toContain('Here now');

    // Dev done, its release not read yet: no tag, it may well be going on to the soak.
    state.runs['deploy-dev'] = [apiRun(2, B), apiRun(1, A)];
    state.jobs[2] = [buildJob('completed')];
    await poller.fetch({ kind: 'runs', workflow: 'dev' });
    await poller.fetch({ kind: 'jobs', runId: 2 });
    expect(render(poller.snapshot(), base)).not.toContain('here-tag');
    // Its release ended without going to prod (a newer build went instead): it ended here.
    state.runs['release-prod'] = [
      apiRun(9, B, 'completed', {
        conclusion: 'skipped',
        display_title: `Release prod: x (${B})`,
        created_at: '2026-12-05T09:11:00Z',
      }),
    ];
    await poller.fetch({ kind: 'runs', workflow: 'prod' });
    expect(render(poller.snapshot(), base)).toContain('<span class="here-tag">Ended here</span>');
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
