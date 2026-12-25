import { z } from 'zod';
import { documentId } from './documents.js';

/**
 * #52: a job's stage (`jobs.status`). Matches shows `new` jobs; Applications shows the rest.
 * A job moves stage in place: it is never copied.
 */
export const JOB_STAGES = [
  'new',
  'applied',
  'interviewing',
  'offer',
  'rejected',
  'withdrawn',
] as const;
export type JobStage = (typeof JOB_STAGES)[number];
export const jobStage = z.enum(JOB_STAGES);

/**
 * `PUT /me/jobs/{jobId}/stage`. `from` is the stage the user saw: a job changed meanwhile
 * (another tab, another device) is refused with 409 instead of being overwritten. Back to
 * `new` undoes an apply (a "Yes" given by mistake): the job returns to Matches. From `new`,
 * only `applied`: nothing else has an applied date. Back to `new` only from `applied`.
 */
export const jobStageBody = z
  .strictObject({
    stage: jobStage,
    from: jobStage,
  })
  .refine((b) => b.from !== 'new' || b.stage === 'new' || b.stage === 'applied', {
    // A job is applied to before it can be interviewing, rejected, or withdrawn.
    message: 'A new job can only move to applied',
    path: ['stage'],
  })
  .refine((b) => b.stage !== 'new' || b.from === 'new' || b.from === 'applied', {
    // Undo is for a "Yes" given by mistake; a later stage is history, never erased.
    message: 'Only an applied job can go back to new',
    path: ['stage'],
  });

/**
 * #125: `PUT /me/jobs/{jobId}/sent`: change which tailored résumé and cover letter an applied
 * job records it was sent with (recorded on applying, the job's newest then). A key left out
 * stays as it is; null records none.
 */
export const sentWithBody = z
  .strictObject({
    resumeDocumentId: documentId.nullable().optional(),
    coverLetterDocumentId: documentId.nullable().optional(),
  })
  .refine((b) => b.resumeDocumentId !== undefined || b.coverLetterDocumentId !== undefined, {
    message: 'Say what to change',
    path: ['resumeDocumentId'],
  });
export type SentWithBody = z.infer<typeof sentWithBody>;

/** #555: with no date of the person's own, a follow-up is due this many days after applying. */
export const FOLLOW_UP_DAYS = 7;

/** #555: whom the person deals with about an application: their own note, each part optional. */
export const applicationContact = z.strictObject({
  name: z.string().trim().min(1).max(120).optional(),
  email: z.email().max(254).optional(),
  /** Their page, LinkedIn's say. */
  link: z
    .url({ protocol: /^https$/, hostname: z.regexes.domain })
    .max(500)
    .optional(),
});
export type ApplicationContact = z.infer<typeof applicationContact>;

/**
 * #555: `PUT /me/jobs/{jobId}/follow-up`: when to follow up on an applied job, and the contact,
 * replaced whole. `on` null: FOLLOW_UP_DAYS after applying; `none`: no reminder. `savedAt` is the
 * saved one the person saw (null: none yet): one changed meanwhile is refused with 409.
 */
export const followUpBody = z.strictObject({
  on: z.union([z.iso.date(), z.literal('none')]).nullable(),
  contact: applicationContact.nullable(),
  savedAt: z.iso.datetime().nullable(),
});
export type FollowUpBody = z.infer<typeof followUpBody>;

/** #555: as kept on the job (`jobs.followUp`), and as the web app reads it. */
export interface FollowUp {
  on?: string;
  contact?: ApplicationContact;
  savedAt: string;
}

/** #1021: the longest note on an application, in characters. */
export const APPLICATION_NOTE_MAX = 2_000;

/**
 * #1021: the follow-up route's other body, a note alone, where the stage has notes on: the
 * person's own text about an application, replaced whole; blank clears it. `savedAt` is the saved
 * one the person saw (null: none yet): one changed meanwhile is refused with 409.
 */
