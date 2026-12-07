/**
 * The live Release pipeline page (#169): polls GitHub within its unauthenticated allowance
 * (poller.ts, github.ts), redraws when something changed (view.ts, patched in place by
 * patch.ts), and ticks every timer, countdown and progress bar once a second in between, so the
 * page moves while it waits. Older changes are fetched when the picker's list is scrolled to its
 * end (or its button is pressed), and a linked change from further back by its commit.
 */
import './styles.css';
import { GitHubClient, RateLimited } from './github.js';
import { patch } from './patch.js';
import { Poller } from './poller.js';
import { ago, type ChangeFilter, clock, render, type ViewOptions } from './view.js';

interface Config {
  repo?: string;
  /** Only for a local check through a proxy on localhost; the deployed page never sets it. */
  apiBase?: string;
  prodSetUp?: boolean;
  soakMinutes?: number;
}

function repoFromLocation(): string {
  // <owner>.github.io/<repo>/ on GitHub Pages; anywhere else (a local preview), this repository.
  const owner = location.hostname.endsWith('.github.io')
    ? location.hostname.split('.')[0]
    : undefined;
  const name = location.pathname.split('/').filter(Boolean)[0];
  return owner && name ? `${owner}/${name}` : 'jobdeputy/jobdeputy';
}

const app = document.getElementById('app') as HTMLElement;
const status = document.getElementById('status-text') as HTMLElement;
const notice = document.getElementById('notice') as HTMLElement;
const refresh = document.getElementById('refresh') as HTMLButtonElement;

const config: Config = await fetch('./config.json', { cache: 'no-store' })
  .then((r) => (r.ok ? (r.json() as Promise<Config>) : {}))
  .catch(() => ({}));
const repo =
  config.repo && /^[\w.-]+\/[\w.-]+$/.test(config.repo) ? config.repo : repoFromLocation();

let store: Storage | undefined;
try {
  store = window.localStorage;
} catch {
  store = undefined;
}
const apiBase =
  config.apiBase && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(config.apiBase)
    ? config.apiBase
    : undefined;
