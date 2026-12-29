import { type ReactNode, useState, useSyncExternalStore } from 'react';
import { menuItemClass, SETTINGS } from '@/components/app-shell.tsx';
import { FlagIcon, HelpIcon } from '@/components/icons.tsx';
import { HELP_PATH } from '@/components/public/public-paths.ts';
import { ReportProblemSheet } from '@/components/report-problem.tsx';
import { copy } from '@/copy/index.ts';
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
const _ART = { finding: 'search', found: 'report', ready: 'idle' } as const;
