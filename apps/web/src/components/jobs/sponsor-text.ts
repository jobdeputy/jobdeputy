import type { JobSponsorship } from '@jobdeputy/shared/catalog-job';
import { useMemo } from 'react';
import { copy, fill } from '@/copy/index.ts';
import { type SavedAnswers, useApplicant } from '@/lib/api/answers.ts';
import type { JobSummary } from '@/lib/api/jobs.ts';

/**
 * #554: a job's visa sponsorship in words, for a person who needs it in the job's country: the
 * posting's own word, else its employer's government record (#399). Nothing known shows nothing,
 * never "doesn't sponsor"; a record is the past, never a promise.
 */

/** Where a record is from: the USCIS file for the US, the Home Office register for the UK. */
const RECORD_COUNTRY = { uscis_h1b: 'US', uk_sponsor_register: 'GB' } as const;

/**
 * The countries the person said they need visa sponsorship in (their application answers'
 * `workAuthorization`); none while unread, or not said.
 */
export function sponsorNeeds(applicant: SavedAnswers | undefined): ReadonlySet<string> {
  const list = Array.isArray(applicant?.workAuthorization) ? applicant.workAuthorization : [];
  return new Set(
    list
      .filter(
        (entry): entry is { country: string; needsSponsorship: true } =>
          typeof entry === 'object' &&
          entry !== null &&
          (entry as { needsSponsorship?: unknown }).needsSponsorship === true &&
          typeof (entry as { country?: unknown }).country === 'string',
      )
      .map((entry) => entry.country),
  );
}

/**
 * The countries the person needs visa sponsorship in, read from their answers (`GET
 * /me/applicant`); none while unread or when the read failed (the lines are then left out).
 */
export function useSponsorNeeds(): ReadonlySet<string> {
  const { data } = useApplicant();
  return useMemo(() => sponsorNeeds(data), [data]);
}

/**
 * The job's sponsorship to show, or undefined: only to a person who needs sponsorship, an
 * employer's record only where they need it in the record's country (the posting's own word, whose
 * country is the job's, to anyone who needs it somewhere).
 */
export function shownSponsorship(
  job: Pick<JobSummary, 'sponsorship'>,
  needs: ReadonlySet<string>,
): JobSponsorship | undefined {
  const sponsorship = job.sponsorship;
  if (!sponsorship || needs.size === 0) return undefined;
  if (sponsorship.from === 'job_text') return sponsorship;
  return needs.has(RECORD_COUNTRY[sponsorship.from]) ? sponsorship : undefined;
}

type Words = {
  uscis_h1b: string;
  uscis_h1b_one: string;
  uscis_h1b_plain: string;
  uk_sponsor_register: string;
  offered: string;
  not_offered: string;
};

function words(sponsorship: JobSponsorship, text: Words): string {
  if (sponsorship.from === 'job_text') {
    return sponsorship.value === 'sponsors' ? text.offered : text.not_offered;
  }
  if (sponsorship.from === 'uk_sponsor_register') return text.uk_sponsor_register;
  const { approvals, fiscalYear } = sponsorship;
  if (approvals === undefined || fiscalYear === undefined) return text.uscis_h1b_plain;
  return approvals === 1
    ? fill(text.uscis_h1b_one, { year: String(fiscalYear) })
    : fill(text.uscis_h1b, {
        count: approvals.toLocaleString(copy.locale),
        year: String(fiscalYear),
      });
}

/** Matches' short words, under the company ("H-1B: 24 approvals, FY2025"). */
export function sponsorShort(sponsorship: JobSponsorship): string {
  return words(sponsorship, copy.matchesPage.list.sponsor);
}

/** The pane's full line ("H-1B: 24 approvals in fiscal year 2025 (USCIS)"). */
export function sponsorLong(sponsorship: JobSponsorship): string {
  return words(sponsorship, copy.jobsPage.preview.sponsor);
}

const RECORD_DAY = new Intl.DateTimeFormat(copy.locale, { dateStyle: 'medium', timeZone: 'UTC' });

/** A record's `asOf` day (`yyyy-mm-dd`) in words ("Nov 2, 2026"), or the day as stored. */
export function recordDay(asOf: string): string {
  const at = Date.parse(`${asOf}T00:00:00Z`);
  return Number.isNaN(at) ? asOf : RECORD_DAY.format(at);
}
