/**
 * Keeps a copy of the pipeline's runs fresh within GitHub's unauthenticated allowance: the first
 * load asks for everything once, then each tick sends one request, the most useful one: jobs of
 * the shown execution's runs while they are in progress or have changed, new commits, what's
 * live after a run ends, and otherwise the next of the three workflows' run lists in turn.
 * Completed runs' jobs never change, so they are fetched once and kept (with their ETags) in
 * localStorage across visits.
 */
import {
  type Approval,
  type Artifact,
  type Commit,
  focusCommit,
  type Job,
  type KnownRun,
  liveRelease,
  NAMES,
  type Release,
  type Run,
  runsFor,
} from '@jobdeputy/pipeline-model';
import type { GitHubClient } from './github.js';

export interface ApiRun {
  id: number;
  run_number: number;
  head_sha: string;
  display_title: string;
  status: string | null;
  conclusion: string | null;
  html_url: string;
  created_at: string;
  updated_at: string;
  /** The run's commit, which GitHub sends with every run: a new merge shows from the run list. */
  head_commit?: { message: string; timestamp: string; author?: { name?: string } | null } | null;
  actor?: { login: string; avatar_url?: string } | null;
}

export interface ApiCommit {
  sha: string;
  html_url: string;
  commit: { message: string; author: { name: string; date: string } | null };
  author: { login: string; avatar_url: string } | null;
}

export interface SiteCommit extends Commit {
  author?: string;
  avatar?: string;
  date?: string;
}

export type Workflow = 'dev' | 'prod' | 'rollback';

export const WORKFLOWS: Record<Workflow, { file: string; name: string; perPage: number }> = {
  dev: { file: 'deploy-dev.yml', name: 'Deploy dev', perPage: 15 },
  prod: { file: 'release-prod.yml', name: 'Release prod', perPage: 15 },
  rollback: { file: 'rollback.yml', name: 'Rollback', perPage: 5 },
};

export type Need =
  | { kind: 'runs'; workflow: Workflow }
  | { kind: 'jobs'; runId: number }
  | { kind: 'approvals'; runId: number }
  | { kind: 'commits' }
  | { kind: 'live'; stage: 'dev' | 'prod' };

export interface Snapshot {
  commits: SiteCommit[];
  devRuns: Run[];
  prodRuns: Run[];
  rollbacks: Run[];
  live: { dev?: Release; prod?: Release };
}

const ROTATION: Workflow[] = ['dev', 'prod', 'dev', 'prod', 'rollback'];

export class Poller {
  private runs: Record<Workflow, ApiRun[] | undefined> = {
    dev: undefined,
    prod: undefined,
    rollback: undefined,
  };
  private commits: ApiCommit[] | undefined;
  private artifacts: Record<'dev' | 'prod', Artifact[] | undefined> = {
    dev: undefined,
    prod: undefined,
  };
  /** Jobs per run, with the run's updated_at they were read at. */
  private jobs = new Map<number, { updatedAt: string; jobs: Job[] }>();
  /** Who reviewed a Release prod run's deployment: read once, after the review (it never changes). */
  private approvals = new Map<number, Approval[]>();
  /** Runs that were in progress when what's live was last read: when one ends, read it again. */
  private liveWatch = new Set<number>();
  private liveStale = false;
  /** What has been asked of GitHub on this visit (the rest is the last visit's copy). */
  private fetched = new Set<string>();
  private turn = 0;
  private rotation = 0;
  /** The commit the page shows; undefined follows the newest commit with a run. */
  selected: string | undefined;

  constructor(
    private readonly client: GitHubClient,
    private readonly repo: string,
  ) {
    // Draw from the last visit's copy straight away; the first tick brings it up to date.
    for (const w of Object.keys(WORKFLOWS) as Workflow[]) {
      const hit = client.peek<{ workflow_runs: ApiRun[] }>(this.runsPath(w));
      if (hit) this.runs[w] = hit.workflow_runs;
    }
    this.commits = client.peek<ApiCommit[]>(this.commitsPath());
    for (const stage of ['dev', 'prod'] as const) {
      const hit = client.peek<{ artifacts: Artifact[] }>(this.livePath(stage));
      if (hit) this.artifacts[stage] = hit.artifacts;
    }
  }

  private runsPath(w: Workflow): string {
    const { file, perPage } = WORKFLOWS[w];
    return `/repos/${this.repo}/actions/workflows/${file}/runs?branch=main&exclude_pull_requests=true&per_page=${perPage}`;
  }

  private commitsPath(): string {
    return `/repos/${this.repo}/commits?sha=main&per_page=20`;
  }

  private jobsPath(runId: number): string {
    return `/repos/${this.repo}/actions/runs/${runId}/jobs?per_page=30`;
  }

