import { type ReactNode, useCallback, useState } from 'react';
import { ChevronDownIcon } from '@/components/icons.tsx';
import { CARD_CLASS, SECTION_TITLE_CLASS } from '@/components/section.tsx';
import { copy, fill } from '@/copy/index.ts';
import { cn } from '@/lib/utils.ts';
import type { FactRow } from './group.tsx';
import { EditingIn, ShowsEmpty } from './section-context.ts';

/** How much of a section is filled in. */
export interface Filled {
  filled: number;
  total: number;
}

/** A section's rows, counted: how many there are, and how many have something saved. */
export function stateOf(...groups: readonly (readonly FactRow[])[]): Filled {
  const rows = groups.flat();
  return { filled: rows.filter(([, value]) => value?.length).length, total: rows.length };
}

/**
 * #856: a section of the Profile page, closed until it is wanted: its heading says in a few words
 * what is inside ("5 of 13 filled", or `state`). Open, it shows what is filled in; one line, "8
 * more you can add", brings out the rest (#674: everything stays in reach). What is inside stays
 * mounted while it is closed, so a form left open keeps what was typed, and the heading says it
 * isn't saved. `id` is its address on the page (`/profile#skills`, `useSectionAtHash`).
 */
export function ProfileSection({
  id,
  icon,
  title,
  line,
  state,
  filled = 0,
  total = 0,
  children,
}: {
  id: string;
  icon: ReactNode;
  title: string;
  line: string;
  /** What the heading says, in place of how much is filled in. */
  state?: string | undefined;
  children: ReactNode;
} & Partial<Filled>) {
  const text = copy.profilePage.section;
  const [showsEmpty, setShowsEmpty] = useState(false);
  const [editing, setEditing] = useState<readonly string[]>([]);
  const editingIn = useCallback(
    (group: string, on: boolean) =>
      setEditing((all) => [...all.filter((each) => each !== group), ...(on ? [group] : [])]),
    [],
  );
  const count = { filled: String(filled), total: String(total) };
  const empty = total - filled;
  const said =
    editing.length > 0 ? text.unsaved : (state ?? (total > 0 ? fill(text.filled, count) : ''));
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className={cn(CARD_CLASS, 'scroll-mt-6 p-0 sm:p-0')}
    >
      <details className="group/section min-w-0">
        <summary className="flex cursor-pointer list-none items-center gap-[13px] rounded-[34px] px-[21px] py-[13px] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:gap-[21px] sm:px-[34px] sm:py-4 [&::-webkit-details-marker]:hidden">
          <span
            aria-hidden="true"
            className="grid size-11 shrink-0 place-items-center rounded-full bg-paper-deep text-ink-soft"
          >
            {icon}
          </span>
          <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-[21px] gap-y-0.5">
            <h2 id={`${id}-title`} className={cn(SECTION_TITLE_CLASS, 'text-lg')}>
              {title}
            </h2>
            {said && (
              <span
                data-slot="section-state"
                className="min-w-0 text-sm wrap-anywhere text-muted-foreground"
              >
                {said}
              </span>
            )}
          </span>
          <span
            aria-hidden="true"
            className="shrink-0 -rotate-90 text-ink-soft transition-transform duration-180 group-open/section:rotate-0 motion-reduce:transition-none"
          >
            <ChevronDownIcon />
          </span>
        </summary>
        <div className="px-[21px] pb-[21px] sm:px-[34px] sm:pb-[34px]">
          <p className="m-0 text-sm text-muted-foreground">{line}</p>
          {empty > 0 && (
            <button
              type="button"
              aria-expanded={showsEmpty}
              onClick={() => setShowsEmpty(!showsEmpty)}
              className="mt-2 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-[14px] border-0 bg-transparent p-0 text-left text-sm font-[650] text-ink outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <span
                aria-hidden="true"
                className={cn('shrink-0 text-ink-soft', !showsEmpty && '-rotate-90')}
              >
                <ChevronDownIcon />
              </span>
              {fill(filled > 0 ? text.more : text.allEmpty, { count: String(empty) })}
            </button>
          )}
          <EditingIn.Provider value={editingIn}>
            <ShowsEmpty.Provider value={showsEmpty}>{children}</ShowsEmpty.Provider>
          </EditingIn.Provider>
        </div>
      </details>
    </section>
  );
}
