import {
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { SETTINGS } from '@/components/app-shell.tsx';
import { SearchIcon } from '@/components/icons.tsx';
import { useListVersion } from '@/components/jobs/latest-crawl.ts';
import {
  APPLICATIONS_TAB,
  DASHBOARD_PAGE,
  JOBS_TABS,
  jobPath,
  MATCHES_TAB,
  SEARCH_TAB,
} from '@/components/jobs/tabs.ts';
import { HELP_PATH } from '@/components/public/public-paths.ts';
import { ReportProblemSheet } from '@/components/report-problem.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill, plural } from '@/copy/index.ts';
import { useLatestCrawl } from '@/lib/api/crawls.ts';
import { companyName, type JobSummary, useAllApplications, useMatches } from '@/lib/api/jobs.ts';
import { isLink, matchesWords } from '@/lib/app-search.ts';
import { askFindJobs } from '@/lib/header-search.ts';
import { navigate } from '@/lib/router.ts';
import { cn } from '@/lib/utils.ts';

const text = copy.appHeader.search;

/** The most jobs, and the most applications, listed: more words narrow them. */
const MOST_JOBS = 4;

interface Result {
  id: string;
  name: string;
  /** Beside its name: a job's company. */
  detail?: string;
  go: () => void;
}

interface Group {
  id: keyof typeof text.groups;
  results: Result[];
}

/** The app's pages, each with the other words people type for it. Settings' own pages among them. */
const PAGES: { path: string; name: string; also: string }[] = [
  { path: DASHBOARD_PAGE.path, name: DASHBOARD_PAGE.label, also: text.also.dashboard },
  { path: MATCHES_TAB.path, name: JOBS_TABS[0].label, also: text.also.matches },
  { path: SEARCH_TAB.path, name: JOBS_TABS[1].label, also: text.also.search },
  { path: APPLICATIONS_TAB.path, name: APPLICATIONS_TAB.label, also: text.also.applications },
  { path: '/profile', name: copy.youTabs.profile, also: text.also.profile },
  { path: '/profile#preferences-roles', name: text.preferences, also: text.also.roles },
  { path: '/resumes', name: copy.youTabs.resumes, also: text.also.resumes },
  { path: SETTINGS.path, name: SETTINGS.label, also: text.also.settings },
  {
    path: '/settings/connect',
    name: copy.settingsPage.assistants.title,
    also: text.also.assistants,
  },
  { path: '/settings/ai', name: copy.settingsPage.aiKey.title, also: text.also.aiKey },
  { path: '/settings#delete-account', name: text.deleteAccount, also: text.also.deleteAccount },
];

function openPage(path: string) {
  navigate(path);
  // Already on that page: the address changed without the browser saying so (a part of Profile).
  if (path.includes('#')) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else document.documentElement.scrollTop = 0;
}

/**
 * #1204: the header's search, of the app itself: its pages and settings, the person's own jobs and
 * applications, and last, always, Find jobs with the words typed (new jobs are searched for there).
 * From md up a box where the page's content starts (`/` goes to it from anywhere); on a phone a
 * button that opens it across the header.
 */
export function HeaderSearch() {
  const [words, setWords] = useState('');
  const [open, setOpen] = useState(false);
  const [reporting, setReporting] = useState(false);
  /** The results show; Escape or leaving the box puts them away. */
  const [listed, setListed] = useState(false);
  const field = useRef<HTMLInputElement>(null);

  // `/` from anywhere goes to the box, unless the person is typing somewhere already.
  useEffect(() => {
    function onKey(event: globalThis.KeyboardEvent) {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')) {
        return;
      }
      event.preventDefault();
      setOpen(true);
      field.current?.focus();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (open) field.current?.focus();
  }, [open]);

  function done() {
    setWords('');
    setListed(false);
    setOpen(false);
    field.current?.blur();
  }

  const typed = words.trim();
  return (
    <>
      <Button
        variant="outline"
        aria-label={text.open}
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className={cn(
          'ms-auto size-11 shrink-0 p-0 max-[379px]:size-10 md:hidden',
          open && 'hidden',
        )}
      >
        <SearchIcon className="size-[18px]" />
      </Button>
      <search
        aria-label={text.label}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setListed(false);
        }}
        className={cn(
          'min-w-0 items-center',
          // A phone: across the header once opened, over the brand and the buttons.
          open
            ? 'absolute inset-x-2 top-1/2 z-40 flex -translate-y-1/2 gap-2 md:relative md:inset-x-0 md:top-0 md:translate-y-0'
            : 'relative hidden md:flex',
          'md:z-40 md:w-full md:max-w-[520px] md:flex-1',
        )}
      >
        <SearchBox
          field={field}
          words={words}
          listed={listed && typed !== ''}
          onWords={(next) => {
            setWords(next);
            setListed(true);
          }}
          onListed={setListed}
          onDone={done}
          onFeedback={() => setReporting(true)}
        />
        {open && (
          <Button type="button" variant="outline" className="shrink-0 md:hidden" onClick={done}>
            {text.close}
          </Button>
        )}
      </search>
      <ReportProblemSheet open={reporting} onOpenChange={setReporting} />
    </>
  );
}

