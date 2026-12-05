import type { ReactNode } from 'react';
import { SECTION_TITLE_CLASS } from '@/components/section.tsx';

/** A link inside a public page's text (the privacy policy, help): underlined, ink-coloured. */
export const TEXT_LINK_CLASS =
  'text-ink underline decoration-line-strong underline-offset-3 hover:decoration-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid';

export interface Question {
  /** The item's anchor (`#id`), and `${id}-title` for its heading. */
  id: string;
  /** The question (an h2). */
  title: string;
  /** The short answer, always shown. */
  summary: ReactNode;
  /** The rest, folded under "Read more"; none means nothing to fold. */
  details?: ReactNode;
  /** Show the details open at first (help's main steps). */
  open?: boolean;
}

/**
 * #304: the public pages' long-form layout, after Starlink's global privacy policy: a numbered list
 * of questions, the number in the margin, each with a short answer and its details folded under
 * "Read more". The privacy policy and the help page both use it, so they read the same.
 */
export function QuestionList({
  label,
  readMore,
  questions,
}: {
  /** The list's accessible name. */
  label: string;
  /** The fold's label. */
  readMore: string;
  questions: readonly Question[];
}) {
  return (
    <ol aria-label={label} className="m-0 grid max-w-[72ch] list-none gap-8 p-0">
      {questions.map((question, index) => (
        <li
          key={question.id}
          id={question.id}
          aria-labelledby={`${question.id}-title`}
          className="grid scroll-mt-6 grid-cols-[2rem_minmax(0,1fr)] gap-x-2 text-[0.9375rem] leading-relaxed sm:grid-cols-[2.5rem_minmax(0,1fr)]"
        >
          <span
            aria-hidden="true"
            className={`${SECTION_TITLE_CLASS} text-muted-foreground tabular-nums`}
          >
            {index + 1}.
          </span>
          <div className="grid min-w-0 gap-3">
            <h2 id={`${question.id}-title`} className={SECTION_TITLE_CLASS}>
              {question.title}
            </h2>
            <div className="grid gap-3">{question.summary}</div>
            {question.details ? (
              <details open={question.open}>
                <summary className="w-fit cursor-pointer font-[650] text-ink underline decoration-line-strong underline-offset-3 hover:decoration-ink">
                  {readMore}
                </summary>
                <div className="mt-3 grid gap-3">{question.details}</div>
              </details>
            ) : null}
          </div>
        </li>
      ))}
    </ol>
  );
}
