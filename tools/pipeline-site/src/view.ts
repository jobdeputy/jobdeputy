/**
 * The page, drawn from a snapshot: what's live, the change picker (search, state filters, a list
 * that loads older changes at its end), and the shown commit's execution as stage cards
 * (Source → Build → Test: Dev and Soak → Approval → Prod) with each action's state, time and
 * link. Pure: data in, HTML out. Times that tick (elapsed, countdowns, progress) carry data-
 * attributes that main.ts updates every second; data-key names the elements patch.ts keeps in
 * place from one drawing to the next.
 */
import {
  type Action,
  active,
  type Execution,
  execution,
  focusCommit,
  type Look,
  newestBy,
  type Release,
  releasedSha,
  runLook,
  runsFor,
  type Stage,
  splitTitle,
} from '@jobdeputy/pipeline-model';
import { HOLD_LABEL, type HoldIssue, type SiteCommit, type Snapshot } from './poller.js';

export interface ViewOptions {
  repo: string;
  /** The shown commit; undefined follows the newest commit with a run. */
  selected: string | undefined;
  prodSetUp?: boolean;
  soakMinutes?: number;
  now: number;
  /**
   * Where the first load is: until GitHub has answered, missing data is "Loading…", never an
   * empty state that reads like a real answer ("No runs yet", "no good build yet"). Default ready.
   */
  phase?: 'loading' | 'ready' | 'failed';
  /** The shown commit's runs have started, but their jobs (the steps) haven't been read yet. */
  stepsPending?: boolean;
  /** The change picker's filter: words to find, and which states to list. */
  filter?: { query: string; state: ChangeFilter };
  /**
   * The end of the list: GitHub has older changes ('more'), they are on their way ('loading'),
   * the hour's allowance is too low to ask ('limited'), or there are none ('end').
   */
  older?: 'more' | 'loading' | 'limited' | 'end';
  /** The shown commit isn't among the runs read: it is being looked up, or has no run. */
  lookup?: 'finding' | 'none';
}

export type ChangeFilter = 'all' | 'running' | 'approval' | 'failed';
const FILTERS: [ChangeFilter, string][] = [
  ['all', 'All'],
  ['running', 'In progress'],
  ['approval', 'Needs approval'],
  ['failed', 'Failed'],
];

/** Whether a change's Dev and Prod looks fall under a filter. */
function inFilter(state: ChangeFilter, dev: Look, prod: Look): boolean {
  const any = (...ls: Look[]) => ls.includes(dev) || ls.includes(prod);
  if (state === 'running') return any('running', 'queued');
  if (state === 'approval') return prod === 'waiting';
  if (state === 'failed') return any('fail', 'rolled');
  return true;
}

type Phase = NonNullable<ViewOptions['phase']>;

/** A placeholder while data is on its way, or after the first load failed. */
function pending(phase: Phase, what: string): string {
  return phase === 'failed'
    ? `<span class="muted">couldn't load ${esc(what)} yet</span>`
    : `<span class="skeleton-text" aria-busy="true">Loading…</span>`;
}

function skeletonPipeline(phase: Phase, finding?: string): string {
  const card = (name: string) =>
    `<li class="stage skeleton" aria-hidden="true"><div class="stage-head"><h3>${name}</h3></div><span class="bone"></span><span class="bone short"></span></li>`;
  const label = finding
    ? `Looking for change ${esc(finding.slice(0, 7))} on GitHub…`
    : phase === 'failed'
      ? "Couldn't reach GitHub yet; trying again shortly."
      : 'Loading the pipeline from GitHub…';
  return `<p class="empty-state" id="exec-title" aria-busy="${phase === 'loading' || !!finding}">${label}</p>
    <ol class="pipeline skeleton-pipeline">${['Source', 'Build', 'Test', 'Approval', 'Prod'].map(card).join('<li class="arrow" aria-hidden="true"><span></span></li>')}</ol>`;
}

export function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Only links to GitHub, so a value from the API can't become a javascript: or other link. */
export function safeUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' &&
      (u.hostname === 'github.com' || u.hostname.endsWith('.githubusercontent.com'))
      ? u.toString()
      : undefined;
  } catch {
    return undefined;
  }
}

export const WORDS: Record<Look, string> = {
  ok: 'Succeeded',
  running: 'In progress',
  queued: 'Queued',
  waiting: 'Waiting for approval',
  fail: 'Failed',
  cancelled: 'Cancelled',
  skip: 'Skipped',
  none: 'Not started',
  rolled: 'Rolled back',
};

