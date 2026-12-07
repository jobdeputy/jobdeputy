/**
 * Keeps a copy of the pipeline's runs fresh within GitHub's unauthenticated allowance: the first
 * load asks for everything once, then each tick sends one request, the most useful one: jobs of
 * the shown execution's runs while they are in progress or have changed, new commits, what's
 * live after a run ends, and otherwise the next of the three workflows' run lists in turn.
 * Completed runs' jobs never change, so they are fetched once and kept (with their ETags) in
 * localStorage across visits.
 *
 * Only the newest page of runs is polled. Older changes are read when asked for: `older()` reads
 * the next page back (the picker's "Load older changes"), and a link to a change from before the
 * pages read so far is found by its commit, and its release by when it started (`find`). Runs
 * stay once read, so the list never loses a row while someone looks at it.
 */
import {
  type Approval,
  type Artifact,
  type Commit,
  focusCommit,
  gateJob,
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
/** The workflows whose runs page back in time (rollbacks are few: their newest page is enough). */
export type Paged = 'dev' | 'prod';
const PAGED: Paged[] = ['dev', 'prod'];

interface RunList {
  total_count?: number;
  workflow_runs: ApiRun[];
}

export const WORKFLOWS: Record<Workflow, { file: string; name: string; perPage: number }> = {
  dev: { file: 'deploy-dev.yml', name: 'Deploy dev', perPage: 15 },
  prod: { file: 'release-prod.yml', name: 'Release prod', perPage: 15 },
  rollback: { file: 'rollback.yml', name: 'Rollback', perPage: 5 },
};

export type Need =
  | { kind: 'runs'; workflow: Workflow }
  /** The dev run of a commit that isn't among the runs read so far (a link to an older change). */
  | { kind: 'find'; sha: string }
  /** One run again: it hadn't ended when last read, and is no longer in the newest page. */
  | { kind: 'run'; workflow: Paged; runId: number }
  | { kind: 'jobs'; runId: number }
  | { kind: 'approvals'; runId: number }
  | { kind: 'commits' }
  | { kind: 'live'; stage: 'dev' | 'prod' }
  /** #405: the open release-hold issues (the switch that blocks prod releases). */
  | { kind: 'hold' };

/** #405: the label that blocks prod releases while an issue carrying it is open. */
export const HOLD_LABEL = 'release-hold';

/** An open issue that blocks prod releases (only collaborators can label one). */
export interface HoldIssue {
  number: number;
  title: string;
  html_url: string;
}

interface ApiIssue extends HoldIssue {
  pull_request?: unknown;
}

export interface Snapshot {
  commits: SiteCommit[];
  devRuns: Run[];
  prodRuns: Run[];
  rollbacks: Run[];
  live: { dev?: Release; prod?: Release };
  /** #405: the open issues blocking prod releases; undefined until read. */
  hold?: HoldIssue[];
  /**
   * Commits whose run was read on its own, from further back than the pages read so far: the
   * changes between the list's last row and these aren't loaded.
   */
  detached?: string[];
}

/** The open issues (not pull requests) of a release-hold list, as the page needs them. */
function openHolds(list: ApiIssue[]): HoldIssue[] {
  return list
    .filter((i) => !i.pull_request)
    .map(({ number, title, html_url }) => ({ number, title, html_url }));
}

/** Two lists of runs as one, newest first; a run in both is taken from `next`. */
function merged(had: ApiRun[], next: ApiRun[]): ApiRun[] {
  const byId = new Map(had.map((r) => [r.id, r]));
  for (const r of next) byId.set(r.id, r);
  return [...byId.values()].sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id);
}

// #405: the release-hold issues take a turn too, so blocking or unblocking shows within a minute.
const ROTATION: (Workflow | 'hold')[] = ['dev', 'prod', 'dev', 'prod', 'rollback', 'hold'];

