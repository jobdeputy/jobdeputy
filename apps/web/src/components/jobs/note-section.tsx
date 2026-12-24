import { APPLICATION_NOTE_MAX } from '@jobdeputy/shared/applications';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { TextAreaField } from '@/components/auth/fields.tsx';
import { type OwnSectionProps, useOwnSave } from '@/components/jobs/own-save.ts';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import { useApi } from '@/lib/api/index.ts';
import { saveNote } from '@/lib/api/jobs.ts';

const text = copy.applicationsPage.list.note;
const shared = copy.applicationsPage.list.followUp;

/** How much is left to write is said only once this little is. */
const NEAR_LIMIT = 200;

/**
 * #1021: the person's own note on an open application, saved as the follow-up beside it is
 * (`useOwnSave`): a form with Save and Cancel, so an old text is never replaced by half a new one.
 */
export function NoteSection(props: OwnSectionProps) {
  const { job } = props;
  const api = useApi();
  const heading = useId();
  const own = useOwnSave(props, text.lost);
  const { named, edit, editing, pending, error, said } = own;
  const note = job.note?.text;

  return (
    <section
      aria-labelledby={heading}
      className="grid gap-3 rounded-[14px] border border-line bg-paper p-4"
    >
      <h3 id={heading} className="m-0 text-base font-[700]">
        {text.title}
      </h3>
      <p role="status" className="sr-only">
        {said}
      </p>
      {editing ? (
        <NoteForm
          job={job}
          pending={pending}
          onSave={(change) =>
            void own.save(
              () => saveNote(api, job.jobId, change),
              change.note ? text.saved : text.cleared,
            )
          }
          onCancel={own.cancel}
        />
      ) : (
        <>
          {note ? (
            <p className="m-0 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{note}</p>
          ) : (
            <p className="m-0 text-sm text-muted-foreground">{text.none}</p>
          )}
          <div>
            <Button
              ref={edit}
              variant="outline"
              aria-label={fill(note ? text.editFor : text.addFor, named)}
              aria-disabled={pending}
              onClick={own.open}
            >
              {note ? text.edit : text.add}
            </Button>
          </div>
        </>
      )}
      <p role="alert" className={error ? 'm-0 text-sm font-[650] text-danger-ink' : 'sr-only'}>
        {error ?? ''}
      </p>
    </section>
  );
}

/** The form: new each time it opens, saved over what was there when it opened. */
function NoteForm({
  job,
  pending,
  onSave,
  onCancel,
}: {
  job: OwnSectionProps['job'];
  pending: boolean;
  onSave: (change: Parameters<typeof saveNote>[2]) => void;
  onCancel: () => void;
}) {
  // As it was on opening: a change elsewhere meanwhile is refused, never overwritten unseen.
  const [was] = useState(job.note);
  const [note, setNote] = useState(was?.text ?? '');
  const form = useRef<HTMLFormElement>(null);
  const box = () => form.current?.querySelector('textarea');
  useEffect(() => {
    const field = form.current?.querySelector('textarea');
    field?.focus();
    // After what is there, to go on writing.
    field?.setSelectionRange(field.value.length, field.value.length);
  }, []);

  // As it is saved. Longer text is kept and marked: cut short, its end would be lost unseen.
  const left = APPLICATION_NOTE_MAX - note.trim().length;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    if (left < 0) {
      box()?.focus();
      return;
    }
    onSave({ note: note.trim(), savedAt: was?.savedAt ?? null });
  }

  return (
    <form ref={form} noValidate onSubmit={submit} className="grid gap-4">
      <div className="grid gap-1.5">
        <TextAreaField
          label={text.label}
          name="application-note"
          rows={6}
          autoComplete="off"
          readOnly={pending}
          hint={shared.private}
          value={note}
          error={left < 0 ? fill(text.tooLong, { count: String(-left) }) : null}
          onChange={(event) => setNote(event.target.value)}
        />
        {left >= 0 && left <= NEAR_LIMIT && (
          <p className="m-0 text-[0.8125rem] text-muted-foreground">
            {fill(text.left, { count: String(left) })}
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" pending={pending} pendingLabel={shared.saving}>
          {shared.save}
        </Button>
        <Button type="button" variant="outline" aria-disabled={pending} onClick={onCancel}>
          {shared.cancel}
        </Button>
      </div>
    </form>
  );
}
