import type { Applying } from '@/components/jobs/apply-actions.tsx';
import { CoverLetterSection } from '@/components/jobs/cover-letter-section.tsx';
import { JobPreview } from '@/components/jobs/job-preview.tsx';
import { NextStep } from '@/components/jobs/next-step.tsx';
import { NotForMe } from '@/components/jobs/put-aside.tsx';
import { useTailorRun } from '@/components/jobs/tailor-run.ts';
import { ResumeMatch, RunsLeft, TailorSection } from '@/components/jobs/tailor-section.tsx';
import type { JobSummary } from '@/lib/api/jobs.ts';

/**
 * #854: a job open in Matches: where it stands and its one next step at the top, the rest under
 * it. The company's résumé is followed once here, for the next step and the résumé's section.
 */
export function MatchPane({
  onClose,
  onWorking,
  onWritingLetter,
  onAside,
  ...applying
}: Applying & {
  onClose: () => void;
  /** A tailoring run for the company is at work: Matches follows it (`RunWatcher`). */
  onWorking: (companyKey: string) => void;
  /** #188: a letter for the job is at work: Matches follows it (`LetterWatcher`). */
  onWritingLetter: (jobId: string) => void;
  /** #1037: put aside here (Not for me); absent where that is off. */
  onAside?: ((job: JobSummary) => void) | undefined;
}) {
  const { job } = applying;
  const run = useTailorRun(job, onWorking);
  return (
    <JobPreview
      summary={job}
      onClose={onClose}
      apply={
        <>
          <NextStep run={run} onClose={onClose} {...applying} />
          {onAside && <NotForMe job={job} onAside={onAside} onGone={() => applying.onGone()} />}
        </>
      }
      match={<ResumeMatch job={job} />}
      footer={<RunsLeft job={job} />}
      actions={
        <>
          <TailorSection job={job} run={run} />
          <CoverLetterSection job={job} onWorking={onWritingLetter} />
        </>
      }
    />
  );
}
