import { useQueryClient } from '@tanstack/react-query';
import {
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { AI_MODEL_PATH } from '@/components/app-shell.tsx';
import { DraftCard, UseDraftButton, useChooseDraft } from '@/components/jobs/assistant-draft.tsx';
import { momentHere } from '@/components/jobs/cooldown.ts';
import { Folded } from '@/components/jobs/folded.tsx';
import { LetterPreviewButton } from '@/components/jobs/letter-preview.tsx';
import { ownKeyLimitWords, type Said } from '@/components/jobs/tailor-run.ts';
import { Alert } from '@/components/jobs/tailor-section.tsx';
import { LoadFailed } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.tsx';
import { Skeleton } from '@/components/ui/skeleton.tsx';
import { Spinner } from '@/components/ui/spinner.tsx';
import { copy, fill } from '@/copy/index.ts';
import {
  type CoverLetter,
  type CoverLetters,
  coverLetterDraftsKey,
  coverLetterFiles,
  coverLettersKey,
  isWriting,
  requestCoverLetter,
  useCoverLetterDrafts,
  useCoverLetterFiles,
  useCoverLetters,
} from '@/lib/api/cover-letters.ts';
import { draftedByName, draftOffer } from '@/lib/api/drafts.ts';
import { ApiError, isFinal, useApi } from '@/lib/api/index.ts';
import { companyName, type JobSummary, matchesKey } from '@/lib/api/jobs.ts';
import { isTailoring, tailoringsKey, useTailorings } from '@/lib/api/tailorings.ts';
import { saveFile } from '@/lib/save-file.ts';

const text = copy.matchesPage.letter;
const shared = copy.matchesPage.tailor;
const draftText = copy.matchesPage.draft;

/**
 * #51 PR D3 (the plan agreed on #51): the job pane's "Cover letter", below the résumé. Closed
 * under its name (#854). Until one is written, one line: optional, or no free runs left, and Write,
 * which starts one run (1 free run, shared with tailoring); a run at work is followed every 5 s.
 * A ready letter has Preview (a dialog laid out as its files), Copy text (the body, for a form's
 * box), a Download menu (PDF, DOCX; their 5-minute links read on the click), and Rewrite. The
 * newest ready letter stays shown while a rewrite works.
 */
export function CoverLetterSection({
  job,
  onWorking,
}: {
  job: JobSummary;
  /** #188: a letter for the job is at work: Matches follows it (`LetterWatcher`). */
  onWorking?: (jobId: string) => void;
}) {
  const api = useApi();
  const queries = useQueryClient();
  const list = useCoverLetters(job.jobId);
  // #287: an assistant's drafts, read apart: `list` stays the person's own letters.
  const drafts = useCoverLetterDrafts(job.jobId);
  const ids = { title: useId(), status: useId(), tailoring: useId(), none: useId() };
  // The company's résumé being tailored now (the section above's list, shared): a letter asked
  // for meanwhile is written from the résumé ready before it.
  const tailoring = isTailoring(useTailorings(job.companyKey).data?.tailorings[0]);
  const company = companyName(job);
  const [starting, setStarting] = useState(false);
  const [refusal, setRefusal] = useState<Said | null>(null);
  const letters = list.data?.coverLetters ?? [];
  const newest = letters[0];
  const working = isWriting(newest);
  useEffect(() => {
    if (working) onWorking?.(job.jobId);
  }, [working, onWorking, job.jobId]);
  const ready = letters.find((v) => v.status === 'ready');
  const failed = newest?.status === 'failed' ? newest : undefined;
  // The free runs used up: said by Write (a run with the user's own AI key still starts).
  const allowance = list.data?.allowance;
  const noRuns = allowance !== undefined && allowance.used >= allowance.perMonth;
  const offer = draftOffer(drafts.data?.coverLetters, letters);
  // #287: said once a draft is used (its card has gone; the section shows it as the letter).
  const [usedSaid, setUsedSaid] = useState<string | null>(null);
  // #287: where focus goes once a draft is used (its card, and the button, have gone).
  const heading = useRef<HTMLHeadingElement>(null);

  function draftUsed(used: CoverLetter) {
    // Shown as the job's letter at once, before the lists are read again.
    queries.setQueryData<CoverLetters>(coverLettersKey(job.jobId), (was) =>
      was
        ? {
            ...was,
            coverLetters: [
              used,
              ...was.coverLetters.filter((l) => l.documentId !== used.documentId),
            ],
          }
        : was,
    );
    queries.setQueryData<CoverLetters>(coverLetterDraftsKey(job.jobId), (was) =>
      was
        ? {
            ...was,
            coverLetters: was.coverLetters.map((l) =>
              l.documentId === used.documentId ? used : l,
            ),
          }
        : was,
    );
    setJustReady(false);
    setRefusal(null);
    setUsedSaid(
      fill(draftText.usedLetter, { name: draftedByName(used.draftedBy, draftText.someone) }),
    );
    // After the render that drops the card: the section, now showing it as the letter.
    requestAnimationFrame(() => heading.current?.focus());
  }

  // Write sits in the header until a letter is written, then as Rewrite in the letter's actions:
  // a different button. When the first letter arrives while Write has the focus, Rewrite takes it
  // (the focus would otherwise fall to the page, and the place in the sheet be lost).
  const writeButton = useRef<HTMLButtonElement>(null);
  const carryFocus = useRef(false);
  const [hadReady, setHadReady] = useState(ready !== undefined);
  if ((ready !== undefined) !== hadReady) {
    setHadReady(ready !== undefined);
    // Read as drawn before this change: the old button is still the one in the page.
    carryFocus.current =
      writeButton.current !== null && writeButton.current === document.activeElement;
  }
  useLayoutEffect(() => {
    if (!carryFocus.current) return;
    carryFocus.current = false;
    writeButton.current?.focus();
  });

  // A run seen at work here that ends ready is said (the letter shows outside the status region).
  // Seen only from the first read after the section opens: a cached list from before (the pane
  // closed mid-run) may still say at work for a run that ended meanwhile, unseen.
  const wasWorking = useRef(false);
  const settled = useRef(false);
  const [justReady, setJustReady] = useState(false);
  const fetching = list.isFetching;
  useEffect(() => {
    if (!settled.current) {
      if (fetching) return;
      settled.current = true;
      wasWorking.current = working;
      return;
    }
    if (wasWorking.current && !working) {
      // A refusal is about the run it met (another tab's): once that run ends, it no longer holds.
      setRefusal(null);
      // A run that ends failed before any AI call gives its free run back: the résumé section,
      // which counts the same runs, reads the count again.
      void queries.invalidateQueries({ queryKey: tailoringsKey(job.companyKey) });
    }
    if (wasWorking.current && !working && newest?.status === 'ready') setJustReady(true);
    if (working) setJustReady(false);
    wasWorking.current = working;
  }, [working, newest, fetching, queries, job.companyKey]);

  async function start() {
    setStarting(true);
    setRefusal(null);
    setUsedSaid(null);
    try {
      const { coverLetter } = await requestCoverLetter(api, job.jobId);
      // Shown at once (and followed), before the list is read again.
      queries.setQueryData<CoverLetters>(coverLettersKey(job.jobId), (was) =>
        was ? { ...was, coverLetters: [coverLetter, ...was.coverLetters] } : was,
      );
      // The résumé section above counts the same free runs.
      void queries.invalidateQueries({ queryKey: tailoringsKey(job.companyKey) });
      // #188: Matches follows it from here, even when the pane closed while this was sent.
      onWorking?.(job.jobId);
    } catch (error) {
      setRefusal((was) => ({
        ...refusalOf(error, list.data?.allowance),
        count: (was?.count ?? 0) + 1,
      }));
      // Refused as out of runs (used elsewhere): the résumé section's count is out of date too.
      void queries.invalidateQueries({ queryKey: tailoringsKey(job.companyKey) });
    } finally {
      setStarting(false);
      // The allowance (a run counted), or a run found at work: the list as the API has it.
      void list.refetch();
    }
  }

  if (list.isPending) {
    return (
      <section aria-labelledby={ids.title} aria-busy="true" className={SECTION_CLASS}>
        <Folded title={<Heading id={ids.title} />}>
          <Skeleton kind="lines" rows={2} />
        </Folded>
      </section>
    );
  }
  if (list.isError && !list.data) {
    return (
      <section aria-labelledby={ids.title} className={SECTION_CLASS}>
        <Heading id={ids.title} />
        <LoadFailed
          error={list.error}
          message={text.loadFailed}
          retry={text.retry}
          onRetry={() => void list.refetch()}
          retrying={list.isFetching}
        />
      </section>
    );
  }
  // #121: one line until a letter is written: its name, that it's optional, and Write.
  const write = (
    // Outline either way: Apply on the employer’s site stays the pane's one main action.
    <Button
      ref={writeButton}
      variant="outline"
      pending={starting}
      pendingLabel={text.starting}
      aria-disabled={working || undefined}
      data-unavailable={working || undefined}
      aria-describedby={
        working
          ? ids.status
          : [tailoring && ids.tailoring, noRuns && ids.none].filter(Boolean).join(' ') || undefined
      }
      onClick={() => {
        if (!working) void start();
      }}
    >
      {ready ? text.again : text.start}
    </Button>
  );
  return (
    <section aria-labelledby={ids.title} className={SECTION_CLASS}>
      {/* #854: closed under its name, with how it stands: a letter is optional. */}
      <Folded
        title={<Heading id={ids.title} focusRef={heading} />}
        note={
          working
            ? text.notes.working
            : offer.ready
              ? fill(text.notes.drafted, {
                  name: draftedByName(offer.ready.draftedBy, draftText.someoneStart),
                })
              : ready
                ? text.notes.ready
                : text.notes.none
        }
      >
        {!ready && (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
            {/* A failed run says so below; this line would read as nothing tried. */}
            {!working && (noRuns || !failed) && (
              <p id={ids.none} className="m-0 text-sm text-muted-foreground">
                {noRuns ? text.noRuns : text.none}
              </p>
            )}
            {write}
          </div>
        )}
        {ready && <ReadyLetter letter={ready} company={company} rewrite={write} />}
        {offer.ready && (
          <LetterDraft
            key={offer.ready.documentId}
            letter={offer.ready}
            company={company}
            onUsed={draftUsed}
            onRefused={(words) => setRefusal((was) => ({ words, count: (was?.count ?? 0) + 1 }))}
            // After the render that drops the card: the section's heading.
            onGone={() => requestAnimationFrame(() => heading.current?.focus())}
            onSettled={() => {
              void queries.invalidateQueries({ queryKey: coverLettersKey(job.jobId) });
              // #188: Matches' row says the job's letter is ready.
              void queries.invalidateQueries({ queryKey: matchesKey });
            }}
          />
        )}
        {/* #287: a draft being written is said quietly: never the person's "Writing…" or failure. */}
        {offer.drafting && (
          <p className="m-0 text-sm text-muted-foreground">
            {fill(draftText.draftingLetter, {
              name: draftedByName(offer.drafting.draftedBy, draftText.someoneStart),
            })}
          </p>
        )}
        {ready && !working && noRuns && (
          <p id={ids.none} className="m-0 text-sm text-muted-foreground">
            {text.noRunsAgain}
          </p>
        )}
        {/* Not refused: a letter from the résumé there now may be what is wanted. */}
        {tailoring && !working && (
          <p id={ids.tailoring} className="m-0 text-sm font-[650] text-ink-soft">
            {fill(text.tailoringNow, { company })}
          </p>
        )}
      </Folded>
      {/* Outside the closed part, so they are seen and read out either way. */}
      {/* Always there, so the run's progress and its end (ready or failed) are read out. */}
      <div id={ids.status} role="status" className={working || failed ? 'grid gap-1' : 'sr-only'}>
        {working && (
          <>
            <p className="m-0 flex items-center gap-2 font-[650] text-ink">
              <Spinner />
              {text.working}
            </p>
            <p className="m-0 text-sm text-muted-foreground">{text.workingLine}</p>
          </>
        )}
        {!working && !failed && justReady && <p className="m-0">{text.readyNow}</p>}
        {failed && (
          <>
            <p className="m-0 font-[650] text-danger-ink">{text.failedTitle}</p>
            {failed.message && <p className="m-0 text-sm text-ink-soft">{failed.message}</p>}
          </>
        )}
      </div>
      {/* One element, its words changed: a status region mounted with its words is often not read. */}
      <p role="status" className={usedSaid ? 'm-0 text-sm text-green-ink' : 'sr-only'}>
        {usedSaid ?? ''}
      </p>
      <Alert said={refusal} />
    </section>
  );
}

const SECTION_CLASS = 'grid gap-3';

function Heading({
  id,
  focusRef,
}: {
  id: string;
  /** #287: focused once a draft is used (its button has gone); not in the tab order. */
  focusRef?: Ref<HTMLHeadingElement>;
}) {
  return (
    <h3
      id={id}
      ref={focusRef}
      tabIndex={focusRef ? -1 : undefined}
      className="m-0 text-base font-[700] outline-none"
    >
      {text.title}
    </h3>
  );
}

/** Why a Write click started nothing (apps/api/src/cover-letters.ts codes). */
function refusalOf(
  error: unknown,
  allowance: CoverLetters['allowance'] | undefined,
): Omit<Said, 'count'> {
  if (!(error instanceof ApiError)) return { words: shared.startFailed };
  switch (error.code) {
    case 'tailoring_allowance':
      return allowance
        ? {
            words: fill(text.allowanceRefused, {
              perMonth: String(allowance.perMonth),
              date: momentHere(allowance.nextAt),
            }),
          }
        : { words: shared.startFailed };
    case 'own_key_limit':
      return { words: ownKeyLimitWords(allowance?.nextAt) };
    case 'cover_letter_busy':
      return { words: text.busy };
    // #275: the platform paused new AI work.
    case 'cost-paused':
      return { words: shared.paused };
    case 'model_needed':
      return { words: text.modelNeeded, link: { label: shared.toAiModel, path: AI_MODEL_PATH } };
    case 'ai-key-not-usable':
      return { words: shared.keyNotUsable, link: { label: shared.toAiModel, path: AI_MODEL_PATH } };
    case 'no_resume':
      return { words: shared.noResume, link: { label: shared.toResumes, path: '/resumes' } };
    case 'no_jobs':
      return { words: text.noJobs };
    case 'no_company':
      return { words: text.noCompany };
  }
  // The answer was lost: the run may have started. The list read again after says.
  if (error.kind === 'unsure') return { words: text.unsure };
  return { words: error.kind === 'offline' ? shared.offline : shared.startFailed };
}

/** The newest ready letter: what it was written from, then Preview, Copy text, Download, Rewrite. */
function ReadyLetter({
  letter,
  company,
  rewrite,
}: {
  letter: CoverLetter;
  company: string;
  rewrite: ReactNode;
}) {
  const actions = useLetterActions(letter);
  const date = momentHere(letter.finishedAt ?? letter.createdAt);
  return (
    <div className="grid gap-3">
      <p className="m-0 text-sm text-muted-foreground">
        {letter.draftedBy
          ? fill(draftText.madeBy, {
              name: draftedByName(letter.draftedBy, draftText.someone),
              date,
            })
          : letter.from === 'tailored'
            ? fill(text.fromTailored, { date, company })
            : fill(text.fromBase, { date })}
      </p>
      <Actions
        state={actions}
        menu
        preview={
          <LetterPreviewButton
            documentId={letter.documentId}
            company={company}
            footer={<Actions state={actions} />}
          />
        }
        after={rewrite}
      />
    </div>
  );
}

/**
 * #287: an assistant's letter draft for the job, newer than the person's own: who drafted it,
 * Preview (the same dialog as theirs, with Copy text and the downloads), Download, and Use this
 * draft. Copy text is in the preview only: the pane's Copy text is the person's letter's.
 */
function LetterDraft({
  letter,
  company,
  onUsed,
  onRefused,
  onGone,
  onSettled,
}: {
  letter: CoverLetter;
  company: string;
  onUsed: (used: CoverLetter) => void;
  /** Said in the section's alert, outside the card: it may go once the lists are read again. */
  onRefused: (words: string) => void;
  /** The card went while it held the focus. */
  onGone: () => void;
  onSettled: () => void;
}) {
  const name = draftedByName(letter.draftedBy, draftText.someone);
  const actions = useLetterActions(letter);
  const choose = useChooseDraft({
    letter: true,
    name,
    onUsed: (used) => onUsed(used as CoverLetter),
    onRefused,
    onSettled,
  });
  return (
    <DraftCard
      onGone={onGone}
      title={fill(draftText.letterTitle, {
        name: draftedByName(letter.draftedBy, draftText.someoneStart),
      })}
      lines={[fill(draftText.line, { date: momentHere(letter.finishedAt ?? letter.createdAt) })]}
      actions={
        <Actions
          state={actions}
          menu
          copyText={false}
          of={fill(draftText.downloadLetterOf, { name })}
          preview={
            <LetterPreviewButton
              documentId={letter.documentId}
              company={company}
              name={fill(draftText.previewLetterName, { name })}
              title={fill(draftText.previewLetterTitle, { name, company })}
              footer={<Actions state={actions} />}
            />
          }
          after={
            <UseDraftButton
              pending={choose.using}
              of={fill(draftText.useOfLetter, { name })}
              onClick={() => void choose.use(letter.documentId)}
            />
          }
        />
      }
    />
  );
}

/**
 * Copy text and the downloads' state, shared by the pane's buttons and the preview's, so what was
 * asked for in the dialog is said in the pane once it closes. The letter's text is read when it
 * shows (once; it never changes), so Copy writes it in the click itself: browsers refuse a
 * clipboard write that waits on the network. A result for a letter that is no longer the newest
 * (a rewrite ended meanwhile) is dropped, and a new letter starts clean.
 */
function useLetterActions(letter: CoverLetter) {
  const api = useApi();
  const files = useCoverLetterFiles(letter.documentId);
  const [getting, setGetting] = useState<'pdf' | 'docx' | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const [copied, setCopied] = useState(false);
  const current = useRef(letter.documentId);
  useEffect(() => {
    if (current.current === letter.documentId) return;
    current.current = letter.documentId;
    setGetting(null);
    setSaid(null);
    setCopied(false);
  }, [letter.documentId]);
  const fail = (words: string) => setSaid((was) => ({ words, count: (was?.count ?? 0) + 1 }));

  async function copyText() {
    // What was said stays until something new is (each press that fails is said again: a new
    // alert, `count` up).
    setCopied(false);
    const body = files.data?.text;
    if (!body) {
      // Still being read: said, so the next press has it. Read and failed: read again. Read
      // without its text (not expected): unavailable, as the preview says.
      if (files.isError) void files.refetch();
      fail(
        files.isError
          ? text.copyUnread
          : files.isSuccess
            ? text.preview.unavailable
            : text.copyLoading,
      );
      return;
    }
    try {
      if (!navigator.clipboard?.writeText) throw new Error('no clipboard');
      await navigator.clipboard.writeText(body);
      if (current.current !== letter.documentId) return;
      setSaid(null);
      setCopied(true);
    } catch {
      if (current.current === letter.documentId) fail(text.copyFailed);
    }
  }

  async function download(kind: 'pdf' | 'docx') {
    if (getting !== null) return;
    const asked = letter.documentId;
    setGetting(kind);
    setSaid(null);
    setCopied(false);
    try {
      const read = await coverLetterFiles(api, asked);
      const url = read.downloads?.[kind];
      if (!url) throw new Error('no download');
      // Saved even if a rewrite ended meanwhile: it is the file that was asked for.
      const pdfName = letter.fileName ?? text.fileNameFallback;
      saveFile(url, kind === 'pdf' ? pdfName : pdfName.replace(/\.pdf$/, '.docx'));
    } catch {
      if (current.current === asked) fail(shared.downloadFailed);
    } finally {
      if (current.current === asked) setGetting(null);
    }
  }
  return { getting, said, copied, copyText, download };
}

type ActionsState = ReturnType<typeof useLetterActions>;

/**
 * Preview (in the pane only), Copy text, then PDF and DOCX: in the pane (`menu`, #121) one
 * Download menu, as the résumé's; in the preview's footer, two buttons.
 */
function Actions({
  state,
  preview,
  after,
  menu = false,
  copyText: withCopy = true,
  of = text.downloadOf,
}: {
  state: ActionsState;
  preview?: ReactNode;
  /** What follows the downloads (in the pane, Rewrite). */
  after?: ReactNode;
  menu?: boolean;
  /** #287: Copy text in the row (an assistant's draft has it in its preview only). */
  copyText?: boolean;
  /** Read after the Download menu's word (not shown): what it saves. */
  of?: string;
}) {
  const { getting, said, copied, copyText, download } = state;
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {preview}
        {withCopy && (
          <Button variant="outline" onClick={() => void copyText()}>
            {text.copyText}
          </Button>
        )}
        {menu ? (
          // Not modal: the sheet under it stays as it is (no second focus trap or scroll lock).
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                pending={getting !== null}
                pendingLabel={
                  <>
                    {shared.downloading}
                    <span className="sr-only"> {of}</span>
                  </>
                }
                // Named apart from the résumé's Download in the same pane by words read, not
                // seen, so the name always holds the words shown (also while "Preparing…").
              >
                {shared.download}
                <span className="sr-only"> {of}</span>
                <span aria-hidden="true" className="text-xs text-ink-soft">
                  ▾
                </span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem onSelect={() => void download('pdf')}>
                {shared.pdf}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void download('docx')}>
                {shared.docx}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <>
            {/* Named apart from the résumé's buttons in the same pane (the visible words first). */}
            <Button
              variant="outline"
              pending={getting === 'pdf'}
              pendingLabel={shared.downloading}
              aria-label={getting === 'pdf' ? undefined : text.downloadPdfName}
              onClick={() => void download('pdf')}
            >
              {shared.downloadPdf}
            </Button>
            <Button
              variant="outline"
              pending={getting === 'docx'}
              pendingLabel={shared.downloading}
              aria-label={getting === 'docx' ? undefined : text.downloadDocxName}
              onClick={() => void download('docx')}
            >
              {shared.downloadDocx}
            </Button>
          </>
        )}
        {after}
      </div>
      {/* One element, its words changed: a status region mounted with its words is often not read. */}
      <p role="status" className={copied ? 'm-0 text-sm text-green-ink' : 'sr-only'}>
        {copied ? text.copied : ''}
      </p>
      <Alert said={said} />
    </div>
  );
}