/** The box, and under it the results while they show: a combobox, as WAI-ARIA has it. */
function SearchBox({
  field,
  words,
  listed,
  onWords,
  onListed,
  onDone,
  onFeedback,
}: {
  field: RefObject<HTMLInputElement | null>;
  words: string;
  listed: boolean;
  onWords: (words: string) => void;
  onListed: (listed: boolean) => void;
  onDone: () => void;
  onFeedback: () => void;
}) {
  const id = useId();
  const typed = words.trim();
  // Read once something is typed, never on every page: then kept, as those pages keep them.
  const [wanted, setWanted] = useState(false);
  const [own, setOwn] = useState<OwnJobs>(NOTHING_READ);
  /** Chosen with the arrows; none: the first. */
  const [chosen, setChosen] = useState<string | null>(null);

  const groups = listed ? groupsFor(typed, own, onFeedback) : [];
  const results = groups.flatMap((group) => group.results);
  const active = results.find((result) => result.id === chosen) ?? results[0];
  const optionId = (result: Result) => `${id}-${result.id}`;

  useEffect(() => {
    if (active && chosen)
      document.getElementById(`${id}-${active.id}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [active, chosen, id]);

  function choose(result: Result) {
    onDone();
    result.go();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      onDone();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    if (!listed) {
      onListed(true);
      return;
    }
    const at = active ? results.indexOf(active) : -1;
    const step = event.key === 'ArrowDown' ? 1 : -1;
    setChosen(results[(at + step + results.length) % results.length]?.id ?? null);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (active) choose(active);
    else if (typed) onListed(true);
    else field.current?.focus();
  }

  return (
    <form onSubmit={submit} className="flex min-w-0 flex-1 items-center">
      {wanted && <ReadOwnJobs onRead={setOwn} />}
      <label className="relative flex min-w-0 flex-1 items-center">
        <span className="sr-only">{text.label}</span>
        <SearchIcon className="pointer-events-none absolute start-4 size-[18px] text-muted-foreground" />
        <input
          ref={field}
          type="search"
          role="combobox"
          aria-expanded={listed}
          aria-controls={`${id}-results`}
          aria-autocomplete="list"
          aria-activedescendant={listed && active ? optionId(active) : undefined}
          autoComplete="off"
          value={words}
          onChange={(event) => {
            setWanted(true);
            setChosen(null);
            onWords(event.target.value);
          }}
          onFocus={() => onListed(true)}
          onKeyDown={onKeyDown}
          placeholder={text.placeholder}
          enterKeyHint="go"
          className="min-h-11 w-full min-w-0 rounded-full border border-line bg-surface ps-11 pe-12 text-sm text-ink shadow-[inset_0_1px_2px_rgba(55,48,36,0.04)] outline-none placeholder:text-muted-foreground hover:border-line-strong focus-visible:border-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring max-md:text-base [&::-webkit-search-cancel-button]:hidden"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute end-3 hidden h-6 min-w-6 place-items-center rounded-md border border-line bg-paper px-1.5 font-sans text-xs font-[650] text-muted-foreground md:grid"
        >
          /
        </span>
      </label>
      <p role="status" className="sr-only">
        {listed ? plural(text.count, results.length) : ''}
      </p>
      {listed && (
        <div className="absolute inset-x-0 top-[calc(100%+8px)] max-h-[min(70dvh,480px)] overflow-y-auto rounded-[15px] border border-line bg-background py-2 text-ink shadow-[0_10px_30px_rgba(55,48,36,0.12)]">
          <div id={`${id}-results`} role="listbox" aria-label={text.results}>
            {groups.map((group) => (
              // biome-ignore lint/a11y/useSemanticElements: a listbox's group is not a fieldset.
              <div key={group.id} role="group" aria-labelledby={`${id}-group-${group.id}`}>
                <p
                  id={`${id}-group-${group.id}`}
                  className="m-0 px-4 pt-2 pb-1 text-xs font-[650] text-muted-foreground"
                >
                  {text.groups[group.id]}
                </p>
                {group.results.map((result) => (
                  // biome-ignore lint/a11y/useKeyWithClickEvents: the box has the focus and the keys.
                  <div
                    key={result.id}
                    id={optionId(result)}
                    role="option"
                    tabIndex={-1}
                    aria-selected={result === active}
                    // The box keeps the focus, so the results stay up until the click.
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => choose(result)}
                    className="mx-2 flex min-h-11 cursor-pointer flex-wrap items-center gap-x-2 rounded-[9px] px-2 py-1.5 text-sm [overflow-wrap:anywhere] hover:bg-paper aria-selected:bg-paper-deep"
                  >
                    <span className="font-[620]">{result.name}</span>
                    {result.detail && (
                      <span className="text-muted-foreground">{result.detail}</span>
                    )}
                  </div>
                ))}
              </div>
            ))}
          </div>
          {!isLink(typed) && own.state !== 'read' && (
            <p className="m-0 px-4 py-2 text-xs text-muted-foreground">
              {own.state === 'failed' ? text.failed : text.loading}
            </p>
          )}
        </div>
      )}
    </form>
  );
}

interface OwnJobs {
  state: 'reading' | 'failed' | 'read';
  jobs: JobSummary[];
  applications: JobSummary[];
}
const NOTHING_READ: OwnJobs = { state: 'reading', jobs: [], applications: [] };

/** Reads what Jobs for you and Applications read (their own cached lists), and hands it over. */
function ReadOwnJobs({ onRead }: { onRead: (own: OwnJobs) => void }) {
  const matches = useMatches(useListVersion(useLatestCrawl()));
  const applications = useAllApplications();
  const jobs = matches.data?.jobs;
  const applied = applications.data;
  const failed =
    (matches.isError && !jobs) || (applications.isError && !applied) || applications.restFailed;
  const read = jobs !== undefined && applied !== undefined && !applications.loadingRest;
  useEffect(() => {
    onRead({
      state: failed ? 'failed' : read ? 'read' : 'reading',
      jobs: jobs ?? [],
      applications: applied ?? [],
    });
  }, [onRead, failed, read, jobs, applied]);
  return null;
}

function groupsFor(typed: string, own: OwnJobs, onFeedback: () => void): Group[] {
  const link = isLink(typed);
  const find: Group = {
    id: 'find',
    results: [
      {
        id: 'find',
        name: link ? text.findLink : fill(text.find, { words: typed }),
        go: () => {
          navigate(SEARCH_TAB.path);
          askFindJobs(typed);
        },
      },
    ],
  };
  if (link) return [find];
  const pages: Result[] = PAGES.filter((page) => matchesWords(typed, page.name, page.also)).map(
    (page) => ({ id: `page-${page.path}`, name: page.name, go: () => openPage(page.path) }),
  );
  const account = copy.appHeader.account;
  if (matchesWords(typed, account.help, text.also.help)) {
    // A public page: in a new tab, as from the account menu.
    pages.push({
      id: 'help',
      name: account.help,
      detail: copy.footer.newTabHint,
      go: () => window.open(HELP_PATH, '_blank', 'noopener'),
    });
  }
  if (matchesWords(typed, account.report, text.feedback)) {
    pages.push({ id: 'feedback', name: account.report, go: onFeedback });
  }
  const jobsAt =
    (path: typeof MATCHES_TAB.path | typeof APPLICATIONS_TAB.path) =>
    (job: JobSummary): Result => ({
      id: `job-${job.jobId}`,
      name: job.title,
      detail: companyName(job),
      go: () => navigate(jobPath(path, job.jobId)),
    });
  const named = (job: JobSummary) => matchesWords(typed, job.title, companyName(job));
  return [
    { id: 'pages' as const, results: pages },
    {
      id: 'jobs' as const,
      results: own.jobs.filter(named).slice(0, MOST_JOBS).map(jobsAt(MATCHES_TAB.path)),
    },
    {
      id: 'applications' as const,
      results: own.applications
        .filter(named)
        .slice(0, MOST_JOBS)
        .map(jobsAt(APPLICATIONS_TAB.path)),
    },
    find,
  ].filter((group) => group.results.length > 0);
}
