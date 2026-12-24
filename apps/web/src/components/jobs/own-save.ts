import { useEffect, useRef, useState } from 'react';
import { copy, fill } from '@/copy/index.ts';
import { ApiError } from '@/lib/api/index.ts';
import { companyName, type JobSummary } from '@/lib/api/jobs.ts';

/** What a section of the person's own on an open application is given (#555, #1021). */
export interface OwnSectionProps {
  job: JobSummary;
  /** Whether the job is still the one open, once a save has answered. */
  isOpen: () => boolean;
  /** A save starts, or has answered: its job stays open meanwhile. */
  onSaving: (saving: boolean) => void;
  onSaved: (job: JobSummary) => void;
  /** It may not be as shown; `words`, when it left Applications, to say on the page. */
  onStale: (words?: string) => void;
}

const shared = copy.applicationsPage.list.followUp;

/**
 * #555: how the person's own part of an open application (its follow-up and contact; #1021: its
 * note) is edited and saved: shown, then a form over it until it is saved or cancelled. `lost`: said
 * on the page when the job was left before its save failed.
 */
export function useOwnSave(
  { job, isOpen, onSaving, onSaved, onStale }: OwnSectionProps,
  lost: string,
) {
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

  const named = { title: job.title, company: companyName(job) };

  async function save(send: () => Promise<JobSummary>, words: string) {
    if (pending) return;
    setPending(true);
    onSaving(true);
    setError(null);
    setSaid('');
    try {
      onSaved(await send());
      setSaid(words);
      setEditing(false);
      setToEdit((was) => was + 1);
    } catch (failure) {
      const kind = failure instanceof ApiError ? failure.kind : undefined;
      const code = failure instanceof ApiError ? failure.code : undefined;
      if (kind === 'not-found') onStale(fill(shared.missing, named));
      else if (code === 'not-applied') onStale(fill(shared.undone, named));
      // Left with the browser's Back meanwhile: nothing here to say it on, so the page says it.
      else if (!mounted.current || !isOpen()) onStale(fill(lost, named));
      else if (code === 'try-again') setError(shared.busy);
      else if (kind === 'conflict' || kind === 'unsure' || kind === 'server') {
        onStale();
        const words = editing ? shared.form : shared.pane;
        setError(kind === 'conflict' ? words.changed : words.unsure);
        // I followed up may go, once read again.
        if (!editing) setToEdit((was) => was + 1);
      } else setError(shared.failed);
    } finally {
      setPending(false);
      onSaving(false);
    }
  }

  return {
    named,
    /** On the button that opens the form. */
    edit,
    editing,
    pending,
    error,
    /** Read out once saved. */
    said,
    save,
    open() {
      if (pending) return;
      setError(null);
      setSaid('');
      setEditing(true);
    },
    cancel() {
      if (pending) return;
      setError(null);
      setEditing(false);
      setToEdit((was) => was + 1);
    },
  };
}