/** #188: how many times Matches is read again for a letter's link, 2 s apart. */
const LINK_READS = 3;

/**
 * #188: follows a job's letter from Matches itself, so its end is seen even once the pane that
 * started it closes. Once it ends ready, Matches is read again until its row names the letter
 * (the worker links the job just after the letter ends), at most `LINK_READS` times; then
 * `onDone` stops following.
 */
export function LetterWatcher({
  jobId,
  linkedId,
  onDone,
}: {
  jobId: string;
  /** The letter Matches' row for the job names now, if any. */
  linkedId: string | undefined;
  onDone: (jobId: string) => void;
}) {
  const queries = useQueryClient();
  const list = useCoverLetters(jobId);
  const newest = list.data?.coverLetters[0];
  const working = isWriting(newest);
  const stopped = isFinal(list.error);
  // Reads made for this letter (a Rewrite's letter starts again from none).
  const [counted, setCounted] = useState<{ documentId?: string; reads: number }>({ reads: 0 });
  const reads = counted.documentId === newest?.documentId ? counted.reads : 0;
  useEffect(() => {
    // Signed out (or the account closed): reading again can't help, so it isn't followed. Any
    // other failed read leaves it followed (Matches still reads it on the next crawl or focus).
    if (stopped) {
      onDone(jobId);
      return;
    }
    if (!list.data || working) return;
    // Ended failed (nothing new to say), already named, or read enough times: done.
    if (newest?.status !== 'ready' || linkedId === newest.documentId || reads >= LINK_READS) {
      onDone(jobId);
      return;
    }
    void queries.invalidateQueries({ queryKey: matchesKey });
    const documentId = newest.documentId;
    const next = setTimeout(() => setCounted({ documentId, reads: reads + 1 }), 2000);
    return () => clearTimeout(next);
  }, [list.data, working, stopped, newest, linkedId, reads, queries, onDone, jobId]);
  return null;
}
