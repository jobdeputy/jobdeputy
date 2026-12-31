import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { AI_MODEL_PATH, openPlace } from '@/components/app-shell.tsx';
import { DeputyFace } from '@/components/chat/chat-deputy.tsx';
import { SAMPLE_QUESTIONS, type SampleQuestion } from '@/components/interview/sample.ts';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import { cn } from '@/lib/utils.ts';

const text = copy.practicePage.questions;
const MAX_CHARS = 2000;
const COUNT_FROM = 200;
/** The mock-up's wait, as the AI service's answer would take. */
const READING_MS = 1400;

type Phase = 'writing' | 'reading' | 'feedback' | 'stopped';

/** The questions, one at a time: the person's answer, then what worked and what to change. */
export function PracticeQuestions({
  facts,
  keyStopped,
  withFeedback,
  onEnd,
}: {
  facts: ReactNode;
  keyStopped: boolean;
  withFeedback: boolean;
  onEnd: (answers: readonly (string | null)[]) => void;
}) {
  const id = useId();
  const [at, setAt] = useState(0);
  const [answers, setAnswers] = useState<readonly (string | null)[]>([]);
  const current = SAMPLE_QUESTIONS[at] as SampleQuestion;
  const [draft, setDraft] = useState(withFeedback || keyStopped ? current.answer : '');
  const [phase, setPhase] = useState<Phase>(withFeedback ? 'feedback' : 'writing');
  const heading = useRef<HTMLHeadingElement>(null);
  const result = useRef<HTMLHeadingElement>(null);
  const total = SAMPLE_QUESTIONS.length;
  const last = at === total - 1;

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new question takes the focus.
  useEffect(() => heading.current?.focus(), [at]);
  useEffect(() => {
    if (phase === 'feedback' && !withFeedback) result.current?.focus();
    if (phase !== 'reading') return;
    const timer = window.setTimeout(
      () => setPhase(keyStopped ? 'stopped' : 'feedback'),
      READING_MS,
    );
    return () => window.clearTimeout(timer);
  }, [phase, keyStopped, withFeedback]);

  function next(answer: string | null) {
    const given = [...answers.slice(0, at), answer];
    setAnswers(given);
    if (last) {
      onEnd(given);
      return;
    }
    setAt(at + 1);
    setDraft('');
    setPhase('writing');
  }

  const left = MAX_CHARS - draft.length;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="m-0 min-w-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">
          {facts}
        </p>
        <Button variant="outline" className="min-h-11" onClick={() => onEnd(answers)}>
          {text.end}
        </Button>
      </div>
      <div className="grid gap-2">
        <p className="m-0 text-sm font-[650]">
          {fill(text.count, { n: String(at + 1), total: String(total) })}
        </p>
        <div aria-hidden="true" className="flex gap-1.5">
          {SAMPLE_QUESTIONS.map((each, index) => (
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
            className="m-0 font-display text-xl leading-snug font-medium tracking-[-0.02em] outline-none sm:text-2xl"
          >
            {current.question}
          </h1>
        </div>
      </div>
      {phase === 'feedback' ? (
        <>
          <div className="ms-8 justify-self-end rounded-[18px_18px_5px_18px] bg-green-soft px-[15px] py-2.5 text-[0.9375rem] leading-normal">
            <span className="sr-only">{text.yours}: </span>
            <p className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{draft}</p>
          </div>
          <section
            aria-labelledby={`${id}-feedback`}
            className="grid gap-4 rounded-[22px] border border-line-soft bg-surface p-5 shadow-panel sm:p-6"
          >
            <h2
              id={`${id}-feedback`}
              ref={result}
              tabIndex={-1}
              className="m-0 text-base font-[700] outline-none"
            >
              {text.feedback.title}
            </h2>
            <dl className="m-0 grid gap-4 text-[0.9375rem] leading-normal">
              {(['worked', 'stronger', 'job'] as const).map((part) => (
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
                  <dd className="m-0">{current[part]}</dd>
                </div>
              ))}
            </dl>
          </section>
          <div className="flex flex-wrap gap-2.5">
            <Button size="lg" onClick={() => next(draft)}>
              {last ? text.finish : text.next}
            </Button>
            <Button size="lg" variant="outline" onClick={() => setPhase('writing')}>
              {text.again}
            </Button>
          </div>
        </>
      ) : (
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (draft.trim() !== '' && phase !== 'reading') setPhase('reading');
          }}
        >
          <label htmlFor={`${id}-answer`} className="text-sm font-[650]">
            {text.yours}
          </label>
          <textarea
            id={`${id}-answer`}
            rows={6}
            maxLength={MAX_CHARS}
            value={draft}
            readOnly={phase === 'reading'}
            placeholder={text.placeholder}
            onChange={(event) => setDraft(event.target.value)}
            className="field-sizing-content max-h-96 min-h-40 w-full resize-none rounded-[22px] border border-input bg-surface px-4 py-3 text-base leading-normal text-ink shadow-panel outline-none placeholder:text-muted-foreground focus:border-green focus:shadow-[0_0_0_4px_var(--color-green-wash)]"
          />
          {left <= COUNT_FROM && (
            <p className="m-0 text-[0.8125rem] text-muted-foreground">
              {fill(text.left, { left: String(left) })}
            </p>
          )}
          {phase === 'stopped' && (
            <div
              role="alert"
              className="grid justify-items-start gap-3 rounded-[22px] border border-line-strong bg-surface p-5"
            >
              <p className="m-0 text-[0.9375rem] leading-normal font-[650] text-danger-ink">
                {fill(text.stopped, { provider: copy.aiPage.keys.names.anthropic })}
              </p>
              <Button asChild variant="outline" className="min-h-11">
                <a href={AI_MODEL_PATH} onClick={(event) => openPlace(event, AI_MODEL_PATH)}>
                  {text.toKey}
                </a>
              </Button>
            </div>
          )}
          <div className="flex flex-wrap gap-2.5">
            <Button
              type="submit"
              size="lg"
              pending={phase === 'reading'}
              pendingLabel={text.reading}
              aria-disabled={draft.trim() === '' || undefined}
            >
              {phase === 'stopped' ? text.retry : text.ask}
            </Button>
            <Button
              size="lg"
              variant="outline"
              aria-disabled={phase === 'reading' || undefined}
              onClick={() => next(null)}
            >
              {text.skip}
            </Button>
          </div>
          <p className="m-0 text-sm leading-normal text-ink-soft">{text.note}</p>
        </form>
      )}
    </>
  );
}
