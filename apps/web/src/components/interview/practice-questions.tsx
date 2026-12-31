import {
  PRACTICE_ANSWER_MAX_CHARS,
  PRACTICE_PARTS,
  PRACTICE_QUESTIONS,
} from '@jobdeputy/shared/practice';
import { type ReactNode, useEffect, useId, useRef } from 'react';
import { DeputyFace } from '@/components/chat/chat-deputy.tsx';
import type { ChatKey } from '@/components/chat/key-states.tsx';
import {
  PRACTICE_BOX,
  PracticeKey,
  PracticeProblem,
} from '@/components/interview/practice-parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill, plural } from '@/copy/index.ts';
import type { Practice, PracticeAnswer } from '@/lib/practice/kept.ts';
import type { PracticeState } from '@/lib/practice/use-practice.ts';
import { cn } from '@/lib/utils.ts';

const text = copy.practicePage.questions;
/** The characters left are said once this few are. */
const COUNT_FROM = 200;

/** The questions, one at a time: the person's answer, then what worked and what to change. */
export function PracticeQuestions({
  facts,
  found,
  practice,
  state,
}: {
  facts: ReactNode;
  found: ChatKey;
  practice: Practice;
  state: PracticeState;
}) {
  const id = useId();
  const { questions, answers, at, changing } = practice;
  const current = questions[at];
  const answer = changing ? undefined : answers[at];
  const showing = answer !== undefined;
  const heading = useRef<HTMLHeadingElement>(null);
  const result = useRef<HTMLHeadingElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const before = useRef<{ at: number; showing: boolean } | null>(null);
  // A new question takes the focus, then its feedback, then the box when the answer is changed.
  useEffect(() => {
    const was = before.current;
    before.current = { at, showing };
    if (was?.at !== at) heading.current?.focus();
    else if (was.showing !== showing) (showing ? result : box).current?.focus();
  }, [at, showing]);
  if (!current) return null;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="m-0 min-w-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">
          {facts}
        </p>
        <Button variant="outline" className="min-h-11" onClick={state.end}>
          {text.end}
        </Button>
      </div>
      <div className="grid gap-2">
        <p className="m-0 text-sm font-[650]">
          {fill(text.count, { n: String(at + 1), total: String(questions.length) })}
        </p>
        <div aria-hidden="true" className="flex gap-1.5">
          {questions.map((each, index) => (
            <span
              key={each.question}
              className={cn('h-2 flex-1 rounded-full', index <= at ? 'bg-green' : 'bg-line-strong')}
            />
          ))}
        </div>
      </div>
      <div className="flex min-w-0 items-start gap-3">
        <DeputyFace />
        <div className="grid min-w-0 flex-1 gap-1.5">
          <p className="m-0 text-sm font-[650] text-green-ink">{text.kinds[current.kind]}</p>
          <h1
            ref={heading}
            tabIndex={-1}
            className="m-0 font-display text-xl leading-snug font-medium tracking-[-0.02em] outline-none [overflow-wrap:anywhere] sm:text-2xl"
          >
            {current.question}
          </h1>
        </div>
      </div>
      {at === 0 && questions.length < PRACTICE_QUESTIONS && (
        <p className="m-0 text-sm text-muted-foreground">{plural(text.fewer, questions.length)}</p>
      )}
      {answer ? (
        <Feedback
          answer={answer}
          heading={result}
          last={at === questions.length - 1}
          ready={found.state === 'ready'}
          state={state}
        />
      ) : (
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (practice.draft.trim() !== '' && found.state === 'ready') state.getFeedback();
          }}
        >
          <label htmlFor={`${id}-answer`} className="text-sm font-[650]">
            {text.yours}
          </label>
          <Box id={`${id}-answer`} box={box} practice={practice} state={state} />
          {state.problem && found.state === 'ready' && <PracticeProblem problem={state.problem} />}
          <div className="flex flex-wrap gap-2.5">
            {found.state === 'ready' && (
              <Button
                type="submit"
                size="lg"
                pending={state.busy === 'feedback'}
                pendingLabel={text.reading}
                aria-disabled={practice.draft.trim() === '' || undefined}
              >
                {state.problem ? copy.chat.retry : text.ask}
              </Button>
            )}
            <Button
              size="lg"
              variant="outline"
              aria-disabled={state.busy !== null || undefined}
              onClick={state.next}
            >
              {practice.draft.trim() === '' ? text.skip : text.goOn}
            </Button>
          </div>
          <p className="m-0 text-sm leading-normal text-ink-soft">{text.note}</p>
        </form>
      )}
      {/* Changed on the way, such as another key saved, which needs the agreement again. */}
      {found.state !== 'ready' && (
        <PracticeKey
          found={found}
          onAgreed={() => {
            state.settle();
            (box.current ?? result.current)?.focus();
          }}
        />
      )}
    </>
  );
}