const ICONS: Record<Look, string> = {
  ok: '<path d="M5 10.5l3.2 3.2L15 7" />',
  running: '<circle cx="10" cy="10" r="6" class="spin" />',
  queued: '<circle cx="10" cy="10" r="6.5" stroke-dasharray="2 2.6" />',
  waiting: '<circle cx="10" cy="10" r="6.5" /><path d="M10 6.5V10l2.5 1.6" />',
  fail: '<path d="M6.5 6.5l7 7M13.5 6.5l-7 7" />',
  cancelled: '<rect x="6.5" y="6.5" width="7" height="7" rx="1" />',
  skip: '<path d="M6 6l5 4-5 4zM13.5 6v8" />',
  none: '<circle cx="10" cy="10" r="2.2" />',
  rolled: '<path d="M7.5 6L4.5 9l3 3" /><path d="M4.8 9H12a3.5 3.5 0 010 7H9" />',
};

export function icon(look: Look): string {
  return `<svg class="icon i-${look}" viewBox="0 0 20 20" aria-hidden="true" focusable="false">${ICONS[look]}</svg>`;
}

/** "45s", "6m 02s", "1h 12m". */
export function clock(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) ms = 0;
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

export function ago(iso: string | undefined, now: number): string {
  if (!iso) return '';
  const s = Math.max(0, Math.floor((now - Date.parse(iso)) / 1000));
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.floor(h / 24)} days ago`;
}

function link(url: string | undefined, label: string, body: string, cls = ''): string {
  const safe = safeUrl(url);
  return safe
    ? `<a class="${cls}" href="${esc(safe)}" target="_blank" rel="noopener" aria-label="${esc(label)}">${body}</a>`
    : '';
}

/** The time an item shows: a countdown when it has an end and is running, else its elapsed time. */
function timeOf(
  item: { look: Look; startedAt?: string; completedAt?: string; endsAt?: string },
  now: number,
): string {
  if (!item.startedAt || item.look === 'none' || item.look === 'skip') return '';
  const from = Date.parse(item.startedAt);
  if (item.look === 'running' && item.endsAt) {
    const until = Date.parse(item.endsAt);
    return `<span class="time countdown" data-until="${until}">${clock(until - now)} left</span>`;
  }
  if (item.look === 'running' || item.look === 'waiting' || item.look === 'queued') {
    return `<span class="time" data-since="${from}">${clock(now - from)}</span>`;
  }
  const end = item.completedAt ? Date.parse(item.completedAt) : now;
  return `<span class="time">${clock(end - from)}</span>`;
}

function progress(a: Action, now: number): string {
  if (a.look !== 'running') return '';
  if (a.startedAt && a.endsAt) {
    const from = Date.parse(a.startedAt);
    const until = Date.parse(a.endsAt);
    const pct = Math.min(100, Math.max(0, ((now - from) / (until - from)) * 100));
    return `<div class="bar" role="progressbar" aria-label="${esc(a.name)} progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct)}"><span data-from="${from}" data-to="${until}" style="width:${pct.toFixed(1)}%"></span></div>`;
  }
  return '<div class="bar indeterminate" aria-hidden="true"><span></span></div>';
}

/** The reviewer: their GitHub picture and "approved by @login", linking their profile. */
function byLine(a: Action): string {
  if (!a.by || !a.note) return '';
  const picture = safeUrl(a.by.avatar);
  const img = picture
    ? `<img class="avatar" src="${esc(`${picture}${picture.includes('?') ? '&' : '?'}s=40`)}" alt="" width="20" height="20">`
    : '';
  const handle = `@${a.by.login}`;
  const profile = safeUrl(a.by.url);
  const who = profile
    ? `<a href="${esc(profile)}" target="_blank" rel="noopener">${esc(handle)}</a>`
    : esc(handle);
  return `<small class="by">${img}${esc(a.note.replace(handle, '').trimEnd())} ${who}</small>`;
}

function actionItem(a: Action, now: number, stageNote?: string): string {
  const open = link(a.url, `Open ${a.name} in GitHub`, '<span aria-hidden="true">↗</span>', 'open');
  const note = a.by
    ? byLine(a)
    : a.note && a.note !== stageNote
      ? `<small>${esc(a.note)}</small>`
      : '';
  return `<li class="action l-${a.look}">
    ${icon(a.look)}
    <span class="a-name">${esc(a.name)}<span class="sr-only">: ${WORDS[a.look]}</span>${note}</span>
    ${timeOf(a, now)}${open}
    ${progress(a, now)}
  </li>`;
}

/**
 * The tag on the stage a change is at: "Here now" only while it is still moving; a change that
 * failed or was cancelled "Stopped here"; one whose release ended without reaching prod (a newer
 * build went instead) "Ended here". A finished release needs no tag, and neither does a change
 * between its dev run and its release: whether it goes on isn't known until the release is read.
 */
function hereTag(s: Stage, ex: Execution): string {
  const moving =
    ['running', 'waiting', 'queued'].includes(s.look) || active(ex.dev) || active(ex.prod);
  if (moving) return 'Here now';
  if (['fail', 'cancelled', 'rolled'].includes(s.look)) return 'Stopped here';
  return ex.look !== 'ok' && ex.prod?.status === 'completed' ? 'Ended here' : '';
}

function stageCard(
  s: Stage,
  ex: Execution,
  now: number,
  extra = '',
  /** #405: the Approval stage while releases are blocked: its state reads "Blocked". */
  blocked = '',
): string {
  const here = ex.at === s.id ? ' here' : '';
  const tag = here ? hereTag(s, ex) : '';
  const state = blocked ? 'Blocked' : WORDS[s.look];
  const note = [blocked, s.note].filter(Boolean).join(' · ');
  const label = `${s.name}: ${state}${note ? `, ${note}` : ''}`;
  return `<li class="stage l-${s.look}${here}${blocked ? ' blocked' : ''}" data-key="stage-${s.id}" aria-label="${esc(label)}"${ex.at === s.id ? ' aria-current="step"' : ''}>
    <div class="stage-head">
      ${icon(s.look)}
      <h3>${esc(s.name)}</h3>
      ${timeOf(s, now)}
    </div>
    <p class="stage-state">${state}${note ? ` · ${esc(note)}` : ''}</p>
    <ul class="actions">${s.actions.map((a) => actionItem(a, now, s.note)).join('')}</ul>
    ${extra}${tag ? `<span class="here-tag">${tag}</span>` : ''}
  </li>`;
}

const arrow = (lit: boolean, down = false) =>
  `<li class="arrow${down ? ' down' : ''}${lit ? ' lit' : ''}" aria-hidden="true"><span></span></li>`;

/**
 * #405: what the Approval card says while releases are blocked (an open release-hold issue), for
 * a change that hasn't passed its approval yet: which issue, and the way to unblock it.
 */
function blockedNote(repo: string, hold: HoldIssue[]): string {
  const first = hold[0] as HoldIssue;
  const base = `https://github.com/${repo}/issues`;
  const url = first.html_url.toLowerCase().startsWith(`${base}/`.toLowerCase())
    ? first.html_url
    : base;
  return `<p class="blocked-note">Releases are blocked by <a href="${esc(url)}" target="_blank" rel="noopener">#${first.number} ${esc(first.title)}</a>${hold.length > 1 ? ` and ${hold.length - 1} more` : ''}. A release waits here for a person until it is closed.</p>
    <a class="unblock" href="${esc(url)}" target="_blank" rel="noopener">Unblock (close #${first.number}${hold.length > 1 ? ` and ${hold.length - 1} more` : ''})</a>`;
}

