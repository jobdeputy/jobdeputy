import { BROUGHT_LIMITS, bringJobInput, broughtLink } from '@jobdeputy/shared/brought-job';
import { isCrawling, isReading } from '@jobdeputy/shared/crawl-work';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Field, TextAreaField } from '@/components/auth/fields.tsx';
import { refusal } from '@/components/jobs/find-errors.ts';
import { withScheme } from '@/components/jobs/find-input.ts';
import { useRenderAtDeadline } from '@/components/jobs/latest-crawl.ts';
import { jobPath, MATCHES_TAB } from '@/components/jobs/tabs.ts';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import { type BroughtJob, bringJob, runsKey, useCrawl } from '@/lib/api/crawls.ts';
import { ApiError, isFinal, useApi } from '@/lib/api/index.ts';
import { matchesKey } from '@/lib/api/jobs.ts';
import { followLink } from '@/lib/router.ts';

const text = copy.searchPage.bring;

/** In the form's order: the first wrong one takes the focus. */
const FIELDS = ['title', 'companyName', 'location', 'link', 'description'] as const;
export type JobField = (typeof FIELDS)[number];
export type JobDraft = Record<JobField, string>;
export type JobErrors = Partial<Record<JobField, string>>;

/**
 * #385, #851: a job the deputy can't read (LinkedIn, a recruiter's email), kept from its text.
 * Checked here as the API checks it (`bringJobInput`), then sent; the deputy saves it in the
 * background (a crawl of kind `paste`, one of the day's searches), followed here until it is
 * saved. `K`: what the caller wants back if saving it fails (the box as it was).
 */
export function useBringJob<K>(checkEvery?: number) {
  const api = useApi();
  const queries = useQueryClient();
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState<{
    crawlId: string;
    jobId: string;
    title: string;
    kept: K;
  } | null>(null);
  const crawl = useCrawl(sent?.crawlId ?? null, checkEvery);
  const status = crawl.data?.status;
  // Drawn again when the run's time is up, so a stalled one is given up on though nothing moved.
  useRenderAtDeadline(crawl.data ?? null);
  // A run that stopped moving (queued or reading past its time) is given up on, as a search is.
  const stalled =
    crawl.data !== undefined && isReading(crawl.data) && !isCrawling(crawl.data, Date.now());
  const failed = sent !== null && (status === 'failed' || stalled || isFinal(crawl.error));
  const saved = sent !== null && status === 'succeeded';
  const saving = sent !== null && !failed && !saved;

  /** Sends the job; what is wrong with it, if anything (nothing: it is on its way). */
  async function send(
    draft: JobDraft,
    kept: K,
  ): Promise<{ errors: JobErrors } | { notice: string } | undefined> {
    const errors = check(draft);
    if (Object.keys(errors).length > 0) return { errors };
    const job: BroughtJob = {
      title: draft.title.trim(),
      companyName: draft.companyName.trim(),
      description: draft.description.trim(),
      ...(draft.location.trim() ? { location: draft.location.trim() } : {}),
      ...(draft.link.trim() ? { link: withScheme(draft.link.trim()) } : {}),
    };
    setPending(true);
    try {
      const started = await bringJob(api, job);
      // Its run is in the history from now on.
      void queries.invalidateQueries({ queryKey: runsKey });
      const jobId = started.paste?.jobId;
      if (!jobId) throw new Error('No job ID');
      setSent({ crawlId: started.crawlId, jobId, title: job.title, kept });
      return undefined;
    } catch (failure) {
      if (failure instanceof ApiError && failure.kind === 'invalid' && failure.fieldErrors.length) {
        const refused: JobErrors = {};
        for (const { path } of failure.fieldErrors) {
          if (isField(path)) refused[path] = text.errors[errorKey(path)];
        }
        if (Object.keys(refused).length > 0) return { errors: refused };
      }
      return { notice: refusal(failure) };
    } finally {
      setPending(false);
    }
  }

  // Saved, then scored: Matches is read again each time, so the job (and its fit) is there when
  // it opens. The run history lists it too.
  const scored = status === 'succeeded' && crawl.data !== undefined && !isCrawling(crawl.data);
  useEffect(() => {
    if (status === 'succeeded' || status === 'failed') {
      void queries.invalidateQueries({ queryKey: runsKey });
    }
    if (status === 'succeeded') void queries.invalidateQueries({ queryKey: matchesKey });
  }, [status, queries]);
  useEffect(() => {
    if (!scored) return;
    void queries.invalidateQueries({ queryKey: runsKey });
    void queries.invalidateQueries({ queryKey: matchesKey });
  }, [scored, queries]);

  return { pending, saving, saved, failed, sent, send };
}