export const applicationNoteBody = z.strictObject({
  note: z.string().trim().max(APPLICATION_NOTE_MAX),
  savedAt: z.iso.datetime().nullable(),
});
export type ApplicationNoteBody = z.infer<typeof applicationNoteBody>;

/**
 * #1021: as kept on the job (`jobs.note`), and as the web app reads it. A cleared note has no
 * text, only when it was cleared, so an older read never brings the text back.
 */
export interface ApplicationNote {
  text?: string;
  savedAt: string;
}

/**
 * #555: the day (yyyy-mm-dd) to follow up on a job, or undefined when there is none: only a job
 * still at `applied` waits for a reply, and the person can turn the reminder off. The default counts
 * from the day they applied where they are (`timeZone`, an IANA name), not the UTC day.
 */
export function followUpDate(
  job: {
    status: JobStage;
    appliedAt?: string | undefined;
    followUp?: Pick<FollowUp, 'on'> | undefined;
  },
  timeZone: string | undefined,
): string | undefined {
  if (job.status !== 'applied' || !job.appliedAt) return undefined;
  const on = job.followUp?.on;
  if (on !== undefined) return on === 'none' ? undefined : on;
  return dayIn(job.appliedAt, timeZone, FOLLOW_UP_DAYS);
}

/**
 * #555: the day (yyyy-mm-dd) a moment falls on in `timeZone` (an IANA name; undefined: where this
 * runs, which works even on a device whose zone has no name), `plus` days later; undefined for no moment. Added on the calendar, so never one off when the clocks change.
 */
export function dayIn(
  moment: string | number,
  timeZone: string | undefined,
  plus = 0,
): string | undefined {
  const at = new Date(moment);
  if (Number.isNaN(at.getTime())) return undefined;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    calendar: 'gregory',
    numberingSystem: 'latn',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(at);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return new Date(Date.UTC(part('year'), part('month') - 1, part('day') + plus))
    .toISOString()
    .slice(0, 10);
}

/**
 * #1037: why a person put a job aside ("Not for me"), when they say: level, place, pay, the kind of
 * work, the company, or something else. A fixed list, never words of their own.
 */
export const PUT_ASIDE_REASONS = ['level', 'place', 'pay', 'kind', 'company', 'other'] as const;
export type PutAsideReason = (typeof PUT_ASIDE_REASONS)[number];

/** #1037: a job the person put aside, when (`at`), and why if they said (`jobs` `putAside`). */
export interface PutAside {
  reason?: PutAsideReason;
  at: string;
}

/**
 * #1037: puts a job aside, or says why (`{}`: no reason), or brings it back (`null`). On the
 * follow-up's route (`PUT /me/jobs/{jobId}/follow-up`): what the person says of a job of theirs,
 * which only the web app writes.
 */
export const putAsideBody = z.strictObject({
  putAside: z.strictObject({ reason: z.enum(PUT_ASIDE_REASONS).optional() }).nullable(),
});
export type PutAsideBody = z.infer<typeof putAsideBody>;

/**
 * #125: what the jobs API may read of a tailored version (IAM limits its read to these): enough
 * to check that a version may be recorded for a job.
 */
export const VERSION_FACT_FIELDS = [
  'userId',
  'documentId',
  'origin',
  'kind',
  'status',
  'companyKey',
  'jobIds',
  'pruningAt',
] as const;

/**
 * #52 PR E (0013): by default, 3 applications to one company in a rolling 30 days start a
 * cooldown (admin config `applyCompanyLimit`, `applyCooldownDays`).
 */
export const DEFAULT_APPLY_COMPANY_LIMIT = 3;
export const DEFAULT_APPLY_COOLDOWN_DAYS = 30;
/** The longest window an admin can set; applications are kept this long (packages/db). */
export const MAX_APPLY_COOLDOWN_DAYS = 365;

