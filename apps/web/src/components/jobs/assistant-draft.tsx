import { type ReactNode, useId, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import type { CoverLetter } from '@/lib/api/cover-letters.ts';
import { chooseDraft } from '@/lib/api/drafts.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';
import type { Tailoring } from '@/lib/api/tailorings.ts';

const text = copy.matchesPage.draft;

/**
 * #287: an assistant's draft in the job pane, under the person's own résumé or letter: who drafted
 * it and when, that their reading is the check, then its actions (Preview, Download, Use this
 * draft) and what they said. An article named by its title, so its buttons are told apart from
 * the section's own by where they are as well as by their names.
 */
export function DraftCard({
  title,
  lines,
  actions,
  alerts,
  onGone,
}: {
  title: string;
  lines: ReactNode[];
  actions: ReactNode;
  /** What its actions said (a download that failed). A Use refusal is the section's. */
  alerts?: ReactNode;
  /**
   * Called when the card goes while it holds the focus (used, or no longer offered once the lists
   * are read again): the section moves it to its heading, rather than lose it to the page.
   */
  onGone?: () => void;
}) {
  const id = useId();
  const card = useRef<HTMLElement>(null);
  const gone = useRef(onGone);
  gone.current = onGone;
  // A layout effect's cleanup runs while the card is still in the page: it can tell where focus is.
  useLayoutEffect(
    () => () => {
      if (card.current?.contains(document.activeElement)) gone.current?.();
    },
    [],
  );
  return (
    <article
      ref={card}
      aria-labelledby={id}
      className="grid gap-3 rounded-[14px] border border-line p-3 sm:p-4"
    >
      <div className="grid gap-1">
        <p id={id} className="m-0 text-sm font-[700] text-ink">
          {title}
        </p>
        {lines.map((line, at) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the lines never move.
          <p key={at} className="m-0 text-sm text-muted-foreground">
            {line}
          </p>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">{actions}</div>
      {alerts}
    </article>
  );
}

/** Use this draft: its own words while it is sent, and what it is for read after them. */
export function UseDraftButton({
  pending,
  of,
  onClick,
}: {
  pending: boolean;
  /** Read after the words (not shown): whose draft, and of what. */
  of: string;
  onClick: () => void;
}) {
  return (
    <Button
      variant="outline"
      pending={pending}
      pendingLabel={
        <>
          {text.using}
          <span className="sr-only"> {of}</span>
        </>
      }
      onClick={onClick}
    >
      {text.use}
      <span className="sr-only"> {of}</span>
    </Button>
  );
}

/**
 * Use this draft, sent once at a time: `onUsed` gets the version as the API answers it (now the
 * person's); a refusal goes to `onRefused`, which the section says in its own alert (outside the
 * card, which may go once the lists are read again), and `onSettled` reads the lists again either
 * way (a lost answer may have used it).
 */
export function useChooseDraft({
  letter,
  name,
  onUsed,
  onRefused,
  onSettled,
}: {
  letter: boolean;
  /** The assistant's name, as said mid-sentence. */
  name: string;
  onUsed: (used: Tailoring | CoverLetter) => void;
  onRefused: (words: string) => void;
  onSettled: () => void;
}) {
  const api = useApi();
  const [using, setUsing] = useState(false);
  async function use(documentId: string) {
    if (using) return;
    setUsing(true);
    try {
      const answer = await chooseDraft(api, documentId);
      const used = letter ? answer.coverLetter : answer.tailoring;
      if (used) onUsed(used);
    } catch (error) {
      onRefused(refusalOf(error, letter, name));
    } finally {
      setUsing(false);
      onSettled();
    }
  }
  return { using, use };
}

/** Why a draft wasn't used (apps/api/src/draft-use.ts codes). */
function refusalOf(error: unknown, letter: boolean, name: string): string {
  if (!(error instanceof ApiError)) return text.failed;
  switch (error.code) {
    case 'base_changed':
      return fill(letter ? text.baseChangedLetter : text.baseChanged, { name });
    case 'superseded':
      return text.superseded;
    case 'no_jobs':
      return letter ? text.noJobsLetter : text.noJobs;
    case 'not_ready':
      return text.notReady;
    case 'try-again':
      return text.tryAgain;
  }
  if (error.kind === 'unsure') return text.unsure;
  return error.kind === 'offline' ? text.offline : text.failed;
}
