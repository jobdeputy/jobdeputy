import {
  ANSWER_MAX,
  cleanQuestion,
  entryBytes,
  MAX_QUESTIONS,
  QUESTION_MAX,
  QUESTIONS_MAX_BYTES,
  questionKey,
  type SavedQuestion,
} from '@jobdeputy/shared/questions';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Field, TextAreaField } from '@/components/auth/fields.tsx';
import { LoadFailed, refusalText } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy, fill } from '@/copy/index.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';
import {
  QUESTIONS_KEY,
  type SavedQuestions,
  saveQuestions,
  useQuestions,
} from '@/lib/api/questions.ts';
import { useAssistantSaves } from '@/lib/api/saved-by.ts';
import { type Done, EDITOR_BOX, Group, useOpenAtFirstField } from './group.tsx';
import { SourceNote } from './source-note.tsx';

/**
 * #119: Profile → Application answers → Your questions: the person's own answers to questions
 * forms ask beyond the profile, as the extension saved them ("Save N new answers") or as typed
 * here. Each one can be edited or removed; the list is saved whole at the version read.
 */
export function QuestionsGroup({ say }: { say: (words: string) => void }) {
  // #674: marked when an assistant saved answers last (save_answers).
  const marks = useAssistantSaves(copy.profilePage.source.anAssistant);
  const text = copy.profilePage.answers;
  const questions = useQuestions();
  return (
    <Group
      id="answers-questions"
      note={<SourceNote assistant={marks.questions} />}
      title={text.questions.title}
      say={say}
      editable={questions.data !== undefined}
      view={
        <QueryRegion
          query={questions}
          skeleton={{ kind: 'block', rows: 2 }}
          label={text.loading}
          error={
            <LoadFailed
              error={questions.error}
              message={text.loadFailed}
              retry={text.retry}
              onRetry={() => questions.refetch()}
            />
          }
        >
          {(saved) => <QuestionFacts saved={saved} />}
        </QueryRegion>
      }
      editor={(done) =>
        questions.data && <QuestionsForm saved={questions.data} say={say} {...done} />
      }
    />
  );
}

