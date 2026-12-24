import { useId } from 'react';
import { FactLine, factOf, wayFact } from '@/components/jobs/fact-line.tsx';
import { payText } from '@/components/jobs/job-text.ts';
import { CHIP_CLASS, Chips } from '@/components/jobs/skill-questions.tsx';
import { copy } from '@/copy/index.ts';
import type { Job } from '@/lib/api/jobs.ts';

const names = copy.profilePage.search;

/**
 * #1020: the facts we hold of a job, on one quiet line under its title: its pay as posted (with
 * its country's note, which always shows with pay), job type, level, and on-site, hybrid or
 * remote, unless its place, on the line above, says so already (#1092). A fact we don't hold is
 * left out; none at all: nothing.
 */
export function JobFacts({
  job,
}: {
  job: Pick<Job, 'salary' | 'employmentType' | 'level' | 'locations' | 'workplace'>;
}) {
  const pay = payText(job);
  const facts = [
    ...factOf('pay', pay && <span className="font-[650] text-ink">{pay.pay}</span>),
    ...factOf('type', names.typeNames[job.employmentType ?? '']),
    ...factOf('level', names.levelNames[job.level ?? '']),
    ...wayFact(job),
  ];
  if (facts.length === 0) return null;
  return (
    <div className="grid gap-1">
      <p className="m-0 text-sm text-ink-soft [overflow-wrap:anywhere]">
        <FactLine facts={facts} />
      </p>
      {pay && <p className="m-0 text-xs text-muted-foreground">{pay.note}</p>}
    </div>
  );
}

/** #1020: the skills the catalog read in the posting, as chips; none: nothing. */
export function JobSkills({ skills }: { skills: string[] | undefined }) {
  const id = useId();
  if (!skills?.length) return null;
  return (
    <section aria-labelledby={id} className="grid gap-3">
      <h4 id={id} className="m-0 text-sm font-[700]">
        {copy.jobsPage.preview.skillsTitle}
      </h4>
      <Chips items={skills}>
        {(skill) => (
          <li key={skill} className={CHIP_CLASS}>
            {skill}
          </li>
        )}
      </Chips>
    </section>
  );
}
