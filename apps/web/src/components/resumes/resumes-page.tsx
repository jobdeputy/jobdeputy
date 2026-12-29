import { MAX_DOCUMENTS } from '@jobdeputy/shared/documents';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type Ref, useEffect, useRef, useState } from 'react';
import { DocumentIcon } from '@/components/icons.tsx';
import type { EditorPlace } from '@/components/jobs/resume-editor.tsx';
import { PageIntro } from '@/components/page-intro.tsx';
import { Section } from '@/components/section.tsx';
import { LoadFailed, refusalText, useSaying } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import { ConfirmSheet } from '@/components/ui/confirm-sheet.tsx';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy, fill } from '@/copy/index.ts';
import {
  CHECK_EVERY_MS,
  type Document,
  documentsQuery,
  isUnusable,
  wasUploadedHere,
} from '@/lib/api/documents.ts';
import { ApiError, isFinal, useApi } from '@/lib/api/index.ts';
import { saveFile } from '@/lib/save-file.ts';
import { cn } from '@/lib/utils.ts';
import { AddResumes } from './add-resumes.tsx';
import { BaseResumeEditDialog } from './base-resume-editor.tsx';
import { statusLine } from './document-status.ts';
import { RenameSheet } from './rename-sheet.tsx';
import { ResumeCheck } from './resume-check.tsx';
import { ResumeDesigns } from './resume-designs.tsx';
import { ResumeDrafts } from './resume-drafts.tsx';

/** A row's actions that wait for the API in the row itself. */
type RowAction = 'default' | 'download';

/** What the page does to a row; its button is where focus is when it starts. */
interface RowHandlers {
  onMakeDefault: (document: Document) => void;
  onDownload: (document: Document) => void;
  onRename: (document: Document, from: HTMLElement) => void;
  onDelete: (document: Document, from: HTMLElement) => void;
  /** #124: a ready résumé's sections, to edit. */
  onEdit: (document: Document, from: HTMLElement) => void;
}

/**
 * The Résumés page (#33 piece 6b, the round 7 prototype's documents-preview Library): every résumé
 * the person keeps, newest first, with its stage or kind and size, the default marked, and how
 * many of the 10 are used. Delete asks first (the file is deleted for good); deleting the default
 * hands it to the newest ready résumé (the API does, in the same step), and the page says which.
 * A ready one can be made the default or downloaded (the API's 5-minute link); any can be renamed.
 * A change refused because the résumé changed or went elsewhere reads the list again (one rule),
 * so trying again uses what is saved now.
 */
