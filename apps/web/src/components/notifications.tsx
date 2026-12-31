import { dueApplications } from '@/components/dashboard/todo-items.ts';
import { BellIcon } from '@/components/icons.tsx';
import { useRenderAtDeadline } from '@/components/jobs/latest-crawl.ts';
import { APPLICATIONS_TAB, DASHBOARD_PAGE, SEARCH_TAB } from '@/components/jobs/tabs.ts';
import type { Mode } from '@/components/landing/day-night.tsx';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.tsx';
import { copy, fill, plural } from '@/copy/index.ts';
import { isCrawling, isStalled, useLatestCrawl } from '@/lib/api/crawls.ts';
import { useAllApplications } from '@/lib/api/jobs.ts';
import { useWaitingTailorings } from '@/lib/api/tailorings.ts';
import { useMenuNavigation } from '@/lib/menu-focus.ts';

const text = copy.appHeader.notifications;

/**
 * #1204: the header's bell: the résumés to review and the applications to follow up on (the Dashboard's own
 * lists, counted on it), and a search at work (not counted: nothing to do). Nothing is stored: a row
 * goes once what it asks for is done.
 */
export function Notifications({ mode }: { mode: Mode }) {
  const { go, onCloseAutoFocus } = useMenuNavigation();
  const crawls = useLatestCrawl();
  const crawl = crawls.data ?? null;
  useRenderAtDeadline(crawl);
  const waiting = useWaitingTailorings();
  const applications = useAllApplications();
  const review = waiting.data?.total ?? 0;
  const due = dueApplications(applications.data ?? []).length;
  const finding = crawl !== null && isCrawling(crawl) && !isStalled(crawl);
  const count = review + due;

  const failed =
    (waiting.isError && !waiting.data) ||
    (applications.isError && !applications.data) ||
    applications.restFailed ||
    (crawls.isError && crawls.data === undefined);
  const loading =
    !failed &&
    (!waiting.data || !applications.data || applications.loadingRest || crawls.data === undefined);
  const rows = [
    ...(review > 0 ? [{ words: plural(text.review, review), path: DASHBOARD_PAGE.path }] : []),
    ...(due > 0 ? [{ words: plural(text.due, due), path: APPLICATIONS_TAB.path }] : []),
    ...(finding ? [{ words: text.finding, path: SEARCH_TAB.path }] : []),
  ];
  const line = failed ? text.failed : loading ? text.loading : rows.length === 0 ? text.none : null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={
          count > 0 ? `${text.label}, ${fill(text.waiting, { count: String(count) })}` : text.label
        }
        className="relative grid size-11 shrink-0 cursor-pointer place-items-center rounded-full border border-line bg-surface text-ink outline-none hover:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring max-[379px]:size-10"
      >
        <BellIcon />
        {count > 0 && (
          <span
            aria-hidden="true"
            className="absolute -end-0.5 -top-0.5 grid min-h-[18px] min-w-[18px] place-items-center rounded-full bg-orange-soft px-1 text-[0.6875rem] leading-none font-[700] text-ink"
          >
            {count > 99 ? '99+' : count}
          </span>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        // Drawn at the end of the page, outside the app's own data-mode.
        data-mode={mode}
        onCloseAutoFocus={onCloseAutoFocus}
        className="w-[min(320px,calc(100vw-26px))] gap-0 overflow-hidden p-0 [&>[role=menuitem]]:min-h-12 [&>[role=menuitem]]:rounded-none [&>[role=menuitem]]:border-t [&>[role=menuitem]]:border-line-soft [&>[role=menuitem]]:px-[13px] [&>[role=menuitem]]:text-[0.8125rem] [&>[role=menuitem]]:data-highlighted:bg-paper"
      >
        <p className="m-0 bg-paper p-[13px] text-sm font-[720]">{text.label}</p>
        {rows.map((row) => (
          <DropdownMenuItem key={row.path} onSelect={go(row.path)}>
            {row.words}
          </DropdownMenuItem>
        ))}
        {line && <p className="m-0 p-[13px] text-[0.8125rem] text-muted-foreground">{line}</p>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
