import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, type Ref, useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { AlertIcon, DocumentIcon, UploadIcon } from '@/components/icons.tsx';
import { stageLine, statusLine } from '@/components/resumes/document-status.ts';
import {
  pickRefusal,
  sendResume,
  useDropOnlyOn,
  useFileDrop,
} from '@/components/resumes/send-resume.ts';
import { Button } from '@/components/ui/button.tsx';
import { Progress } from '@/components/ui/progress.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy, fill } from '@/copy/index.ts';
import {
  ACCEPT,
  checkFile,
  type Document,
  documentsQuery,
  isChecking,
  isUnusable,
  startingDocument,
  useDocument,
  useDocuments,
} from '@/lib/api/documents.ts';
import { ApiError, isFinal, useApi } from '@/lib/api/index.ts';
import { useLongWait } from '@/lib/use-delayed-pending.ts';
import { cn } from '@/lib/utils.ts';
import { Heading } from './flow-fields.tsx';
import {
  FLOW_FOOTER,
  FLOW_NEXT,
  FLOW_SKIP,
  LoadFailed,
  refusalText,
  StepIntro,
  useSaying,
} from './parts.tsx';

/** What the deputy beside the step shows: at rest, at work on the file, or pleased with it. */
export type ResumeMood = 'idle' | 'working' | 'ready';

/**
 * Set it up, step 3 (#33): the résumé, optional. A PDF or DOCX file is dropped or chosen, checked
 * here first (type, size, name), then started with the API (`POST /me/documents`), sent to the
 * presigned form with its progress shown, and followed while the server checks it for malware and
 * reads its text, until it is ready (or not, with the server's reason). The step holds one résumé:
 * to change it, remove it first (more are managed on the Résumés page). Continue is offered once a
 * file is in (the server's check carries on if the person moves on); until then, Skip for now.
 */
export function StepResume({
  onDone,
  onBack,
  onMood,
  checkEvery,
  flow,
  beforeFooter,
}: {
  /** #473: under the upload, above the set-up's footer (the terms tick). */
  beforeFooter?: ReactNode;
  /**
   * #408, #852: in the set-up: its own title, and Continue, which asks for a résumé until one is
   * in, with Add it later beside it (`onLater`) until then.
   */
  flow?: { titleRef: Ref<HTMLHeadingElement>; onLater: () => void };
  onDone: () => void;
  onBack: () => void;
  onMood: (mood: ResumeMood) => void;
  /** How often a résumé being checked is asked about (2 s; the tests ask faster). */
  checkEvery?: number;
}) {
  const text = copy.setUp.resume;
  const documents = useDocuments();
  // What the form says, once it is on screen (null before, and after it goes).
  const [form, setForm] = useState<FormState | null>(null);
  const mood = form?.mood ?? 'idle';
  useEffect(() => onMood(mood), [mood, onMood]);
  // The footer is always there (the step is optional, so it never traps anyone): Skip for now
  // until the form shows a résumé to continue with.
  const canContinue = form?.canContinue ?? false;
  const [missing, setMissing] = useState(false);
  // A résumé in: the ask for one goes.
  useEffect(() => {
    if (canContinue) setMissing(false);
  }, [canContinue]);
  return (
    <>
      {flow ? (
        <Heading
          titleRef={flow.titleRef}
          title={copy.getStarted.resume.title}
          line={copy.getStarted.resume.line}
        />
      ) : (
        <StepIntro eyebrow={text.eyebrow} title={text.title} intro={text.intro} />
      )}
      {/* #496: while the résumés are first read, an unseen empty upload area holds the place, so
          nothing moves when they arrive (a new account has none: the same area, then shown). A
          placeholder of another height made the set-up jump just after sign-up. */}
      {documents.isPending && !documents.isPaused ? (
        <div className="invisible" aria-hidden inert>
          <ResumeForm saved={[]} onState={ignoreState} checkEvery={checkEvery} placeholder />
        </div>
      ) : null}
      <QueryRegion
        query={documents}
        className={cn(documents.isPending && !documents.isPaused && 'hidden')}
        skeleton={{ kind: 'block', rows: 2 }}
        label={text.loading}
        error={
          <LoadFailed
            error={documents.error}
            message={text.loadFailed}
            retry={text.retry}
            onRetry={() => documents.refetch()}
          />
        }
      >
        {(saved) => <ResumeForm saved={saved} onState={setForm} checkEvery={checkEvery} />}
      </QueryRegion>
      {!flow ? (
        <div className="flex flex-wrap items-center gap-3">
          {/* Waiting while busy (aria-disabled: presses are ignored, focus stays). */}
          <Button size="lg" onClick={onDone} aria-disabled={form?.busy || undefined}>
            {canContinue ? copy.setUp.continue : text.skip}
          </Button>
          <Button
            variant="outline"
            size="lg"
            onClick={onBack}
            aria-disabled={form?.busy || undefined}
          >
            {copy.setUp.back}
          </Button>
        </div>
      ) : (
        // #408, #852: the set-up's footer: one button, and Add it later until a résumé is in.
        <>
          {/* #473: the terms, right under the upload. */}
          {beforeFooter}
          <div className={FLOW_FOOTER}>
            {missing && (
              <p role="alert" className="m-0 text-sm font-semibold text-danger-ink sm:me-auto">
                {text.required}
              </p>
            )}
            {!canContinue && (
              <button
                type="button"
                className={FLOW_SKIP}
                onClick={flow.onLater}
                disabled={form?.busy}
              >
                {copy.getStarted.resume.later}
              </button>
            )}
            <Button
              className={FLOW_NEXT}
              onClick={() => {
                if (!canContinue) {
                  setMissing(true);
                  return;
                }
                onDone();
              }}
              // Not disabled for a missing résumé: the press says what is needed (#479).
              aria-disabled={form?.busy || undefined}
            >
              {copy.setUp.continue}
            </Button>
          </div>
        </>
      )}
    </>
  );
}

