import { type ReactNode, useEffect, useRef } from 'react';
import { openPlace } from '@/components/app-shell.tsx';
import type { ChatKey } from '@/components/chat/key-states.tsx';
import { Panda } from '@/components/deputy/panda.tsx';
import {
  PRACTICE_BOX,
  PracticeKey,
  PracticeProblem,
} from '@/components/interview/practice-parts.tsx';
import { APPLICATIONS_TAB } from '@/components/jobs/tabs.ts';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import type { Practice } from '@/lib/practice/kept.ts';
import type { PracticeState } from '@/lib/practice/use-practice.ts';

const text = copy.practicePage.summary;

/** After the last question: what went well, what to work on, and each question again. */
export function PracticeSummary({
  facts,
  found,
  practice: { questions, answers, points, notice },
  state,
}: {
  facts: ReactNode;
  found: ChatKey;
  practice: Practice;
  state: PracticeState;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const writing = state.busy === 'summary';
  const lists = [
    { title: text.well, items: points.well, dot: 'bg-green' },
    { title: text.work, items: points.work, dot: 'bg-orange' },
  ].filter(({ items }) => items.length > 0);
  // Not all of it came: a failure, or a page reloaded under it.
  const missing =
    !writing && (state.problem !== null || lists.length === 0 || notice !== undefined);
  return (
    <>
      <div className="grid justify-items-center gap-2 text-center">
        <div className="in-data-[mode=night]:[filter:drop-shadow(0_0_1px_rgb(243_239_230/0.95))]">
          <Panda pose="apply" className="size-28 sm:size-36" />
        </div>
        <h1
          ref={heading}
          tabIndex={-1}
          className="m-0 font-display text-2xl leading-tight font-medium tracking-[-0.03em] text-balance outline-none sm:text-[2rem]"
        >
          {text.title}
        </h1>
        <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{facts}</p>
      </div>
      {lists.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          {lists.map(({ title, items, dot }) => (
            <section key={title} aria-label={title} className={PRACTICE_BOX}>
              <h2 className="m-0 text-base font-[700]">{title}</h2>
              <ul className="m-0 grid list-none gap-3 p-0 text-[0.9375rem] leading-normal">
                {items.map((item) => (
                  <li key={item} className="grid grid-cols-[8px_minmax(0,1fr)] gap-3">
                    <span aria-hidden="true" className={`mt-2 size-2 rounded-full ${dot}`} />
                    <span className="[overflow-wrap:anywhere]">{item}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      {writing && <p className="m-0 text-center text-[0.9375rem] text-ink-soft">{text.writing}</p>}
      {missing && found.state !== 'ready' && (
        <PracticeKey
          found={found}
          onAgreed={() => {
            state.settle();
            heading.current?.focus();
          }}
        />
      )}
      {missing && found.state === 'ready' && (
        <div className="grid justify-items-center gap-3">
          {state.problem ? (
            <PracticeProblem problem={state.problem} />
          ) : (
            <p className="m-0 text-center text-[0.9375rem]">
              {notice && lists.length > 0 ? text.notices[notice] : text.missing}
            </p>
          )}
          <Button
            variant="outline"
            className="min-h-11"
            onClick={() => {
              // This button goes while it is asked again.
              heading.current?.focus();
              state.summarize();
            }}
          >
            {copy.chat.retry}
          </Button>
        </div>
      )}
      <section aria-labelledby="practice-each" className={PRACTICE_BOX}>
        <h2 id="practice-each" className="m-0 text-base font-[700]">
          {text.each}
        </h2>
        <ol className="m-0 grid list-none gap-0 p-0">
          {answers.map(({ text: answer, feedback }, at) => (
            <li
              key={questions[at]?.question}
              className="border-t border-line-soft py-3 first:border-t-0 [overflow-wrap:anywhere]"
            >
              <p className="m-0 text-[0.9375rem] leading-normal font-[650]">
                {questions[at]?.question}
              </p>
              <p className="m-0 mt-1 text-sm leading-normal text-ink-soft">
                {answer === null
                  ? text.skipped
                  : ((feedback.stronger ?? feedback.job ?? feedback.worked)?.trim() ??
                    fill(text.yours, { answer }))}
              </p>
            </li>
          ))}
        </ol>
      </section>
      <div className="grid justify-items-center gap-3 text-center">
        <div className="flex flex-wrap justify-center gap-2.5">
          <Button size="lg" onClick={state.clear}>
            {text.again}
          </Button>
          <Button asChild size="lg" variant="outline">
            <a
              href={APPLICATIONS_TAB.path}
              onClick={(event) => openPlace(event, APPLICATIONS_TAB.path)}
            >
              {text.done}
            </a>
          </Button>
        </div>
        <p className="m-0 max-w-[34rem] text-sm leading-normal text-ink-soft">{text.note}</p>
      </div>
    </>
  );
}
