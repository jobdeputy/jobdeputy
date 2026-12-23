import { groupOf } from '@/components/jobs/application-next.ts';
import { coolingUntil } from '@/components/jobs/cooldown.ts';
import { followUpDay } from '@/components/jobs/follow-up-section.tsx';
import { type JobFacts, type JobStage, jobNextStep } from '@/components/jobs/job-next-step.ts';
import { postedTime } from '@/components/jobs/job-text.ts';
import { draftOffer } from '@/lib/api/drafts.ts';
import type { FirstJob } from '@/lib/api/first-jobs.ts';
import { companyName, type JobSummary } from '@/lib/api/jobs.ts';
import { isTailoring, READY_SCORE, type Tailoring } from '@/lib/api/tailorings.ts';

/**
 * #855: what Today lists, from what Jobs for you and Applications already read: pure rules, each
 * with its test. Where a job stands is the job pane's own rule (`jobNextStep`, #854).
 */

/** The most each list shows; the page says how many there are when there are more. */
export const MOST_SHOWN = 5;

/** Kept or posted this lately is New. */
export const FRESH_MS = 7 * 24 * 60 * 60 * 1000;

/** What the app has read of a company's résumés: only once one of its jobs was open (else nothing). */
export interface KnownRuns {
  /** The person's own versions, newest first. */
  versions?: Tailoring[] | undefined;
  /** The same with an assistant's drafts. */
  withDrafts?: Tailoring[] | undefined;
}

/** A job in Jobs for you, where it stands, and the résumé or draft it stands there with. */
export interface StandingJob {
  job: JobSummary;
  stage: JobStage;
  /** The résumé to look at or apply with, or the draft: one for all of a company's jobs. */
  documentId?: string | undefined;
  draftedBy?: string | undefined;
}

/**
 * Where a job in Jobs for you stands, without reading anything for it: a job says itself that it has
 * a tailored résumé (`match`); the rest (a run at work, an assistant's draft, an edit of their own)
 * is known once the company's résumés were read, in the pane. `looked`: whether a version was looked
 * at since the app opened, as in the pane.
 */
export function standing(
  job: JobSummary,
  known: KnownRuns,
  looked: (documentId: string) => boolean,
): StandingJob {
  const { match } = job;
  // Read before the job's résumé was made: out of date.
  const current =
    !match || known.versions?.some((version) => version.documentId === match.resumeDocumentId);
  const versions = (current ? known.versions : undefined) ?? [];
  const ready = versions.find((version) => version.status === 'ready');
  const score = ready?.scores?.find((each) => each.jobId === job.jobId);
  const draft = draftOffer(known.withDrafts, versions).ready;
  const resume: (JobFacts['resume'] & { documentId: string }) | undefined = ready
    ? {
        documentId: ready.documentId,
        looked:
          looked(ready.documentId) ||
          ready.editedFrom !== undefined ||
          ready.approvedAt !== undefined,
        below: score?.keywordSource !== 'word_list' && isBelow(score?.tailored),
      }
    : match && {
        documentId: match.resumeDocumentId,
        looked: looked(match.resumeDocumentId),
        below: isBelow(match.score),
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
  };
}

const isBelow = (score: number | null | undefined) =>
  typeof score === 'number' && score < READY_SCORE;

const TO_REVIEW: readonly JobStage[] = ['review', 'draft', 'draft-read'];
const TO_APPLY: readonly JobStage[] = ['ready', 'no-link'];
/** Nothing made yet, or the last try made nothing: the first step is still ahead. */
const NOTHING_MADE: readonly JobStage[] = ['new', 'failed', 'no-allowance'];

/** The jobs whose next step is the person's now: a résumé to look at (once each), then to apply. */
export function jobsToAct(jobs: StandingJob[]): { review: StandingJob[]; apply: StandingJob[] } {
  const seen = new Set<string>();
  return {
    // One résumé is for up to three of a company's jobs: asked about once, at the best of them.
    review: jobs.filter(({ stage, documentId }) => {
      if (!TO_REVIEW.includes(stage)) return false;
      if (documentId === undefined) return true;
      if (seen.has(documentId)) return false;
      seen.add(documentId);
      return true;
    }),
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
