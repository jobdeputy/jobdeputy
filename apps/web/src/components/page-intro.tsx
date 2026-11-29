import { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils.ts';

/**
 * A page's (or a set-up step's) heading: its eyebrow, its title (which takes focus when it comes
 * on, so the change is announced; `id` names its section) and its introduction. `compact` (#121:
 * the jobs tabs, where the tab already names the page) drops the eyebrow and draws the title
 * smaller, so the list starts higher.
 */
export function PageIntro({
  id,
  eyebrow,
  title,
  intro,
  compact = false,
}: {
  id: string;
  title: string;
  intro: string;
} & (
  | { eyebrow: string; compact?: false }
  // Compact: no eyebrow (the jobs tabs, where the tab names the page).
  | { eyebrow?: never; compact: true }
)) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <div className={compact ? 'grid gap-1' : 'grid gap-2'}>
      {!compact && eyebrow && (
        <p className="m-0 flex items-center gap-2 text-xs font-[750] tracking-[0.12em] uppercase before:block before:h-[3px] before:w-[13px] before:rounded-full before:bg-green">
          {eyebrow}
        </p>
      )}
      <h1
        id={id}
        tabIndex={-1}
        ref={heading}
        className={cn(
          'm-0 font-display font-medium text-balance outline-none',
          compact
            ? 'text-[1.75rem] leading-tight tracking-[-0.04em]'
            : 'text-[clamp(2.25rem,8vw,3rem)] leading-none tracking-[-0.05em]',
        )}
      >
        {title}
      </h1>
      <p className={cn('m-0 text-muted-foreground', compact ? 'text-sm' : 'text-[0.9375rem]')}>
        {intro}
      </p>
    </div>
  );
}
