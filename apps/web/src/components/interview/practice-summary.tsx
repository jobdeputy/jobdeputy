import { type ReactNode, useEffect, useRef } from 'react';
import { openPlace } from '@/components/app-shell.tsx';
import { Panda } from '@/components/deputy/panda.tsx';
import { SAMPLE_QUESTIONS, SAMPLE_SUMMARY } from '@/components/interview/sample.ts';
import { APPLICATIONS_TAB } from '@/components/jobs/tabs.ts';
import { Button } from '@/components/ui/button.tsx';
import { copy } from '@/copy/index.ts';

const text = copy.practicePage.summary;

const BOX =
  'grid min-w-0 content-start gap-3 rounded-[22px] border border-line-soft bg-surface p-5 shadow-panel sm:p-6';

/** After the last question: what went well, what to work on, and each question again. */
export function PracticeSummary({
  facts,
  answers,
  onAgain,
}: {
  facts: ReactNode;
  answers: readonly (string | null)[];
  onAgain: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  // The mock-up opened straight here has no answers: it shows every question as answered.
  const shown = answers.length > 0 ? SAMPLE_QUESTIONS.slice(0, answers.length) : SAMPLE_QUESTIONS;
  const lists = [
    { title: text.well, items: SAMPLE_SUMMARY.well, dot: 'bg-green' },
    { title: text.work, items: SAMPLE_SUMMARY.work, dot: 'bg-orange' },
  ];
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
      <div className="grid gap-4 sm:grid-cols-2">
        {lists.map(({ title, items, dot }) => (
          <section key={title} aria-label={title} className={BOX}>
            <h2 className="m-0 text-base font-[700]">{title}</h2>
            <ul className="m-0 grid list-none gap-3 p-0 text-[0.9375rem] leading-normal">
              {items.map((item) => (
                <li key={item} className="grid grid-cols-[8px_minmax(0,1fr)] gap-3">
                  <span aria-hidden="true" className={`mt-2 size-2 rounded-full ${dot}`} />
                  {item}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <section aria-labelledby="practice-each" className={BOX}>
        <h2 id="practice-each" className="m-0 text-base font-[700]">
          {text.each}
        </h2>
        <ol className="m-0 grid list-none gap-0 p-0">
          {shown.map((each, index) => (
            <li key={each.question} className="border-t border-line-soft py-3 first:border-t-0">
              <p className="m-0 text-[0.9375rem] leading-normal font-[650]">{each.question}</p>
              <p className="m-0 mt-1 text-sm leading-normal text-ink-soft">
                {answers.length > 0 && !answers[index] ? text.skipped : each.stronger}
              </p>
            </li>
          ))}
        </ol>
      </section>
      <div className="grid justify-items-center gap-3 text-center">
        <div className="flex flex-wrap justify-center gap-2.5">
          <Button size="lg" onClick={onAgain}>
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
