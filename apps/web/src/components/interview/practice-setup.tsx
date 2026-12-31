import { PRACTICE_QUESTIONS } from '@jobdeputy/shared/practice';
import { useEffect, useRef } from 'react';
import { AI_MODEL_PATH, openPlace } from '@/components/app-shell.tsx';
import type { ChatKey } from '@/components/chat/key-states.tsx';
import { Panda } from '@/components/deputy/panda.tsx';
import {
  PRACTICE_BOX,
  PracticeKey,
  PracticeProblem,
  resumeUsed,
} from '@/components/interview/practice-parts.tsx';
import { PRACTICE_PAGE } from '@/components/jobs/tabs.ts';
import { TEXT_LINK_CLASS } from '@/components/public/question-list.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import { companyName, type JobSummary } from '@/lib/api/jobs.ts';
import type { PracticeState } from '@/lib/practice/use-practice.ts';

const text = copy.practicePage;

/** Before it starts: what the questions are made from, what to expect, and what the key needs. */
export function PracticeSetup({
  job,
  found,
  state,
}: {
  job: JobSummary;
  found: ChatKey;
  state: PracticeState;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const madeFrom = [
    [text.table.job, job.title],
    [text.table.company, companyName(job)],
    [text.table.resume, resumeUsed(job)],
  ];
  return (
    <>
      <a
        href={PRACTICE_PAGE.path}
        onClick={(event) => openPlace(event, PRACTICE_PAGE.path)}
        className={`${TEXT_LINK_CLASS} inline-flex min-h-11 w-fit items-center text-sm font-[650]`}
      >
        {text.back}
      </a>
      <div className="grid justify-items-center gap-2 text-center">
        <div className="in-data-[mode=night]:[filter:drop-shadow(0_0_1px_rgb(243_239_230/0.95))]">
          <Panda pose="setup" alive wave className="size-24 sm:size-28" />
        </div>
        <h1
          ref={heading}
          tabIndex={-1}
          className="m-0 font-display text-2xl leading-tight font-medium tracking-[-0.03em] text-balance outline-none [overflow-wrap:anywhere] sm:text-[2rem]"
        >
          {fill(text.setup.title, { company: companyName(job) })}
        </h1>
        <p className="m-0 max-w-[34rem] text-[0.9375rem] leading-normal text-ink-soft">
          {text.setup.line}
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <section aria-labelledby="practice-from" className={PRACTICE_BOX}>
          <h2 id="practice-from" className="m-0 text-base font-[700]">
            {text.setup.from}
          </h2>
          <dl className="m-0 grid gap-3 text-sm">
            {madeFrom.map(([name, value]) => (
              <div key={name} className="grid gap-0.5">
                <dt className="text-muted-foreground">{name}</dt>
                <dd className="m-0 font-[650] [overflow-wrap:anywhere]">{value}</dd>
              </div>
            ))}
          </dl>
        </section>
        <section aria-labelledby="practice-expect" className={PRACTICE_BOX}>
          <h2 id="practice-expect" className="m-0 text-base font-[700]">
            {text.setup.expect}
          </h2>
          <ul className="m-0 grid list-none content-start gap-3 p-0 text-sm leading-normal">
            {text.setup.points.map((point) => (
              <li key={point} className="grid grid-cols-[8px_minmax(0,1fr)] gap-3">
                <span aria-hidden="true" className="mt-[7px] size-2 rounded-full bg-green" />
                {fill(point, { n: String(PRACTICE_QUESTIONS) })}
              </li>
            ))}
          </ul>
        </section>
      </div>
      <Start found={found} state={state} />
    </>
  );
}

/** The one next step: start, or what the key needs first. */
function Start({ found, state }: { found: ChatKey; state: PracticeState }) {
  const button = useRef<HTMLButtonElement>(null);
  const agreed = useRef(false);
  // The agreement's own button is gone once it is given: the focus goes to the one in its place.
  useEffect(() => {
    if (found.state !== 'ready' || !agreed.current) return;
    agreed.current = false;
    button.current?.focus();
  }, [found.state]);
  if (found.state !== 'ready') {
    return (
      <PracticeKey
        found={found}
        onAgreed={() => {
          state.settle();
          agreed.current = true;
        }}
      />
    );
  }
  const provider = copy.aiPage.keys.names[found.provider];
  return (
    <div className="grid justify-items-center gap-3 text-center">
      {state.problem && <PracticeProblem problem={state.problem} />}
      <Button
        ref={button}
        size="lg"
        pending={state.busy === 'questions'}
        pendingLabel={text.setup.starting}
        onClick={state.start}
      >
        {text.setup.start}
      </Button>
      <p className="m-0 text-sm leading-normal text-ink-soft">
        {fill(text.setup.key, { provider })}{' '}
        <a
          href={AI_MODEL_PATH}
          onClick={(event) => openPlace(event, AI_MODEL_PATH)}
          className={TEXT_LINK_CLASS}
        >
          {text.setup.toKey}
        </a>
      </p>
    </div>
  );
}
