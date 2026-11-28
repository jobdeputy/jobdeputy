import { type FormEvent, useState } from 'react';
import { momentHere } from '@/components/jobs/cooldown.ts';
import { Button } from '@/components/ui/button.tsx';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet.tsx';
import { Skeleton } from '@/components/ui/skeleton.tsx';
import { copy, fill } from '@/copy/index.ts';
import { useCoverLetters } from '@/lib/api/cover-letters.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';
import { companyName, type JobSummary, setSentWith } from '@/lib/api/jobs.ts';
import { useTailorings } from '@/lib/api/tailorings.ts';
import { cn } from '@/lib/utils.ts';

const text = copy.applicationsPage.list.sent.sheet;

/** "None of these": the radio value for no file. */
const NONE = '';

/**
 * #125: what an applied job was sent with, as the user says: the company's ready tailored
 * résumés and the job's ready cover letters, newest first (the one recorded marked), or none.
 * The sign-in sheet from the right, as Rename; it stays open while it saves, and says why a
 * save failed. Saved, it hands the job back (`onSaved`) and closes.
 */
export function SentWithSheet({
  job,
  open,
  onOpenChange,
  onSaved,
}: {
  job: JobSummary;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (job: JobSummary, words: string) => void;
}) {
  const [pending, setPending] = useState(false);
  const named = { title: job.title, company: companyName(job) };
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!pending) onOpenChange(next);
      }}
    >
      <SheetContent
        data-slot="sent-with-sheet"
        className="grid content-start gap-3 overflow-y-auto px-[18px] pt-[60px] pb-8 md:px-10 md:pt-16 md:pb-10"
      >
        <p className="m-0 flex items-center gap-2 text-xs font-[750] tracking-[0.12em] uppercase before:block before:h-[3px] before:w-[13px] before:rounded-full before:bg-green">
          {text.eyebrow}
        </p>
        <SheetTitle className="m-0 font-display text-[clamp(2rem,9vw,2.5rem)] leading-none font-medium tracking-[-0.05em] text-balance">
          {text.title}
        </SheetTitle>
        <SheetDescription className="m-0 max-w-[390px] text-[0.9375rem] leading-normal text-muted-foreground">
          {fill(text.line, named)}
        </SheetDescription>
        {open && (
          <SentWithForm
            job={job}
            pending={pending}
            setPending={setPending}
            onSaved={(saved) => onSaved(saved, fill(text.saved, named))}
            onCancel={() => {
              if (!pending) onOpenChange(false);
            }}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

/** The sheet's form: new each time the sheet opens, starting from what is recorded. */
function SentWithForm({
  job,
  pending,
  setPending,
  onSaved,
  onCancel,
}: {
  job: JobSummary;
  pending: boolean;
  setPending: (pending: boolean) => void;
  onSaved: (job: JobSummary) => void;
  onCancel: () => void;
}) {
  const api = useApi();
  const resumes = useTailorings(job.companyKey);
  const letters = useCoverLetters(job.jobId);
  const [resume, setResume] = useState(job.appliedResumeId ?? NONE);
  const [letter, setLetter] = useState(job.appliedCoverLetterId ?? NONE);
  const [error, setError] = useState<string | null>(null);

  const readyResumes = (resumes.data?.tailorings ?? []).filter((t) => t.status === 'ready');
  const readyLetters = (letters.data?.coverLetters ?? []).filter((l) => l.status === 'ready');
  const loading = resumes.isPending || letters.isPending;
  const failed = resumes.isError || letters.isError;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    // Only what changed: a key left out stays as it is.
    const change = {
      ...(resume !== (job.appliedResumeId ?? NONE) ? { resumeDocumentId: resume || null } : {}),
      ...(letter !== (job.appliedCoverLetterId ?? NONE)
        ? { coverLetterDocumentId: letter || null }
        : {}),
    };
    if (Object.keys(change).length === 0) {
      onCancel();
      return;
    }
    setPending(true);
    setError(null);
    try {
      onSaved(await setSentWith(api, job.jobId, change));
    } catch (failure) {
      setError(
        failure instanceof ApiError && failure.code === 'invalid-version'
          ? text.gone
          : failure instanceof ApiError && failure.kind === 'conflict'
            ? text.changed
            : text.failed,
      );
    } finally {
      setPending(false);
    }
  }

  if (failed) {
    return (
      <p role="alert" className="m-0 mt-5 text-sm font-[650] text-danger-ink">
        {text.loadFailed}
      </p>
    );
  }
  if (loading) {
    return (
      <div role="status" aria-label={text.loading} className="mt-5 grid gap-3">
        <Skeleton className="h-11" />
        <Skeleton className="h-11" />
        <Skeleton className="h-11" />
      </div>
    );
  }
  return (
    <form noValidate onSubmit={save} className="mt-5 grid gap-6">
      <Choices
        legend={text.resume}
        name="sent-resume"
        value={resume}
        onChange={setResume}
        recorded={job.appliedResumeId}
        disabled={pending}
        empty={fill(text.noResumes, { company: companyName(job) })}
        options={readyResumes.map((t) => ({
          id: t.documentId,
          label: fill(text.made, { moment: momentHere(t.finishedAt ?? t.createdAt) }),
        }))}
      />
      <Choices
        legend={text.letter}
        name="sent-letter"
        value={letter}
        onChange={setLetter}
        recorded={job.appliedCoverLetterId}
        disabled={pending}
        empty={text.noLetters}
        options={readyLetters.map((l) => ({
          id: l.documentId,
          label: fill(text.written, { moment: momentHere(l.finishedAt ?? l.createdAt) }),
        }))}
      />
      <p role="alert" className={cn('m-0 text-sm font-[650] text-danger-ink', !error && 'sr-only')}>
        {error}
      </p>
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

/** One file's choices: its ready versions, newest first, then None of these. */
function Choices({
  legend,
  name,
  value,
  onChange,
  recorded,
  disabled,
  empty,
  options,
}: {
  legend: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  recorded: string | undefined;
  disabled: boolean;
  empty: string;
  options: { id: string; label: string }[];
}) {
  return (
    <fieldset className="m-0 grid gap-1 border-0 p-0" disabled={disabled}>
      <legend className="mb-2 p-0 text-sm font-[750]">{legend}</legend>
      {options.length === 0 && <p className="m-0 text-sm text-muted-foreground">{empty}</p>}
      {/* None of these: only beside a choice, or to clear one recorded that is no longer ready. */}
      {(options.length > 0 || value !== NONE
        ? [...options, { id: NONE, label: text.none }]
        : []
      ).map((option) => (
        <label
          key={option.id || 'none'}
          className="flex min-h-11 cursor-pointer items-center gap-3 rounded-[12px] px-3 text-[0.9375rem] has-checked:bg-green-wash has-focus-visible:outline-2 has-focus-visible:outline-green has-focus-visible:outline-solid"
        >
          <input
            type="radio"
            name={name}
            value={option.id}
            checked={value === option.id}
            onChange={() => onChange(option.id)}
            className="size-4 accent-green"
          />
          <span>{option.label}</span>
          {option.id !== NONE && option.id === recorded && (
            <span className="ml-auto shrink-0 whitespace-nowrap text-xs font-[700] text-muted-foreground uppercase tracking-[0.08em]">
              {text.recorded}
            </span>
          )}
        </label>
      ))}
    </fieldset>
  );
}
