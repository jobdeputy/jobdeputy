import type { ReactNode } from 'react';
import { ExternalIcon } from '@/components/icons.tsx';
import { type Fact, FactLine, factOf } from '@/components/jobs/fact-line.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';

/** #855: one thing on the Dashboard: the job, a line about it, and its one button. */
export interface TodoItemProps {
  title: string;
  company: string;
  /** The posting, for a job the person doesn't have yet (nothing here shows it to them). */
  href?: string | undefined;
  /** After the company: what it is, or facts about the job. */
  facts: Fact[];
  /** After them, each on its own: New, how well it fits. */
  marks?: ReactNode;
  /** A credit its source requires. */
  credit?: string | undefined;
  /** The button's words; read out with the job they are for. */
  action: string;
  /** The page's one filled button: its first item's. */
  main: boolean;
  pending?: boolean;
  pendingLabel?: string;
  /** Not now (another is being kept): it stays in reach of the keyboard. */
  blocked?: boolean;
  /** The button opens a job's pane (else it acts here). */
  opens?: boolean;
  /** What came of its button, where that is done here. */
  note?: ReactNode;
  onAct: () => void;
}

export function TodoItem({
  title,
  company,
  href,
  facts,
  marks,
  credit,
  action,
  main,
  pending = false,
  pendingLabel,
  blocked = false,
  opens = true,
  note,
  onAct,
}: TodoItemProps) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t border-line py-4 first:border-t-0 first:pt-0 last:pb-0">
      <div className="grid min-w-0 flex-[1_1_260px] gap-1">
        <h3 className="m-0 text-base font-[650] text-ink [overflow-wrap:anywhere]">
          {href ? (
            <a
              href={href}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-6 items-center gap-1.5 text-ink"
            >
              {title}
              <ExternalIcon className="size-4 shrink-0" />
              <span className="sr-only">{copy.matchesPage.firstJobs.newTab}</span>
            </a>
          ) : (
            title
          )}
        </h3>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p className="m-0 min-w-0 text-sm text-ink-soft [overflow-wrap:anywhere]">
            <FactLine facts={[...factOf('company', company), ...facts]} />
          </p>
          {marks}
        </div>
        {credit && <p className="m-0 text-xs text-ink-soft">{credit}</p>}
      </div>
      <Button
        variant={main ? 'default' : 'outline'}
        className="min-h-11"
        aria-label={fill(copy.applicationsPage.list.next.name, { next: action, title, company })}
        aria-haspopup={opens ? 'dialog' : undefined}
        pending={pending}
        {...(pendingLabel ? { pendingLabel } : {})}
        aria-disabled={blocked || undefined}
        onClick={blocked ? undefined : onAct}
      >
        {action}
      </Button>
      {note}
    </li>
  );
}
