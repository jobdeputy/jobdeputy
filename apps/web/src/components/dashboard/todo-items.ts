import { groupOf } from '@/components/jobs/application-next.ts';
import { coolingUntil } from '@/components/jobs/cooldown.ts';
import { followUpDay } from '@/components/jobs/follow-up-section.tsx';
import { type JobFacts, type JobStage, jobNextStep } from '@/components/jobs/job-next-step.ts';
import { postedTime } from '@/components/jobs/job-text.ts';
import { draftOffer, isUnusedDraft } from '@/lib/api/drafts.ts';
import type { FirstJob } from '@/lib/api/first-jobs.ts';
import { companyName, type JobSummary } from '@/lib/api/jobs.ts';
import { isTailoring, type Tailoring, type WaitingTailorings } from '@/lib/api/tailorings.ts';

/**
 * #855: what the Dashboard lists, from what Jobs for you and Applications already read: pure rules, each
 * with its test. Where a job stands is the job pane's own rule (`jobNextStep`, #854).
 */

/** The most each list shows; the page says how many there are when there are more. */
export const MOST_SHOWN = 5;

/** Kept or posted this lately is New. */
export const FRESH_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * What is known of a company's résumés: read since the app opened (one of its jobs was open), and
 * what waits for the person's review (`withWaiting`).
 */
export interface KnownRuns {
  /** The person's own versions, newest first. */
  versions?: Tailoring[] | undefined;
  /** The same with an assistant's drafts. */
  withDrafts?: Tailoring[] | undefined;
  /** #889: its own résumé doesn't wait for a review: edited, approved or applied with before. */
  reviewed?: boolean | undefined;
}

/**
 * #889: a company's résumés as the app read them (`read`), with what waits for the person's review
 * (`waiting`, across companies). What the app read counts for each résumé it holds, whichever answer
 * came last: one approved or used here never comes back from an older list. The list adds only the
 * ones not read here, or seen here still being made. A résumé of the person's own that a whole list
 * leaves out, of a company not read here, was reviewed before.
 */
export function withWaiting(
  read: KnownRuns,
  waiting: WaitingTailorings | undefined,
  companyKey: string,
  jobs: JobSummary[],
): KnownRuns {
  if (!waiting) return read;
  const ended = new Set(
    [...(read.versions ?? []), ...(read.withDrafts ?? [])]
      .filter((version) => !isTailoring(version))
      .map((version) => version.documentId),
  );
  const added = waiting.tailorings.filter(
    (version) => version.companyKey === companyKey && !ended.has(version.documentId),
  );
  const own = added.filter((version) => !isUnusedDraft(version));
  // Older than the résumé the company's jobs have now: not one to use any more (IDs sort by time).
  const current = jobs
    .flatMap((job) => (job.companyKey === companyKey && job.match ? [job.match] : []))
    .map((match) => match.resumeDocumentId)
    .reduce((newest, id) => (id > newest ? id : newest), '');
  const drafts = added.filter((version) => isUnusedDraft(version) && version.documentId > current);
  return {
    versions: together(read.versions, own),
    withDrafts: together(read.withDrafts, drafts),
    reviewed:
      read.versions === undefined && own.length === 0 && waiting.total <= waiting.tailorings.length,
  };
}

/** Newest first, each once: as added when in both. */
function together(was: Tailoring[] | undefined, added: Tailoring[]): Tailoring[] | undefined {
  if (added.length === 0) return was;
  const ids = new Set(added.map((version) => version.documentId));
  return [...added, ...(was ?? []).filter((version) => !ids.has(version.documentId))].sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );
}

/**
 * #889: how many résumés there are to review, when the list was cut (`total` past what it gives):
 * those shown, and the ones it left out. Undefined: all of them show. One it gave that can't be
 * opened from here (no job of its company in Jobs for you) isn't counted.
 */
export function reviewTotal(
  waiting: WaitingTailorings | undefined,
  review: StandingJob[],
): number | undefined {
  if (!waiting || waiting.total <= waiting.tailorings.length) return undefined;
  const shown = new Set(review.map(({ documentId }) => documentId));
  const without = waiting.tailorings.filter(({ documentId }) => !shown.has(documentId)).length;
  const count = waiting.total - without;
  return count > review.length ? count : undefined;
}

/** A job in Jobs for you, where it stands, and the résumé or draft it stands there with. */
export interface StandingJob {
  job: JobSummary;
  stage: JobStage;
  /** The résumé to look at or apply with, or the draft: one for all of a company's jobs. */
  documentId?: string | undefined;
  draftedBy?: string | undefined;
  /** It was made for this job (one of up to three), not another of the company's. */
  madeFor?: boolean | undefined;
}

/**
 * Where a job in Jobs for you stands, without reading anything for it: a job says itself that it has
 * a tailored résumé (`match`); an assistant's draft, and whether the résumé was reviewed, come with
 * the list of what waits (`withWaiting`); the rest (a run at work, one that failed) is known once
 * the company's résumés were read, in the pane. `looked`: whether a version was looked
 * at since the app opened, as in the pane.
 */
