import { type ReactNode, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MoreButton } from '@/components/jobs/more-button.tsx';
import { postingBlocks } from '@/components/jobs/posting-blocks.ts';
import { PostingSections } from '@/components/jobs/posting-sections.tsx';
import { copy } from '@/copy/index.ts';
import type { Job } from '@/lib/api/jobs.ts';
import { cn } from '@/lib/utils.ts';

const text = copy.jobsPage.preview;

/**
 * The posting's own words: plain text as text (never markup). #1024: in sections when its
 * headings are known (`postingBlocks`), else its first 10 lines; the whole of it, its lines kept,
 * is one press away either way.
 */
export function Posting({ job }: { job: Job }) {
  const { description, title } = job;
  const inBlocks = useMemo(
    () => (description === undefined ? null : postingBlocks(description, title)),
    [description, title],
  );
  if (description === undefined) {
    return <p className="m-0 text-sm text-muted-foreground">{text.postingNone}</p>;
  }
  return (
    <div className="grid justify-items-start gap-2">
      <Words
        description={description}
        sections={inBlocks && <PostingSections blocks={inBlocks} />}
      />
      {job.descriptionTruncated && (
        <p className="m-0 text-sm text-muted-foreground">{text.postingCut}</p>
      )}
    </div>
  );
}

/** The posting short (its `sections`, else its first 10 lines), with the button for all of it. */
function Words({ description, sections }: { description: string; sections: ReactNode }) {
  const [whole, setWhole] = useState(false);
  // #121: shown to 10 lines; the toggle only when that really hides some (measured as drawn,
  // so the sheet's width counts), checked again when the width changes.
  const [cut, setCut] = useState(false);
  const words = useRef<HTMLDivElement>(null);
  // Set by Show less: once drawn shorter, the posting's start is brought into view.
  const back = useRef(false);
  const id = useId();
  const inSections = Boolean(sections);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new text is measured again.
  useLayoutEffect(() => {
    const shown = words.current;
    if (!shown || whole) return;
    if (back.current) {
      back.current = false;
      shown.scrollIntoView?.({ block: 'nearest' });
    }
    if (inSections) return;
    const check = () => setCut(shown.scrollHeight > shown.clientHeight + 1);
    check();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(check);
    watch.observe(shown);
    return () => watch.disconnect();
  }, [whole, description, inSections]);
  return (
    <>
      {inSections && !whole ? (
        <div id={id} ref={words} className="w-full min-w-0">
          {sections}
        </div>
      ) : (
        <div
          id={id}
          ref={words}
          className={cn(
            'text-sm whitespace-pre-line text-ink-soft [overflow-wrap:anywhere]',
            !whole && 'line-clamp-10',
          )}
        >
          {description}
        </div>
      )}
      {(inSections || cut || whole) && (
        <MoreButton
          open={whole}
          controls={id}
          onClick={() => {
            // Shown less: back to the posting's start, not left far below it.
            back.current = whole;
            setWhole((was) => !was);
          }}
        >
          {whole ? text.postingLess : text.postingMore}
        </MoreButton>
      )}
    </>
  );
}
