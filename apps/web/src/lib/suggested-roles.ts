import type { LEVELS } from '@/components/setup/get-started.tsx';
import type { ResumeSuggestions, SuggestedJob } from './api/resume-suggestions.ts';

/**
 * #547: the job titles and the level the set-up's roles screen starts from, read from what the
 * résumé already gave (`GET /me/profile/suggestions`): no request and no AI call of its own.
 */

type Level = (typeof LEVELS)[number];

/** As many as the screen's own examples, so it keeps its size. */
const MAX_TITLES = 3;
/** Longer than this is a sentence, not a title to search for. */
const TITLE_MAX = 60;
const TRAINING = /\b(?:intern|interns|internship|trainee|apprentice|apprenticeship)\b/i;

/** Newest first when every job has its start; otherwise in the résumé's own order. */
function newestFirst(jobs: readonly SuggestedJob[]): SuggestedJob[] {
  if (jobs.some((job) => !job.start)) return [...jobs];
  return [...jobs].sort((a, b) => (b.start ?? '').localeCompare(a.start ?? ''));
}

/** A title as people search for it: without the "(Contract)", or the team after a dash or bar. */
function searchable(title: string): string {
  const [role = ''] = title.replace(/\([^()]*\)/g, ' ').split(/\s[-–—|]\s|\s*\|\s*/);
  return role.replace(/\s+/g, ' ').trim();
}

/** The résumé's most recent job titles, each once. Internships only when there is nothing else. */
export function suggestedTitles(read: ResumeSuggestions | undefined): string[] {
  const titles: string[] = [];
  for (const job of newestFirst(read?.experience ?? [])) {
    const title = searchable(job.title);
    if (!title || title.length > TITLE_MAX) continue;
    if (!titles.some((each) => each.toLowerCase() === title.toLowerCase())) titles.push(title);
  }
  const jobs = titles.filter((title) => !TRAINING.test(title));
  return (jobs.length > 0 ? jobs : titles).slice(0, MAX_TITLES);
}

/**
 * What a title says of its level, the first that matches; the words follow the job filter's
 * (`LEVEL_OF`, packages/catalog/src/job-filter.ts). Only a title that clearly manages people is a
 * manager's: a "Product manager" manages a product, so their years decide.
 */
const TITLE_LEVELS: readonly [RegExp, Level][] = [
  [/\b(?:director|head of)\b/i, 'director'],
  [
    /\b(?:engineering|development|people|team) manager\b|\bmanager of\b|\bsenior manager\b/i,
    'manager',
  ],
  [/\bprincipal\b/i, 'principal'],
  // "Staff engineer", not "Staff nurse" or "Support staff".
  [/\bstaff (?:[\w.+#-]+ ){0,3}(?:engineer|developer|scientist|designer|architect)\b/i, 'lead'],
  [/\blead\b(?! gen)/i, 'lead'],
  [/\b(?:senior|sr)\b/i, 'senior'],
  [/\b(?:junior|jr|graduate|entry[ -]level)\b/i, 'junior'],
];

/**
 * The level to start from: what the most recent title says, else the years since the first job.
 * Undefined (the screen's "Any level") when the résumé has no job to go by. The level leaves jobs
 * out, so it is only ever shown to be confirmed, never saved unseen.
 */
export function suggestedLevel(read: ResumeSuggestions | undefined): Level | undefined {
  const jobs = newestFirst(read?.experience ?? []);
  const latest = jobs[0];
  if (!latest) return undefined;
  if (TRAINING.test(latest.title)) {
    // Still in it, they may want another; once it has ended, a first job.
    return latest.end ? 'junior' : 'intern';
  }
  const title = latest.title.replace(/\s+/g, ' ');
  const said = TITLE_LEVELS.find(([words]) => words.test(title))?.[1];
  if (said) return said;
  const years = read?.profile?.yearsExperience;
  if (years === undefined) return undefined;
  if (years < 2) return 'junior';
  return years < 5 ? 'mid' : 'senior';
}
