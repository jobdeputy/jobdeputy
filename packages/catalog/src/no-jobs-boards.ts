/**
 * #1157: boards that offer no job, each read by hand: what every posting on them is. Search and
 * the daily picks leave their postings out. By the board's key, never by a title's words:
 * "Research Participant Coordinator" is a job.
 */
const NO_JOBS_BOARDS: ReadonlySet<string> = new Set([
  // Prolific: invitations to paid studies ("not a job as a software engineer"), 4,300 on 2026-12-25.
  'greenhouse:prolificacademicltd',
]);

/** Whether a stored posting is a job at all, by its board. */
export const isFromJobsBoard = ({ boardKey }: { boardKey: string }): boolean =>
  !NO_JOBS_BOARDS.has(boardKey);
