import { type ReactNode, useState, useSyncExternalStore } from 'react';
import { menuItemClass, SETTINGS } from '@/components/app-shell.tsx';
import { FlagIcon, HelpIcon } from '@/components/icons.tsx';
import { useListVersion, useRenderAtDeadline } from '@/components/jobs/latest-crawl.ts';
import { MATCHES_TAB, SEARCH_TAB } from '@/components/jobs/tabs.ts';
import { HELP_PATH } from '@/components/public/public-paths.ts';
import { ReportProblemSheet } from '@/components/report-problem.tsx';
import { copy, fill, plural } from '@/copy/index.ts';
import { isCrawling, isStalled, useLatestCrawl } from '@/lib/api/crawls.ts';
import { useMatches } from '@/lib/api/jobs.ts';
import { followLink } from '@/lib/router.ts';
import { cn } from '@/lib/utils.ts';

const text = copy.sideMenu;
const SIDE = '(min-width: 768px)';

/**
 * #1204: the side menu's foot, from md up: what the deputy is doing, Settings, Help and Report a
 * problem. On a phone the menu is a bar with no room for them: they are in the account menu there.
 */
export function SideFoot({ settings, closed = false }: { settings: boolean; closed?: boolean }) {
  const [reporting, setReporting] = useState(false);
  // Not drawn on a phone, rather than hidden: its jobs are then not read for nothing.
  const side = useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(SIDE);
      query.addEventListener('change', onChange);
      return () => query.removeEventListener('change', onChange);
    },
    () => window.matchMedia(SIDE).matches,
  );
  if (!side) return null;
  return (
    <div className="grid gap-[4px]">
      {!closed && <DeputyCard />}
      <FootLink path={SETTINGS.path} icon={SETTINGS.icon} current={settings} closed={closed}>
        {SETTINGS.label}
      </FootLink>
      {/* A public page: in a new tab, so the app stays where it was. */}
      <a
        href={HELP_PATH}
        target="_blank"
        rel="noopener"
        title={closed ? text.help : undefined}
        className={cn(menuItemClass({ quiet: true }), closed && 'justify-center px-0')}
      >
        <HelpIcon />
        <span className={cn(closed && 'sr-only')}>
          {text.help}
          <span className="sr-only"> {copy.footer.newTabHint}</span>
        </span>
      </a>
      <button
        type="button"
        onClick={() => setReporting(true)}
        title={closed ? copy.reportProblem.open : undefined}
        className={cn(
          menuItemClass({ quiet: true }),
          'w-full cursor-pointer text-start',
          closed && 'justify-center px-0',
        )}
      >
        <FlagIcon />
        <span className={cn(closed && 'sr-only')}>{copy.reportProblem.open}</span>
      </button>
      <ReportProblemSheet open={reporting} onOpenChange={setReporting} />
    </div>
  );
}

function FootLink({
  path,
  icon,
  current,
  closed = false,
  children,
}: {
  closed?: boolean;
  path: string;
  icon: ReactNode;
  current: boolean;
  children: ReactNode;
}) {
  return (
    <a
      href={path}
      aria-current={current ? 'page' : undefined}
      onClick={(event) => {
        followLink(event, path);
        if (event.defaultPrevented) document.documentElement.scrollTop = 0;
      }}
      title={closed ? String(children) : undefined}
      className={cn(menuItemClass({ current, quiet: !current }), closed && 'justify-center px-0')}
    >
      {icon}
      <span className={cn(closed && 'sr-only')}>{children}</span>
    </a>
  );
}

/** The prototype's drawings of him, one for what he is doing (public/deputy/). */
const ART = { finding: 'search', found: 'report', ready: 'idle' } as const;

/**
 * The deputy at the menu's foot, as the prototype's: himself, what he says and what he is doing:
 * a search at work, else the jobs that came today, else ready. It opens the place for it. In a
 * short window he is smaller, never gone.
 */
function DeputyCard() {
  const latest = useLatestCrawl();
  const crawl = latest.data ?? null;
  useRenderAtDeadline(crawl);
  const matches = useMatches(useListVersion(latest));
  const today = new Date().toDateString();
  const fresh = (matches.data?.jobs ?? []).filter(
    (job) => new Date(job.firstSeenAt).toDateString() === today,
  ).length;
  const finding = crawl !== null && isCrawling(crawl) && !isStalled(crawl);
  const state = finding ? 'finding' : fresh > 0 ? 'found' : 'ready';
  const path = state === 'found' ? MATCHES_TAB.path : SEARCH_TAB.path;
  const count = plural(text.fresh, fresh);
  return (
    <a
      href={path}
      onClick={(event) => followLink(event, path)}
      className="mb-2 block rounded-[22px] text-center text-ink no-underline outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid"
    >
      {/* No box of his own: he sits in the menu, on its colours. */}
      <img
        src={`/deputy/${ART[state]}.svg`}
        alt=""
        width="183"
        height="160"
        className="mx-auto block h-[160px] w-auto translate-x-[6px] [@media(max-height:819px)]:h-[116px]"
      />
      <span className="grid justify-items-center gap-2 px-[8px] pt-[6px] pb-[8px] [@media(max-height:819px)]:gap-1.5 [@media(max-height:819px)]:pb-2">
        <span className="relative w-full rounded-[15px] border border-line bg-white px-[13px] py-2 font-display text-[0.9375rem] leading-[1.3] text-balance italic before:absolute before:-top-[7px] before:left-[calc(50%-6.5px)] before:size-[13px] before:rotate-45 before:border-t before:border-l before:border-line before:bg-white [@media(max-height:819px)]:py-1">
          {text.says[state]}
        </span>
        <span className="inline-flex min-h-7 items-center gap-[7px] rounded-full border border-line-soft bg-surface px-[11px] text-xs font-[650] text-muted-foreground [@media(max-height:819px)]:min-h-6">
          <span
            aria-hidden="true"
            className="size-[7px] rounded-full bg-green shadow-[0_0_0_4px_var(--color-green-wash)]"
          />
          {state === 'ready'
            ? text.ready
            : finding && fresh > 0
              ? fill(text.findingFresh, { count: String(fresh) })
              : finding
                ? text.finding
                : count}
        </span>
      </span>
    </a>
  );
}
