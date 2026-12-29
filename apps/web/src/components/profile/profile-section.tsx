import { type ReactNode, useCallback, useState } from 'react';
import { CARD_CLASS } from '@/components/section.tsx';
import { copy, fill } from '@/copy/index.ts';
import { cn } from '@/lib/utils.ts';
import type { FactRow } from './group.tsx';
import { useDetails } from './profile-details.ts';
import { EditingIn, ShowsEmpty } from './section-context.ts';

/** #1241: the Profile page's own sections' addresses (`profile-page.tsx`). */
const PAGE_SECTION_IDS = new Set(['looking', 'about', 'answers']);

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
  bare = false,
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
  /** #1241: its groups only, inside a section of the page that holds several parts. */
  bare?: boolean;
  children: ReactNode;
} & Partial<Filled>) {
  const text = copy.profilePage.section;
  const [editing, setEditing] = useState<readonly string[]>([]);
  const editingIn = useCallback(
    (group: string, on: boolean) =>
      setEditing((all) => [...all.filter((each) => each !== group), ...(on ? [group] : [])]),
    [],
  );
  const count = { filled: String(filled), total: String(total) };
  const said =
    editing.length > 0 ? text.unsaved : (state ?? (total > 0 ? fill(text.filled, count) : ''));
  // The prototype's mark: this section still misses a detail forms or the search need.
  const needs = (useDetails() ?? []).some(
    (each) => each.section === id && each.required && !each.done,
  );
  if (bare)
    return (
      // A part keeps its own address (`/profile#search`, `#skills`), unless the page's section
      // it sits in already has it: one id once.
      <div id={PAGE_SECTION_IDS.has(id) ? undefined : id} className="grid min-w-0 scroll-mt-24">
        {/* The page's section around it hears its open forms: its heading says Not saved yet. */}
        {children}
      </div>
    );
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={cn(CARD_CLASS, 'scroll-mt-24')}>
      <div className="flex items-start gap-[13px] sm:gap-[21px]">
        <span
          aria-hidden="true"
          className="grid size-11 shrink-0 place-items-center rounded-full bg-paper-deep text-ink-soft"
        >
          {icon}
        </span>
        <div className="grid min-w-0 flex-1 gap-1.5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <h2
              id={`${id}-title`}
              className="m-0 font-display text-[clamp(1.5rem,3vw,1.875rem)] leading-tight font-medium tracking-[-0.04em]"
            >
              {title}
            </h2>
            {/* An open form first: what is typed and not saved matters most. */}
            {needs && editing.length === 0 ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-orange bg-orange-soft px-2.5 py-0.5 text-[0.75rem] font-[650] text-ink">
                <span
                  aria-hidden
                  className="grid size-3.5 place-items-center rounded-full bg-orange text-[0.5625rem] font-[800] text-white"
                >
                  !
                </span>
                {copy.profilePage.overview.missing}
              </span>
            ) : (
              said && (
                <span
                  data-slot="section-state"
                  className="rounded-full bg-muted px-2.5 py-0.5 text-[0.75rem] font-[650] text-ink-soft"
                >
                  {said}
                </span>
              )
            )}
          </div>
          <p className="m-0 text-[0.9375rem] text-muted-foreground">{line}</p>
        </div>
      </div>
      <EditingIn.Provider value={editingIn}>
        <ShowsEmpty.Provider value={true}>{children}</ShowsEmpty.Provider>
      </EditingIn.Provider>
    </section>
  );
}