const client = new GitHubClient({
  fetch: window.fetch.bind(window),
  ...(store ? { store } : {}),
  ...(apiBase ? { base: apiBase } : {}),
});
const poller = new Poller(client, repo);
const fromHash = () => (/^#[0-9a-f]{40}$/.test(location.hash) ? location.hash.slice(1) : undefined);
poller.selected = fromHash();

/** Requests kept back for a reload or a click: nothing optional is asked for below this. */
const RESERVE = 4;
/** Scrolling to the list's end loads older changes by itself only while this many are left. */
const AUTO_RESERVE = 12;

let lastCheck = 0;
let nextAt = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let failures = 0;
let loadFailed = false;
/** The reader pressed Refresh and the answer isn't back yet. */
let refreshing = false;
let olderBusy = false;
/**
 * The reader chose a change (a row, a link, the first load) whose row hasn't been scrolled into
 * sight yet. A poll that moves the followed change to a new merge never sets it: the list stays
 * where the reader left it.
 */
let toReveal = true;
/** Until when a scroll of the list is the page's own (showing a row), not the reader's. */
let ownScrollUntil = 0;
const filter: { query: string; state: ChangeFilter } = { query: '', state: 'all' };

function low(reserve: number): boolean {
  const budget = client.budget();
  return !!budget && budget.remaining <= reserve;
}

function olderState(): ViewOptions['older'] {
  // From the first load on: not `ready()`, which is false again for a few ticks whenever a run
  // ends or a merge arrives, and the button must not come and go.
  if (!poller.listed()) return undefined;
  if (olderBusy) return 'loading';
  if (!poller.hasOlder()) return 'end';
  return low(RESERVE) ? 'limited' : 'more';
}

/** Scroll the list (never the page) so the shown change's row is in sight. */
function reveal(row: HTMLElement): void {
  const list = row.closest<HTMLElement>('.history-list');
  const item = row.parentElement;
  if (!list || !item) return;
  // The headings stay at the top of the list, over the rows: a row under them isn't in sight.
  const head = list.querySelector<HTMLElement>('.list-head')?.offsetHeight ?? 0;
  const top = item.offsetTop;
  const bottom = top + item.offsetHeight;
  if (top >= list.scrollTop + head && bottom <= list.scrollTop + list.clientHeight) return;
  ownScrollUntil = Date.now() + 800;
  list.scrollTo({ top: top - head - (list.clientHeight - head - item.offsetHeight) / 2 });
}

function draw(): void {
  const lookup = poller.lookup(poller.selected);
  const older = olderState();
  patch(
    app,
    render(poller.snapshot(), {
      repo,
      selected: poller.selected,
      ...(config.prodSetUp !== undefined ? { prodSetUp: config.prodSetUp } : {}),
      ...(config.soakMinutes !== undefined ? { soakMinutes: config.soakMinutes } : {}),
      now: Date.now(),
      phase: poller.ready() ? 'ready' : loadFailed ? 'failed' : 'loading',
      stepsPending: poller.stepsPending(),
      filter,
      ...(older ? { older } : {}),
      ...(lookup ? { lookup } : {}),
    }),
  );
  // A redraw can shorten the list (a search, a filter), which moves its scroll: not the reader's.
  ownScrollUntil = Math.max(ownScrollUntil, Date.now() + 200);
  const shown = app.querySelector<HTMLElement>('.exec-item.current');
  if (toReveal && shown) {
    toReveal = false;
    reveal(shown);
  }
}

/** Once a second: elapsed times, countdowns, progress bars, "x min ago" and the status line. */
function tickClocks(): void {
  const now = Date.now();
  for (const el of app.querySelectorAll<HTMLElement>('[data-since]')) {
    el.textContent = clock(now - Number(el.dataset.since));
  }
  for (const el of app.querySelectorAll<HTMLElement>('[data-until]')) {
    el.textContent = `${clock(Number(el.dataset.until) - now)} left`;
  }
  for (const el of app.querySelectorAll<HTMLElement>('[data-from]')) {
    const from = Number(el.dataset.from);
    const to = Number(el.dataset.to);
    const pct = Math.min(100, Math.max(0, ((now - from) / (to - from)) * 100));
    el.style.width = `${pct.toFixed(1)}%`;
    el.parentElement?.setAttribute('aria-valuenow', String(Math.round(pct)));
  }
  for (const el of document.querySelectorAll<HTMLElement>('[data-ago]')) {
    el.textContent = ago(new Date(Number(el.dataset.ago)).toISOString(), now);
  }
  const budget = client.budget();
  const left = budget
    ? ` · ${budget.remaining} of ${budget.limit} GitHub requests left this hour`
    : '';
  const checked = lastCheck
    ? `checked ${ago(new Date(lastCheck).toISOString(), now)}`
    : 'loading from GitHub…';
  const next = nextAt > now ? ` · next in ${clock(nextAt - now)}` : '';
  status.textContent = `${checked}${next}${left}`;
  refresh.disabled = !!budget && budget.remaining <= 1;
  refresh.textContent = refreshing ? 'Checking…' : 'Refresh';
  refresh.setAttribute('aria-busy', String(refreshing));
}

function say(text: string): void {
  notice.textContent = text;
  notice.hidden = !text;
}

function schedule(delay: number): void {
  if (timer) clearTimeout(timer);
  nextAt = Date.now() + delay;
  timer = setTimeout(() => void poll(), delay);
}

async function poll(): Promise<void> {
  if (document.hidden) {
    nextAt = 0;
    return; // resumes on visibilitychange
  }
  try {
    const changed = await poller.tick();
    lastCheck = Date.now();
    failures = 0;
    say('');
    if (changed) draw();
    schedule(client.nextDelay());
  } catch (err) {
    onError(err);
  }
}

function onError(err: unknown): void {
  if (err instanceof RateLimited) {
    const at = new Date(err.resetAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    say(
      `GitHub's limit for visitors who aren't signed in (60 requests an hour) is used up. Updates resume at ${at}; timers keep ticking.`,
    );
    schedule(Math.max(err.resetAt - Date.now() + 1_000, 10_000));
    return;
  }
  failures += 1;
  say("Can't reach GitHub right now; trying again shortly.");
  schedule(Math.min(30_000 * 2 ** (failures - 1), 5 * 60_000));
}

/**
 * Show a commit (undefined: follow the newest) and, unless the allowance is low, fetch what it
 * still needs: its run when it is from before the changes read so far, then its jobs.
 */
function show(sha: string | undefined): void {
  poller.selected = sha;
  toReveal = true;
  draw();
  void fill();
}

async function fill(): Promise<void> {
  if (low(RESERVE)) return;
  try {
    const find = poller.needs().find((n) => n.kind === 'find');
    if (find) {
      const found = poller.fetch(find);
      draw(); // "Looking for change …"
      await found;
      draw();
    }
    const jobs = poller.needs().filter((n) => n.kind === 'jobs');
    if (jobs.length === 0) return;
    await Promise.all(jobs.map((n) => poller.fetch(n)));
    draw();
  } catch (err) {
    onError(err);
    draw();
  }
}

/** The next page of older changes, added to the end of the list. */
async function loadOlder(): Promise<void> {
  if (olderBusy || !poller.hasOlder() || low(RESERVE)) return;
  olderBusy = true;
  draw();
  try {
    await poller.older();
  } catch (err) {
    onError(err);
  } finally {
    olderBusy = false;
    draw();
  }
}

function setQuery(text: string): void {
  filter.query = text;
  draw();
}

app.addEventListener('input', (event) => {
  const box = event.target as HTMLInputElement;
  if (box.id === 'change-filter') setQuery(box.value);
});

// Reaching the end of the list loads older changes, while the hour's allowance has room; below
// that, the button at the end of the list still does. (scroll doesn't bubble: capture it.)
app.addEventListener(
  'scroll',
  (event) => {
    const list = event.target as HTMLElement;
    if (!list.classList?.contains('history-list') || Date.now() < ownScrollUntil) return;
    if (list.scrollHeight <= list.clientHeight) return; // nothing to scroll: not a reader's scroll
    if (list.scrollHeight - list.scrollTop - list.clientHeight > 48) return;
    if (!low(AUTO_RESERVE)) void loadOlder();
  },
  true,
);

// The list by keyboard: ↑ and ↓ move between changes (Enter shows one), Home and End jump,
// ↓ from the search box enters the list and ↓ from the last change reaches "Load older changes",
// Esc clears the search, and "/" goes to the search box.
document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
  const at = event.target as HTMLElement;
  const box = app.querySelector<HTMLInputElement>('#change-filter');
  const rows = [...app.querySelectorAll<HTMLElement>('.history-list .exec-item[data-sha]')];
  const typing = at.tagName === 'INPUT' || at.tagName === 'TEXTAREA' || at.isContentEditable;
  if (event.key === '/' && !typing && box) {
    event.preventDefault();
    box.focus();
    box.select();
    return;
  }
  if (at === box) {
    if (event.key === 'Escape' && box.value) {
      event.preventDefault();
      box.value = '';
      setQuery('');
    } else if (event.key === 'ArrowDown' && rows[0]) {
      event.preventDefault();
      rows[0].focus();
    }
    return;
  }
  const index = rows.indexOf(at);
  if (index < 0) return;
  const to =
    event.key === 'ArrowDown'
      ? index + 1
      : event.key === 'ArrowUp'
        ? index - 1
        : event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? rows.length - 1
            : undefined;
  if (to === undefined) return;
  event.preventDefault();
  if (to < 0) box?.focus();
  else (rows[to] ?? app.querySelector<HTMLElement>('[data-older]'))?.focus();
});