/**
 * When a company's cooldown ends, or undefined if the user may apply there now. Every
 * `appliedAt` counts for `days` days after it (stages after applied, even withdrawn, still
 * count: the company saw the application). With `limit` or more counted, the cooldown lasts
 * until enough of them age out to leave fewer than `limit`.
 */
export function cooldownUntil(
  appliedAt: Iterable<string>,
  now: Date,
  limit: number,
  days: number,
): string | undefined {
  const span = days * 86_400_000;
  const ends = [...appliedAt]
    .map((at) => Date.parse(at) + span)
    .filter((end) => Number.isFinite(end) && end > now.getTime())
    .sort((a, b) => a - b);
  if (ends.length < limit) return undefined;
  return new Date(ends[ends.length - limit] as number).toISOString();
}

/**
 * #539: why Matches says a job cools down (`coolingDownReason`, next to `coolingDownUntil`).
 * `limit`: the other jobs' applications alone reach the limit (a hold running too changes
 * nothing). `held`: they don't, and the other jobs' automatic packets still out (#529, #531) make
 * up the rest.
 */
export const COOLING_DOWN_REASONS = ['held', 'limit'] as const;
export type CoolingDownReason = (typeof COOLING_DOWN_REASONS)[number];

/** Matches lists the shown, not-applied jobs seen in this many days. */
export const MATCHES_WINDOW_DAYS = 30;

/**
 * #385: a job the person brought is never seen again by a crawl: Matches keeps it this many days
 * after it was last brought (bringing it again starts them over).
 */
export const BROUGHT_WINDOW_DAYS = 90;
/** At most this many rows in Matches; past it, the answer says `truncated`. */
export const MATCHES_MAX = 500;

/**
 * `GET /me/applications`: newest applied first. The cursor is opaque to clients
 * (base64url JSON of the last row's index key).
 */
export const applicationsPageQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(50).default(50),
  cursor: z.string().min(1).max(400).optional(),
});

/** The applications index's key, read back from a client's cursor. */
export const applicationsCursor = z.strictObject({
  jobId: z.string().regex(/^[0-9a-f]{32}$/),
  appliedAt: z.string().datetime(),
});

/**
 * #49: the fields a list of jobs shows (`descriptionHash` stands for "has a description");
 * #52 adds the stage fields. Read by the repository (packages/db, `SUMMARY_FIELDS`).
 */
export const JOB_SUMMARY_FIELDS = [
  'jobId',
  'title',
  'companyName',
  'companyKey',
  'locations',
  'workplace',
  'employmentType',
  'salary',
  'jobUrl',
  'applyUrl',
  'ats',
  'postedAt',
  'descriptionHash',
  'firstSeenAt',
  'lastSeenAt',
  'closedAt',
  'status',
  'appliedAt',
  'stageAt',
  'appliedResumeId',
  'appliedCoverLetterId',
  // #555: when to follow up, and the contact (the web app only: see the jobs API).
  'followUp',
  // #1021: the person's own note (the web app only, as the contact).
  'note',
  // #1037: the person put it aside: hidden, whoever asks; when and why, the web app only.
  'putAside',
  'starred',
  'filter',
  'limitState',
  'relevance',
  'agentRating',
  // #51 PR C: the tailored résumé's score (Matches' Score column).
  'match',
  // #188: the job's tailored résumé and ready cover letter (Matches says a letter is ready).
  'materials',
  'ttl',
  // #385: how the job reached the person, and (on a brought job) whether it matched the catalog's.
  'origin',
  'catalogRef',
  // #399: what the job's text, and its employer's record, say about visa sponsorship.
  'sponsorshipText',
  'employerSponsor',
  // #551: the day it was one of the person's daily top 3.
  'pickedOn',
] as const;

/** #52: the jobs table's sparse index of applied jobs (key `userId`, `appliedAt`; keys only). */
export const APPLIED_INDEX = 'applied';
