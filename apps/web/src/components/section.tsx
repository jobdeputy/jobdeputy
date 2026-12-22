import type { ReactNode, Ref } from 'react';
import { cn } from '@/lib/utils.ts';

/** The prototype's card (`.task-surface`): a section, or a card of its own such as a company's. */
export const CARD_CLASS =
  '@container min-w-0 rounded-[34px] border border-line-soft bg-surface p-[21px] shadow-panel sm:p-[34px]';

/** A section's title (an h2). */
export const SECTION_TITLE_CLASS = 'm-0 text-xl font-[700] tracking-[-0.02em]';

/**
 * A page's section card (the round 7 prototype's `.task-surface`): its icon, its title (an h2,
 * `${id}-title`, which names the section) and a line under it (if any), then its content. `aside` sits at
 * the end of the title row (under it on a narrow card); `headingRef` makes the title focusable, for
 * a page that moves focus to it (the Résumés page, after a delete). The card itself takes `id`, so
 * a link can jump to it (#692: the Profile page's section links).
 */
export function Section({
  id,
  icon,
  title,
  line,
  aside,
  headingRef,
  children,
}: {
  id: string;
  icon: ReactNode;
  title: string;
  line?: string;
  aside?: ReactNode;
  headingRef?: Ref<HTMLHeadingElement>;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={cn(CARD_CLASS, 'scroll-mt-6')}>
      <div
        className={cn(
          'grid grid-cols-[44px_minmax(0,1fr)] gap-[21px]',
          // A title alone sits centred on its icon; with a line under it, at the icon's top.
          line ? 'items-start' : 'items-center',
          aside && 'gap-y-3 @lg:grid-cols-[44px_minmax(0,1fr)_auto]',
        )}
      >
        <span
          aria-hidden="true"
          className="grid size-11 place-items-center rounded-full bg-paper-deep text-ink-soft"
        >
          {icon}
        </span>
        <div className="grid gap-1">
          <h2
            id={`${id}-title`}
            ref={headingRef}
            tabIndex={headingRef ? -1 : undefined}
            className={cn(SECTION_TITLE_CLASS, 'outline-none')}
          >
            {title}
          </h2>
          {line && <p className="m-0 text-sm text-muted-foreground">{line}</p>}
        </div>
        {aside && <div className="col-start-2 @lg:col-start-auto">{aside}</div>}
      </div>
      {children}
    </section>
  );
}