/** What the form tells the step: the deputy's mood, and what the footer offers. */
interface FormState {
  mood: ResumeMood;
  /** A file is in (being checked, or ready): Continue; otherwise Skip for now. */
  canContinue: boolean;
  /** An upload or a removal is under way: the footer waits (Cancel stops an upload). */
  busy: boolean;
}

/** What the step holds: nothing yet, a file on its way up, or a résumé the API has. */
type Held =
  | { kind: 'none' }
  | { kind: 'uploading'; name: string; progress: number }
  | { kind: 'document'; document: Document };

/** The unseen placeholder's form: its state is never shown. */
const ignoreState = () => {};

function ResumeForm({
  saved,
  onState,
  checkEvery,
  placeholder = false,
}: {
  /**
   * #496: the unseen copy that holds the place while the résumés load: no file input, so a file
   * picked or dropped then can only reach the real form.
   */
  placeholder?: boolean;
  /** The person's résumés, newest first; the step starts from `startingDocument`'s pick. */
  saved: Document[];
  onState: (state: FormState | null) => void;
  checkEvery: number | undefined;
}) {
  const text = copy.setUp.resume;
  const api = useApi();
  const [held, setHeld] = useState<Held>(() => {
    const document = startingDocument(saved);
    return document ? { kind: 'document', document } : { kind: 'none' };
  });
  // #682: the list this step starts from is read once, as the set-up opens: a résumé given or
  // removed here is changed in it too, so going Back shows what was done, not an empty step.
  const queries = useQueryClient();
  const listed = useCallback(
    (change: (list: Document[]) => Document[]) => {
      const { queryKey } = documentsQuery(api);
      // A read already on its way answers from before the change.
      void queries.cancelQueries({ queryKey, exact: true });
      queries.setQueryData<Document[]>(queryKey, (list) => list && change(list));
    },
    [api, queries],
  );
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const { spoken, say, hush } = useSaying();
  const picker = useRef<HTMLInputElement>(null);
  const fileLine = useRef<HTMLSpanElement>(null);
  const zone = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLOListElement>(null);
  // The step went back to choosing a file and focus moves to its button once it is there (always
  // after the person's own Cancel or Remove; after a removal elsewhere, only if it was on the résumé).
  const refocus = useRef(false);
  const choose = useRef<HTMLButtonElement>(null);
  // The upload under way, stopped by Cancel or by leaving the step.
  const sending = useRef<AbortController | null>(null);
  // An upload or removal that ends after the person has left must not touch anything.
  const here = useRef(true);
  useEffect(() => {
    // Set on every mount: React's development check mounts, unmounts and mounts again.
    here.current = true;
    return () => {
      here.current = false;
      sending.current?.abort();
    };
  }, []);

  useDropOnlyOn(zone);
  const drop = useFileDrop(([file]) => {
    if (file) void add(file);
  });

  /** Shows why something didn't work; a line still to be said no longer holds. */
  function fail(reason: string) {
    hush();
    setError(reason);
  }

  const polled = useDocument(held.kind === 'document' ? held.document : null, checkEvery);
  const document = held.kind === 'document' ? (polled.data ?? held.document) : null;
  // Its latest status too: a ready résumé is still ready on Back, not being checked again.
  const latest = polled.data;
  useEffect(() => {
    if (!latest) return;
    listed((list) => list.map((each) => (each.documentId === latest.documentId ? latest : each)));
  }, [latest, listed]);
  // The polling stopped because asking again can't help: nothing is being followed any more.
  const pollEnded = isFinal(polled.error) ? refusalText(polled.error) : null;
  const checking = document !== null && isChecking(document) && pollEnded === null;
  const unusable = document !== null && isUnusable(document);
  const long = useLongWait(checking);

  const mood: ResumeMood =
    held.kind === 'uploading' || checking
      ? 'working'
      : document?.status === 'ready'
        ? 'ready'
        : 'idle';

  // Each stage the server's check reaches is said as it comes (a file already done when the step
  // opened is not news). A failure is said by the alert below the list.
  const lastStatus = useRef(document?.status);
  useEffect(() => {
    const before = lastStatus.current;
    lastStatus.current = document?.status;
    if (!document || before === document.status || before === undefined) return;
    const name = document.fileName;
    if (document.status === 'processing') say(fill(text.said.reading, { name }));
    if (document.status === 'ready') say(fill(text.said.ready, { name }));
  }, [document, say, text]);

  /** Puts the step back to choosing a file; focus goes to its button once it is back (`focus`). */
  const startOver = useCallback((focus = true) => {
    refocus.current = focus;
    setHeld({ kind: 'none' });
  }, []);
  useEffect(() => {
    if (held.kind !== 'none' || !refocus.current) return;
    refocus.current = false;
    choose.current?.focus();
  }, [held]);

  /** The résumé is gone (removed here, or elsewhere): forgotten, the step starts over, and says so. */
  const cleared = useCallback(
    (document: Document, focus: boolean) => {
      listed((list) => list.filter((each) => each.documentId !== document.documentId));
      setError(null);
      setRemoving(false);
      startOver(focus);
      say(fill(text.said.removed, { name: document.fileName }));
    },
    [listed, say, startOver, text],
  );

  // Removed somewhere else while being followed here (a Remove under way here settles it itself).
  const gone = polled.error instanceof ApiError && polled.error.kind === 'not-found';
  useEffect(() => {
    if (!gone || removing || held.kind !== 'document') return;
    cleared(held.document, list.current?.contains(globalThis.document.activeElement) ?? false);
  }, [gone, removing, held, cleared]);

  async function add(file: File) {
    setError(null);
    const checked = checkFile(file);
    if (!checked.ok) {
      fail(pickRefusal(checked.reason, file.name));
      return;
    }
    const name = checked.input.fileName;
    const controller = new AbortController();
    sending.current = controller;
    flushSync(() => setHeld({ kind: 'uploading', name, progress: 0 }));
    keepFocus();
    say(fill(text.said.uploading, { name }));
    const sent = await sendResume(api, file, checked.input, {
      signal: controller.signal,
      onProgress: (fraction) => {
        if (here.current) {
          setHeld((now) => (now.kind === 'uploading' ? { ...now, progress: fraction } : now));
        }
      },
    });
    sending.current = null;
    if (!here.current) return;
    if (sent.kind === 'cancelled') {
      startOver();
      say(fill(text.said.cancelled, { name }));
      return;
    }
    if (sent.kind === 'failed') {
      fail(sent.reason);
      startOver();
      return;
    }
    // In: the server checks it now (the API's next read says so too).
    listed((list) => [sent.document, ...list]);
    flushSync(() => setHeld({ kind: 'document', document: sent.document }));
    keepFocus();
    say(fill(text.said.checking, { name }));
  }

  /**
   * Where focus goes when a change took away the control that had it (Choose a file as the upload
   * starts, Cancel as it ends): the file's line, which says what is happening, and where Enter does
   * nothing (never Remove: an Enter meant for Cancel must not remove the file). Focus anywhere else
   * stays put.
   */
  function keepFocus() {
    const focused = globalThis.document.activeElement;
    if (!focused || focused === globalThis.document.body) fileLine.current?.focus();
  }

  async function remove(document: Document) {
    setError(null);
    setRemoving(true);
    try {
      await api.request('DELETE', `/me/documents/${document.documentId}`);
    } catch (failure) {
      // Already gone is what was asked for.
      if (!(failure instanceof ApiError && failure.kind === 'not-found')) {
        if (!here.current) return;
        setRemoving(false);
        fail(isFinal(failure) ? refusalText(failure) : text.removeFailed);
        return;
      }
    }
    if (here.current) cleared(document, true);
  }

  const uploading = held.kind === 'uploading';
  const busy = uploading || removing;
  // A file is in (being checked, or ready): the server carries on if the person moves on.
  const canContinue = document !== null && !unusable;
  useEffect(() => onState({ mood, canContinue, busy }), [mood, canContinue, busy, onState]);
  useEffect(() => () => onState(null), [onState]);
  const alert = error ?? pollEnded ?? (unusable ? (document?.error ?? text.unusable) : null);
  return (
    <div className="grid gap-6">
      {held.kind === 'none' ? (
        // The zone takes a dropped file; its button (and the hidden picker) is the way in for
        // everyone else, so the zone itself is not a control.
        <div
          ref={zone}
          data-dragging={drop.dragging || undefined}
          {...drop.handlers}
          className="group grid justify-items-center gap-2 rounded-[22px] border-[1.5px] border-dashed border-line-strong bg-surface p-[21px] text-center [@media(min-width:1024px)_and_(max-height:780px)]:p-[13px] transition-colors duration-180 data-dragging:border-green-line data-dragging:bg-green-wash sm:p-[34px]"
        >
          <span
            aria-hidden="true"
            className="mb-1 grid size-[55px] place-items-center [@media(min-width:1024px)_and_(max-height:780px)]:size-10 rounded-full bg-paper-deep text-ink-soft transition-colors duration-180 group-data-dragging:bg-green-soft group-data-dragging:text-green-ink"
          >
            <UploadIcon />
          </span>
          <p className="m-0 text-[0.9375rem] font-[700]">{text.dropTitle}</p>
          <p
            id="resume-drop-meta"
            className="m-0 max-w-[440px] text-xs text-muted-foreground group-data-dragging:text-ink-soft"
          >
            {text.dropMeta}
          </p>
          <Button
            ref={choose}
            variant="outline"
            className="mt-2"
            aria-describedby="resume-drop-meta"
            onClick={() => picker.current?.click()}
          >
            {text.choose}
          </Button>
          {!placeholder && (
            <input
              ref={picker}
              type="file"
              accept={ACCEPT}
              tabIndex={-1}
              aria-hidden="true"
              className="hidden"
              onChange={(event) => {
                const [file] = event.target.files ?? [];
                // Cleared, so choosing the same file again (after removing it) still counts.
                event.target.value = '';
                if (file) void add(file);
              }}
            />
          )}
        </div>
      ) : (
        <ol
          ref={list}
          aria-label={text.listName}
          className="@container m-0 grid list-none gap-2 p-0"
        >
          <li
            data-state={uploading ? 'uploading' : document?.status}
            // On a narrow card the actions go under the name, so a long name keeps its width.
            className="grid min-w-0 grid-cols-[34px_minmax(0,1fr)] items-center gap-x-[13px] gap-y-2 rounded-[13px] border border-line bg-surface p-[13px] @sm:grid-cols-[34px_minmax(0,1fr)_auto]"
          >
            <span
              aria-hidden="true"
              className={cn(
                'grid size-[34px] place-items-center rounded-[11px] bg-paper-deep text-ink-soft',
                document?.status === 'ready' && 'bg-green-soft text-green-ink',
                unusable && 'text-danger-ink',
              )}
            >
              {unusable ? <AlertIcon /> : <DocumentIcon />}
            </span>
            <span
              ref={fileLine}
              tabIndex={-1}
              className="grid min-w-0 gap-0.5 rounded-[6px] outline-none focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring focus-visible:outline-solid"
            >
              <span className="text-[0.9375rem] font-[650] wrap-anywhere">
                {held.kind === 'uploading' ? held.name : document?.fileName}
              </span>
              <span className="text-[0.8125rem] text-muted-foreground">
                {document ? statusLine(document) : stageLine('uploading')}
              </span>
            </span>
            <span className="col-start-2 flex flex-wrap items-center gap-2 @sm:col-start-auto @sm:justify-end">
              {document?.status === 'ready' && (
                <span className="inline-flex min-h-7 items-center rounded-full bg-green-wash px-[11px] text-xs font-[650] whitespace-nowrap text-green-ink">
                  {text.ready}
                </span>
              )}
              {uploading ? (
                // Its own button, not Remove relabelled: Enter meant for Cancel must never remove.
                <Button key="cancel" variant="outline" onClick={() => sending.current?.abort()}>
                  {text.cancel}
                  <span className="sr-only"> {held.name}</span>
                </Button>
              ) : (
                document && (
                  <Button
                    key="remove"
                    variant="outline"
                    pending={removing}
                    pendingLabel={text.removing}
                    onClick={() => remove(document)}
                  >
                    {text.remove}
                    <span className="sr-only"> {document.fileName}</span>
                  </Button>
                )
              )}
            </span>
            {held.kind === 'uploading' && (
              <Progress
                label={text.uploading}
                value={held.progress * 100}
                className="col-span-full"
              />
            )}
          </li>
        </ol>
      )}
      <p
        role="status"
        className={cn('m-0 -mt-3 text-sm text-muted-foreground', !(checking && long) && 'sr-only')}
      >
        {checking && long ? copy.loading.background : ''}
      </p>
      <p role="status" className="sr-only">
        {spoken}
      </p>
      <p role="alert" className={cn('m-0 text-sm font-[650] text-danger-ink', !alert && 'sr-only')}>
        {alert}
      </p>
    </div>
  );
}
