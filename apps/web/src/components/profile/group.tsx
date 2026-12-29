import { type ReactNode, type RefObject, useContext, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { EditIcon } from '@/components/icons.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import type { Profile } from '@/lib/api/profile.ts';
import { cn } from '@/lib/utils.ts';
import { useOpenAt } from './open-detail.ts';
import { type FormSpec, useProfileForm } from './profile-form.tsx';
import { EditingIn, OpenEditor, ShowsEmpty } from './section-context.ts';

// The Profile page's groups (#33), shared by its sections (#53: Application answers too).

export type FactRow = readonly [label: string, value: string | readonly string[] | undefined];

/** Whether none of a group's facts has anything saved. */
export const isEmpty = (facts: readonly FactRow[]) => facts.every(([, value]) => !value?.length);

/** How a group's form ends: saved, or cancelled (not marked Saved). Both go back to what is saved. */
export type Done = { labelledBy: string; onSaved: () => void; onCancel: () => void };

/**
 * One group under its heading (the prototype's `.profile-group`), with Edit: the form replaces
 * what is saved and takes focus at its first field; Save or Cancel brings the facts back and
 * focus to Edit, and a save marks the group Saved (and says so) until it is edited again. In a
 * Profile section that shows only what is filled in (#856), an `empty` group is out of sight,
 * unless it is being edited or has just been.
 */
export function Group({
  id,
  title,
  view,
  say,
  editor,
  editable = true,
  empty = false,
  note,
}: {
  id: string;
  title: string;
  /** #674: where what is shown came from (the résumé, an assistant), under the title. */
  note?: ReactNode;
  /** What is saved, shown while the form is closed. */
  view: ReactNode;
  say: (words: string) => void;
  editor: (done: Done) => ReactNode;
  /** Whether Edit is offered yet. */
  editable?: boolean;
  /** #856: nothing in it is saved. */
  empty?: boolean;
}) {
  const text = copy.profilePage;
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const edit = useRef<HTMLButtonElement>(null);
  const showsEmpty = useContext(ShowsEmpty);
  // Edited since the page opened: it stays, so focus has its Edit to go back to.
  const [edited, setEdited] = useState(false);
  const editingIn = useContext(EditingIn);
  useEffect(() => {
    if (!editing) return;
    editingIn(id, true);
    return () => editingIn(id, false);
  }, [editing, editingIn, id]);
  // #1241: a missing detail (Details to add, the Dashboard's To-do) opens this form.
  useOpenAt(id, editable, () => {
    setSaved(false);
    setEdited(true);
    setEditing(true);
  });
  function close(didSave: boolean) {
    // Rendered first, so focus lands on the Edit button that comes back.
    flushSync(() => {
      setEditing(false);
      setSaved(didSave);
    });
    edit.current?.focus();
    if (didSave) say(fill(text.savedSaid, { group: title }));
  }
  return (
    <div
      id={id}
      hidden={empty && !showsEmpty && !edited}
      className="mt-6 grid min-w-0 scroll-mt-24 gap-[13px] border-t border-line pt-6"
    >
      {/* Saved and Edit stay together: where the row is too narrow for them beside the title,
          they move under it as one, so the title never breaks inside a word. */}
      <div className="flex min-h-11 flex-wrap items-center gap-x-[13px] gap-y-2">
        <h3
          id={`${id}-title`}
          className="m-0 min-w-0 flex-[1_1_8rem] text-base font-[700] text-pretty"
        >
          {title}
        </h3>
        {!editing && (saved || editable) && (
          <div className="ms-auto flex shrink-0 items-center gap-[13px]">
            {saved && (
              <p className="m-0 flex shrink-0 items-center gap-1.5 text-xs font-[650] text-green-ink before:font-[800] before:content-['✓']">
                {text.saved}
              </p>
            )}
            {editable && (
              <Button
                ref={edit}
                variant="outline"
                onClick={() => {
                  setSaved(false);
                  setEdited(true);
                  setEditing(true);
                }}
              >
                <EditIcon />
                {text.edit}
                <span className="sr-only"> {title}</span>
              </Button>
            )}
          </div>
        )}
      </div>
      {note}
      {editing ? (
        editor({
          labelledBy: `${id}-title`,
          onSaved: () => close(true),
          onCancel: () => close(false),
        })
      ) : (
        <OpenEditor.Provider
          value={
            editable
              ? () => {
                  setSaved(false);
                  setEdited(true);
                  setEditing(true);
                }
              : null
          }
        >
          {view}
        </OpenEditor.Provider>
      )}
    </div>
  );
}

/**
 * A group's form (the prototype's `.profile-editor`): its fields, two to a row where the section
 * is wide enough, then why a save failed, then Save and Cancel. It opens at its first field.
 */
export function GroupForm<N extends string>({
  spec,
  profile,
  labelledBy,
  onSaved,
  onCancel,
  children,
}: Done & {
  spec: FormSpec<N>;
  profile: Profile;
  children: (bind: ReturnType<typeof useProfileForm<N>>['bind']) => ReactNode;
}) {
  const text = copy.profilePage;
  const { bind, pending, form, messages } = useProfileForm({ spec, profile, onSaved });
  useOpenAtFirstField(form.ref);
  return (
    <form {...form} aria-labelledby={labelledBy} className={cn(EDITOR_BOX, form.className)}>
      <div className="grid min-w-0 items-start gap-[21px] @[640px]:grid-cols-2">
        {children(bind)}
      </div>
      {messages}
      <div className="flex flex-wrap items-center gap-x-[13px] gap-y-2">
        <Button type="submit" pending={pending} pendingLabel={copy.setUp.saving}>
          {text.save}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>
          {text.cancel}
        </Button>
      </div>
    </form>
  );
}

/** A group's form opens at its first field (Edit is gone, so focus goes somewhere useful). */
export function useOpenAtFirstField(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('input, textarea, select')?.focus();
  }, [ref]);
}

