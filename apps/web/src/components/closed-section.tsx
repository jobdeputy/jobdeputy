import type { ReactNode, Ref } from 'react';
import { ChevronDownIcon } from '@/components/icons.tsx';

/**
 * #851: a page's section that starts closed: its title is all it takes until the person opens it
 * (`<details>`, so it works from the keyboard and with a screen reader by itself). The title is an
 * h2 (`${id}-title`, which names the section); `headingRef` makes it focusable, for a section that
 * moves focus to it.
 */
export function ClosedSection({
  id,
  title,
  line,
  headingRef,
  children,
}: {
  id: string;
  title: string;
  line?: string;
  headingRef?: Ref<HTMLHeadingElement>;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="min-w-0">
      <details className="group @container min-w-0 rounded-[21px] border border-line-soft bg-surface">
        <summary className="flex min-h-13 cursor-pointer list-none items-center justify-between gap-4 rounded-[21px] px-[21px] py-3 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:px-[34px] [&::-webkit-details-marker]:hidden">
          <h2
            id={`${id}-title`}
            ref={headingRef}
            tabIndex={headingRef ? -1 : undefined}
            className="m-0 min-w-0 text-base font-[700] tracking-[-0.01em] outline-none"
          >
            {title}
          </h2>
          <ChevronDownIcon className="size-5 shrink-0 text-ink-soft transition-transform duration-180 group-open:rotate-180 motion-reduce:transition-none" />
        </summary>
        <div className="px-[21px] pt-1 pb-[21px] sm:px-[34px] sm:pb-[34px]">
          {line && <p className="m-0 text-sm text-muted-foreground">{line}</p>}
          {children}
        </div>
      </details>
    </section>
  );
}
