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
/** A training post itself, not the work of running one ("Internship Coordinator"). */
const TRAINING = /\b(?:intern|internship|trainee|apprentice|apprenticeship)\b/i;
const RUNS_TRAINING =
  /\b(?:coordinator|manager|lead|director|officer|supervisor|recruiter|specialist|program(?:me)?)\b/i;
const isTraining = (title: string) => TRAINING.test(title) && !RUNS_TRAINING.test(title);

/** Words that name no field: on their own ("Director") they are no job to search for. */
const FIELDLESS = new Set(
  (
    'senior sr junior jr staff principal lead head chief associate assistant deputy vice president ' +
    'vp svp evp director manager supervisor intern trainee'
  ).split(' '),
);
/** "Engineer" alone is too wide a search; "Staff Engineer" is a job of its own. */
const TOO_WIDE = /^(?:engineer|developer|consultant|analyst|specialist)$/i;
const fieldless = (title: string) =>
  TOO_WIDE.test(title) ||
  title
    .toLowerCase()
    .split(/[\s.]+/)
    .every((word) => word === '' || FIELDLESS.has(word));

/** Newest first when every job has its start; otherwise in the résumé's own order. */
function newestFirst(jobs: readonly SuggestedJob[]): SuggestedJob[] {
  if (jobs.some((job) => !job.start)) return [...jobs];
  return [...jobs].sort((a, b) => (b.start ?? '').localeCompare(a.start ?? ''));
}

/**
 * A title as people search for it: without the "(Contract)", the employer ("at Acme") or the team
 * ("Software Engineer, Payments"). The matching needs every word of a title it searches for, so a
 * team's name left in would match almost nothing. "Director, Engineering" stays whole, and a bare
 * "Director" is none.
 */
function searchable(title: string): string {
  const [role = ''] = title.replace(/\([^()]*\)/g, ' ').split(/\sat\s|@/i);
  const parts = role
    .split(/\s[-–—]\s|[|•·,]/)
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const [first = '', second] = parts;
  if (!fieldless(first)) return first;
  return second && !fieldless(second) ? `${first}, ${second}` : '';
}

/** The résumé's most recent job titles, each once. Internships only when there is nothing else. */
export function suggestedTitles(read: ResumeSuggestions | undefined): string[] {
  const titles: string[] = [];
  for (const job of newestFirst(read?.experience ?? [])) {
    const title = searchable(job.title);
    if (!title || title.length > TITLE_MAX) continue;
    if (!titles.some((each) => each.toLowerCase() === title.toLowerCase())) titles.push(title);
  }
  const jobs = titles.filter((title) => !isTraining(title));
  return (jobs.length > 0 ? jobs : titles).slice(0, MAX_TITLES);
}

/**
 * What a title says of its level, the first that matches; the words follow the job filter's
 * (`LEVEL_OF`, packages/catalog/src/job-filter.ts). `unclear`: it says one the set-up can't place
 * (an executive's, an assistant's, "Associate", most managers'), so nothing is guessed.
 */
const TITLE_LEVELS: readonly [RegExp, Level | 'unclear'][] = [
  [/\b(?:assistant|deputy|associate|to the)\b/i, 'unclear'],
  [/\b(?:president|[se]?vp|chief|c[etfoi]o|founder|owner|partner)\b/i, 'unclear'],
  [/\b(?:director|head of)\b/i, 'director'],
  [
    /\b(?:engineering|software development|people) manager\b|\bmanager of\b|\bmanager\s*[-–—,]\s*(?:[\w.+#-]+ )*(?:engineering|development)\b/i,
    'manager',
  ],
  [/\bprincipal\b/i, 'principal'],
  // "Staff engineer", not "Staff nurse" or "Support staff".
  [/\bstaff (?:[\w.+#-]+ ){0,3}(?:engineer|developer|scientist|designer|architect)\b/i, 'lead'],
  [/\blead\b(?![ -]gen)/i, 'lead'],
  [/\b(?:senior|sr)\b/i, 'senior'],
  [/\b(?:mid|intermediate)\b/i, 'mid'],
  [/\b(?:junior|jr|graduate|entry[ -]level)\b/i, 'junior'],
  [/\b(?:manager|supervisor|head)\b/i, 'unclear'],
  // Grades: companies differ on III and up.
  [/ (?:ii|2)$/i, 'mid'],
  [/ (?:i|1)$/i, 'junior'],
  [/ (?:i{3}|iv|v|[3-9])$/i, 'unclear'],
];

function levelSaid(title: string): Level | 'unclear' | undefined {
  if (isTraining(title)) return 'unclear';
  const words = title
    .replace(/\([^()]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return TITLE_LEVELS.find(([pattern]) => pattern.test(words))?.[1];
}

/** The words that say what a title's work is: developers and programmers are engineers. */
function workWords(title: string): Set<string> {
  const words = searchable(title)
    .toLowerCase()
    .split(/[\s,/]+/);
  return new Set(
    words
      .map((word) => (/^(?:developer|programmer)$/.test(word) ? 'engineer' : word))
      .filter((word) => word !== '' && !FIELDLESS.has(word)),
  );
}

/**
 * The level to start from: what the most recent title says, else the years since the first job
 * when every job is the same kind of work (a chef's years make no senior engineer). Undefined (the
 * screen's "Any level") whenever that is unclear: the level leaves jobs out, so a wrong one costs
 * more than none.
 */
export function suggestedLevel(read: ResumeSuggestions | undefined): Level | undefined {
  const [latest, ...earlier] = newestFirst(read?.experience ?? []);
  if (!latest) return undefined;
  const said = levelSaid(latest.title);
  if (said) return said === 'unclear' ? undefined : said;
  const work = workWords(latest.title);
  const same = earlier.every((job) => [...workWords(job.title)].some((word) => work.has(word)));
  const years = read?.profile?.yearsExperience;
  if (!same || years === undefined) return undefined;
  if (years < 2) return 'junior';
  return years < 5 ? 'mid' : 'senior';
}

/**
 * The levels saved for a guessed level and the titles chosen with it. A title that says its own
 * level adds it: with only "Lead" saved, someone who picks "Senior engineer" would see no senior
 * job. One whose level can't be placed leaves the guess out.
 */
export function levelsWith(guess: Level, titles: readonly string[]): Level[] {
  const said = titles.map(levelSaid);
  if (said.includes('unclear')) return [];
  return [...new Set([guess, ...said.filter((level) => level !== undefined)])] as Level[];
}