function Box({
  id,
  box,
  practice: { draft },
  state,
}: {
  id: string;
  box: React.RefObject<HTMLTextAreaElement | null>;
  practice: Practice;
  state: PracticeState;
}) {
  const left = PRACTICE_ANSWER_MAX_CHARS - draft.length;
  return (
    <>
      <textarea
        id={id}
        ref={box}
        rows={6}
        maxLength={PRACTICE_ANSWER_MAX_CHARS}
        value={draft}
        readOnly={state.busy === 'feedback'}
        placeholder={text.placeholder}
        onChange={(event) => state.write(event.target.value)}
        className="field-sizing-content max-h-96 min-h-40 w-full resize-none rounded-[22px] border border-input bg-surface px-4 py-3 text-base leading-normal text-ink shadow-panel outline-none placeholder:text-muted-foreground focus:border-green focus:shadow-[0_0_0_4px_var(--color-green-wash)]"
      />
      {left <= COUNT_FROM && (
        <p className="m-0 text-[0.8125rem] text-muted-foreground">
          {fill(text.left, { left: String(left) })}
        </p>
      )}
    </>
  );
}

/** The person's answer and its feedback, as it is written; then the next question. */
function Feedback({
  answer,
  heading,
  last,
  ready,
  state,
}: {
  answer: PracticeAnswer;
  heading: React.RefObject<HTMLHeadingElement | null>;
  last: boolean;
  /** The key can give feedback again. */
  ready: boolean;
  state: PracticeState;
}) {
  const id = useId();
  const writing = state.busy === 'feedback';
  const short = !writing && (state.problem !== null || answer.notice !== undefined);
  return (
    <>
      <div className="ms-8 justify-self-end rounded-[18px_18px_5px_18px] bg-green-soft px-[15px] py-2.5 text-[0.9375rem] leading-normal">
        <span className="sr-only">{text.yours}: </span>
        <p className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{answer.text}</p>
      </div>
      <section aria-labelledby={id} aria-busy={writing} className={PRACTICE_BOX}>
        <h2 id={id} ref={heading} tabIndex={-1} className="m-0 text-base font-[700] outline-none">
          {text.feedback.title}
        </h2>
        <dl className="m-0 grid gap-4 text-[0.9375rem] leading-normal">
          {PRACTICE_PARTS.filter((part) => answer.feedback[part]).map((part) => (
            <div
              key={part}
              className={cn(
                'grid gap-0.5 border-s-[3px] ps-4',
                part === 'worked' && 'border-green',
                part === 'stronger' && 'border-orange',
                part === 'job' && 'border-blue',
              )}
            >
              <dt className="text-sm font-[700]">{text.feedback[part]}</dt>
              <dd className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">
                {answer.feedback[part]?.trim()}
              </dd>
            </div>
          ))}
        </dl>
        {short && !state.problem && answer.notice && (
          <p className="m-0 text-sm text-muted-foreground">{text.notices[answer.notice]}</p>
        )}
      </section>
      {ready && short && state.problem && <PracticeProblem problem={state.problem} />}
      <div className="flex flex-wrap gap-2.5">
        <Button size="lg" pending={writing} pendingLabel={text.writing} onClick={state.next}>
          {last ? text.finish : text.next}
        </Button>
        {ready && short && (
          <Button
            size="lg"
            variant="outline"
            onClick={() => {
              // This button goes while it is asked again.
              heading.current?.focus();
              state.getFeedback();
            }}
          >
            {copy.chat.retry}
          </Button>
        )}
        {!writing && (
          <Button size="lg" variant="outline" onClick={state.change}>
            {text.again}
          </Button>
        )}
      </div>
    </>
  );
}