function pipeline(
  ex: Execution,
  now: number,
  repo = '',
  hold: HoldIssue[] = [],
  /** The newest change: one with no release yet can still get one. */
  newest = false,
): string {
  const [source, build, dev, soak, approval, prod] = ex.stages as [
    Stage,
    Stage,
    Stage,
    Stage,
    Stage,
    Stage,
  ];
  // #405: a held release waits at the hold job: approve deploys it, reject blocks it.
  const approve =
    approval.look === 'waiting' && safeUrl(ex.prod?.html_url)
      ? `<a class="approve" href="${esc(safeUrl(ex.prod?.html_url) as string)}" target="_blank" rel="noopener">Review in GitHub: approve or reject</a>`
      : '';
  // Blocked: an open release-hold issue, for a change that can still reach its approval: its
  // release is under way and not past the approval, or (no release yet) it is the newest change
  // and dev hasn't stopped. Never for a change that failed or that a newer release replaced.
  const undecided = ['none', 'queued', 'running', 'waiting'].includes(approval.look);
  const stopped = (l: Look) => ['fail', 'cancelled', 'skip', 'rolled'].includes(l);
  const reachable = ex.prod
    ? ex.prod.status !== 'completed'
    : newest && !stopped(build.look) && !stopped(dev.look);
  const blocked = ex.prodSetUp && hold.length > 0 && undecided && reachable;
  const first = hold[0];
  const reached = (s: Stage) => s.look !== 'none' && s.look !== 'skip';
  const testLook: Look = [dev.look, soak.look].includes('running')
    ? 'running'
    : [dev.look, soak.look].includes('queued')
      ? 'queued'
      : dev.look === 'fail' || soak.look === 'fail'
        ? 'fail'
        : dev.look === 'ok' && soak.look === 'ok'
          ? 'ok'
          : 'none';
  return `<ol class="pipeline" aria-label="Stages">
    ${stageCard(source, ex, now)}
    ${arrow(reached(build))}
    ${stageCard(build, ex, now)}
    ${arrow(reached(dev))}
    <li class="group l-${testLook}" data-key="stage-test" aria-label="Test: ${WORDS[testLook]}">
      <div class="group-head"><h3>Test</h3><span>dev, then the soak</span></div>
      <ol class="group-stages">
        ${stageCard(dev, ex, now)}
        ${arrow(reached(soak), true)}
        ${stageCard(soak, ex, now)}
      </ol>
    </li>
    ${arrow(reached(approval))}
    ${stageCard(
      approval,
      ex,
      now,
      `${approve}${blocked ? blockedNote(repo, hold) : ''}`,
      blocked && first ? `releases held by #${first.number}` : '',
    )}
    ${arrow(reached(prod))}
    ${stageCard(prod, ex, now)}
  </ol>`;
}

function commitHead(ex: Execution, c: SiteCommit, opts: ViewOptions, following: boolean): string {
  const repo = esc(opts.repo);
  const pr = ex.pr
    ? `<a href="https://github.com/${repo}/pull/${ex.pr}" target="_blank" rel="noopener">#${ex.pr}</a>`
    : '';
  const avatar = safeUrl(c.avatar)
    ? `<img class="avatar" src="${esc(`${safeUrl(c.avatar)}&s=64`)}" alt="" width="32" height="32">`
    : '';
  const links = [
    link(ex.stages[1]?.url, 'Open the build job in GitHub', 'Build'),
    link(ex.stages[2]?.url, 'Open the dev job in GitHub', 'Dev'),
    link(ex.prod?.html_url, 'Open the release run in GitHub', 'Release'),
  ].filter(Boolean);
  return `<div class="exec-head">
    ${avatar}
    <div class="exec-title">
      <p class="eyebrow">${following ? 'Newest change' : 'Change'} · <span class="chip l-${ex.look}">${icon(ex.look)}${WORDS[ex.look]}</span></p>
      <h1 id="exec-title">${esc(ex.title || ex.commit.sha.slice(0, 7))}</h1>
      <p class="meta">
        <a class="sha" href="${esc(safeUrl(c.html_url) ?? '#')}" target="_blank" rel="noopener">${esc(c.sha.slice(0, 7))}</a>
        ${pr}
        ${c.author ? `<span>by ${esc(c.author)}</span>` : ''}
        ${c.date ? `<time datetime="${esc(c.date)}" data-ago="${Date.parse(c.date)}">${ago(c.date, opts.now)}</time>` : ''}
      </p>
    </div>
    <div class="exec-actions">
      ${links.length ? `<p class="open">Open in GitHub: ${links.join(' · ')}</p>` : ''}
      ${following ? '' : '<button type="button" class="follow" data-follow>Follow the newest</button>'}
    </div>
  </div>`;
}