export function ResumesPage({
  checkEvery = CHECK_EVERY_MS,
}: {
  /** How often résumés being checked are asked about (2 s; the tests ask faster). */
  checkEvery?: number;
} = {}) {
  const text = copy.resumesPage;
  const api = useApi();
  const queryClient = useQueryClient();
  const documents = useQuery({
    ...documentsQuery(api),
    retry: (failures, error) =>
      failures < 1 && error instanceof ApiError && error.kind === 'offline',
    // Read again every 2 s while one is known to be on its way to ready (not a `pending` one
    // whose upload started elsewhere: it may never come, and the server forgets it in a day).
    refetchInterval: ({ state }) => (state.data?.some(onItsWay) ? checkEvery : false),
  });
  const { spoken, say } = useSaying();
  const heading = useRef<HTMLHeadingElement>(null);
  // The résumé Delete asked about (kept while the sheet slides away), what deleting it means
  // (set when asked, so it can't change under the person while the list is read again), and
  // whether the sheet is open.
  const [asked, setAsked] = useState<Document | null>(null);
  const [meaning, setMeaning] = useState('');
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Where focus goes back to once the sheet closes: the Delete that opened it (named here, since
  // Safari doesn't focus a clicked button), or the library's title once its row is gone.
  const opener = useRef<HTMLElement | null>(null);
  const deleted = useRef(false);
  // The row actions waiting for the API (`<id>:<action>`), and why one didn't go through (shown
  // in its row until the next action).
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [rowError, setRowError] = useState<{ documentId: string; words: string } | null>(null);
  // A row's button to focus once the list shows the change (Make default's own button goes).
  // (`from`: where focus was when the action started.)
  const [focusTo, setFocusTo] = useState<{
    documentId: string;
    action: string;
    from: Element | null;
  } | null>(null);
  // Rename: the résumé (kept while the sheet slides away), whether it is open, saving, and why
  // a save failed; focus goes back to its Rename, or to the library's title if it went.
  const [renaming, setRenaming] = useState<Document | null>(null);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renamePending, setRenamePending] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  const renameOpener = useRef<HTMLElement | null>(null);
  const renameGone = useRef(false);
  // #124, #1022: the résumé whose sections are edited (kept while the dialog closes), and the
  // place it opens at. Focus goes back to its opener, or to the check's title when that was a
  // finding the edit cleared.
  const [editing, setEditing] = useState<{ document: Document; at?: EditorPlace | undefined }>();
  const [editOpen, setEditOpen] = useState(false);
  const editOpener = useRef<HTMLElement | null>(null);
  const checkHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!focusTo) return;
    setFocusTo(null);
    // Make default's own button is gone: its row's Download, else (the row went meanwhile) the
    // library's title, so focus never drops to the page.
    const button = globalThis.document.querySelector<HTMLElement>(
      `[data-document="${focusTo.documentId}"] [data-action="${focusTo.action}"]`,
    );
    rescueFocus(button ?? heading.current, focusTo.from);
  }, [focusTo]);

  const listKey = documentsQuery(api).queryKey;

  /** The résumé as the list shows it now (its latest version), or as given. */
  function latest(document: Document): Document {
    return (
      queryClient
        .getQueryData<Document[]>(listKey)
        ?.find((each) => each.documentId === document.documentId) ?? document
    );
  }

  /** Puts a change into the list (a read on its way began before it: dropped, so it can't undo it). */
  async function change(update: (list: Document[]) => Document[]) {
    await queryClient.cancelQueries({ queryKey: listKey });
    queryClient.setQueryData<Document[]>(listKey, (list) => update(list ?? []));
  }

  /** Reads the list again, from the API itself (a file coming in cancels the list's reads). */
  async function readAgain(): Promise<Document[] | undefined> {
    const now = await documentsQuery(api)
      .queryFn()
      .catch(() => undefined);
    if (now) await change(() => now);
    return now;
  }

  /**
   * Why a change to this résumé didn't go through (the one rule for every change on the page):
   * it went or changed elsewhere, so the list is read again ('gone' only once that read shows it
   * is gone; `now` is the résumé as it read); else the refusal, or `fallback` when trying again
   * can help.
   */
  async function refusal(
    document: Document,
    failure: unknown,
    fallback: string,
  ): Promise<{ gone: true } | { gone: false; now?: Document; words: string }> {
    const kind = failure instanceof ApiError ? failure.kind : null;
    if (kind === 'not-found' || kind === 'conflict') {
      const list = await readAgain();
      if (!list) return { gone: false, words: fallback };
      const now = list.find((each) => each.documentId === document.documentId);
      if (!now) return { gone: true };
      return { gone: false, now, words: text.failed.changed };
    }
    return { gone: false, words: isFinal(failure) ? refusalText(failure) : fallback };
  }

  /** A row's action didn't go through: says why in its row, or that it is gone. */
  async function rowRefused(
    document: Document,
    failure: unknown,
    fallback: string,
    from: Element | null,
  ) {
    shown(document, await refusal(document, failure, fallback), from);
  }

  function shown(
    document: Document,
    why: Awaited<ReturnType<typeof refusal>>,
    from: Element | null,
  ) {
    if (why.gone) {
      rescueFocus(heading.current, from);
      say(fill(text.said.gone, { name: document.title }));
      return;
    }
    setRowError({ documentId: document.documentId, words: why.words });
    say(why.words);
  }

  function track(document: Document, action: RowAction, on: boolean) {
    const key = `${document.documentId}:${action}`;
    setBusy((was) => {
      const next = new Set(was);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  async function makeDefault(document: Document) {
    const from = globalThis.document.activeElement;
    setRowError(null);
    track(document, 'default', true);
    try {
      const made = await api.request<Document>('PUT', `/me/documents/${document.documentId}`, {
        version: latest(document).version,
        isDefault: true,
      });
      await change((list) =>
        list.map((each) =>
          each.documentId === made.documentId
            ? made
            : each.isDefault
              ? { ...each, isDefault: false }
              : each,
        ),
      );
      setFocusTo({ documentId: made.documentId, action: 'download', from });
      say(fill(text.said.madeDefault, { name: made.title }));
    } catch (failure) {
      const why = await refusal(document, failure, text.failed.makeDefault);
      if (!why.gone && why.now?.isDefault) {
        // Made the default elsewhere meanwhile: what was asked for.
        setFocusTo({ documentId: document.documentId, action: 'download', from });
        say(fill(text.said.madeDefault, { name: why.now.title }));
      } else shown(document, why, from);
    } finally {
      track(document, 'default', false);
    }
  }

  async function download(document: Document) {
    const from = globalThis.document.activeElement;
    setRowError(null);
    track(document, 'download', true);
    try {
      const now = await api.request<Document & { downloadUrl?: string }>(
        'GET',
        `/me/documents/${document.documentId}`,
      );
      if (now.downloadUrl) {
        saveFile(now.downloadUrl, now.fileName);
        say(fill(text.said.downloading, { name: now.title }));
      } else {
        // No longer ready (or never was, as this list knew it): the list says where it is now.
        await readAgain();
        setRowError({ documentId: document.documentId, words: text.failed.notReady });
        say(text.failed.notReady);
      }
    } catch (failure) {
      await rowRefused(document, failure, text.failed.download, from);
    } finally {
      track(document, 'download', false);
    }
  }

  function openEdit(document: Document, from: HTMLElement, at?: EditorPlace) {
    editOpener.current = from;
    setRowError(null);
    setEditing({ document, at });
    setEditOpen(true);
  }

  function openRename(document: Document, from: HTMLElement) {
    renameOpener.current = from;
    renameGone.current = false;
    setRowError(null);
    setRenaming(document);
    setRenameError(null);
    setRenameOpen(true);
  }

  async function rename(name: string) {
    if (!renaming) return;
    const now = latest(renaming);
    if (name === now.title) {
      setRenameOpen(false);
      say(fill(text.said.keptName, { name }));
      return;
    }
    setRenameError(null);
    setRenamePending(true);
    try {
      const renamed = await api.request<Document>('PUT', `/me/documents/${now.documentId}`, {
        version: now.version,
        title: name,
      });
      await change((list) =>
        list.map((each) => (each.documentId === renamed.documentId ? renamed : each)),
      );
      setRenamePending(false);
      setRenameOpen(false);
      say(fill(text.said.renamed, { name: now.title, next: renamed.title }));
    } catch (failure) {
      // Still saving until the list is read again, so Save can't send the old version again.
      const why = await refusal(now, failure, text.renameSheet.failed);
      setRenamePending(false);
      if (why.gone) {
        renameGone.current = true;
        setRenameOpen(false);
        say(fill(text.said.gone, { name: now.title }));
      } else {
        setRenameError(why.now ? text.renameSheet.changed : why.words);
      }
    }
  }

  /** A file is in: it joins the library at the top, and is followed while the server checks it. */
  async function sent(document: Document) {
    await change((list) =>
      list.some((each) => each.documentId === document.documentId) ? list : [document, ...list],
    );
  }

  // Each stage a résumé sent from here reaches is said as it comes (the library's first read
  // is not news).
  const stages = useRef<Map<string, Document['status']> | null>(null);
  useEffect(() => {
    const list = documents.data;
    if (!list) return;
    const before = stages.current;
    stages.current = new Map(list.map((each) => [each.documentId, each.status]));
    if (!before) return;
    // Said in one line: a line said after another in the same moment would cut it off.
    const lines: string[] = [];
    for (const each of list) {
      const was = before.get(each.documentId);
      if (was === undefined || was === each.status || !wasUploadedHere(each.documentId)) continue;
      const name = each.title;
      const said = copy.setUp.resume.said;
      if (each.status === 'processing') lines.push(fill(said.reading, { name }));
      else if (each.status === 'ready') lines.push(fill(said.ready, { name }));
      else if (isUnusable(each)) lines.push(fill(text.upload.said.unusable, { name }));
    }
    if (lines.length) say(lines.join(' '));
  }, [documents.data, say]);

  function ask(document: Document, from: HTMLElement) {
    opener.current = from;
    setRowError(null);
    setAsked(document);
    setMeaning(question(document, documents.data ?? []));
    setError(null);
    setOpen(true);
  }

  async function remove(document: Document) {
    setError(null);
    setDeleting(true);
    try {
      await api.request('DELETE', `/me/documents/${document.documentId}`);
    } catch (failure) {
      // Already gone is what was asked for.
      if (!(failure instanceof ApiError && failure.kind === 'not-found')) {
        setDeleting(false);
        setError(isFinal(failure) ? refusalText(failure) : text.deleteFailed);
        return;
      }
    }
    await change((list) => list.filter((each) => each.documentId !== document.documentId));
    deleted.current = true;
    setDeleting(false);
    setOpen(false);
    const name = document.title;
    if (!document.isDefault) {
      say(fill(text.said.deleted, { name }));
      return;
    }
    // The default went: read the list again for the one the API handed it to.
    const now = await readAgain();
    const next = now?.find((each) => each.isDefault && each.documentId !== document.documentId);
    say(
      now === undefined
        ? fill(text.said.deleted, { name })
        : next
          ? fill(text.said.newDefault, { name, next: next.title })
          : fill(text.said.noDefault, { name }),
    );
  }

  // The one tailoring reads, so the one that is checked and can be edited.
  const checked = documents.data?.find((each) => each.isDefault && each.status === 'ready');

  return (
    <div className="grid w-full max-w-[880px] content-start gap-8">
      <PageIntro id="resumes-title" title={text.title} intro={text.intro} compact />
      <OnThisPage hasCheck={Boolean(checked)} />
      <QueryRegion
        query={documents}
        skeleton={{ kind: 'block', rows: 3 }}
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
        {(saved) => (
          <Library
            saved={saved}
            headingRef={heading}
            busy={busy}
            rowError={rowError}
            handlers={{
              onMakeDefault: makeDefault,
              onDownload: download,
              onRename: openRename,
              onDelete: ask,
              onEdit: openEdit,
            }}
            onSent={sent}
            say={say}
          />
        )}
      </QueryRegion>
      {checked && (
        <ResumeCheck
          key={`check-${checked.documentId}`}
          document={checked}
          headingRef={checkHeading}
          checkEvery={checkEvery}
          onEdit={(from, at) => openEdit(checked, from, at)}
        />
      )}
      <ResumeDrafts />
      <ResumeDesigns say={say} />
      {editing && (
        <BaseResumeEditDialog
          key={`edit-${editing.document.documentId}`}
          document={latest(editing.document)}
          open={editOpen}
          onOpenChange={setEditOpen}
          at={editing.at}
          onSaved={say}
          onClosed={() => {
            const from = editOpener.current;
            (from?.isConnected ? from : checkHeading.current)?.focus();
          }}
        />
      )}
      <ConfirmSheet
        open={open}
        onOpenChange={setOpen}
        eyebrow={text.confirm.eyebrow}
        title={fill(text.confirm.title, { name: asked?.title ?? '' })}
        description={meaning}
        confirm={text.confirm.confirm}
        pendingLabel={text.deleting}
        keep={text.confirm.keep}
        pending={deleting}
        error={error}
        onConfirm={() => asked && remove(asked)}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          (deleted.current ? heading.current : opener.current)?.focus();
          deleted.current = false;
        }}
      />
      <RenameSheet
        open={renameOpen}
        onOpenChange={setRenameOpen}
        name={renaming?.title ?? ''}
        pending={renamePending}
        error={renameError}
        onSave={rename}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          (renameGone.current ? heading.current : renameOpener.current)?.focus();
          renameGone.current = false;
        }}
      />
      <p role="status" className="sr-only">
        {spoken}
      </p>
    </div>
  );
}