app.addEventListener('click', (event) => {
  const chip = (event.target as HTMLElement).closest<HTMLElement>('[data-filter]');
  if (chip) {
    filter.state = chip.dataset.filter as ChangeFilter;
    draw();
    return;
  }
  if ((event.target as HTMLElement).closest('[data-older]')) {
    void loadOlder();
    return;
  }
  const target = (event.target as HTMLElement).closest<HTMLElement>('[data-sha], [data-follow]');
  if (!target) return;
  if (target.dataset.follow !== undefined) {
    history.replaceState(null, '', location.pathname);
    show(undefined);
  } else if (target.dataset.sha) {
    history.replaceState(null, '', `#${target.dataset.sha}`);
    show(target.dataset.sha);
  }
});

// A link or the address bar changing the commit (replaceState above fires no hashchange).
window.addEventListener('hashchange', () => show(fromHash()));

// Refresh answers at once, and for long enough to be seen: most checks find nothing new, and a
// button that does nothing visible reads as broken.
refresh.addEventListener('click', async () => {
  if (refreshing) return;
  if (timer) clearTimeout(timer);
  refreshing = true;
  tickClocks();
  await Promise.all([poll(), new Promise((done) => setTimeout(done, 600))]);
  refreshing = false;
  tickClocks();
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && nextAt === 0) void poll();
});

draw();
setInterval(tickClocks, 1_000);
try {
  await poller.load();
  lastCheck = Date.now();
  draw();
  schedule(client.nextDelay());
} catch (err) {
  loadFailed = true;
  draw();
  onError(err);
}
tickClocks();