  private approvalsPath(runId: number): string {
    return `/repos/${this.repo}/actions/runs/${runId}/approvals`;
  }

  private livePath(stage: 'dev' | 'prod'): string {
    return `/repos/${this.repo}/actions/artifacts?name=released-${stage}&per_page=30`;
  }

  private toRun(r: ApiRun): Run {
    const jobs =
      this.jobs.get(r.id)?.jobs ??
      this.client.peek<{ jobs: Job[] }>(this.jobsPath(r.id))?.jobs ??
      [];
    const run: Run = {
      id: r.id,
      run_number: r.run_number,
      head_sha: r.head_sha,
      display_title: r.display_title,
      status: r.status,
      conclusion: r.conclusion,
      html_url: r.html_url,
      created_at: r.created_at,
      updated_at: r.updated_at,
      jobs,
    };
    const approvals =
      this.approvals.get(r.id) ?? this.client.peek<Approval[]>(this.approvalsPath(r.id));
    if (approvals) run.approvals = approvals;
    return run;
  }

  /** A Release prod run whose prod job was reviewed (it ran, or ended unskipped), not yet read. */
  private reviewUnread(run: Run): boolean {
    if (run.approvals || this.approvals.has(run.id)) return false;
    const job = run.jobs.find((j) => j.name === NAMES.prodJob);
    if (!job || job.status === 'waiting' || job.status === 'queued') return false;
    const ran = (job.steps ?? []).some((s) => s.status !== 'queued' && s.status !== 'pending');
    return ran || (job.status === 'completed' && job.conclusion !== 'skipped');
  }

  snapshot(): Snapshot {
    const devRuns = (this.runs.dev ?? []).map((r) => this.toRun(r));
    const prodRuns = (this.runs.prod ?? []).map((r) => this.toRun(r));
    const rollbacks = (this.runs.rollback ?? []).map((r) => this.toRun(r));
    const known = new Map<number, KnownRun>();
    for (const run of devRuns) known.set(run.id, { run, workflow: WORKFLOWS.dev.name });
    for (const run of prodRuns) known.set(run.id, { run, workflow: WORKFLOWS.prod.name });
    for (const run of rollbacks) known.set(run.id, { run, workflow: WORKFLOWS.rollback.name });
    const live: Snapshot['live'] = {};
    for (const stage of ['dev', 'prod'] as const) {
      const list = this.artifacts[stage];
      const release = list ? liveRelease(list, known, devRuns) : undefined;
      if (release) live[stage] = release;
    }
    const commits = (this.commits ?? []).map((c): SiteCommit => {
      const out: SiteCommit = { sha: c.sha, message: c.commit.message, html_url: c.html_url };
      const author = c.author?.login ?? c.commit.author?.name;
      if (author) out.author = author;
      if (c.author?.avatar_url) out.avatar = c.author.avatar_url;
      if (c.commit.author?.date) out.date = c.commit.author.date;
      return out;
    });
    // A merge newer than our commit list still shows at once, from its run's own commit; the
    // commit list (authors' avatars) catches up on a later tick.
    const have = new Set(commits.map((c) => c.sha));
    for (const run of [...(this.runs.dev ?? []), ...(this.runs.prod ?? [])]) {
      if (have.has(run.head_sha) || !run.head_commit) continue;
      have.add(run.head_sha);
      const out: SiteCommit = {
        sha: run.head_sha,
        message: run.head_commit.message,
        html_url: `https://github.com/${this.repo}/commit/${run.head_sha}`,
        date: run.head_commit.timestamp,
      };
      const author = run.actor?.login ?? run.head_commit.author?.name;
      if (author) out.author = author;
      if (run.actor?.avatar_url) out.avatar = run.actor.avatar_url;
      commits.push(out);
    }
    commits.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
    return { commits, devRuns, prodRuns, rollbacks, live };
  }

  /** The runs of the commit on show: the selected one, else the newest with a run. */
  shownRuns(snap: Snapshot = this.snapshot()): Run[] {
    const sha = this.selected ?? focusCommit(snap)?.commit.sha;
    if (!sha) return [];
    const { dev, prod } = runsFor(sha, snap);
    return [dev, prod].filter((r): r is Run => !!r);
  }

  /** Whether a run's jobs have been read (on this visit, or kept from the last one). */
  jobsRead(runId: number): boolean {
    return this.jobs.has(runId) || !!this.client.peek(this.jobsPath(runId));
  }

  /** The shown commit has a run that started, whose steps haven't been read yet. */
  stepsPending(): boolean {
    return this.shownRuns().some(
      (r) =>
        !['queued', 'pending', 'waiting', 'requested'].includes(r.status ?? '') &&
        !this.jobsRead(r.id),
    );
  }

