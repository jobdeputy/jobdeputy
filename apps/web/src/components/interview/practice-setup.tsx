import { useEffect, useId, useRef, useState } from 'react';
import { AI_MODEL_PATH, openPlace } from '@/components/app-shell.tsx';
import { NoKey } from '@/components/chat/key-guide.tsx';
import { Panda } from '@/components/deputy/panda.tsx';
import type { MockState } from '@/components/interview/practice-page.tsx';
import { resumeUsed } from '@/components/interview/practice-page.tsx';
import { PRACTICE_PAGE } from '@/components/jobs/tabs.ts';
import { TEXT_LINK_CLASS } from '@/components/public/question-list.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import { companyName, type JobSummary } from '@/lib/api/jobs.ts';

const text = copy.practicePage;
/** The mock-up's: the real page names the person's own. */
const PROVIDER = copy.aiPage.keys.names.anthropic;

const BOX =
  'grid min-w-0 content-start gap-4 rounded-[22px] border border-line-soft bg-surface p-5 shadow-panel sm:p-6';

/** Before it starts: what the questions are made from, what to expect, and what the key needs. */
export function PracticeSetup({
  job,
  state,
  onStart,
}: {
  job: JobSummary;
  state: MockState;
  onStart: () => void;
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
        <section aria-labelledby="practice-from" className={BOX}>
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
        <section aria-labelledby="practice-expect" className={BOX}>
          <h2 id="practice-expect" className="m-0 text-base font-[700]">
            {text.setup.expect}
          </h2>
          <ul className="m-0 grid list-none content-start gap-3 p-0 text-sm leading-normal">
            {text.setup.points.map((point) => (
              <li key={point} className="grid grid-cols-[8px_minmax(0,1fr)] gap-3">
                <span aria-hidden="true" className="mt-[7px] size-2 rounded-full bg-green" />
                {point}
              </li>
            ))}
          </ul>
        </section>
      </div>
      <Start state={state} onStart={onStart} />
    </>
  );
}

/** The one next step: start, or what the key needs first. */
function Start({ state, onStart }: { state: MockState; onStart: () => void }) {
  const errorId = useId();
  const [ticked, setTicked] = useState(false);
  const [missed, setMissed] = useState(false);
  if (state === 'no-key') {
    return (
      <section aria-labelledby="practice-key" className="grid gap-3">
        <h2 id="practice-key" className="m-0 text-center text-xl font-[700] tracking-[-0.02em]">
          {text.noKey}
        </h2>
        <NoKey onOpen={openPlace} />
      </section>
    );
  }
  if (state === 'limit') {
    return (
      <p className="m-0 rounded-[22px] border border-line bg-surface p-5 text-center text-[0.9375rem] font-[650]">
        {text.limit}
      </p>
    );
  }
  if (state === 'agree') {
    return (
      <form
        noValidate
        className={BOX}
        onSubmit={(event) => {
          event.preventDefault();
          if (ticked) onStart();
          else setMissed(true);
        }}
      >
        <h2 className="m-0 text-base font-[700]">{text.agree.title}</h2>
        <label className="flex cursor-pointer items-start gap-2.5 text-[0.9375rem] leading-normal">
          <input
            type="checkbox"
            checked={ticked}
            onChange={(event) => {
              setTicked(event.target.checked);
              setMissed(false);
            }}
            aria-invalid={missed || undefined}
            aria-describedby={missed ? errorId : undefined}
            className="mt-1 size-[18px] shrink-0 cursor-pointer accent-green"
          />
          {fill(text.agree.line, { provider: PROVIDER })}
        </label>
        {missed && (
          <p id={errorId} role="alert" className="m-0 text-sm font-[650] text-danger-ink">
            {fill(text.agree.required, { provider: PROVIDER })}
          </p>
        )}
        <Button type="submit" size="lg" className="justify-self-start">
          {text.setup.start}
        </Button>
      </form>
    );
  }
  return (
    <div className="grid justify-items-center gap-3 text-center">
      <Button size="lg" onClick={onStart}>
        {text.setup.start}
      </Button>
      <p className="m-0 text-sm leading-normal text-ink-soft">
        {fill(text.setup.key, { provider: PROVIDER })}{' '}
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
