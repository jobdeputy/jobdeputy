import type { StructuredResume } from '@jobdeputy/shared/resume';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useRef, useState } from 'react';
import {
  type Draft,
  type EditorPlace,
  ResumeForm,
  refusalWords,
} from '@/components/jobs/resume-editor.tsx';
import { LoadFailed } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy, fill } from '@/copy/index.ts';
import {
  type Document,
  getStructured,
  type StructuredCopy,
  saveStructured,
  structuredKey,
} from '@/lib/api/documents.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';

const text = copy.resumesPage.edit;

/**
 * #124: Edit on a ready résumé (Résumés): the sections tailoring reads from it (its structured
 * copy, made on its first Tailor) in the same section form as a tailored version's, with its own
 * facts too (#1039: contact details, links, dates), saved with
 * `PUT /me/documents/{id}/structured`. The uploaded file stays as it is. What was typed is kept
 * when the dialog closes unsaved, until it is saved. Its opener is the caller's (#1022: the row's
 * Edit, or a finding of the check, which opens it `at` its place).
 */
export function BaseResumeEditDialog({
  document,
  open,
  onOpenChange,
  at,
  onSaved,
  onClosed,
}: {
  document: Document;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  at?: EditorPlace | undefined;
  /** The words to read out once saved. */
  onSaved: (words: string) => void;
  /** Closed: the caller puts the focus back. */
  onClosed: () => void;
}) {
  const [pending, setPending] = useState(false);
  // What was typed, and against which copy (its savedAt): a newer copy (another tab saved)
  // never gets an older draft over it.
  const [kept, setKept] = useState<{ savedAt: string; draft: Draft } | undefined>(undefined);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!pending) onOpenChange(next);
      }}
    >
      <DialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onClosed();
        }}
      >
        <div className="grid gap-5 p-5 sm:p-8">
          <div className="flex flex-wrap-reverse items-start justify-between gap-3">
            <div className="grid gap-1">
              <DialogTitle className="m-0 font-display text-[clamp(1.375rem,3vw,1.75rem)] leading-tight font-medium tracking-[-0.02em] wrap-anywhere">
                {fill(text.title, { title: document.title })}
              </DialogTitle>
              <DialogDescription className="m-0 max-w-[60ch] text-sm text-muted-foreground">
                {text.line}
              </DialogDescription>
            </div>
            <DialogClose asChild>
              <Button variant="outline" aria-disabled={pending}>
                {text.close}
              </Button>
            </DialogClose>
          </div>
          {open && (
            <BaseBody
              document={document}
              pending={pending}
              setPending={setPending}
              kept={kept}
              at={at}
              onDraft={setKept}
              onDone={() => {
                setKept(undefined);
                onOpenChange(false);
                onSaved(fill(text.saved, { title: document.title }));
              }}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** The Profile's Edit of the résumé: a button with the dialog of its own. */
export function BaseResumeEditButton({
  document,
  named,
  onSaved,
}: {
  document: Document;
  /** The résumé's name, read out with the button (as the row's other buttons). */
  named: ReactNode;
  onSaved: (words: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button
        ref={button}
        variant="outline"
        data-action="edit"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {text.open}
        {named}
      </Button>
      <BaseResumeEditDialog
        document={document}
        open={open}
        onOpenChange={setOpen}
        onSaved={onSaved}
        onClosed={() => button.current?.focus()}
      />
    </>
  );
}

function BaseBody({
  document,
  pending,
  setPending,
  kept,
  at,
  onDraft,
  onDone,
}: {
  document: Document;
  pending: boolean;
  setPending: (pending: boolean) => void;
  kept: { savedAt: string; draft: Draft } | undefined;
  at: EditorPlace | undefined;
  onDraft: (kept: { savedAt: string; draft: Draft }) => void;
  onDone: () => void;
}) {
  const api = useApi();
  const queries = useQueryClient();
  // Read each time the dialog opens: another tab may have saved meanwhile.
  const copyQuery = useQuery({
    queryKey: structuredKey(document.documentId),
    queryFn: () => getStructured(api, document.documentId),
    staleTime: 0,
    refetchOnWindowFocus: false,
    retry: (failures, error) =>
      failures < 1 && error instanceof ApiError && error.kind === 'offline',
  });
  // Not while reading again (a Tailor may have made the sections since the last answer).
  const notYet =
    !copyQuery.isFetching &&
    copyQuery.error instanceof ApiError &&
    copyQuery.error.code === 'not_structured';
  if (notYet) {
    return <p className="m-0 text-sm font-[650] text-ink">{text.notYet}</p>;
  }

  async function submit(copyRead: StructuredCopy, resume: StructuredResume) {
    try {
      const saved = await saveStructured(api, document.documentId, resume, copyRead.savedAt);
      queries.setQueryData(structuredKey(document.documentId), saved);
      return null;
    } catch (failure) {
      // Not read again while the dialog is open (that would swap the form and its message
      // away): opened again, it reads the newer copy.
      if (failure instanceof ApiError && failure.code === 'structured_changed') return text.changed;
      if (failure instanceof ApiError && failure.code === 'not_structured') return text.notYet;
      return refusalWords(failure);
    }
  }

  return (
    <QueryRegion
      query={copyQuery}
      skeleton={{ kind: 'lines', rows: 10 }}
      label={text.loading}
      error={
        <LoadFailed
          error={copyQuery.error}
          message={text.loadFailed}
          retry={text.retry}
          onRetry={() => void copyQuery.refetch()}
          retrying={copyQuery.isFetching}
        />
      }
    >
      {(data) => (
        <ResumeForm
          // The copy as read: a reread (after a change elsewhere) starts the form afresh.
          key={data.savedAt}
          original={data.resume}
          pending={pending}
          setPending={setPending}
          kept={kept?.savedAt === data.savedAt ? kept.draft : undefined}
          onDraft={(draft) => onDraft({ savedAt: data.savedAt, draft })}
          saveLabel={text.save}
          startAt={at}
          facts
          submit={(resume) => submit(data, resume)}
          onDone={onDone}
        />
      )}
    </QueryRegion>
  );
}