/** What is saved: each question over its answer (a question is too long for a label column). */
function QuestionFacts({ saved }: { saved: SavedQuestions }) {
  const text = copy.profilePage.answers.questions;
  if (saved.entries.length === 0) {
    return <p className="m-0 text-[0.9375rem] text-muted-foreground">{text.empty}</p>;
  }
  return (
    <div className="grid gap-[13px]">
      <p className="m-0 text-[0.8125rem] text-muted-foreground">{text.why}</p>
      <dl className="m-0 grid">
        {saved.entries.map((entry) => (
          <div
            key={entry.id}
            className="grid gap-1 border-b border-line-soft py-[13px] last:border-b-0"
          >
            <dt className="text-[0.8125rem] font-[650] text-pretty text-muted-foreground">
              {entry.question}
            </dt>
            <dd className="m-0 min-w-0 text-[0.9375rem] whitespace-pre-line wrap-anywhere text-ink">
              {entry.answer}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** A row as typed: `key` places it on the page, `id` is the saved entry's (none for a new one). */
interface Row {
  key: string;
  id?: string;
  question: string;
  answer: string;
}

type RowErrors = Record<string, { question?: string; answer?: string }>;

let rowCount = 0;
const newKey = () => {
  rowCount += 1;
  return `question-${rowCount}`;
};

function rowsOf(saved: SavedQuestions): Row[] {
  return saved.entries.map((entry) => ({
    key: entry.id,
    id: entry.id,
    question: entry.question,
    answer: entry.answer,
  }));
}

/**
 * The rows to send: a row left wholly empty is dropped; the rest as typed, trimmed, a question
 * without a form's marks ("(optional)", "*"), as the extension saves them.
 */
function entriesOf(rows: Row[], opened: SavedQuestions) {
  const was = new Map(opened.entries.map((entry) => [entry.id, entry.question]));
  return (
    rows
      .map((row) => ({
        ...row,
        // A saved question left as it was is sent as it was (cleaning twice could change it).
        question:
          row.id && was.get(row.id) === row.question ? row.question : cleanQuestion(row.question),
        /** As typed (trimmed): marks alone are words to fix, not an empty field. */
        typed: row.question.trim(),
        answer: row.answer.trim(),
      }))
      // A new row left wholly empty is dropped; a saved one emptied is said (Remove removes).
      .filter((row) => row.id !== undefined || row.typed !== '' || row.answer !== '')
  );
}

const sameEntry = (a: SavedQuestion | undefined, b: SavedQuestion | undefined) =>
  a !== undefined && b !== undefined && a.question === b.question && a.answer === b.answer;

/**
 * After a conflict: what was typed, taken onto what is saved now. A new row stays; a row whose
 * saved entry nobody else changed keeps the typing; one changed elsewhere shows the newer copy;
 * one removed elsewhere goes; one added elsewhere is added. One removed here stays removed.
 */
export function mergeRows(rows: Row[], opened: SavedQuestions, fresh: SavedQuestions): Row[] {
  const was = new Map(opened.entries.map((entry) => [entry.id, entry]));
  const now = new Map(fresh.entries.map((entry) => [entry.id, entry]));
  const kept = new Set(rows.flatMap((row) => (row.id ? [row.id] : [])));
  // Saved since this form opened (elsewhere, or by a save whose answer was lost), by question.
  const added = new Map(
    fresh.entries
      .filter((entry) => !was.has(entry.id))
      .map((entry) => [questionKey(entry.question), entry]),
  );
  const taken = new Set<string>();
  const merged: Row[] = [];
  for (const row of rows) {
    if (!row.id) {
      // A question typed here that was saved meanwhile: the saved one shown first (never
      // overwritten unseen), then the typing, which then reads as the same question.
      const same = added.get(questionKey(row.question));
      if (same && !taken.has(same.id)) {
        taken.add(same.id);
        merged.push({ key: same.id, id: same.id, question: same.question, answer: same.answer });
      }
      merged.push(row);
    } else {
      const current = now.get(row.id);
      if (!current) continue;
      merged.push(
        sameEntry(was.get(row.id), current)
          ? row
          : { key: row.key, id: current.id, question: current.question, answer: current.answer },
      );
    }
  }
  for (const entry of fresh.entries) {
    const before = was.get(entry.id);
    const addedHere = !before && !taken.has(entry.id);
    // Removed here but changed elsewhere meanwhile: shown again, never removed unseen.
    const changedSinceRemoved = before && !kept.has(entry.id) && !sameEntry(before, entry);
    if (addedHere || changedSinceRemoved) {
      merged.push({ key: entry.id, id: entry.id, question: entry.question, answer: entry.answer });
    }
  }
  return merged;
}

/** What would be wrong with saving these, by row, before anything is sent. */
function check(rows: ReturnType<typeof entriesOf>): { rows: RowErrors; form?: string } {
  const errors = copy.profilePage.answers.questions.errors;
  const found: RowErrors = {};
  const seen = new Set<string>();
  for (const row of rows) {
    const wrong: RowErrors[string] = {};
    const key = questionKey(row.question);
    if (row.typed === '') wrong.question = errors.questionMissing;
    else if (row.question === '') wrong.question = errors.noWords;
    else if (row.question.length > QUESTION_MAX) {
      wrong.question = fill(errors.tooLong, { max: String(QUESTION_MAX) });
    } else if (key === '') wrong.question = errors.noWords;
    else if (seen.has(key)) wrong.question = errors.same;
    if (row.answer === '') wrong.answer = errors.answerMissing;
    else if (row.answer.length > ANSWER_MAX) {
      wrong.answer = fill(errors.tooLong, { max: String(ANSWER_MAX) });
    }
    seen.add(key);
    if (wrong.question || wrong.answer) found[row.key] = wrong;
  }
  if (rows.length > MAX_QUESTIONS) {
    return { rows: found, form: fill(errors.full, { max: String(MAX_QUESTIONS) }) };
  }
  if (rows.reduce((sum, row) => sum + entryBytes(row), 0) > QUESTIONS_MAX_BYTES) {
    return { rows: found, form: errors.tooBig };
  }
  return { rows: found };
}

function unchanged(saved: SavedQuestions, rows: ReturnType<typeof entriesOf>): boolean {
  return (
    rows.length === saved.entries.length &&
    rows.every((row, at) => {
      const entry = saved.entries[at];
      return (
        entry !== undefined &&
        entry.id === row.id &&
        entry.question === row.question &&
        entry.answer === row.answer
      );
    })
  );
}

function QuestionsForm({
  saved,
  say,
  labelledBy,
  onSaved,
  onCancel,
}: Done & { saved: SavedQuestions; say: (words: string) => void }) {
  const text = copy.profilePage.answers.questions;
  const errorsText = copy.setUp.errors;
  const api = useApi();
  const queries = useQueryClient();
  const [rows, setRows] = useState<Row[]>(() => rowsOf(saved));
  // What this form's rows were read from (a conflict reads them again).
  const [opened, setOpened] = useState(saved);
  const version = opened.version;
  const [errors, setErrors] = useState<RowErrors>({});
  const [refusal, setRefusal] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const here = useRef(true);
  // The row to focus once drawn (one just added, or the one after a removed one).
  const [focusKey, setFocusKey] = useState<string | null>(null);
  useOpenAtFirstField(form);
  // Nothing saved yet: Add is the one thing to do (Edit, which had the focus, is gone).
  useEffect(() => {
    if (form.current && !form.current.querySelector('input, textarea')) addButton.current?.focus();
  }, []);
  useEffect(() => {
    // Set on every mount: React's development check mounts, unmounts and mounts again.
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  useEffect(() => {
    if (!focusKey) return;
    form.current?.querySelector<HTMLInputElement>(`[data-row="${focusKey}"] input`)?.focus();
    setFocusKey(null);
  }, [focusKey]);

  function change(key: string, field: 'question' | 'answer', value: string) {
    setRows((list) => list.map((row) => (row.key === key ? { ...row, [field]: value } : row)));
  }

  function add() {
    const key = newKey();
    setRows((list) => [...list, { key, question: '', answer: '' }]);
    setFocusKey(key);
  }

  function remove(key: string) {
    const at = rows.findIndex((row) => row.key === key);
    const next = rows[at + 1] ?? rows[at - 1];
    flushSync(() => setRows((list) => list.filter((row) => row.key !== key)));
    if (next) setFocusKey(next.key);
    else addButton.current?.focus();
    say(text.removed);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setRefusal(null);
    const entries = entriesOf(rows, opened);
    const found = check(entries);
    flushSync(() => setErrors(found.rows));
    const first = entries.find((row) => found.rows[row.key]);
    if (first) {
      const field = found.rows[first.key]?.question ? 'input' : 'textarea';
      form.current?.querySelector<HTMLElement>(`[data-row="${first.key}"] ${field}`)?.focus();
      return;
    }
    if (found.form) {
      setRefusal(found.form);
      return;
    }
    if (unchanged(opened, entries)) {
      say(text.nothing);
      onCancel();
      return;
    }
    setPending(true);
    const sent = entries.map(({ id, question, answer }) => ({
      ...(id ? { id } : {}),
      question,
      answer,
    }));
    try {
      const next = await saveQuestions(api, { version, entries: sent });
      if (!here.current) return;
      queries.setQueryData(QUESTIONS_KEY, next);
      onSaved();
    } catch (error) {
      if (!here.current) return;
      await refused(error, entries);
    } finally {
      if (here.current) setPending(false);
    }
  }

  /** What is saved now, or null if it can't be read. */
  async function reread(): Promise<SavedQuestions | null> {
    try {
      const fresh = await api.request<SavedQuestions>('GET', '/me/questions');
      if (here.current) queries.setQueryData(QUESTIONS_KEY, fresh);
      return fresh;
    } catch {
      return null;
    }
  }

  /** Says why a save was refused, and what to do; changed elsewhere, shows what is saved now. */
  async function refused(error: unknown, entries: ReturnType<typeof entriesOf>) {
    const kind = error instanceof ApiError ? error.kind : 'server';
    const code = error instanceof ApiError ? error.code : undefined;
    if (kind === 'conflict' && code === 'try-again') setRefusal(errorsText.tryLater);
    else if (kind === 'unsure') {
      // The answer was lost: what is saved says whether it was this save.
      const fresh = await reread();
      if (!here.current) return;
      const these =
        fresh !== null &&
        fresh.version > version &&
        fresh.entries.length === entries.length &&
        fresh.entries.every((entry, at) => {
          const sent = entries[at];
          return (
            sent !== undefined &&
            (sent.id === undefined || sent.id === entry.id) &&
            entry.question === sent.question &&
            entry.answer === sent.answer
          );
        });
      if (these) onSaved();
      else if (fresh) {
        // Saved, or not, alongside other changes: shown merged, to check and save again.
        setRows((typed) => mergeRows(typed, opened, fresh));
        setOpened(fresh);
        setErrors({});
        setRefusal(errorsText.unknownOutcome);
      } else setRefusal(errorsText.unknownOutcome);
    } else if (kind === 'conflict') {
      const fresh = await reread();
      if (!here.current) return;
      if (!fresh) {
        setRefusal(errorsText.saveFailed);
        return;
      }
      setRows((typed) => mergeRows(typed, opened, fresh));
      setOpened(fresh);
      setErrors({});
      setRefusal(text.changed);
    } else if (code === 'questions-too-large') setRefusal(text.errors.tooBig);
    else if (kind === 'signed-out') setRefusal(errorsText.signedOut);
    else if (kind === 'invalid' && error instanceof ApiError && error.fieldErrors.length > 0) {
      // The API's own checks, in this page's words, on the rows they name (`entries.N.question`).
      const found: RowErrors = {};
      for (const { path } of error.fieldErrors) {
        const [, at, field] = path.split('.');
        const row = entries[Number(at)];
        if (row && field === 'question') {
          found[row.key] = { ...found[row.key], question: text.errors.questionInvalid };
        } else if (row && field === 'answer') {
          found[row.key] = { ...found[row.key], answer: text.errors.answerInvalid };
        }
      }
      flushSync(() => setErrors(found));
      const first = entries.find((row) => found[row.key]);
      if (first) {
        const tag = found[first.key]?.question ? 'input' : 'textarea';
        form.current?.querySelector<HTMLElement>(`[data-row="${first.key}"] ${tag}`)?.focus();
      } else setRefusal(errorsText.cannotSave);
    } else setRefusal(refusalText(error));
  }

  return (
    <form
      ref={form}
      onSubmit={submit}
      noValidate
      aria-labelledby={labelledBy}
      aria-busy={pending || undefined}
      className={EDITOR_BOX}
    >
      {rows.length === 0 && (
        <p className="m-0 text-[0.9375rem] text-muted-foreground">{text.empty}</p>
      )}
      {rows.length > 0 && (
        <div className="grid min-w-0 gap-[21px]">
          {rows.map((row, at) => {
            const n = at + 1;
            const wrong = errors[row.key];
            return (
              <div
                key={row.key}
                data-row={row.key}
                className="grid min-w-0 gap-[13px] border-b border-line-soft pb-[21px] last:border-b-0 last:pb-0"
              >
                <Field
                  label={fill(text.question, { n: String(n) })}
                  value={row.question}
                  maxLength={QUESTION_MAX + 50}
                  readOnly={pending}
                  error={wrong?.question ?? null}
                  onChange={(event) => {
                    const value = event.target.value;
                    change(row.key, 'question', value);
                  }}
                />
                <TextAreaField
                  label={text.answer}
                  aria-label={`${text.answer}, ${fill(text.question, { n: String(n) })}`}
                  value={row.answer}
                  maxLength={ANSWER_MAX + 50}
                  readOnly={pending}
                  error={wrong?.answer ?? null}
                  onChange={(event) => {
                    const value = event.target.value;
                    change(row.key, 'answer', value);
                  }}
                />
                <div>
                  <Button
                    type="button"
                    variant="outline"
                    aria-label={fill(text.removeNamed, { n: String(n) })}
                    disabled={pending}
                    onClick={() => {
                      remove(row.key);
                    }}
                  >
                    {text.remove}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      <div className="grid justify-items-start gap-1.5">
        <Button
          ref={addButton}
          type="button"
          variant="outline"
          disabled={pending || rows.length >= MAX_QUESTIONS}
          onClick={() => {
            add();
          }}
        >
          {text.add}
        </Button>
        {rows.length >= MAX_QUESTIONS && (
          <p className="m-0 text-[0.8125rem] text-muted-foreground">
            {fill(text.errors.full, { max: String(MAX_QUESTIONS) })}
          </p>
        )}
      </div>
      {refusal && (
        <p role="alert" className="m-0 text-[0.875rem] font-[650] text-danger-ink">
          {refusal}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-[13px] gap-y-2">
        <Button type="submit" pending={pending} pendingLabel={copy.setUp.saving}>
          {copy.profilePage.save}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>
          {copy.profilePage.cancel}
        </Button>
      </div>
    </form>
  );
}
