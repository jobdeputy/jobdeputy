/**
 * The page, drawn from a snapshot: what's live, the shown commit's execution as stage cards
 * (Source → Build → Test: Dev and Soak → Approval → Prod) with each action's state, time and
 * link, and a strip of recent executions. Pure: data in, HTML out. Times that tick (elapsed,
 * countdowns, progress) carry data- attributes that main.ts updates every second.
 */
import {
  type Action,
  type Execution,
  execution,
  focusCommit,
  type Look,
  type Release,
  runLook,
  runsFor,
  type Stage,
  splitTitle,
} from '@jobdeputy/pipeline-model';
import type { SiteCommit, Snapshot } from './poller.js';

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

function skeletonPipeline(phase: Phase): string {
  const card = (name: string) =>
    `<li class="stage skeleton" aria-hidden="true"><div class="stage-head"><h3>${name}</h3></div><span class="bone"></span><span class="bone short"></span></li>`;
  const label =
    phase === 'failed'
      ? "Couldn't reach GitHub yet; trying again shortly."
      : 'Loading the pipeline from GitHub…';
  return `<p class="empty-state" id="exec-title" aria-busy="${phase === 'loading'}">${label}</p>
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

function stageCard(s: Stage, ex: Execution, now: number, extra = ''): string {
  const here = ex.at === s.id ? ' here' : '';
  const label = `${s.name}: ${WORDS[s.look]}${s.note ? `, ${s.note}` : ''}`;
  return `<li class="stage l-${s.look}${here}" aria-label="${esc(label)}"${ex.at === s.id ? ' aria-current="step"' : ''}>
    <div class="stage-head">
      ${icon(s.look)}
      <h3>${esc(s.name)}</h3>
      ${here ? '<span class="here-tag">Here now</span>' : ''}
      ${timeOf(s, now)}
    </div>
    <p class="stage-state">${WORDS[s.look]}${s.note ? ` · ${esc(s.note)}` : ''}</p>
    <ul class="actions">${s.actions.map((a) => actionItem(a, now, s.note)).join('')}</ul>
    ${extra}
  </li>`;
}

const arrow = (lit: boolean, down = false) =>
  `<li class="arrow${down ? ' down' : ''}${lit ? ' lit' : ''}" aria-hidden="true"><span></span></li>`;

function pipeline(ex: Execution, now: number): string {
  const [source, build, dev, soak, approval, prod] = ex.stages as [
    Stage,
    Stage,
    Stage,
    Stage,
    Stage,
    Stage,
  ];
  const approve =
    approval.look === 'waiting' && safeUrl(ex.prod?.html_url)
      ? `<a class="approve" href="${esc(safeUrl(ex.prod?.html_url) as string)}" target="_blank" rel="noopener">Approve in GitHub</a>`
      : '';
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
    <li class="group l-${testLook}" aria-label="Test: ${WORDS[testLook]}">
      <div class="group-head"><h3>Test</h3><span>dev, then the soak</span></div>
      <ol class="group-stages">
        ${stageCard(dev, ex, now)}
        ${arrow(reached(soak), true)}
        ${stageCard(soak, ex, now)}
      </ol>
    </li>
    ${arrow(reached(approval))}
    ${stageCard(approval, ex, now, approve)}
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
  const pip = (name: string, state: Look) =>
    `<span class="pip l-${state}" title="${name}: ${WORDS[state]}">${icon(state)}<span>${name}</span></span>`;
  const current = c.sha === shown;
  const avatar = safeUrl(c.avatar)
    ? `<img class="avatar" src="${esc(`${safeUrl(c.avatar)}&s=40`)}" alt="" width="20" height="20" loading="lazy">`
    : '<span class="avatar blank" aria-hidden="true"></span>';
  const tags = [
    newest ? '<span class="tag">Newest</span>' : '',
    current ? '<span class="tag on">Showing</span>' : '',
  ].join('');
  return `<li><button type="button" class="exec-item${current ? ' current' : ''}" data-sha="${esc(c.sha)}" aria-pressed="${current}" aria-label="${esc(`${title}${pr ? ` (#${pr})` : ''}, ${c.sha.slice(0, 7)}: dev ${WORDS[looks.dev]}, prod ${WORDS[looks.prod]}`)}">
    ${avatar}
    <span class="exec-item-main">
      <span class="exec-item-title" title="${esc(title)}">${esc(title)}</span>
      <span class="exec-item-meta">${pr ? `<span class="pr">#${esc(String(pr))}</span>` : ''}<span class="sha">${esc(c.sha.slice(0, 7))}</span>${c.author ? `<span>${esc(c.author)}</span>` : ''}${tags}</span>
    </span>
    <span class="pips">${pip('Dev', looks.dev)}${pip('Prod', looks.prod)}</span>
    ${c.date ? `<time data-ago="${Date.parse(c.date)}">${ago(c.date, opts.now)}</time>` : '<time></time>'}
  </button></li>`;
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
  const recent = snap.commits
    .filter((c) => {
      const r = runsFor(c.sha, snap);
      return r.dev || r.prod;
    })
    .slice(0, 20)
    .map((c, i) => {
      const r = runsFor(c.sha, snap);
      return { c, newest: i === 0, looks: runLook(r.dev, r.prod, lookOpts) };
    });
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
  const picker = `<section class="history" aria-labelledby="history-title">
    <div class="picker-bar">
      <h2 id="history-title">Changes</h2>
      <input id="change-filter" class="change-filter" type="search" placeholder="Find by title, #PR, commit or author" aria-label="Find a change" value="${esc(filter.query)}" autocomplete="off" spellcheck="false">
      <div class="filters" role="group" aria-label="Show">${FILTERS.map(
        ([key, label]) =>
          `<button type="button" class="filter${filter.state === key ? ' on' : ''}" data-filter="${key}" aria-pressed="${filter.state === key}">${label}<span class="n">${count(key)}</span></button>`,
      ).join('')}</div>
    </div>
    <ol class="history-list">${
      recent.length === 0 && phase !== 'ready'
        ? '<li class="exec-item skeleton" aria-hidden="true"></li>'.repeat(3)
        : listed.length === 0
          ? '<li class="empty-state">No change matches.</li>'
          : listed
              .map(({ c, looks, newest }) => historyRow(c, looks, sha, newest, stripOpts))
              .join('')
    }</ol>
  </section>`;

  return `
  <section class="whats-live" aria-label="What's live">
    <h2>What's live</h2>
    <div class="envs">
      ${liveEnv('Dev', snap.live.dev, snap, opts, false, phase)}
      <span class="env-arrow" aria-hidden="true">→</span>
      ${liveEnv('Prod', snap.live.prod, snap, opts, prodNotSetUp && !snap.live.prod, phase)}
    </div>
  </section>
  ${picker}
  <section class="exec${stepsPending ? ' steps-pending' : ''}" aria-labelledby="exec-title" aria-busy="${stepsPending || (!ex && phase === 'loading')}">
    ${
      ex && commit
        ? `${commitHead(ex, commit, opts, following)}${stepsPending ? '<p class="steps-note" role="status">Loading steps…</p>' : ''}${pipeline(ex, opts.now)}`
        : phase === 'ready'
          ? '<p class="empty-state" id="exec-title">No runs yet.</p>'
          : skeletonPipeline(phase)
    }
  </section>
`;
}
