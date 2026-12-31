import { useState } from 'react';
import { menuItemClass } from '@/components/app-shell.tsx';
import { FlagIcon, HelpIcon } from '@/components/icons.tsx';
import { HELP_PATH } from '@/components/public/public-paths.ts';
import { ReportProblemSheet } from '@/components/report-problem.tsx';
import { copy } from '@/copy/index.ts';
import { FROM_MD, useMedia } from '@/lib/use-media.ts';
import { cn } from '@/lib/utils.ts';

const text = copy.sideMenu;

/**
 * #1204: the side menu's foot, from md up: Help and Report a problem. #1216: Settings is in the
 * account menu only. On a phone the menu is a bar with no room for these: the account menu has them.
 */
export function SideFoot({ closed = false }: { closed?: boolean }) {
  const [reporting, setReporting] = useState(false);
  const side = useMedia(FROM_MD);
  return (
    <>
      {side && (
        <div className="grid gap-[4px]">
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
        </div>
      )}
      {/* Whatever the width: a report being written stays when a tablet is turned. */}
      <ReportProblemSheet open={reporting} onOpenChange={setReporting} />
    </>
  );
}