/** A group's form box (the prototype's `.profile-editor`). */
export const EDITOR_BOX =
  'grid min-w-0 gap-[21px] rounded-[22px] border border-line bg-paper p-[21px]';

/**
 * A group's saved facts (the prototype's `.profile-facts`): label, then value or Not added. In a
 * Profile section that shows only what is filled in (#856), the rows with nothing saved are left
 * out.
 */
export function Facts({
  facts,
  empty = copy.profilePage.notAdded,
}: {
  facts: readonly FactRow[];
  /** What a fact with nothing saved says (#53's questions: Not answered). */
  empty?: string;
}) {
  const showsEmpty = useContext(ShowsEmpty);
  const openEditor = useContext(OpenEditor);
  const shown = showsEmpty ? facts : facts.filter(([, value]) => value?.length);
  if (shown.length === 0) return null;
  return (
    <dl className="m-0 grid">
      {shown.map(([label, value]) => (
        <div
          key={label}
          className="grid gap-x-[21px] gap-y-1 border-b border-line-soft py-2.5 last:border-b-0 @[560px]:grid-cols-[178px_minmax(0,1fr)] @[560px]:items-baseline"
        >
          <dt className="text-[0.8125rem] font-[650] text-muted-foreground">{label}</dt>
          <dd
            className={
              value?.length
                ? 'm-0 grid min-w-0 text-[0.9375rem] wrap-anywhere text-ink'
                : 'm-0 min-w-0 text-[0.9375rem] text-muted-foreground'
            }
          >
            {!value?.length ? (
              // A setting that is off (Leave out companies: Off) is a choice, not something missing.
              openEditor && empty !== copy.profilePage.search.leaveOut.off ? (
                <AddChip
                  label={label}
                  onAdd={openEditor}
                  answer={empty !== copy.profilePage.notAdded}
                />
              ) : (
                empty
              )
            ) : typeof value === 'string' ? (
              value
            ) : (
              value.map((line, at) => (
                // The same address may be listed twice: placed by where it is.
                // biome-ignore lint/suspicious/noArrayIndexKey: a read-only list
                <span key={at}>{line}</span>
              ))
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** The details forms need (#1241): their Add chips say Required. */
const REQUIRED_FACTS: ReadonlySet<string> = new Set([
  copy.profilePage.about.name.firstName,
  copy.profilePage.about.name.lastName,
  copy.profilePage.about.contact.phone,
  copy.profilePage.about.contact.city,
  ...Object.values(copy.profilePage.answers.work.countries).flatMap((each) => [
    each.authorizedFact,
    each.sponsorshipFact,
  ]),
  copy.profilePage.answers.pay.expected,
]);

/** #1241 (the prototype's): in place of Not added, "Add a headline · Optional", opening the form. */
function AddChip({
  label,
  onAdd,
  answer,
}: {
  label: string;
  onAdd: () => void;
  /** A question (Application answers): "Answer", its label beside it for screen readers. */
  answer: boolean;
}) {
  const text = copy.profilePage;
  const required = REQUIRED_FACTS.has(label);
  return (
    <button
      type="button"
      data-slot={answer ? 'answer-fact' : 'add-fact'}
      onClick={onAdd}
      className={cn(
        'inline-flex min-h-10 w-fit cursor-pointer items-center gap-2 rounded-[12px] border px-3 text-[0.875rem] font-[650] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
        required ? 'border-orange bg-orange-soft' : 'border-green/50 bg-green-soft',
      )}
    >
      <span
        aria-hidden
        className={cn(
          'grid size-4 place-items-center rounded-full text-[0.625rem] font-[800]',
          required ? 'bg-orange text-white' : 'border-2 border-green',
        )}
      >
        {required ? '!' : ''}
      </span>
      {answer ? (
        <>
          {text.answerFact}
          <span className="sr-only">: {label}</span>
        </>
      ) : (
        fill(text.addFact, {
          label: /^.[^A-Z]*$/.test(label) ? label.toLocaleLowerCase(copy.locale) : label,
        })
      )}
      <span className="border-s border-ink/30 ps-2 text-[0.75rem] font-[600]">
        {required ? text.required : text.optional}
      </span>
    </button>
  );
}
