import { BROUGHT_LIMITS, bringJobInput, broughtLink } from '@jobdeputy/shared/brought-job';
import { isCrawling, isReading, workDeadline } from '@jobdeputy/shared/crawl-work';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Field, TextAreaField } from '@/components/auth/fields.tsx';
import { HOME_TAB, jobPath } from '@/components/jobs/tabs.ts';
import { refusalText } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import { type BroughtJob, bringJob, runsKey, useCrawl } from '@/lib/api/crawls.ts';
import { ApiError, isFinal, useApi } from '@/lib/api/index.ts';
import { markScoring, matchesKey } from '@/lib/api/jobs.ts';
import { followLink } from '@/lib/router.ts';

const text = copy.searchPage.bring;
const findText = copy.jobsPage.find;

type FieldName = 'title' | 'companyName' | 'location' | 'link' | 'description';
const EMPTY: Record<FieldName, string> = {
  title: '',
  companyName: '',
  location: '',
  link: '',
  description: '',
};

/**
 * #385: Bring a job: a job the deputy can't read (LinkedIn, a recruiter's email), its text pasted.
 * Checked here as the API checks it (`bringJobInput`), then sent; the deputy saves it in the
 * background (a crawl of kind `paste`, one of the day's searches), followed here until it is
 * saved, with a link to it in Matches.
 */
