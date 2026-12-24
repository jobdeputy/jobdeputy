import { type ReactNode, useId } from 'react';
import { FitSummary, SkillsNamed } from '@/components/jobs/fit-lines.tsx';
import { Folded } from '@/components/jobs/folded.tsx';
import { RaiseScore, SkillsSaid, useSkillGaps } from '@/components/jobs/skill-questions.tsx';
import { copy, fill } from '@/copy/index.ts';
import { fitOf, type Job, type JobSummary } from '@/lib/api/jobs.ts';

const text = copy.jobsPage.preview;
const tailorText = copy.matchesPage.tailor;

/**
 * #847, #854: the pane's one headline, how well the job fits, with its number; Why? beside it
 * holds what the number means (or why it was lowered, #170), the AI's reasons, and the skills to
 * check that can raise it. How much of the job the résumé covers (`match`) is a detail under it.
 * #1023: once the job itself is read (`full`), a line above Why? says what the posting names next to
 * what the person saved, and Why? holds the skills by name. The skills are said only until a résumé
 * is scored for the job, and not while that is being read; the level always.
 */
export function FitBox({
  job,
  full,
  match,
}: {
  job: JobSummary;
  full?: Job | undefined;
  match?: ReactNode;
}) {
  const why = useId();
  const gaps = useSkillGaps(job, full);
  const { relevance } = job;
  return (
    <section
      aria-labelledby="job-fit-title"
      className="grid content-start gap-2 rounded-[14px] border border-line bg-paper p-3"
    >
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h3
          id="job-fit-title"
          className="m-0 font-display text-[1.75rem] leading-tight font-medium tracking-[-0.03em]"
        >
          {fill(text.fitTitle, { fit: text.fitWords[fitOf(job)] })}
        </h3>
        {relevance && (
          <p className="m-0 text-sm font-[650] text-ink-soft">
            {fill(text.fitNumber, { score: String(relevance.score) })}
          </p>
        )}
      </div>
      <FitSummary skills={gaps.named} level={full?.fitLines?.level} />
      <Folded
        plain
        title={<span className="font-[650] text-green-ink">{text.why}</span>}
        note={
          gaps.open.length > 0
            ? gaps.open.length === 1
              ? tailorText.gapsOne
              : fill(tailorText.gaps, { count: String(gaps.open.length) })
            : undefined
        }
      >
        {relevance && (
          <p className="m-0 text-sm text-muted-foreground">
            {relevance.cap
              ? fill(text.capped, {
                  from: String(relevance.cap.from),
                  score: String(relevance.score),
                  match: String(relevance.cap.match),
                })
              : text.score}
          </p>
        )}
        <section aria-labelledby={why} className="grid gap-3">
          <h4 id={why} className="m-0 text-sm font-[700]">
            {text.whyTitle}
          </h4>
          {relevance?.reasons.length ? (
            <ul className="m-0 grid list-none gap-2 p-0">
              {relevance.reasons.map((reason, index) => (
                <li
                  // The AI's reasons never change order; two can read the same.
                  // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list, possibly with repeats.
                  key={index}
                  className="relative ps-5 text-sm [overflow-wrap:anywhere] before:absolute before:start-1 before:top-[0.55em] before:size-1.5 before:rounded-full before:bg-green before:content-['']"
                >
                  {reason}
                </li>
              ))}
            </ul>
          ) : (
            <p className="m-0 text-sm text-muted-foreground">
              {relevance ? text.whyNoReasons : text.whyNone}
            </p>
          )}
        </section>
        <SkillsNamed skills={gaps.named} />
        <RaiseScore gaps={gaps} />
      </Folded>
      <SkillsSaid gaps={gaps} />
      {match}
    </section>
  );
}