function liveEnv(
  name: string,
  r: Release | undefined,
  snap: Snapshot,
  opts: ViewOptions,
  notSetUp: boolean,
  phase: Phase,
): string {
  let body: string;
  const waiting = !r && !notSetUp && phase !== 'ready';
  if (notSetUp) body = '<span class="muted">not set up yet</span>';
  else if (waiting) body = pending(phase, "what's live");
  else if (!r) body = '<span class="muted">no good build yet</span>';
  else {
    const commit = r.sha ? snap.commits.find((c) => c.sha === r.sha) : undefined;
    const title = commit ? splitTitle(commit.message) : undefined;
    const sha = r.sha
      ? `<a class="sha" href="https://github.com/${esc(opts.repo)}/commit/${esc(r.sha)}" target="_blank" rel="noopener">${esc(r.sha.slice(0, 7))}</a>`
      : `<a href="${esc(safeUrl(r.runUrl) ?? '#')}" target="_blank" rel="noopener">rolled back, see the run</a>`;
    body = `${sha}${title?.pr ? ` <span class="pr">#${title.pr}</span>` : ''} <span class="env-title">${esc(title?.title ?? '')}</span> <time data-ago="${Date.parse(r.at)}">${ago(r.at, opts.now)}</time>`;
  }
  return `<div class="env${notSetUp || !r ? ' empty' : ''}${waiting ? ' loading' : ''}"><span class="env-name">${name}</span>${body}</div>`;
}

