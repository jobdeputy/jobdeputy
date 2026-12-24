import { dayIn, followUpDate } from '@jobdeputy/shared/applications';
import { whereText } from '@/components/jobs/job-text.ts';
import { isAppliedStage } from '@/components/jobs/stage-steps.tsx';
import { copy, fill } from '@/copy/index.ts';
import { companyName, type JobSummary } from '@/lib/api/jobs.ts';
import { toCsv } from '@/lib/csv.ts';

const text = copy.applicationsPage.list.download;

/** Each column: its heading, and an application's value (days as yyyy-mm-dd, in `timeZone`). */
const COLUMNS: [string, (job: JobSummary, timeZone?: string) => string | undefined][] = [
  [text.columns.company, companyName],
  [text.columns.title, (job) => job.title],
  [text.columns.place, whereText],
  [text.columns.link, (job) => job.jobUrl ?? job.applyUrl],
  [
    text.columns.stage,
    (job) => (isAppliedStage(job.status) ? copy.applicationsPage.stage.names[job.status] : ''),
  ],
  [text.columns.applied, (job, zone) => (job.appliedAt ? dayIn(job.appliedAt, zone) : '')],
  [text.columns.changed, (job, zone) => (job.stageAt ? dayIn(job.stageAt, zone) : '')],
  [
    text.columns.followUp,
    (job, zone) => (job.status ? followUpDate({ ...job, status: job.status }, zone) : ''),
  ],
  [text.columns.contactName, (job) => job.followUp?.contact?.name],
  [text.columns.contactEmail, (job) => job.followUp?.contact?.email],
  [text.columns.contactLink, (job) => job.followUp?.contact?.link],
];

/** #1021: last, where applications have notes. */
const NOTE: (typeof COLUMNS)[number] = [text.columns.note, (job) => job.note?.text];

/**
 * #1038: applications as a CSV file, one a row, in the order given. `timeZone` is an IANA name;
 * undefined: the device's own, as the page shows its days.
 */
export function applicationsCsv(
  jobs: readonly JobSummary[],
  { timeZone, notes = false }: { timeZone?: string; notes?: boolean } = {},
): string {
  const columns = notes ? [...COLUMNS, NOTE] : COLUMNS;
  return toCsv([
    columns.map(([heading]) => heading),
    ...jobs.map((job) => columns.map(([, value]) => value(job, timeZone) ?? '')),
  ]);
}

/** The file's name, with the day it was made. */
export function applicationsFileName(now: number, timeZone?: string): string {
  return fill(text.fileName, { date: dayIn(now, timeZone) ?? '' });
}
