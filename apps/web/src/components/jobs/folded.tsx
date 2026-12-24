import type { ReactNode } from 'react';
import { cn } from '@/lib/utils.ts';

/**
 * #854: a part of the job pane kept closed under its name, with how it stands (`note`) beside it,
 * so the pane's one next step stands out and everything else is one press away.
 */
export function Folded({
  title,
  note,
  plain = false,
  open = false,
  children,
}: {
  /** Its heading (kept in the summary, so it names the section open or closed). */
  title: ReactNode;
  note?: ReactNode;
  /** Without a box of its own: inside another one. */
  plain?: boolean;
  /** Starts open (#1024); the person opens and closes it from there. */
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <details
      open={open}
      className={cn('group/folded min-w-0', plain ? '-my-1' : 'rounded-[14px] border border-line')}
    >
      <summary
        className={cn(
          'flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-0.5 rounded-[14px] py-2 text-sm outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid [&::-webkit-details-marker]:hidden',
          !plain && 'px-3',
        )}
      >
        <span
          aria-hidden="true"
          className="text-ink-soft transition-transform duration-180 group-open/folded:rotate-90 motion-reduce:transition-none"
        >
          ▸
        </span>
        {title} {note && <span className="ms-auto text-sm text-muted-foreground">{note}</span>}
      </summary>
      <div className={cn('grid gap-4 pt-1 pb-3', !plain && 'px-3')}>{children}</div>
    </details>
  );
}