function historyRow(
  c: SiteCommit,
  looks: { dev: Look; prod: Look },
  shown: string | undefined,
  newest: boolean,
  opts: ViewOptions,
): string {
  const { title, pr } = splitTitle(c.message);
  // A state cell: under its column's heading it says the state in words; on a phone, where the
  // headings don't fit, it names its column instead (styles.css shows one or the other).
  const pip = (name: string, state: Look) =>
    `<span class="pip l-${state}" title="${name}: ${WORDS[state]}">${icon(state)}<span class="pip-name">${name}</span><span class="pip-word">${state === 'waiting' ? 'Needs approval' : WORDS[state]}</span></span>`;
  const current = c.sha === shown;
  const avatar = safeUrl(c.avatar)
    ? `<img class="avatar" src="${esc(`${safeUrl(c.avatar)}&s=40`)}" alt="" width="20" height="20" loading="lazy">`
    : '<span class="avatar blank" aria-hidden="true"></span>';
  const tags = [
    newest ? '<span class="tag">Newest</span>' : '',
    current ? '<span class="tag on">Showing</span>' : '',
  ].join('');
  return `<li data-key="${esc(c.sha)}"><button type="button" class="exec-item${current ? ' current' : ''}" data-sha="${esc(c.sha)}" aria-pressed="${current}" aria-label="${esc(`${title}${pr ? ` (#${pr})` : ''}, ${c.sha.slice(0, 7)}: dev ${WORDS[looks.dev]}, prod ${WORDS[looks.prod]}`)}">
    ${avatar}
    <span class="exec-item-main">
      <span class="exec-item-head"><span class="exec-item-title" title="${esc(title)}">${esc(title)}</span>${tags ? `<span class="tags">${tags}</span>` : ''}</span>
      <span class="exec-item-meta"><span class="pr">${pr ? `#${esc(String(pr))}` : ''}</span><span class="sha">${esc(c.sha.slice(0, 7))}</span><span class="who">${esc(c.author ?? '')}</span></span>
    </span>
    <span class="pips">${pip('Dev', looks.dev)}${pip('Prod', looks.prod)}</span>
    ${c.date ? `<time data-ago="${Date.parse(c.date)}">${ago(c.date, opts.now)}</time>` : '<time></time>'}
  </button></li>`;
}

/**
 * The list's column headings: said once, so the rows needn't repeat them. For the eye only: each
 * row's label already says its Dev and Prod states.
 */
const LIST_HEAD = `<li class="list-head" data-key="head" aria-hidden="true"><span></span><span>Change</span><span class="h-pr">PR</span><span class="h-sha">Commit</span><span class="h-who">Author</span><span>Dev</span><span>Prod</span><span class="h-when">Merged</span></li>`;

/**
 * #405: whether prod releases are automatic or blocked, with the switch. Blocking opens GitHub's
 * new-issue form with the release-hold label (only collaborators can label it), and unblocking
 * opens that issue to close it: both with the visitor's own GitHub sign-in, since the page has
 * none. Release prod holds every release for a person while such an issue is open.
 */
export function releaseControl(repo: string, hold: HoldIssue[] | undefined): string {
  if (!hold) return '';
  const base = `https://github.com/${repo}`;
  const safe = (u: string) =>
    u.toLowerCase().startsWith(`${base}/issues/`.toLowerCase()) ? u : `${base}/issues`;
  if (hold.length === 0) {
    const block = `${base}/issues/new?labels=${HOLD_LABEL}&title=${encodeURIComponent('Hold prod releases: ')}&body=${encodeURIComponent('Why prod releases are blocked, and what unblocks them. Close this issue to unblock.')}`;
    return `<section class="release-control" aria-label="Prod releases">
    <span class="rc-state">Prod releases: <strong>not blocked</strong>. Automatic after the soak and dev's alarms; the release after a failure in prod waits for a person</span>
    <a class="rc-button" href="${esc(block)}" target="_blank" rel="noopener">Block releases</a>
  </section>`;
  }
  const items = hold
    .map(
      (i) =>
        `<a href="${esc(safe(i.html_url))}" target="_blank" rel="noopener">#${i.number} ${esc(i.title)}</a>`,
    )
    .join(', ');
  const first = hold[0] as HoldIssue;
  return `<section class="release-control blocked" role="status" aria-label="Prod releases">
    <span class="rc-state"><strong>Prod releases are blocked</strong>: each waits for a person at Hold for review. ${items}</span>
    <a class="rc-button" href="${esc(safe(first.html_url))}" target="_blank" rel="noopener">Unblock (close #${first.number}${hold.length > 1 ? ` and ${hold.length - 1} more` : ''})</a>
  </section>`;
}

