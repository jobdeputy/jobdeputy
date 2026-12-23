import type { AppPage } from '@/components/app-shell.tsx';
import { followLink } from '@/lib/router.ts';
import { cn } from '@/lib/utils.ts';

/**
 * The tab row of a place in the menu with more than one page (the round 7 prototype's `.tabs`):
 * Jobs (#52) and You (#853). A tab is a page at its own address, so it is a link (marked
 * `aria-current`), not an ARIA tab: the tab shown sits on the surface with a green bottom edge (a
 * border, so it survives forced colours); the row wraps on a narrow phone.
 */
export function PlaceTabs({
  label,
  tabs,
  path,
}: {
  label: string;
  tabs: readonly AppPage[];
  /** The address of the tab shown. */
  path: string;
}) {
  return (
    <nav aria-label={label}>
      <ul className="m-0 flex min-w-0 list-none flex-wrap gap-1 p-0">
        {tabs.map((tab) => {
          const isCurrent = tab.path === path;
          return (
            <li key={tab.path}>
              <a
                href={tab.path}
                aria-current={isCurrent ? 'page' : undefined}
                onClick={(event) => followLink(event, tab.path)}
                className={cn(
                  'inline-flex min-h-11 items-center rounded-[11px] border border-b-3 border-transparent px-[13px] text-sm font-[650] whitespace-nowrap text-muted-foreground no-underline transition-colors duration-180 outline-none hover:bg-surface hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-green focus-visible:outline-solid',
                  isCurrent && 'border-line border-b-green bg-surface font-[700] text-ink',
                )}
              >
                {tab.label}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
