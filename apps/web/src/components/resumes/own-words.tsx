import {
  MAX_OWN_WORDS_JOBS,
  OWN_WORDS_MAX,
  OWN_WORDS_QUESTIONS,
  type OwnWordsJob,
} from '@jobdeputy/shared/own-words';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useRef, useState } from 'react';
import { AI_MODEL_PATH } from '@/components/app-shell.tsx';
import { TextAreaField } from '@/components/auth/fields.tsx';
import { EditIcon } from '@/components/icons.tsx';
import { useNightMode } from '@/components/landing/day-night.tsx';
import { Section } from '@/components/section.tsx';
import { LoadFailed, refusalText } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet.tsx';
import { copy, fill } from '@/copy/index.ts';
import { useAiModel } from '@/lib/api/ai.ts';
import { type Document, getStructured, structuredKey } from '@/lib/api/documents.ts';
import { ApiError, isFinal, useApi } from '@/lib/api/index.ts';
import {
  type Answers,
  type Experience,
  OWN_WORDS_KEY,
  saveWords,
  useOwnWords,
  WordsChangedError,
  type WordsRow,
  wordsRows,
} from '@/lib/api/own-words.ts';
import { followLink } from '@/lib/router.ts';
import { cn } from '@/lib/utils.ts';

const text = copy.resumesPage.ownWords;

const LINK =
  'min-h-11 cursor-pointer justify-self-start rounded-md text-start text-sm font-[650] text-ink underline decoration-line-strong underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-solid';

const answersOf = (job: OwnWordsJob | undefined): Answers => ({
  did: job?.did ?? '',
  proud: job?.proud ?? '',
  changed: job?.changed ?? '',
});
const firstWords = (job: OwnWordsJob) => job.did ?? job.proud ?? job.changed ?? '';
const rowKey = (row: WordsRow) => (row.entry ? row.entry.id : row.job.id);
/** What was typed is kept by job, not entry ID: another default résumé uses the same IDs. */
const draftKey = ({ entry, job }: WordsRow) =>
  job?.id ?? JSON.stringify([entry?.employer, entry?.title, entry?.start]);
const datesOf = ({ start, end }: { start?: string | undefined; end?: string | undefined }) =>
  [start, end].filter(Boolean).join(' – ');

/**
 * #1267: "In your own words": the default résumé's jobs, each with what the person wrote about it
 * (three questions in a sheet), which tailoring writes from first. Nothing waits for it. Words for
 * a job the résumé doesn't have stay listed, so they can be read and deleted. It reads the same
 * copy of the résumé as the check beside it, which is the one that asks again while it is read.
 */
export function OwnWordsSection({
  document,
  say,
}: {
  /** The default résumé, once ready. */
  document: Document | undefined;
  say: (words: string) => void;
}) {
  const api = useApi();
  const words = useOwnWords();
  const id = document?.documentId ?? '';
  const copyQuery = useQuery({
    queryKey: structuredKey(id),
    queryFn: () => getStructured(api, id),
    enabled: document !== undefined,
    refetchOnWindowFocus: false,
    retry: (failures, error) =>
      failures < 1 && error instanceof ApiError && error.kind === 'offline',
  });
  // Kept while it is asked again (a query with no data forgets its error then).
  const [notYet, setNotYet] = useState(false);
  const isNotYet = copyQuery.isFetching
    ? notYet && !copyQuery.data
    : copyQuery.error instanceof ApiError &&
      copyQuery.error.code === 'not_structured' &&
      !copyQuery.data;
  if (isNotYet !== notYet) setNotYet(isNotYet);
  const heading = useRef<HTMLHeadingElement>(null);

  // No résumé to write about, and nothing written.
  if (!document && !words.data?.jobs.length) return null;

  return (
    <Section
      id="own-words"
      icon={<EditIcon className="size-[22px]" />}
      title={text.title}
      line={text.line}
      headingRef={heading}
    >
      <div className="mt-6">
        <QueryRegion
          query={words}
          skeleton={{ kind: 'block', rows: 2 }}
          label={text.loading}
          error={
            <LoadFailed
              error={words.error}
              message={text.loadFailed}
              retry={text.retry}
              onRetry={() => void words.refetch()}
              retrying={words.isFetching}
            />
          }
        >
          {({ jobs }) =>
            !document || isNotYet ? (
              <div className="grid gap-4">
                {document && <p className="m-0 text-[0.9375rem] text-ink">{text.notYet}</p>}
                <Jobs experience={[]} jobs={jobs} heading={heading} say={say} />
              </div>
            ) : (
              <QueryRegion
                query={copyQuery}
                skeleton={{ kind: 'block', rows: 2 }}
                label={text.loading}
                error={
                  <LoadFailed
                    error={copyQuery.error}
                    message={text.resumeFailed}
                    retry={text.retry}
                    onRetry={() => void copyQuery.refetch()}
                    retrying={copyQuery.isFetching}
                  />
                }
              >
                {({ resume }) => (
                  <>
                    {resume.experience.length === 0 && (
                      <p className="m-0 mb-4 text-[0.9375rem] text-ink">{text.none}</p>
                    )}
                    <Jobs experience={resume.experience} jobs={jobs} heading={heading} say={say} />
                  </>
                )}
              </QueryRegion>
            )
          }
        </QueryRegion>
      </div>
    </Section>
  );
}