export function BringJob({ checkEvery }: { checkEvery?: number }) {
  const api = useApi();
  const [draft, setDraft] = useState(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // The job sent, with the form as it was: put back if saving it fails.
  const [sent, setSent] = useState<{
    crawlId: string;
    jobId: string;
    title: string;
    draft: Record<FieldName, string>;
  } | null>(null);
  const first = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const crawl = useCrawl(sent?.crawlId ?? null, checkEvery);
  const status = crawl.data?.status;
  const queries = useQueryClient();
  // A run that stopped moving (queued or reading past its time) is given up on, as Search does.
  const stalled =
    crawl.data !== undefined && isReading(crawl.data) && !isCrawling(crawl.data, Date.now());
  const saving =
    sent !== null &&
    status !== 'succeeded' &&
    status !== 'failed' &&
    !stalled &&
    !isFinal(crawl.error);

  function change(name: FieldName, value: string) {
    setDraft((was) => ({ ...was, [name]: value }));
    setErrors((was) => ({ ...was, [name]: undefined }));
    setNotice(null);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    // One job at a time: the one being saved is followed to its end (and put back if it fails).
    if (pending || saving) return;
    setNotice(null);
    const problems = check(draft);
    setErrors(problems);
    const wrong = Object.keys(problems)[0] as FieldName | undefined;
    if (wrong) {
      const field = form.current?.elements.namedItem(wrong);
      if (field instanceof HTMLElement) field.focus();
      return;
    }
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
      setSent({ crawlId: started.crawlId, jobId, title: job.title, draft });
      setDraft(EMPTY);
      first.current?.focus();
    } catch (failure) {
      if (failure instanceof ApiError && failure.kind === 'invalid' && failure.fieldErrors.length) {
        const fields: Partial<Record<FieldName, string>> = {};
        for (const { path } of failure.fieldErrors) {
          if (path in EMPTY) fields[path as FieldName] = text.errors[errorKey(path as FieldName)];
        }
        setErrors(fields);
      } else setNotice(refusal(failure));
    } finally {
      setPending(false);
    }
  }

  // Saved, then scored: Matches is read again each time, so the job (and its fit) is there when
  // it opens. The run history lists it too.
  const scored = status === 'succeeded' && crawl.data !== undefined && !isCrawling(crawl.data);
  // Saved and being scored: Matches waits for the score too, even once this form is gone.
  const scoringUntil =
    status === 'succeeded' && crawl.data !== undefined ? workDeadline(crawl.data) : null;
  useEffect(() => {
    if (sent && scoringUntil !== null) markScoring(sent.jobId, scoringUntil);
  }, [sent, scoringUntil]);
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
  // Not saved: what was pasted comes back, unless something new was typed meanwhile.
  const failed = sent !== null && (status === 'failed' || stalled || isFinal(crawl.error));
  useEffect(() => {
    if (!failed || !sent) return;
    setDraft((now) => (Object.values(now).every((v) => v === '') ? sent.draft : now));
  }, [failed, sent]);
  return (
    <div className="grid gap-6">
      <form
        ref={form}
        noValidate
        onSubmit={submit}
        aria-labelledby="bring-job-title"
        className="grid gap-5"
      >
        <div className="grid gap-5 sm:grid-cols-2">
          <Field
            ref={first}
            name="title"
            autoComplete="off"
            label={text.titleLabel}
            maxLength={BROUGHT_LIMITS.titleChars}
            error={errors.title ?? null}
            value={draft.title}
            readOnly={pending}
            onChange={(event) => change('title', event.target.value)}
          />
          <Field
            name="companyName"
            autoComplete="organization"
            label={text.companyLabel}
            maxLength={BROUGHT_LIMITS.companyChars}
            error={errors.companyName ?? null}
            value={draft.companyName}
            readOnly={pending}
            onChange={(event) => change('companyName', event.target.value)}
          />
          <Field
            name="location"
            autoComplete="off"
            label={text.locationLabel}
            maxLength={BROUGHT_LIMITS.placeChars}
            error={errors.location ?? null}
            value={draft.location}
            readOnly={pending}
            onChange={(event) => change('location', event.target.value)}
          />
          <Field
            name="link"
            type="url"
            inputMode="url"
            autoCapitalize="none"
            spellCheck={false}
            label={text.linkLabel}
            hint={text.linkHint}
            error={errors.link ?? null}
            value={draft.link}
            readOnly={pending}
            onChange={(event) => change('link', event.target.value)}
          />
        </div>
        <TextAreaField
          name="description"
          rows={8}
          label={text.descriptionLabel}
          hint={text.descriptionHint}
          maxLength={BROUGHT_LIMITS.descriptionChars}
          error={errors.description ?? null}
          value={draft.description}
          readOnly={pending}
          onChange={(event) => change('description', event.target.value)}
        />
        <div>
          <Button
            type="submit"
            pending={pending || saving}
            pendingLabel={saving ? text.saving : text.sending}
          >
            {text.submit}
          </Button>
        </div>
        <p role="alert" className={notice ? 'm-0 text-sm font-[650] text-danger-ink' : 'sr-only'}>
          {notice}
        </p>
      </form>
      {/* Always there, so how it went is read out when it comes. */}
      <div role="status" className="grid justify-items-start gap-3">
        {saving && <p className="m-0 text-sm text-muted-foreground">{text.saving}</p>}
        {failed && <p className="m-0 text-sm font-[650] text-danger-ink">{text.failed}</p>}
        {sent && status === 'succeeded' && (
          <>
            <p className="m-0 text-sm font-[650] text-ink">
              {fill(text.saved, { title: sent.title })}
            </p>
            <Button asChild variant="outline">
              <a
                href={jobPath(HOME_TAB.path, sent.jobId)}
                onClick={(event) => followLink(event, jobPath(HOME_TAB.path, sent.jobId))}
              >
                {text.open}
              </a>
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

function errorKey(name: FieldName): keyof typeof text.errors {
  return name === 'companyName' ? 'company' : name;
}

/** What is wrong with the job as typed, by the API's own rules; empty when nothing is. */
function check(draft: Record<FieldName, string>): Partial<Record<FieldName, string>> {
  const problems: Partial<Record<FieldName, string>> = {};
  const parsed = bringJobInput.safeParse({ ...draft, link: undefined });
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const name = issue.path[0];
      if (typeof name === 'string' && name in EMPTY && !problems[name as FieldName]) {
        problems[name as FieldName] = text.errors[errorKey(name as FieldName)];
      }
    }
  }
  if (draft.link.trim() && !broughtLink(withScheme(draft.link.trim()))) {
    problems.link = text.errors.link;
  }
  return problems;
}

function withScheme(typed: string): string {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`;
}

/** Why the API turned the job away, in the page's words (the same reasons as a link's). */
function refusal(failure: unknown): string {
  if (failure instanceof ApiError) {
    if (failure.code === 'too-many-active-crawls') return findText.errors.busy;
    if (failure.code === 'job-being-saved') return text.errors.beingSaved;
    if (failure.code === 'daily-limit-reached') return findText.errors.daily;
    if (failure.code === 'cost-paused') return findText.errors.paused;
    if (failure.kind === 'offline' || failure.kind === 'server' || failure.kind === 'unsure') {
      return findText.errors.tryLater;
    }
  }
  return refusalText(failure);
}