export class Poller {
  private runs: Record<Workflow, ApiRun[] | undefined> = {
    dev: undefined,
    prod: undefined,
    rollback: undefined,
  };
  private commits: ApiCommit[] | undefined;
  private holdIssues: HoldIssue[] | undefined;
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
  /** The newest page's run ids as last read: a run outside it changes only if read on its own. */
  private fresh: Record<Paged, Set<number>> = { dev: new Set(), prod: new Set() };
  /** The turn a run outside the newest page was last read again on. */
  private rechecked = new Map<number, number>();
  /** No runs older than the ones read: GitHub's last page has been reached. */
  private ended: Record<Paged, boolean> = { dev: false, prod: false };
  /**
   * Runs read on their own for a linked older change (`find`: its dev run, and the releases
   * started in the hours after it) that the pages read so far haven't reached yet.
   */
  private pinned = new Set<number>();
  /** Commits looked up that have no dev run. */
  private runless = new Set<string>();
  /** The commits being looked up right now. */
  private seeking = new Set<string>();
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
    const held = client.peek<ApiIssue[]>(this.holdPath());
    if (held) this.holdIssues = openHolds(held);
    for (const stage of ['dev', 'prod'] as const) {
      const hit = client.peek<{ artifacts: Artifact[] }>(this.livePath(stage));
      if (hit) this.artifacts[stage] = hit.artifacts;
    }
  }

  private runsPath(w: Workflow): string {
    const { file, perPage } = WORKFLOWS[w];
    return `/repos/${this.repo}/actions/workflows/${file}/runs?branch=main&exclude_pull_requests=true&per_page=${perPage}`;
  }

  /** The runs the pages read so far cover (not the ones `find` read on their own). */
  private paged(w: Paged): ApiRun[] {
    return (this.runs[w] ?? []).filter((r) => !this.pinned.has(r.id));
  }

  /** When the oldest run the pages cover was created ('' before any is read). */
  private reach(w: Paged): string {
    return this.paged(w).at(-1)?.created_at ?? '';
  }

  /** Read a workflow's next page back in time, and add it to the runs. */
  private async page(w: Paged): Promise<void> {
    const { perPage } = WORKFLOWS[w];
    const before = this.paged(w).length;
    // Counted from what is here, so runs started since the last page overlap rather than leave
    // a gap. A full page of runs already here (merges not polled yet moved the pages along) is
    // not the end: read on. Only a short page, or GitHub's count, says there are no more.
    let page = Math.floor(before / perPage) + 1;
    for (let tries = 0; tries < 3; tries += 1, page += 1) {
      const { data } = await this.client.get<RunList>(`${this.runsPath(w)}&page=${page}`, {
        keep: false,
      });
      for (const r of data.workflow_runs) this.pinned.delete(r.id);
      this.runs[w] = merged(this.runs[w] ?? [], data.workflow_runs);
      const now = this.paged(w).length;
      this.ended[w] =
        data.workflow_runs.length < perPage ||
        (data.total_count !== undefined && now >= data.total_count);
      if (this.ended[w] || now > before) return;
    }
  }

  /** The releases read don't go back as far as the dev runs: some changes' Prod isn't known. */
  private releasesBehind(): boolean {
    return !this.ended.prod && this.reach('prod') > this.reach('dev');
  }

  /** The newest changes have been read (so the list has an end to say something about). */
  listed(): boolean {
    return this.fetched.has('runs:dev');
  }

  /** Whether GitHub has changes older than the ones listed (or their releases still to read). */
  hasOlder(): boolean {
    return this.listed() && (!this.ended.dev || this.releasesBehind());
  }

  /**
   * The next page of older changes: their dev runs (which carry their commits), and releases
   * back to the same time, so an older change's Prod isn't shown as not started. If reading the
   * releases fails, `hasOlder` stays true and the next call reads them.
   */
  async older(): Promise<void> {
    if (!this.hasOlder()) return;
    if (!this.ended.dev) await this.page('dev');
    for (let i = 0; i < 3 && this.releasesBehind(); i += 1) await this.page('prod');
  }

  /** Where a commit's lookup is: under way, or done with no run found. */
  lookup(sha: string | undefined): 'finding' | 'none' | undefined {
    if (!sha) return undefined;
    return this.seeking.has(sha) ? 'finding' : this.runless.has(sha) ? 'none' : undefined;
  }

  /** The shown commit has no dev run among those read, and hasn't been looked up yet. */
  private unread(): string | undefined {
    const sha = this.selected;
    if (!sha || !/^[0-9a-f]{40}$/.test(sha)) return undefined;
    if (!this.fetched.has('runs:dev') || this.runless.has(sha) || this.seeking.has(sha)) {
      return undefined;
    }
    return (this.runs.dev ?? []).some((r) => r.head_sha === sha) ? undefined : sha;
  }

  /** A run outside the newest page that hadn't ended when last read; each at most every 6th turn. */
  private unsettled(): { workflow: Paged; runId: number } | undefined {
    for (const workflow of PAGED) {
      if (!this.fetched.has(`runs:${workflow}`)) continue;
      for (const r of this.runs[workflow] ?? []) {
        if (r.status === 'completed' || this.fresh[workflow].has(r.id)) continue;
        const last = this.rechecked.get(r.id);
        if (last === undefined || this.turn - last >= 6) return { workflow, runId: r.id };
      }
    }
    return undefined;
  }

  private holdPath(): string {
    return `/repos/${this.repo}/issues?labels=${HOLD_LABEL}&state=open&per_page=100`;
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
    const job = gateJob(run); // #405: the hold job when the release was held
    if (!job || job.status === 'waiting' || job.status === 'queued') return false;
    // A hold replaced by a newer one (cancelled before any step) was never reviewed.
    if (job.name === NAMES.holdJob && job.conclusion === 'cancelled') return false;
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
    const detached = (this.runs.dev ?? [])
      .filter((r) => this.pinned.has(r.id))
      .map((r) => r.head_sha);
    return {
      commits,
      devRuns,
      prodRuns,
      rollbacks,
      live,
      detached,
      ...(this.holdIssues ? { hold: this.holdIssues } : {}),
    };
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
    return this.needs().every(
      (n) => n.kind !== 'runs' && n.kind !== 'commits' && n.kind !== 'live' && n.kind !== 'hold',
    );
  }

  /** Everything worth asking for now, most useful first. */
  needs(): Need[] {
    const out: Need[] = [];
    for (const w of Object.keys(WORKFLOWS) as Workflow[]) {
      if (!this.fetched.has(`runs:${w}`)) out.push({ kind: 'runs', workflow: w });
    }
    if (!this.fetched.has('commits')) out.push({ kind: 'commits' });
    if (!this.fetched.has('hold')) out.push({ kind: 'hold' });
    for (const stage of ['dev', 'prod'] as const) {
      if (!this.fetched.has(`live:${stage}`) || this.liveStale) out.push({ kind: 'live', stage });
    }
    const unread = this.unread();
    if (unread) out.push({ kind: 'find', sha: unread });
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
    const unsettled = this.unsettled();
    if (unsettled) out.push({ kind: 'run', ...unsettled });
    return out;
  }

  /**
   * The request for this tick: alternate between what's needed and the next run list. A run to
   * read again on its own never takes the shown change's turn (its steps would stop moving
   * when several old runs are unfinished): it goes when nothing else is needed, and otherwise
   * takes every third of the run lists' turns.
   */
  next(): Need {
    const needs = this.needs();
    const missing = needs.find(
      (n) => n.kind === 'runs' || n.kind === 'commits' || n.kind === 'hold',
    );
    if (missing) return missing;
    this.turn += 1;
    const again = needs.find((n) => n.kind === 'run');
    const first = needs.find((n) => n.kind !== 'run') ?? again;
    if (first && this.turn % 2 === 1) return first;
    if (again && this.turn % 6 === 0) return again;
    const workflow = ROTATION[this.rotation % ROTATION.length] as Workflow | 'hold';
    this.rotation += 1;
    return workflow === 'hold' ? { kind: 'hold' } : { kind: 'runs', workflow };
  }

  /** Send one request; true when anything the page shows changed. */
  async fetch(need: Need): Promise<boolean> {
    switch (need.kind) {
      case 'runs': {
        const w = need.workflow;
        const { data, changed } = await this.client.get<RunList>(this.runsPath(w));
        const first = !this.fetched.has(`runs:${w}`);
        this.fetched.add(`runs:${w}`);
        const had = this.runs[w] ?? [];
        const ids = new Set(data.workflow_runs.map((r) => r.id));
        for (const id of ids) this.pinned.delete(id);
        if (w === 'rollback') this.runs[w] = data.workflow_runs;
        else if (!first && had.some((r) => ids.has(r.id))) {
          // The usual tick: the newest page again. Runs read earlier stay, so a row never
          // drops off the list (or leaves a gap before older pages) as new merges arrive.
          this.runs[w] = merged(had, data.workflow_runs);
          this.fresh[w] = ids;
        } else {
          // The visit's first answer, or one with nothing we know (the tab slept for days):
          // start again from this page, keeping only a run a link asked for.
          this.runs[w] = merged(
            had.filter((r) => this.pinned.has(r.id)),
            data.workflow_runs,
          );
          this.fresh[w] = ids;
          this.ended[w] =
            data.workflow_runs.length < WORKFLOWS[w].perPage ||
            (data.total_count !== undefined && data.workflow_runs.length >= data.total_count);
        }
        // A run that was going and has ended may have changed what's live.
        for (const r of data.workflow_runs) {
          if (r.status !== 'completed') this.liveWatch.add(r.id);
          else if (this.liveWatch.delete(r.id)) this.liveStale = true;
        }
        return changed || first;
      }
      case 'find': {
        this.seeking.add(need.sha);
        try {
          const filter = 'branch=main&exclude_pull_requests=true';
          const { data } = await this.client.get<RunList>(
            `/repos/${this.repo}/actions/workflows/${WORKFLOWS.dev.file}/runs?${filter}&head_sha=${need.sha}&per_page=1`,
            { keep: false },
          );
          const run = data.workflow_runs[0];
          if (!run) {
            this.runless.add(need.sha);
            return true;
          }
          // Its release starts when its dev run ends (the soak and the approval wait inside the
          // release), so the few releases started from then until six hours on hold it, however
          // far back the change is. Asked for only when the pages read so far don't reach it.
          let releases: ApiRun[] = [];
          if (run.created_at < this.reach('prod') && !this.ended.prod) {
            const until = new Date(Date.parse(run.updated_at) + 6 * 3_600_000);
            const window = `${run.created_at}..${until.toISOString().replace(/\.\d+Z$/, 'Z')}`;
            const found = await this.client.get<RunList>(
              `/repos/${this.repo}/actions/workflows/${WORKFLOWS.prod.file}/runs?${filter}&created=${window}&per_page=30`,
              { keep: false },
            );
            releases = found.data.workflow_runs;
          }
          // Both answers are in: only now does the change join the runs, so a lookup that
          // failed halfway is asked again rather than leaving its Prod as "not started".
          // From before the pages read, it stays apart from the list until they reach it. (A
          // run newer than those, a merge since the last check, simply joins the list.)
          if (run.created_at < this.reach('dev')) this.pinned.add(run.id);
          this.runs.dev = merged(this.runs.dev ?? [], [run]);
          const reach = this.reach('prod');
          const have = new Set((this.runs.prod ?? []).map((r) => r.id));
          for (const r of releases) {
            if (!have.has(r.id) && r.created_at < reach) this.pinned.add(r.id);
          }
          this.runs.prod = merged(this.runs.prod ?? [], releases);
          return true;
        } finally {
          this.seeking.delete(need.sha);
        }
      }
      case 'run': {
        this.rechecked.set(need.runId, this.turn);
        const { data, changed } = await this.client.get<ApiRun>(
          `/repos/${this.repo}/actions/runs/${need.runId}`,
          { keep: false },
        );
        const had = (this.runs[need.workflow] ?? []).find((r) => r.id === need.runId);
        // It ended since it was last read: what's live may have changed.
        if (had?.status !== 'completed' && data.status === 'completed') this.liveStale = true;
        this.runs[need.workflow] = merged(this.runs[need.workflow] ?? [], [data]);
        return changed;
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
      case 'hold': {
        const { data, changed } = await this.client.get<ApiIssue[]>(this.holdPath());
        const first = !this.fetched.has('hold');
        this.fetched.add('hold');
        this.holdIssues = openHolds(data);
        return changed || first;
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

  /**
   * The first load: every list at once, then the shown commit's run if a link names one from
   * before those lists, then the shown runs' jobs.
   */
  async load(): Promise<void> {
    await Promise.all(
      this.needs()
        .filter(
          (n) =>
            n.kind === 'runs' || n.kind === 'commits' || n.kind === 'live' || n.kind === 'hold',
        )
        .map((n) => this.fetch(n)),
    );
    const find = this.needs().find((n) => n.kind === 'find');
    if (find) await this.fetch(find);
    await Promise.all(
      this.needs()
        .filter((n) => n.kind === 'jobs')
        .map((n) => this.fetch(n)),
    );
  }

  /** One tick: one request (two, once, to find a linked older change and its release). */
  async tick(): Promise<boolean> {
    return this.fetch(this.next());
  }
}
