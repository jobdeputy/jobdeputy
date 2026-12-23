import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { CARD_CLASS, SECTION_TITLE_CLASS } from '@/components/section.tsx';
import { copy, fill } from '@/copy/index.ts';
import { useApplicant, useSearchPreferences } from '@/lib/api/answers.ts';
import type { Profile } from '@/lib/api/profile.ts';
import { useRoles } from '@/lib/api/roles.ts';
import { cn } from '@/lib/utils.ts';
import { QUESTIONS, type Question } from './help-questions.tsx';

/**
 * #856: "A few things that would help your deputy": what it doesn't know yet, one question at a
 * time (`QUESTIONS`, the most useful first), answered here with the row's own control and save.
 * Save and Skip both go on to the next; a skipped one is asked again on another visit. Nothing to
 * ask: not shown.
 *
 * The question on screen stays until the person saves or skips it once they have touched it, even
 * if its answer arrives meanwhile (from its section below, or partway through its own save).
 */
export function HelpBlock({ profile, say }: { profile: Profile; say: (words: string) => void }) {
  const text = copy.profilePage.help;
  const roles = useRoles();
  const search = useSearchPreferences();
  const applicant = useApplicant();
  const [passed, setPassed] = useState<readonly string[]>([]);
  const [touched, setTouched] = useState<Question['id'] | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // All of them first: the questions come up in order, and the count doesn't change by itself.
  if (roles.isPending || search.isPending || applicant.isPending) return null;
  const saved = {
    profile,
    roles: roles.data,
    search: search.data,
    applicant: applicant.data,
  };
  const waiting = QUESTIONS.filter((each) => each.missing(saved) && !passed.includes(each.id));
  const shown = QUESTIONS.find(({ id }) => id === touched) ?? waiting[0];
  if (!shown && passed.length === 0) return null;
  const all = QUESTIONS.filter(
    (each) => each === shown || passed.includes(each.id) || waiting.includes(each),
  );
  const countOf = (question: Question) =>
    fill(text.count, { at: String(all.indexOf(question) + 1), total: String(all.length) });

  function goOn(from: Question, done: string) {
    const next = waiting.find((each) => each !== from);
    // Drawn first, so focus lands on the next question's heading.
    flushSync(() => {
      setPassed([...passed, from.id]);
      setTouched(null);
    });
    heading.current?.focus();
    say(
      next
        ? `${done} ${countOf(next)}: ${text.questions[next.id].title}`
        : `${done} ${text.doneTitle}`,
    );
  }

  return (
    <section aria-labelledby="help-title" className={CARD_CLASS}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-[21px] gap-y-1">
        <h2 id="help-title" className={cn(SECTION_TITLE_CLASS, 'min-w-0 text-pretty')}>
          {text.title}
        </h2>
        {shown && (
          <p className="m-0 shrink-0 text-sm text-muted-foreground" data-slot="help-count">
            {countOf(shown)}
          </p>
        )}
      </div>
      {shown ? (
        <div
          key={shown.id}
          className="mt-[13px] grid min-w-0 gap-[13px]"
          onChangeCapture={() => setTouched(shown.id)}
          onSubmitCapture={() => setTouched(shown.id)}
        >
          <div className="grid gap-1">
            <h3
              id="help-question"
              ref={heading}
              tabIndex={-1}
              className="m-0 text-base font-[700] text-pretty outline-none"
            >
              {text.questions[shown.id].title}
            </h3>
            <p className="m-0 text-sm text-muted-foreground">{text.questions[shown.id].why}</p>
          </div>
          {shown.form(saved, {
            labelledBy: 'help-question',
            onSaved: () => goOn(shown, text.saved),
            onSkip: () => goOn(shown, text.skipped),
          })}
        </div>
      ) : (
        <div className="mt-[13px] grid gap-1">
          <h3 ref={heading} tabIndex={-1} className="m-0 text-base font-[700] outline-none">
            {text.doneTitle}
          </h3>
          <p className="m-0 text-sm text-muted-foreground">{text.doneLine}</p>
        </div>
      )}
    </section>
  );
}
