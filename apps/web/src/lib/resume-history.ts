import type { StructuredResume } from '@jobdeputy/shared/resume';
import type { SuggestedJob, SuggestedSchool } from './api/resume-suggestions.ts';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A résumé date as yyyy-mm, as the set-up shows it (the API's `monthOf`, kept in step). */
export function monthOf(text: string | undefined): string | undefined {
  if (!text || /\b(present|current|now|today|ongoing)\b/i.test(text)) return undefined;
  const iso = /\b((?:19|20)\d{2})-(\d{1,2})\b/.exec(text);
  if (iso) return `${iso[1]}-${(iso[2] as string).padStart(2, '0')}`;
  const slash = /\b(\d{1,2})\/((?:19|20)\d{2})\b/.exec(text);
  if (slash) return `${slash[2]}-${(slash[1] as string).padStart(2, '0')}`;
  const year = /\b((?:19|20)\d{2})\b/.exec(text)?.[1];
  if (!year) return undefined;
  const named = MONTHS.findIndex((month) => text.toLowerCase().includes(month.toLowerCase()));
  return `${year}-${String(named < 0 ? 1 : named + 1).padStart(2, '0')}`;
}

/** yyyy-mm as a résumé writes it: "Mar 2021". */
function written(month: string): string {
  const name = MONTHS[Number(month.slice(5, 7)) - 1];
  return name ? `${name} ${month.slice(0, 4)}` : month;
}

/** The résumé's own words for a date when it still means the month chosen, else that month. */
function dateText(chosen: string | undefined, before: string | undefined): string | undefined {
  if (!chosen) return undefined;
  return monthOf(before) === chosen ? before : written(chosen);
}

/** An entry ID the résumé doesn't use yet (`e1`, `d1`, …, as its schema allows). */
export function freshIds(prefix: string, taken: Iterable<string>) {
  const used = new Set(taken);
  let n = 0;
  return () => {
    do n += 1;
    while (used.has(`${prefix}${n}`) && n < 99);
    used.add(`${prefix}${n}`);
    return `${prefix}${n}`;
  };
}

const lines = (text: string | undefined) =>
  (text ?? '')
    .split('\n')
    .map((line) => line.trim().slice(0, 400))
    .filter(Boolean)
    .slice(0, 10);

/**
 * #479 (option A): the set-up's experience and education, as checked on its last screen, put
 * back into the résumé's structured copy, the profile's record of them. Each row keeps its
 * entry's ID and what the screen doesn't show (a job's location, a degree's dates), and the
 * résumé's own date words while the month is unchanged. Everything else in the copy stays.
 */
export function withHistory(
  resume: StructuredResume,
  jobs: SuggestedJob[],
  schools: SuggestedSchool[],
): StructuredResume {
  const jobId = freshIds(
    'e',
    resume.experience.map((entry) => entry.id),
  );
  const schoolId = freshIds(
    'd',
    resume.education.map((entry) => entry.id),
  );
  const experience = jobs.slice(0, 12).map((job, at) => {
    const before = resume.experience[at];
    const start = dateText(job.start, before?.start);
    const end = dateText(job.end, before?.end);
    return {
      id: before?.id ?? jobId(),
      employer: job.company.trim().slice(0, 120),
      title: job.title.trim().slice(0, 120),
      ...(before?.location ? { location: before.location } : {}),
      ...(start ? { start } : {}),
      // No end month: still there, as the résumé said it (or "Present").
      ...(end ? { end } : job.start ? { end: 'Present' } : {}),
      bullets: lines(job.description),
    };
  });
  const education = schools.slice(0, 6).map((school, at) => {
    const before = resume.education[at];
    const asRead = [before?.degree, before?.field].filter(Boolean).join(', ');
    const sameDegree = (school.degree ?? '') === asRead;
    return {
      id: before?.id ?? schoolId(),
      school: school.school.trim().slice(0, 160),
      ...(sameDegree && before?.degree ? { degree: before.degree } : {}),
      ...(sameDegree && before?.field ? { field: before.field } : {}),
      ...(!sameDegree && school.degree ? { degree: school.degree.trim().slice(0, 160) } : {}),
      ...(before?.start ? { start: before.start } : {}),
      ...(school.end
        ? {
            end: monthOf(before?.end)?.startsWith(school.end)
              ? (before?.end as string)
              : school.end,
          }
        : {}),
      details: before?.details ?? [],
    };
  });
  return { ...resume, experience, education };
}
