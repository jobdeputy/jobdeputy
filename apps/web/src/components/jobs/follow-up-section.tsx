import {
  applicationContact,
  dayIn,
  FOLLOW_UP_DAYS,
  followUpBody,
  followUpDate,
} from '@jobdeputy/shared/applications';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { Field } from '@/components/auth/fields.tsx';
import { dayWords } from '@/components/jobs/job-text.ts';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';
import { companyName, type JobSummary, saveFollowUp } from '@/lib/api/jobs.ts';

const text = copy.applicationsPage.list.followUp;

/** A contact's links: seen as links, and tall enough to tap. */
const LINK =
  'inline-flex min-h-11 items-center font-[650] text-green-ink underline underline-offset-4';

/** The person's own zone: the device's, even one with no name (an unknown one can't be named). */
const HERE = undefined;

/** The day to follow up on an application, if any (always with its stage). */
export const followUpDay = (job: JobSummary) =>
  job.status ? followUpDate({ ...job, status: job.status }, HERE) : undefined;

/** #555: whether an application's day to follow up has come. */
export function followUpDue(job: JobSummary): boolean {
  const day = followUpDay(job);
  // Both yyyy-mm-dd: in order as text.
  return day !== undefined && day <= (dayIn(Date.now(), HERE) ?? '');
}

/**
 * #555: an open application's follow-up (while it waits for a reply) and the person's contact
 * there, both theirs to edit. I followed up sets the next reminder.
 */