/** How the job sent went: being saved, saved (with the way to it), or not. A status region. */
export function BroughtOutcome({
  saving,
  saved,
  failed,
  sent,
}: {
  saving: boolean;
  saved: boolean;
  failed: boolean;
  sent: { jobId: string; title: string } | null;
}) {
  return (
    // Always there, so how it went is read out when it comes.
    <div role="status" className="grid justify-items-start gap-3 empty:hidden">
      {sent && saving && <p className="m-0 text-sm text-muted-foreground">{text.saving}</p>}
      {sent && failed && <p className="m-0 text-sm font-[650] text-danger-ink">{text.failed}</p>}
      {sent && saved && (
        <>
          <p className="m-0 text-sm font-[650] text-ink">
            {fill(text.saved, { title: sent.title })}
          </p>
          <Button asChild variant="outline">
            <a
              href={jobPath(MATCHES_TAB.path, sent.jobId)}
              onClick={(event) => followLink(event, jobPath(MATCHES_TAB.path, sent.jobId))}
            >
              {text.open}
            </a>
          </Button>
        </>
      )}
    </div>
  );
}

/**
 * #851: what is still to say of a job pasted in the box, filled in with what was read off it. Its
 * text is asked for only when the box holds none (`askText`: a LinkedIn link alone).
 */
export function JobFields({
  draft,
  errors,
  askText,
  readOnly,
  onChange,
}: {
  draft: JobDraft;
  errors: JobErrors;
  askText: boolean;
  readOnly: boolean;
  onChange: (name: JobField, value: string) => void;
}) {
  const tie = (name: JobField) => ({
    name,
    error: errors[name] ?? null,
    value: draft[name],
    readOnly,
    onChange: (event: { target: { value: string } }) => onChange(name, event.target.value),
  });
  return (
    <div className="grid gap-5">
      {askText && (
        <TextAreaField
          {...tie('description')}
          rows={5}
          label={text.descriptionLabel}
          hint={text.descriptionHint}
          maxLength={BROUGHT_LIMITS.descriptionChars}
        />
      )}
      <div className="grid items-start gap-5 sm:grid-cols-2">
        <Field
          {...tie('title')}
          autoComplete="off"
          label={text.titleLabel}
          maxLength={BROUGHT_LIMITS.titleChars}
        />
        <Field
          {...tie('companyName')}
          autoComplete="organization"
          label={text.companyLabel}
          maxLength={BROUGHT_LIMITS.companyChars}
        />
        <Field
          {...tie('location')}
          autoComplete="off"
          label={text.locationLabel}
          maxLength={BROUGHT_LIMITS.placeChars}
        />
        <Field
          {...tie('link')}
          type="url"
          inputMode="url"
          autoCapitalize="none"
          spellCheck={false}
          label={text.linkLabel}
          hint={text.linkHint}
        />
      </div>
    </div>
  );
}

function isField(name: unknown): name is JobField {
  return (FIELDS as readonly unknown[]).includes(name);
}

/** The first field with an error, in the form's order. */
export function firstWrong(errors: JobErrors): JobField | undefined {
  return FIELDS.find((name) => errors[name] !== undefined);
}

function errorKey(name: JobField): keyof typeof text.errors {
  return name === 'companyName' ? 'company' : name;
}

/** What is wrong with the job as typed, by the API's own rules; empty when nothing is. */
function check(draft: JobDraft): JobErrors {
  const problems: JobErrors = {};
  const parsed = bringJobInput.safeParse({ ...draft, link: undefined });
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const name = issue.path[0];
      if (isField(name)) problems[name] ??= text.errors[errorKey(name)];
    }
  }
  if (draft.link.trim() && !broughtLink(withScheme(draft.link.trim()))) {
    problems.link = text.errors.link;
  }
  return problems;
}