export function standing(
  job: JobSummary,
  known: KnownRuns,
  looked: (documentId: string) => boolean,
): StandingJob {
  const { match } = job;
  // All made before the job's résumé: out of date (IDs sort by time).
  const current =
    !match || known.versions?.some((version) => version.documentId >= match.resumeDocumentId);
  const versions = (current ? known.versions : undefined) ?? [];
  const ready = versions.find((version) => version.status === 'ready');
  const draft = draftOffer(known.withDrafts, versions).ready;
  // #889: `below` is the pane's to say (it offers a review and applying both): a résumé the person
  // reviewed doesn't ask for it again here.
  const resume: (JobFacts['resume'] & { documentId: string }) | undefined = ready
    ? {
        documentId: ready.documentId,
        looked:
          looked(ready.documentId) ||
          ready.editedFrom !== undefined ||
          ready.approvedAt !== undefined ||
          // An assistant's draft they chose.
          ready.usedAt !== undefined,
        below: false,
      }
    : match && {
        documentId: match.resumeDocumentId,
        looked: looked(match.resumeDocumentId) || known.reviewed === true,
        below: false,
      };
  const { stage } = jobNextStep({
    applied: job.status !== undefined && job.status !== 'new',
    // Asked in the open pane only.
    asking: false,
    // Known of a job once it is open.
    closed: false,
    hasLink: (job.applyUrl ?? job.jobUrl) !== undefined,
    cooling: coolingUntil(job) !== undefined,
    resumes: 'read',
    working: isTailoring(versions[0]),
    failed: versions[0]?.status === 'failed',
    resume,
    draft: draft && { looked: looked(draft.documentId) },
    // Whether a free one is left is the pane's to say.
    canTailor: true,
  });
  const drafted = stage === 'draft' || stage === 'draft-read' ? draft : undefined;
  return {
    job,
    stage,
    documentId: drafted?.documentId ?? resume?.documentId,
    draftedBy: drafted?.draftedBy,
    madeFor: (drafted ?? ready)?.jobIds.includes(job.jobId) ?? resume !== undefined,
  };
}

const TO_REVIEW: readonly JobStage[] = ['review', 'draft', 'draft-read'];
const TO_APPLY: readonly JobStage[] = ['ready', 'no-link'];
/** Nothing made yet, or the last try made nothing: the first step is still ahead. */
const NOTHING_MADE: readonly JobStage[] = ['new', 'failed', 'no-allowance'];

/** The jobs whose next step is the person's now: a résumé to look at (once each), then to apply. */
export function jobsToAct(jobs: StandingJob[]): { review: StandingJob[]; apply: StandingJob[] } {
  const review = jobs.filter(({ stage }) => TO_REVIEW.includes(stage));
  // One résumé is for up to three of a company's jobs: asked about once, at the best of those it
  // was made for; none of them here, at the company's best.
  const placeOf = (documentId: string) => {
    const its = review.filter((each) => each.documentId === documentId);
    return its.find((each) => each.madeFor) ?? its[0];
  };
  return {
    review: review.filter(
      (each) => each.documentId === undefined || placeOf(each.documentId) === each,
    ),
    apply: jobs.filter(({ stage }) => TO_APPLY.includes(stage)),
  };
}

/** The jobs with nothing made yet, newest day first; within a day as given (best fit first). */
export function newJobs(jobs: StandingJob[]): JobSummary[] {
  return jobs
    .filter(({ stage }) => NOTHING_MADE.includes(stage))
    .map(({ job }) => job)
    .sort((a, b) => dayStart(b.firstSeenAt) - dayStart(a.firstSeenAt));
}

/** The companies whose résumé is being made. */
export function companiesAtWork(jobs: StandingJob[]): string[] {
  return [
    ...new Set(
      jobs.filter(({ stage }) => stage === 'tailoring').map(({ job }) => companyName(job)),
    ),
  ];
}

function dayStart(iso: string): number {
  const at = new Date(iso).setHours(0, 0, 0, 0);
  return Number.isNaN(at) ? 0 : at;
}

/** Kept or posted in the last 7 days. */
export function isFresh(
  job: { firstSeenAt?: string; postedAt?: string },
  now = Date.now(),
): boolean {
  const kept = job.firstSeenAt ? Date.parse(job.firstSeenAt) : Number.NaN;
  return [kept, postedTime(job) ?? Number.NaN].some((at) => at > now - FRESH_MS);
}

/** Applications to follow up on now (Applications' Needs you), in its order. */
export function dueApplications(applications: JobSummary[]): JobSummary[] {
  return applications.filter((job) => groupOf(job) === 'needsYou');
}

/** Applications' Waiting: an offer first, then the soonest day to follow up; no day, last. */
export function waitingApplications(applications: JobSummary[]): JobSummary[] {
  const key = (job: JobSummary) => (job.status === 'offer' ? '0' : (followUpDay(job) ?? 'none'));
  return applications
    .filter((job) => groupOf(job) === 'waiting')
    .map((job) => ({ job, at: key(job) }))
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
    .map(({ job }) => job);
}

const plain = (words: string | undefined) => words?.trim().toLowerCase();

/** The open jobs the person doesn't have: by link, or (written two ways) title, employer and place. */
export function notKept(open: FirstJob[], known: JobSummary[]): FirstJob[] {
  return open.filter((job) => {
    const places = new Set(job.locations.map(plain));
    return !known.some(
      (other) =>
        other.jobUrl === job.jobUrl ||
        (plain(other.title) === plain(job.title) &&
          plain(companyName(other)) === plain(job.companyName) &&
          other.locations.some((place) => places.has(plain(place.text)))),
    );
  });
}
