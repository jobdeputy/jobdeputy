/**
 * The live Release pipeline page (#169): polls GitHub within its unauthenticated allowance
 * (poller.ts, github.ts), redraws when something changed (view.ts), and ticks every timer,
 * countdown and progress bar once a second in between, so the page moves while it waits.
 */
import './styles.css';
import { GitHubClient, RateLimited } from './github.js';
import { Poller } from './poller.js';
import { ago, type ChangeFilter, clock, render } from './view.js';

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

let lastCheck = 0;
let nextAt = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let failures = 0;
let loadFailed = false;
const filter: { query: string; state: ChangeFilter } = { query: '', state: 'all' };

function draw(): void {
  const active = document.activeElement as HTMLElement | null;
  const keep = active?.dataset.sha ?? (active?.dataset.follow !== undefined ? 'follow' : undefined);
  // A redraw replaces the page: keep the picker's own scroll, and the search box's caret.
  const listTop = app.querySelector('.history-list')?.scrollTop ?? 0;
  const typing = active?.id === 'change-filter' ? (active as HTMLInputElement) : undefined;
  const caret = typing ? [typing.selectionStart, typing.selectionEnd] : undefined;
  app.innerHTML = render(poller.snapshot(), {
    repo,
    selected: poller.selected,
    ...(config.prodSetUp !== undefined ? { prodSetUp: config.prodSetUp } : {}),
    ...(config.soakMinutes !== undefined ? { soakMinutes: config.soakMinutes } : {}),
    now: Date.now(),
    phase: poller.ready() ? 'ready' : loadFailed ? 'failed' : 'loading',
    stepsPending: poller.stepsPending(),
    filter,
  });
  const list = app.querySelector('.history-list');
  if (list) list.scrollTop = listTop;
  if (caret) {
    const box = app.querySelector<HTMLInputElement>('#change-filter');
    box?.focus({ preventScroll: true });
    box?.setSelectionRange(caret[0] ?? null, caret[1] ?? null);
  }
  if (keep) {
    const el =
      keep === 'follow'
        ? app.querySelector<HTMLElement>('[data-follow]')
        : app.querySelector<HTMLElement>(`[data-sha="${keep}"]`);
    el?.focus({ preventScroll: true });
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

/** Show a commit (undefined: follow the newest), and fetch its jobs unless the allowance is low. */
function show(sha: string | undefined): void {
  poller.selected = sha;
  draw();
  const budget = client.budget();
  if (budget && budget.remaining <= 4) return;
  const jobs = poller.needs().filter((n) => n.kind === 'jobs');
  if (jobs.length === 0) return;
  void Promise.all(jobs.map((n) => poller.fetch(n)))
    .then(() => draw())
    .catch(onError);
}

app.addEventListener('input', (event) => {
  const box = event.target as HTMLInputElement;
  if (box.id !== 'change-filter') return;
  filter.query = box.value;
  draw();
});

app.addEventListener('click', (event) => {
  const chip = (event.target as HTMLElement).closest<HTMLElement>('[data-filter]');
  if (chip) {
    filter.state = chip.dataset.filter as ChangeFilter;
    draw();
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

refresh.addEventListener('click', () => {
  if (timer) clearTimeout(timer);
  void poll();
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