  /** Every list the page needs has been read once on this visit. */
  ready(): boolean {
    return this.needs().every((n) => n.kind === 'jobs' || n.kind === 'approvals');
  }

  /** Everything worth asking for now, most useful first. */
  needs(): Need[] {
    const out: Need[] = [];
    for (const w of Object.keys(WORKFLOWS) as Workflow[]) {
      if (!this.fetched.has(`runs:${w}`)) out.push({ kind: 'runs', workflow: w });
    }
    if (!this.fetched.has('commits')) out.push({ kind: 'commits' });
    for (const stage of ['dev', 'prod'] as const) {
      if (!this.fetched.has(`live:${stage}`) || this.liveStale) out.push({ kind: 'live', stage });
    }
    const snap = this.snapshot();
    for (const run of this.shownRuns(snap)) {
      const had = this.jobs.get(run.id);
      // Jobs from the last visit are good while the run is over and they all were too.
      const stale = had
        ? had.updatedAt !== run.updated_at
        : run.jobs.length === 0 || run.jobs.some((j) => j.status !== 'completed');
      if (run.status !== 'completed' || stale) out.push({ kind: 'jobs', runId: run.id });
      if (snap.prodRuns.some((r) => r.id === run.id) && this.reviewUnread(run)) {
        out.push({ kind: 'approvals', runId: run.id });
      }
    }
    // The commit list as GitHub sent it (the snapshot adds runs' own commits to it).
    const shas = new Set((this.commits ?? []).map((c) => c.sha));
    // A new merge: the newest dev run's commit isn't in our list yet.
    const newest = snap.devRuns[0];
    if (this.fetched.has('commits') && newest && !shas.has(newest.head_sha)) {
      out.push({ kind: 'commits' });
    }
    return out;
  }

  /** The request for this tick: alternate between what's needed and the next run list. */
  next(): Need {
    const needs = this.needs();
    const missing = needs.find((n) => n.kind === 'runs' || n.kind === 'commits');
    if (missing) return missing;
    this.turn += 1;
    if (needs.length > 0 && this.turn % 2 === 1) return needs[0] as Need;
    const workflow = ROTATION[this.rotation % ROTATION.length] as Workflow;
    this.rotation += 1;
    return { kind: 'runs', workflow };
  }

  /** Send one request; true when anything the page shows changed. */
  async fetch(need: Need): Promise<boolean> {
    switch (need.kind) {
      case 'runs': {
        const { data, changed } = await this.client.get<{ workflow_runs: ApiRun[] }>(
          this.runsPath(need.workflow),
        );
        const first = !this.fetched.has(`runs:${need.workflow}`);
        this.fetched.add(`runs:${need.workflow}`);
        this.runs[need.workflow] = data.workflow_runs;
        // A run that was going and has ended may have changed what's live.
        for (const r of data.workflow_runs) {
          if (r.status !== 'completed') this.liveWatch.add(r.id);
          else if (this.liveWatch.delete(r.id)) this.liveStale = true;
        }
        return changed || first;
      }
      case 'jobs': {
        const run = [...(this.runs.dev ?? []), ...(this.runs.prod ?? [])].find(
          (r) => r.id === need.runId,
        );
        const { data, changed } = await this.client.get<{ jobs: Job[] }>(this.jobsPath(need.runId));
        this.jobs.set(need.runId, { updatedAt: run?.updated_at ?? '', jobs: data.jobs });
        return changed;
      }
      case 'approvals': {
        const { data } = await this.client.get<Approval[]>(this.approvalsPath(need.runId));
        this.approvals.set(need.runId, data);
        return true;
      }
      case 'commits': {
        const { data, changed } = await this.client.get<ApiCommit[]>(this.commitsPath());
        this.fetched.add('commits');
        this.commits = data;
        return changed;
      }
      case 'live': {
        const { data, changed } = await this.client.get<{ artifacts: Artifact[] }>(
          this.livePath(need.stage),
        );
        this.fetched.add(`live:${need.stage}`);
        this.artifacts[need.stage] = data.artifacts;
        if (need.stage === 'prod') this.liveStale = false;
        return changed;
      }
    }
  }

  /** The first load: everything missing at once, then the shown runs' jobs. */
  async load(): Promise<void> {
    await Promise.all(
      this.needs()
        .filter((n) => n.kind !== 'jobs')
        .map((n) => this.fetch(n)),
    );
    await Promise.all(
      this.needs()
        .filter((n) => n.kind === 'jobs')
        .map((n) => this.fetch(n)),
    );
  }

  /** One tick: one request. */
  async tick(): Promise<boolean> {
    return this.fetch(this.next());
  }
}