export function render(snap: Snapshot, opts: ViewOptions): string {
  const focus = focusCommit(snap);
  const following = !opts.selected || opts.selected === focus?.commit.sha;
  const sha = opts.selected ?? focus?.commit.sha;
  const commit = sha ? snap.commits.find((c) => c.sha === sha) : undefined;
  const runs = sha ? runsFor(sha, snap) : {};
  const ex = commit
    ? execution(commit, runs.dev, runs.prod, {
        ...(opts.prodSetUp !== undefined ? { prodSetUp: opts.prodSetUp } : {}),
        ...(opts.soakMinutes !== undefined ? { soakMinutes: opts.soakMinutes } : {}),
      })
    : undefined;
  const prodNotSetUp = opts.prodSetUp === false || (ex ? !ex.prodSetUp : false);
  // Whether prod is set up: the workflow's config.json, else what the shown release's jobs say.
  const prodSetUp = opts.prodSetUp ?? (ex?.prod?.jobs.length ? ex.prodSetUp : undefined);
  const stripOpts: ViewOptions = { ...opts, ...(prodSetUp !== undefined ? { prodSetUp } : {}) };
  const phase: Phase = opts.phase ?? 'ready';
  const stepsPending = !!ex && !!opts.stepsPending;
  const lookOpts = prodSetUp !== undefined ? { prodSetUp } : {};
  // A linked change from further back than the list reaches goes below the list's end, so the
  // list never reads as if nothing happened in between.
  const apart = new Set(snap.detached ?? []);
  // Each commit's runs, matched once for the whole list (it grows as older changes load).
  const devOf = newestBy(snap.devRuns, (r) => r.head_sha);
  const prodOf = newestBy(snap.prodRuns, (r) => releasedSha(r, snap.devRuns));
  // How far back the dev runs go. A release from before that (read for a linked older change)
  // doesn't list its change yet: its Dev would read "not started" when it only isn't loaded.
  const reach = snap.devRuns
    .filter((r) => !apart.has(r.head_sha))
    .reduce((oldest, r) => Math.min(oldest, Date.parse(r.created_at)), Number.POSITIVE_INFINITY);
  const recent = snap.commits
    .filter(
      (c) =>
        devOf.has(c.sha) ||
        (prodOf.has(c.sha) && !(Number.isFinite(reach) && Date.parse(c.date ?? '') < reach)),
    )
    .map((c, i) => ({
      c,
      newest: i === 0,
      looks: runLook(devOf.get(c.sha), prodOf.get(c.sha), lookOpts),
    }));
  const filter = opts.filter ?? { query: '', state: 'all' as ChangeFilter };
  const words = filter.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const listed = recent.filter(({ c, looks }) => {
    if (!inFilter(filter.state, looks.dev, looks.prod)) return false;
    const { title, pr } = splitTitle(c.message);
    const text = `${title} #${pr ?? ''} ${c.sha.slice(0, 7)} ${c.author ?? ''}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
  const count = (state: ChangeFilter) =>
    recent.filter(({ looks }) => inFilter(state, looks.dev, looks.prod)).length;
  const row = ({ c, looks, newest }: (typeof recent)[number]) =>
    historyRow(c, looks, sha, newest, stripOpts);
  const inList = listed.filter(({ c }) => !apart.has(c.sha));
  const beyond = listed.filter(({ c }) => apart.has(c.sha));
  const filtered = words.length > 0 || filter.state !== 'all';
  const canGrow = opts.older === 'more' || opts.older === 'loading' || opts.older === 'limited';
  const none = `<li class="empty-state" data-key="none">No change matches${
    canGrow ? ` in the ${recent.length} loaded so far` : ''
  }.</li>`;
  const end =
    opts.older === 'more'
      ? '<button type="button" class="older" data-older>Load older changes</button>'
      : opts.older === 'loading'
        ? '<button type="button" class="older" data-older disabled aria-busy="true">Loading older changes…</button>'
        : opts.older === 'limited'
          ? "<span>Older changes can load once GitHub's hourly limit resets.</span>"
          : opts.older === 'end' && recent.length > 0 && !filtered
            ? "<span>That's every change so far.</span>"
            : '';
  const rows =
    recent.length === 0 && phase !== 'ready'
      ? '<li class="exec-item skeleton" aria-hidden="true"></li>'.repeat(3)
      : `${listed.length === 0 ? none : `${LIST_HEAD}${inList.map(row).join('')}`}${
          end ? `<li class="list-end" data-key="end">${end}</li>` : ''
        }${
          beyond.length > 0
            ? `<li class="list-gap" data-key="gap">Further back</li>${beyond.map(row).join('')}`
            : ''
        }`;
  const picker = `<section class="history" aria-labelledby="history-title">
    <div class="picker-bar">
      <h2 id="history-title">Changes</h2>
      <input id="change-filter" class="change-filter" type="search" placeholder="Find by title, #PR, commit or author" aria-label="Find a change" value="${esc(filter.query)}" autocomplete="off" spellcheck="false">
      <div class="filters" role="group" aria-label="Show">${FILTERS.map(
        ([key, label]) =>
          `<button type="button" class="filter${filter.state === key ? ' on' : ''}" data-filter="${key}" aria-pressed="${filter.state === key}">${label}<span class="n">${count(key)}</span></button>`,
      ).join('')}</div>
    </div>
    <ol class="history-list" aria-label="Changes, newest first">${rows}</ol>
  </section>`;
  const linked = opts.selected && /^[0-9a-f]{40}$/.test(opts.selected) ? opts.selected : undefined;
  // A link to a commit the pipeline never ran (or one that couldn't be looked up yet).
  const unknown = linked
    ? `<div class="empty-state unknown" id="exec-title">
        <p>${
          opts.lookup === 'none'
            ? `The pipeline has no run for commit <span class="sha">${linked.slice(0, 7)}</span>: it isn't a merge to main, or it is from before the pipeline.`
            : `Change <span class="sha">${linked.slice(0, 7)}</span> isn't loaded yet.`
        }</p>
        <p><a href="https://github.com/${esc(opts.repo)}/commit/${linked}" target="_blank" rel="noopener">Open the commit in GitHub</a> <button type="button" class="follow" data-follow>Follow the newest</button></p>
      </div>`
    : '<p class="empty-state" id="exec-title">No runs yet.</p>';

  return `
  ${releaseControl(opts.repo, snap.hold)}
  <section class="whats-live" aria-label="What's live">
    <h2>What's live</h2>
    <div class="envs">
      ${liveEnv('Dev', snap.live.dev, snap, opts, false, phase)}
      <span class="env-arrow" aria-hidden="true">→</span>
      ${liveEnv('Prod', snap.live.prod, snap, opts, prodNotSetUp && !snap.live.prod, phase)}
    </div>
  </section>
  ${picker}
  <section class="exec${stepsPending ? ' steps-pending' : ''}" aria-labelledby="exec-title" aria-busy="${stepsPending || (!ex && (phase === 'loading' || opts.lookup === 'finding'))}">
    ${
      ex && commit
        ? `${commitHead(ex, commit, opts, following)}${stepsPending ? '<p class="steps-note" role="status">Loading steps…</p>' : ''}${pipeline(ex, opts.now, opts.repo, snap.hold ?? [], commit.sha === focus?.commit.sha)}`
        : opts.lookup === 'finding'
          ? skeletonPipeline(phase, linked)
          : phase === 'ready'
            ? unknown
            : skeletonPipeline(phase)
    }
  </section>
`;
}
