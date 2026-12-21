import {
  applicationContact,
  dayIn,
  FOLLOW_UP_DAYS,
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

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The day to follow up on an application, if any (always with its stage). */
const dayOf = (job: JobSummary) =>
  job.status ? followUpDate({ ...job, status: job.status }, zone()) : undefined;

/** #555: whether an application's day to follow up has come. */
export function followUpDue(job: JobSummary): boolean {
  const day = dayOf(job);
  // Both yyyy-mm-dd: in order as text.
  return day !== undefined && day <= (dayIn(Date.now(), zone()) ?? '');
}

/**
 * #555: an open application's follow-up (while it waits for a reply) and the person's contact
 * there, both theirs to edit. I followed up sets the next reminder.
 */
export function FollowUpSection({
  job,
  onSaved,
  onStale,
}: {
  job: JobSummary;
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
  // The button pressed goes with its form (or its reminder): Edit takes the focus.
  const [toEdit, setToEdit] = useState(0);
  useEffect(() => {
    if (toEdit > 0) edit.current?.focus();
  }, [toEdit]);

  const named = { title: job.title, company: companyName(job) };
  const waiting = job.status === 'applied';
  const day = dayOf(job);
  const contact = job.followUp?.contact;

  async function save(change: Parameters<typeof saveFollowUp>[2], words: string) {
    if (pending) return;
    setPending(true);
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
      if (code === 'try-again') setError(text.busy);
      else if (kind === 'not-found') onStale(fill(text.missing, named));
      else if (code === 'not-applied') onStale(fill(text.undone, named));
      else if (kind === 'conflict' || kind === 'unsure' || kind === 'server') {
        onStale();
        setError(kind === 'conflict' ? text.changed : text.unsure);
      } else setError(text.failed);
    } finally {
      setPending(false);
    }
  }

  function followedUp() {
    const next = dayIn(Date.now(), zone(), FOLLOW_UP_DAYS);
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
      <h3 id={heading} className="m-0 text-base font-[700]">
        {text.title}
      </h3>
      <p role="status" className="sr-only">
        {said}
      </p>
      {editing ? (
        <FollowUpForm
          job={job}
          day={day}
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
            <ul className="m-0 grid list-none gap-1 p-0 text-sm [overflow-wrap:anywhere]">
              {contact.name && <li>{contact.name}</li>}
              {contact.email && (
                <li>
                  <a href={`mailto:${contact.email}`}>{contact.email}</a>
                </li>
              )}
              {contact.link && (
                <li>
                  <a href={contact.link} target="_blank" rel="noopener noreferrer">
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

/** The form: new each time it opens, saved over what was there when it opened. */
function FollowUpForm({
  job,
  day,
  pending,
  onSave,
  onCancel,
}: {
  job: JobSummary;
  day: string | undefined;
  pending: boolean;
  onSave: (change: Parameters<typeof saveFollowUp>[2]) => void;
  onCancel: () => void;
}) {
  // As it was on opening: a change elsewhere meanwhile is refused, never overwritten unseen.
  const [was] = useState(job.followUp);
  const waiting = job.status === 'applied';
  // With the reminder off, the day it would be without a choice of the person's own.
  const [start] = useState(
    () => day ?? followUpDate({ status: 'applied', appliedAt: job.appliedAt }, zone()) ?? '',
  );
  const [remind, setRemind] = useState(day !== undefined);
  const [on, setOn] = useState(start);
  const [name, setName] = useState(was?.contact?.name ?? '');
  const [email, setEmail] = useState(was?.contact?.email ?? '');
  const [link, setLink] = useState(was?.contact?.link ?? '');
  const [tried, setTried] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    form.current?.querySelector('input')?.focus();
  }, []);

  // "linkedin.com/in/name", as people copy it, is a web address too.
  const page = link.trim();
  const address = page && !/^[a-z][a-z0-9+.-]*:/i.test(page) ? `https://${page}` : page;
  const shape = applicationContact.shape;
  const errors = {
    on: waiting && remind && !on ? text.errors.on : null,
    email: email.trim() && !shape.email.safeParse(email.trim()).success ? text.errors.email : null,
    link: address && !shape.link.safeParse(address).success ? text.errors.link : null,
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
          : on === start && (was?.on === undefined || was.on === 'none')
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
              onChange={(event) => setRemind(event.target.checked)}
              className="size-4 accent-green"
            />
            {text.remind}
          </label>
          {remind && (
            <Field
              label={text.on}
              name="follow-up-on"
              type="date"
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
        maxLength={120}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <Field
        label={text.email}
        name="follow-up-email"
        type="email"
        autoComplete="off"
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