export function FollowUpSection({
  job,
  arrive = false,
  isOpen,
  onSaving,
  onSaved,
  onStale,
}: {
  job: JobSummary;
  /** #850: the job was opened for its follow-up (its card's next thing): it is shown, focused. */
  arrive?: boolean;
  /** Whether the job is still the one open, once a save has answered. */
  isOpen: () => boolean;
  /** A save starts, or has answered: its job stays open meanwhile. */
  onSaving: (saving: boolean) => void;
  onSaved: (job: JobSummary) => void;
  /** It may not be as shown; `words`, when it left Applications, to say on the page. */
  onStale: (words?: string) => void;
}) {
  const api = useApi();
  const heading = useId();
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const edit = useRef<HTMLButtonElement>(null);
  // The same job left and opened again is another section: this one can say nothing.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // The button pressed goes with its form (or its reminder): Edit takes the focus.
  const [toEdit, setToEdit] = useState(0);
  useEffect(() => {
    if (toEdit > 0) edit.current?.focus();
  }, [toEdit]);

  const title = useRef<HTMLHeadingElement>(null);
  // As it opens only, and after the pane has focused its own title.
  const [arrives] = useState(arrive);
  useEffect(() => {
    if (!arrives) return;
    const later = window.setTimeout(() => {
      title.current?.focus({ preventScroll: true });
      title.current?.closest('section')?.scrollIntoView?.({ block: 'center' });
    });
    return () => window.clearTimeout(later);
  }, [arrives]);

  const named = { title: job.title, company: companyName(job) };
  const waiting = job.status === 'applied';
  const day = followUpDay(job);
  const contact = job.followUp?.contact;

  async function save(change: Parameters<typeof saveFollowUp>[2], words: string) {
    if (pending) return;
    setPending(true);
    onSaving(true);
    setError(null);
    setSaid('');
    try {
      onSaved(await saveFollowUp(api, job.jobId, change));
      setSaid(words);
      setEditing(false);
      setToEdit((was) => was + 1);
    } catch (failure) {
      const kind = failure instanceof ApiError ? failure.kind : undefined;
      const code = failure instanceof ApiError ? failure.code : undefined;
      if (kind === 'not-found') onStale(fill(text.missing, named));
      else if (code === 'not-applied') onStale(fill(text.undone, named));
      // Left with the browser's Back meanwhile: nothing here to say it on, so the page says it.
      else if (!mounted.current || !isOpen()) onStale(fill(text.lost, named));
      else if (code === 'try-again') setError(text.busy);
      else if (kind === 'conflict' || kind === 'unsure' || kind === 'server') {
        onStale();
        const words = editing ? text.form : text.pane;
        setError(kind === 'conflict' ? words.changed : words.unsure);
        // I followed up may go, once read again.
        if (!editing) setToEdit((was) => was + 1);
      } else setError(text.failed);
    } finally {
      setPending(false);
      onSaving(false);
    }
  }

  function followedUp() {
    const next = dayIn(Date.now(), HERE, FOLLOW_UP_DAYS);
    if (!next) return;
    void save(
      { on: next, contact: contact ?? null, savedAt: job.followUp?.savedAt ?? null },
      fill(text.next, { date: dayWords(next) }),
    );
  }

  return (
    <section
      aria-labelledby={heading}
      className="grid gap-3 rounded-[14px] border border-line bg-paper p-4"
    >
      <h3 id={heading} ref={title} tabIndex={-1} className="m-0 text-base font-[700] outline-none">
        {text.title}
      </h3>
      <p role="status" className="sr-only">
        {said}
      </p>
      {editing ? (
        <FollowUpForm
          job={job}
          pending={pending}
          onSave={(change) => void save(change, text.saved)}
          onCancel={() => {
            if (pending) return;
            setError(null);
            setEditing(false);
            setToEdit((was) => was + 1);
          }}
        />
      ) : (
        <>
          {waiting && (
            <p className="m-0 text-sm">
              {day === undefined
                ? text.off
                : followUpDue(job)
                  ? text.dueLine
                  : fill(text.planned, { date: dayWords(day) })}
            </p>
          )}
          {contact ? (
            <ul className="m-0 grid list-none p-0 text-sm [overflow-wrap:anywhere]">
              {contact.name && <li>{contact.name}</li>}
              {contact.email && (
                <li>
                  <a href={`mailto:${contact.email}`} className={LINK}>
                    {contact.email}
                  </a>
                </li>
              )}
              {contact.link && (
                <li>
                  <a href={contact.link} target="_blank" rel="noopener noreferrer" className={LINK}>
                    {text.link}
                    <span className="sr-only"> {text.newTab}</span>
                  </a>
                </li>
              )}
            </ul>
          ) : (
            <p className="m-0 text-sm text-muted-foreground">{text.noContact}</p>
          )}
          <div className="flex flex-wrap gap-3">
            {followUpDue(job) && (
              <Button
                variant="outline"
                pending={pending}
                pendingLabel={text.saving}
                onClick={followedUp}
              >
                {text.done}
              </Button>
            )}
            <Button
              ref={edit}
              variant="outline"
              aria-label={fill(text.editFor, named)}
              aria-disabled={pending}
              onClick={() => {
                if (pending) return;
                setError(null);
                setSaid('');
                setEditing(true);
              }}
            >
              {text.edit}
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

/**
 * A web address as people type or copy it ("linkedin.com/in/name", or with http), as the https one
 * to keep; '' for none; null when it isn't one (an email address, another scheme, a slash missing).
 */
export function webAddress(typed: string): string | null {
  const text = typed.trim();
  if (!text) return '';
  const bare = text.replace(/^https?:\/\//i, '');
  // Another scheme ("mailto:…"), not a port ("example.com:8443").
  if (bare === text && /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(text)) return null;
  if (!URL.canParse(`https://${bare}`)) return null;
  const url = new URL(`https://${bare}`);
  if (url.username || url.password) return null;
  return applicationContact.shape.link.safeParse(url.href).success ? url.href : null;
}

/** The form: new each time it opens, saved over what was there when it opened. */
function FollowUpForm({
  job,
  pending,
  onSave,
  onCancel,
}: {
  job: JobSummary;
  pending: boolean;
  onSave: (change: Parameters<typeof saveFollowUp>[2]) => void;
  onCancel: () => void;
}) {
  // As it was on opening: a change elsewhere meanwhile is refused, never overwritten unseen.
  const [was] = useState(job.followUp);
  const waiting = job.status === 'applied';
  // From what was saved, not from whether a day shows now: the stage can move meanwhile.
  const own = was?.on === 'none' ? undefined : was?.on;
  const [start] = useState(() => own ?? dayIn(job.appliedAt ?? '', HERE, FOLLOW_UP_DAYS) ?? '');
  const [remind, setRemind] = useState(was?.on !== 'none');
  const [on, setOn] = useState(start);
  const [name, setName] = useState(was?.contact?.name ?? '');
  const [email, setEmail] = useState(was?.contact?.email ?? '');
  const [link, setLink] = useState(was?.contact?.link ?? '');
  const [tried, setTried] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    form.current?.querySelector('input')?.focus();
  }, []);

  const address = webAddress(link);
  const errors = {
    on:
      waiting && remind && !followUpBody.shape.on.safeParse(on || null).data
        ? text.errors.on
        : null,
    email:
      email.trim() && !applicationContact.shape.email.safeParse(email.trim()).success
        ? text.errors.email
        : null,
    link: address === null ? text.errors.link : null,
  };

  function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setTried(true);
    const wrong = (['on', 'email', 'link'] as const).find((field) => errors[field]);
    if (wrong) {
      form.current?.querySelector<HTMLInputElement>(`[name="follow-up-${wrong}"]`)?.focus();
      return;
    }
    const contact = {
      ...(name.trim() ? { name: name.trim() } : {}),
      ...(email.trim() ? { email: email.trim() } : {}),
      ...(address ? { link: address } : {}),
    };
    onSave({
      // Past Applied the reminder isn't shown, so it stays as it was; a day left alone stays the
      // default, never fixed as the person's own.
      on: !waiting
        ? (was?.on ?? null)
        : !remind
          ? 'none'
          : on === start && own === undefined
            ? null
            : on,
      contact: Object.keys(contact).length > 0 ? contact : null,
      savedAt: was?.savedAt ?? null,
    });
  }

  return (
    <form ref={form} noValidate onSubmit={submit} className="grid gap-4">
      {waiting && (
        <>
          <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-[650]">
            <input
              type="checkbox"
              checked={remind}
              // Nothing changes while it saves: what was typed then would be lost with the form.
              aria-disabled={pending}
              onChange={(event) => !pending && setRemind(event.target.checked)}
              className="size-4 accent-green"
            />
            {text.remind}
          </label>
          {remind && (
            <Field
              label={text.on}
              name="follow-up-on"
              type="date"
              max="9999-12-31"
              readOnly={pending}
              value={on}
              error={tried ? errors.on : null}
              onChange={(event) => setOn(event.target.value)}
            />
          )}
        </>
      )}
      <Field
        label={text.name}
        name="follow-up-name"
        autoComplete="off"
        readOnly={pending}
        maxLength={120}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <Field
        label={text.email}
        name="follow-up-email"
        type="email"
        autoComplete="off"
        readOnly={pending}
        maxLength={254}
        value={email}
        error={tried ? errors.email : null}
        onChange={(event) => setEmail(event.target.value)}
      />
      <Field
        label={text.page}
        name="follow-up-link"
        inputMode="url"
        autoComplete="off"
        readOnly={pending}
        maxLength={490}
        hint={text.pageHint}
        value={link}
        error={tried ? errors.link : null}
        onChange={(event) => setLink(event.target.value)}
      />
      <p className="m-0 text-sm text-muted-foreground">{text.private}</p>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" pending={pending} pendingLabel={text.saving}>
          {text.save}
        </Button>
        <Button type="button" variant="outline" aria-disabled={pending} onClick={onCancel}>
          {text.cancel}
        </Button>
      </div>
    </form>
  );
}