/**
 * What deleting it means. For the default, which one takes over is not named here: the API picks
 * the newest ready one as it deletes, and this list may be behind (one being checked elsewhere is
 * not followed); the page says which once it is done.
 */
/** #1022 (design preview): the prototype's chips under the title, each going to its part. */
function OnThisPage({ hasCheck }: { hasCheck: boolean }) {
  const words = copy.resumesPage.onThisPage;
  const parts = [
    ['library', words.library],
    ...(hasCheck ? [['check', words.check]] : []),
    ['drafts', words.drafts],
    ['designs', words.designs],
  ] as const;
  return (
    // As Profile's: on a phone the parts are one under the other, so the links stay off (they wrapped
    // to two rows there, and sat under the header once scrolled).
    <nav aria-label={words.name} className="-mt-3 hidden sm:block">
      <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
        {parts.map(([id, name]) => (
          <li key={id}>
            <a
              href={`#${id}`}
              className="inline-flex min-h-9 items-center rounded-full border border-line bg-surface px-[15px] text-[0.8125rem] font-[650] text-ink no-underline transition-colors hover:border-green hover:bg-green-wash focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid"
            >
              {name}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function question(asked: Document, saved: readonly Document[]): string {
  const text = copy.resumesPage.confirm;
  if (!asked.isDefault) return text.line;
  // Only one that is, or may yet be, ready can take over: not one the server couldn't use, nor
  // an upload started elsewhere (it may never come).
  return saved.some(
    (each) => each.documentId !== asked.documentId && (each.status === 'ready' || onItsWay(each)),
  )
    ? text.handOver
    : text.noHandOver;
}

/** Being checked or read, and known to be: worth asking about again. */
function onItsWay(document: Document): boolean {
  return (
    document.status === 'processing' ||
    (document.status === 'pending' && wasUploadedHere(document.documentId))
  );
}

function Library({
  saved,
  headingRef,
  busy,
  rowError,
  handlers,
  onSent,
  say,
}: {
  saved: Document[];
  headingRef: Ref<HTMLHeadingElement>;
  busy: ReadonlySet<string>;
  rowError: { documentId: string; words: string } | null;
  handlers: RowHandlers;
  /** A file added here is in. */
  onSent: (document: Document) => Promise<void>;
  say: (words: string) => void;
}) {
  const text = copy.resumesPage.library;
  // One Make default at a time: the API refuses a second that overlaps the first (it checks the
  // default it read is still the default), and their answers could come in either order.
  const defaulting = [...busy].some((key) => key.endsWith(':default'));
  return (
    <Section
      id="library"
      icon={<DocumentIcon className="size-[22px]" />}
      title={text.title}
      line={fill(text.line, { max: String(MAX_DOCUMENTS) })}
      headingRef={headingRef}
      aside={<Count count={saved.length} />}
    >
      <div className="mt-6">
        <AddResumes count={saved.length} onSent={onSent} say={say}>
          {saved.length === 0 ? (
            <div className="mx-auto grid max-w-[440px] justify-items-center gap-2 px-[21px] py-[34px] text-center">
              <span
                aria-hidden="true"
                className="mb-1 grid size-[55px] place-items-center rounded-full bg-paper-deep text-ink-soft"
              >
                <DocumentIcon className="size-6" />
              </span>
              <h3 className="m-0 text-[0.9375rem] font-[700]">{text.emptyTitle}</h3>
              <p className="m-0 text-sm text-muted-foreground">{text.emptyLine}</p>
            </div>
          ) : (
            <ul aria-label={text.listName} className="m-0 grid list-none gap-2 p-0">
              {[...saved]
                .sort((a, b) => Number(b.isDefault) - Number(a.isDefault))
                .map((document) => (
                  <Row
                    key={document.documentId}
                    document={document}
                    busy={busy}
                    defaulting={defaulting}
                    error={rowError?.documentId === document.documentId ? rowError.words : null}
                    handlers={handlers}
                  />
                ))}
            </ul>
          )}
        </AddResumes>
      </div>
    </Section>
  );
}

/** How many of the 10 are used, as a small pill beside the title (#1022, design preview). */
function Count({ count }: { count: number }) {
  const text = copy.resumesPage.library;
  return (
    <p className="m-0 inline-flex min-h-8 items-center gap-1.5 rounded-full bg-paper-deep px-3 text-[0.8125rem] font-[650] text-ink-soft">
      <span className="sr-only">{text.countName}: </span>
      {fill(text.count, { count: String(count), max: String(MAX_DOCUMENTS) })}
    </p>
  );
}

/** A small page, its lines drawn, with the file's format on it (for the eye only). */
function PageArt({
  format,
  big,
  tone,
}: {
  format: string;
  big: boolean;
  tone: 'ready' | 'plain' | 'bad';
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'relative grid shrink-0 content-start gap-[3px] rounded-[6px] border border-line bg-white shadow-[0_4px_12px_rgba(55,48,36,0.08)]',
        big ? 'h-[78px] w-[60px] p-[9px]' : 'h-[46px] w-[36px] p-[6px]',
      )}
    >
      <span
        className={cn('h-[3px] w-3/5 rounded-full', tone === 'bad' ? 'bg-danger' : 'bg-green')}
      />
      {[90, 70, 85, 60, ...(big ? [80, 55] : [])].map((width, line) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed lines, for the eye only.
          key={line}
          className="h-[2px] rounded-full bg-line-strong"
          style={{ width: `${width}%` }}
        />
      ))}
      <span
        className={cn(
          'absolute -right-1.5 -bottom-1.5 rounded-[5px] px-1 text-[0.5625rem] font-[800] tracking-wide uppercase',
          // The ink greens and greys, so the small words read (4.5:1), by day and by night.
          tone === 'bad'
            ? 'bg-danger text-white'
            : tone === 'ready'
              ? 'bg-green-ink text-paper'
              : 'bg-ink-soft text-paper',
        )}
      >
        {format || 'doc'}
      </span>
    </span>
  );
}

function Row({
  document,
  busy,
  defaulting,
  error,
  handlers,
}: {
  document: Document;
  busy: ReadonlySet<string>;
  /** A Make default is on its way (this row's, or another's: this one's waits). */
  defaulting: boolean;
  /** Why its last action didn't go through. */
  error: string | null;
  handlers: RowHandlers;
}) {
  const text = copy.resumesPage;
  const unusable = isUnusable(document);
  const ready = document.status === 'ready';
  const waiting = (action: RowAction) => busy.has(`${document.documentId}:${action}`);
  // The résumé's name after each button's word, for everyone who hears the button alone.
  const named = <span className="sr-only"> {document.title}</span>;
  const featured = document.isDefault && ready;
  // The ⋯ button: where the focus goes back to when Rename or Delete closes.
  const trigger = useRef<HTMLButtonElement>(null);
  const tone = unusable ? 'bad' : ready ? 'ready' : 'plain';
  const more = (
    // Not modal (the review): Rename and Delete open a sheet of their own, which takes the focus.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          ref={trigger}
          variant="outline"
          className="w-10 px-0"
          aria-label={fill(text.library.more, { title: document.title })}
        >
          <span aria-hidden="true" className="text-lg leading-none">
            ⋯
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          data-action="rename"
          onSelect={() => trigger.current && handlers.onRename(document, trigger.current)}
        >
          {text.rename}
          {named}
        </DropdownMenuItem>
        <DropdownMenuItem
          data-action="delete"
          className="text-danger-ink data-highlighted:text-danger-ink"
          onSelect={() => trigger.current && handlers.onDelete(document, trigger.current)}
        >
          {text.delete}
          {named}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  return (
    <li
      data-document={document.documentId}
      data-state={document.status}
      className={cn(
        'flex min-w-0 flex-wrap items-center gap-x-[17px] gap-y-3 rounded-[16px] border p-[13px]',
        featured
          ? 'border-green-line bg-green-wash p-[17px] sm:p-[21px]'
          : 'border-line bg-surface',
      )}
    >
      <span className="flex min-w-0 grow basis-60 items-center gap-x-[17px]">
        <PageArt format={document.format ?? ''} big={featured} tone={tone} />
        <span className="grid min-w-0 gap-1">
          <span
            className={cn(
              'font-[700] wrap-anywhere',
              featured ? 'text-[1.0625rem]' : 'text-[0.9375rem] font-[650]',
            )}
          >
            {document.title}
          </span>
          {/* The default says so even while it can't be used; only a ready one is featured. */}
          {document.isDefault && (
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.8125rem] text-ink-soft">
              <span className="inline-flex min-h-6 items-center rounded-full bg-green-ink px-[9px] text-xs font-[700] whitespace-nowrap text-paper">
                {text.library.default}
              </span>
              {featured && text.library.defaultLine}
            </span>
          )}
          <span className="text-[0.8125rem] text-muted-foreground">{statusLine(document)}</span>
          {unusable && document.error && (
            <span className="text-[0.8125rem] text-danger-ink">{document.error}</span>
          )}
          {error && <span className="text-[0.8125rem] font-[650] text-danger-ink">{error}</span>}
        </span>
      </span>
      <span className="flex min-w-0 flex-wrap items-center gap-2">
        {ready && !document.isDefault && (
          <Button
            variant="outline"
            data-action="default"
            pending={waiting('default')}
            pendingLabel={text.makingDefault}
            aria-disabled={(defaulting && !waiting('default')) || undefined}
            onClick={() => handlers.onMakeDefault(document)}
          >
            {text.makeDefault}
            {named}
          </Button>
        )}
        {/* #124: only the default: the one tailoring reads (and makes the sections of). */}
        {featured && (
          <Button
            data-action="edit"
            aria-haspopup="dialog"
            onClick={(event) => handlers.onEdit(document, event.currentTarget)}
          >
            {text.edit.open}
            {named}
          </Button>
        )}
        {ready && (
          <Button
            variant="outline"
            data-action="download"
            pending={waiting('download')}
            pendingLabel={text.downloading}
            onClick={() => handlers.onDownload(document)}
          >
            {text.download}
            {named}
          </Button>
        )}
        {more}
      </span>
    </li>
  );
}

/**
 * Moves focus to `target` only if it is still where it was when the action started (`from`; a
 * clicked button isn't focused in Safari) or was lost (the pressed button went): a person who
 * moved on meanwhile stays where they are.
 */
function rescueFocus(target: HTMLElement | null, from: Element | null) {
  const active = globalThis.document.activeElement;
  const lost = !active || active === globalThis.document.body || !active.isConnected;
  if (lost || active === from) target?.focus();
}
