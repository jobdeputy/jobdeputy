import { type MouseEvent, useEffect, useId, useState } from 'react';
import { copy, fill } from '../copy.ts';
import type { NewAnswersState, SaveAnswersResult } from '../new-answers.ts';
import { quiet, secondary } from './styles.ts';

const text = copy.newAnswers;
const counted = (forms: { one: string; other: string }, count: number) =>
  fill(count === 1 ? forms.one : forms.other, { count: String(count) });

/**
 * #119 (aligned: ask once per form): on the confirmation page, the questions the person answered
 * themselves on the form that aren't in their profile yet, each ticked, to save in one click
 * ("Your questions"). Saving takes the person's own click only (the page's scripts can reach the
 * panel), and nothing is saved otherwise.
 */
export function NewAnswersSection({
  read,
  save,
  forget,
  muted = false,
  onShown,
  trusted = (event) => event.nativeEvent.isTrusted,
}: {
  read: () => Promise<NewAnswersState | null>;
  save: (questions: string[]) => Promise<SaveAnswersResult | null>;
  /** Don't save: nothing waits any more. */
  forget?: () => void;
  /** The panel already says why it can't reach JobDeputy: no second message here. */
  muted?: boolean;
  /** Whether the section is showing (the panel closes on Not now only when it isn't). */
  onShown?: (shown: boolean) => void;
  trusted?: (event: MouseEvent<HTMLButtonElement>) => boolean;
}) {
  const id = useId();
  const [found, setFound] = useState<NewAnswersState | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SaveAnswersResult | null>(null);
  const [hidden, setHidden] = useState(false);

  const [reading, setReading] = useState(0);
  useEffect(() => {
    let current = true;
    // `reading` asks again (Try again after a failed read).
    void reading;
    read().then(
      (state) => {
        if (!current) return;
        setFound(state ?? { state: 'failed' });
        if (state?.state === 'ready') setTicked(new Set(state.answers.map((a) => a.question)));
      },
      () => {
        if (current) setFound({ state: 'failed' });
      },
    );
    return () => {
      current = false;
    };
  }, [read, reading]);

  const showing = !hidden && found !== null && found.state !== 'none';
  // Only answers to save hold the panel open (a failed read doesn't keep Not now from closing it).
  const offering = showing && found?.state === 'ready';
  // biome-ignore lint/correctness/useExhaustiveDependencies: said only when it changes.
  useEffect(() => onShown?.(offering), [offering]);
  if (!showing || !found) return null;
  if (found.state !== 'ready' && muted) return null;
  if (found.state !== 'ready') {
    // Couldn't say which are new: said, with Try again (never dropped without a word).
    return (
      <div className="grid gap-2 border-t border-border pt-3">
        <p role="alert" className="m-0 text-sm text-destructive">
          {found.state === 'signed-out'
            ? text.signedOut
            : found.state === 'offline'
              ? text.offline
              : text.readFailed}
        </p>
        <button
          type="button"
          className={`${quiet} justify-self-start`}
          onClick={() => {
            setFound(null);
            setReading((count) => count + 1);
          }}
        >
          {text.retry}
        </button>
      </div>
    );
  }
  const answers = found.answers;
  const chosen = answers.filter((answer) => ticked.has(answer.question));

  async function saveOn(event: MouseEvent<HTMLButtonElement>) {
    if (!trusted(event) || busy || chosen.length === 0) return;
    setBusy(true);
    try {
      setResult((await save(chosen.map((answer) => answer.question))) ?? { state: 'failed' });
    } catch {
      setResult({ state: 'failed' });
    } finally {
      setBusy(false);
    }
  }

  const done =
    result?.state === 'saved' ||
    result?.state === 'full' ||
    result?.state === 'expired' ||
    result?.state === 'rejected';
  const problem = result && !done;
  return (
    <fieldset
      className="m-0 grid min-w-0 gap-3 border-0 border-t border-border p-0 pt-3"
      aria-labelledby={`${id}-title`}
    >
      <div className="grid gap-1">
        {/* Kept for screen readers once done (it names the group), shown only while asking. */}
        <h3 id={`${id}-title`} className={done ? 'sr-only' : 'm-0 text-sm font-[650]'}>
          {counted(text.title, answers.length)}
        </h3>
        {!done && <p className="m-0 text-xs text-muted-foreground">{text.why}</p>}
      </div>
      {!done && (
        <ul className="m-0 grid max-h-48 list-none gap-2 overflow-y-auto p-0">
          {answers.map((answer) => (
            <li key={answer.question}>
              <label className="flex cursor-pointer items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 shrink-0 accent-primary"
                  checked={ticked.has(answer.question)}
                  disabled={busy}
                  onChange={(event) => {
                    const on = event.target.checked;
                    setTicked((was) => {
                      const next = new Set(was);
                      if (on) next.add(answer.question);
                      else next.delete(answer.question);
                      return next;
                    });
                  }}
                />
                <span className="grid min-w-0">
                  <span className="line-clamp-3 font-[600] text-ink">{answer.question}</span>
                  <span className="line-clamp-2 text-muted-foreground">{answer.answer}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {result && (
        <p
          role={problem ? 'alert' : 'status'}
          className={`m-0 text-sm ${problem ? 'text-destructive' : 'font-[650] text-ink'}`}
        >
          {result.state === 'saved'
            ? result.saved > 0
              ? `${counted(text.saved, result.saved)}${result.left ? ` ${counted(text.left, result.left)}` : ''}`
              : text.savedNone
            : result.state === 'signed-out'
              ? text.signedOut
              : text[result.state]}
        </p>
      )}
      {!done && (
        <div className="grid gap-2">
          <button
            type="button"
            className={secondary}
            disabled={busy || chosen.length === 0}
            onClick={(event) => void saveOn(event)}
          >
            {busy ? text.saving : problem ? text.retry : counted(text.save, chosen.length)}
          </button>
          <button
            type="button"
            className={`${quiet} justify-self-center`}
            disabled={busy}
            onClick={(event) => {
              // The person's own click only (as Save), so the page can't throw them away.
              if (!trusted(event)) return;
              setHidden(true);
              forget?.();
            }}
          >
            {text.notNow}
          </button>
        </div>
      )}
    </fieldset>
  );
}