function Jobs({
  experience,
  jobs,
  heading,
  say,
}: {
  experience: Experience;
  jobs: readonly OwnWordsJob[];
  heading: React.RefObject<HTMLHeadingElement | null>;
  say: (words: string) => void;
}) {
  const api = useApi();
  const queries = useQueryClient();
  const night = useNightMode();
  const rows = wordsRows(experience, jobs);
  // The job asked about (kept while the sheet slides away), and what was typed and not saved, by
  // job: closing the sheet never loses it.
  const [asked, setAsked] = useState<WordsRow>();
  const [open, setOpen] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, Answers>>({});
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const title = useRef<HTMLHeadingElement>(null);

  function ask(row: WordsRow, from: HTMLElement) {
    opener.current = from;
    setAsked(row);
    setError(null);
    setOpen(true);
  }

  async function save(row: WordsRow, answers: Answers | null) {
    if (busy) return;
    setError(null);
    setBusy(answers ? 'save' : 'delete');
    try {
      const next = await saveWords(api, row, experience, answers);
      await queries.cancelQueries({ queryKey: OWN_WORDS_KEY });
      queries.setQueryData(OWN_WORDS_KEY, next);
      setDrafts(({ [draftKey(row)]: _, ...rest }) => rest);
      setOpen(false);
      const { employer } = row.entry ?? row.job;
      say(fill(answers ? text.saved : text.deleted, { employer }));
    } catch (failure) {
      if (failure instanceof WordsChangedError) {
        void queries.invalidateQueries({ queryKey: OWN_WORDS_KEY });
        setError(text.changed);
      } else {
        setError(
          isFinal(failure) || (failure instanceof ApiError && failure.kind === 'too-many')
            ? refusalText(failure)
            : answers
              ? text.saveFailed
              : text.deleteFailed,
        );
      }
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <KeyNote />
      {rows.length > 0 && (
        <ul aria-label={text.listName} className="m-0 grid list-none gap-2 p-0">
          {rows.map((row) => {
            const { title: role, employer, ...dates } = row.entry ?? row.job;
            const draft = drafts[draftKey(row)] !== undefined;
            return (
              <li
                key={rowKey(row)}
                className="flex min-w-0 flex-wrap items-center gap-x-[13px] gap-y-3 rounded-[13px] border border-line bg-surface p-[13px]"
              >
                <div className="grid min-w-0 grow basis-60 gap-1">
                  <p className="m-0 text-[0.9375rem] font-[650] wrap-anywhere">{role}</p>
                  <p className="m-0 flex flex-wrap items-center gap-2 text-[0.8125rem] text-muted-foreground">
                    <span
                      className={cn(
                        'inline-flex min-h-6 items-center rounded-full px-[9px] text-xs font-[650]',
                        row.job && !draft
                          ? 'bg-green-wash text-green-ink'
                          : 'bg-paper-deep text-ink',
                      )}
                    >
                      {draft ? text.unsaved : row.job ? text.yours : text.fromResume}
                    </span>
                    <span className="min-w-0 wrap-anywhere">
                      {[employer, datesOf(dates)].filter(Boolean).join(' · ')}
                    </span>
                  </p>
                  {row.job && (
                    <p className="m-0 line-clamp-2 text-sm text-ink-soft wrap-anywhere">
                      “{firstWords(row.job)}”
                    </p>
                  )}
                  {!row.entry && experience.length > 0 && (
                    <p className="m-0 text-[0.8125rem] text-muted-foreground">{text.notOnResume}</p>
                  )}
                </div>
                <Button
                  variant="outline"
                  className="min-h-11"
                  aria-haspopup="dialog"
                  onClick={(event) => ask(row, event.currentTarget)}
                >
                  {row.job ? text.edit : text.write}
                  <span className="sr-only"> {fill(text.about, { title: role, employer })}</span>
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <Sheet
        open={open}
        onOpenChange={(next) => {
          if (!busy) setOpen(next);
        }}
      >
        <SheetContent
          // Outside the page's own wrapper, so it says the mode itself.
          data-mode={night ? 'night' : 'day'}
          className="grid content-start gap-5 px-[18px] pt-8 pb-8 text-ink md:px-10"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            title.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            (opener.current?.isConnected ? opener.current : heading.current)?.focus();
          }}
        >
          <div className="grid gap-1">
            <SheetTitle
              ref={title}
              tabIndex={-1}
              className="m-0 font-display text-[1.75rem] leading-tight font-medium outline-none"
            >
              {text.title}
            </SheetTitle>
            <SheetDescription className="m-0 text-sm text-muted-foreground">
              {text.sheetLine}
            </SheetDescription>
          </div>
          {asked && (
            <Questions
              row={asked}
              full={!asked.job && jobs.length >= MAX_OWN_WORDS_JOBS}
              answers={drafts[draftKey(asked)] ?? answersOf(asked.job)}
              onChange={(answers) =>
                setDrafts(({ [draftKey(asked)]: _, ...rest }) => {
                  const saved = answersOf(asked.job);
                  // Back to what is saved: nothing left to save.
                  return OWN_WORDS_QUESTIONS.every((each) => answers[each] === saved[each])
                    ? rest
                    : { ...rest, [draftKey(asked)]: answers };
                })
              }
              busy={busy}
              error={error}
              onSave={(answers) => void save(asked, answers)}
              onDelete={() => void save(asked, null)}
              onClose={() => {
                if (!busy) setOpen(false);
              }}
            />
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}

/**
 * The person's own AI key that tailoring runs on was saved before its agreement named these words,
 * so they are not sent to it (`ownWordsLoader`): said here, before anybody writes for nothing.
 */
function KeyNote() {
  const { data } = useAiModel();
  const key = data?.keys.find((each) => each.provider === data.settings.defaultSource);
  if (!key || key.ownWordsConsentAt) return null;
  const names: Record<string, string> = copy.aiPage.keys.names;
  return (
    <div className="mb-4 grid rounded-[13px] border border-line bg-paper-deep px-4 py-2">
      <p className="m-0 pt-1 text-sm text-ink">
        {fill(text.oldKey, { provider: names[key.provider] ?? key.provider })}
      </p>
      <a
        href={AI_MODEL_PATH}
        className={cn(LINK, 'inline-flex items-center')}
        onClick={(event) => followLink(event, AI_MODEL_PATH)}
      >
        {text.toKeys}
      </a>
    </div>
  );
}

/** The sheet's form: the job, what the résumé says, an example, and the three questions. */
function Questions({
  row,
  full,
  answers,
  onChange,
  busy,
  error,
  onSave,
  onDelete,
  onClose,
}: {
  row: WordsRow;
  /** As many jobs written about as are kept. */
  full: boolean;
  answers: Answers;
  onChange: (answers: Answers) => void;
  busy: 'save' | 'delete' | null;
  error: string | null;
  onSave: (answers: Answers) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const [tried, setTried] = useState(false);
  const [says, setSays] = useState(false);
  const [example, setExample] = useState(false);
  const [sure, setSure] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const { title, employer, ...dates } = row.entry ?? row.job;
  const bullets = row.entry?.bullets ?? [];
  const empty = OWN_WORDS_QUESTIONS.every((question) => !answers[question].trim());
  const problem = (question: (typeof OWN_WORDS_QUESTIONS)[number]) => {
    const length = answers[question].trim().length;
    if (length > OWN_WORDS_MAX) {
      return fill(text.tooLong, {
        max: OWN_WORDS_MAX.toLocaleString('en-US'),
        count: length.toLocaleString('en-US'),
      });
    }
    return tried && empty && question === 'did' ? text.empty : null;
  };

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || full) return;
    setTried(true);
    const wrong = OWN_WORDS_QUESTIONS.findIndex(
      (question, i) => answers[question].trim().length > OWN_WORDS_MAX || (empty && i === 0),
    );
    if (wrong >= 0) {
      form.current?.querySelectorAll('textarea')[wrong]?.focus();
      return;
    }
    onSave(answers);
  }

  return (
    <form ref={form} noValidate onSubmit={submit} className="grid gap-5">
      <div className="grid gap-1 rounded-2xl border border-line bg-surface p-4">
        <p className="m-0 font-[650] wrap-anywhere">{title}</p>
        <p className="m-0 text-sm text-muted-foreground wrap-anywhere">
          {[employer, datesOf(dates)].filter(Boolean).join(' · ')}
        </p>
        {bullets.length > 0 && (
          <button
            type="button"
            aria-expanded={says}
            onClick={() => setSays(!says)}
            className={LINK}
          >
            {says ? text.hideResume : text.showResume}
          </button>
        )}
        {says && (
          <ul className="m-0 grid list-disc gap-1 ps-5 text-sm text-ink-soft">
            {bullets.map((bullet) => (
              <li key={bullet} className="wrap-anywhere">
                {bullet}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="grid gap-1">
        <button
          type="button"
          aria-expanded={example}
          onClick={() => setExample(!example)}
          className={LINK}
        >
          {example ? text.hideExample : text.showExample}
        </button>
        {example && (
          <p className="m-0 border-s-[3px] border-s-green ps-3 text-sm text-ink-soft">
            {text.example}
          </p>
        )}
      </div>
      {OWN_WORDS_QUESTIONS.map((question) => (
        <TextAreaField
          key={question}
          label={text.questions[question].label}
          hint={text.questions[question].hint}
          rows={question === 'did' ? 4 : 3}
          value={answers[question]}
          readOnly={busy !== null}
          error={problem(question)}
          onChange={(event) => onChange({ ...answers, [question]: event.target.value })}
        />
      ))}
      <p className="m-0 rounded-[13px] bg-green-wash px-4 py-3 text-sm text-ink">{text.promise}</p>
      <p
        role="alert"
        className={cn('m-0 text-sm font-[650] text-danger-ink', !error && !full && 'sr-only')}
      >
        {full ? fill(text.full, { max: String(MAX_OWN_WORDS_JOBS) }) : error}
      </p>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" size="lg" pending={busy === 'save'} pendingLabel={text.saving}>
          {text.save}
        </Button>
        <Button
          size="lg"
          variant="outline"
          aria-disabled={busy !== null || undefined}
          onClick={onClose}
        >
          {text.close}
        </Button>
      </div>
      {row.job && (
        <div className="grid gap-3 border-t border-line pt-3">
          {sure && <p className="m-0 text-sm text-ink">{text.sure}</p>}
          <div className="flex flex-wrap gap-3">
            <Button
              variant="outline"
              className="min-h-11"
              pending={busy === 'delete'}
              pendingLabel={text.deleting}
              onClick={() => (sure ? onDelete() : setSure(true))}
            >
              {sure ? text.deleteSure : text.delete}
            </Button>
            {sure && (
              <Button variant="outline" className="min-h-11" onClick={() => setSure(false)}>
                {text.keep}
              </Button>
            )}
          </div>
        </div>
      )}
    </form>
  );
}
