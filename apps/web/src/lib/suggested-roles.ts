import type { LEVELS } from '@/components/setup/get-started.tsx';
import type { ResumeSuggestions } from './api/resume-suggestions.ts';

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
const TRAINING =
  /\b(?:intern|internship|trainee|apprentice|apprenticeship)\b(?! (?:program(?:me)? )?(?:coordinator|manager|lead|director|officer|supervisor|recruiter|specialist))/i;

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

/** How the work was done, not what it was: "Contract - Software Engineer". */
const TERMS =
  /^(?:contract|contractor|freelance|remote|hybrid|part[ -]time|full[ -]time|temporary|temp|permanent|interim)$/i;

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
    .filter((part) => part !== '' && !TERMS.test(part));
  const [first = '', second] = parts;
  if (!fieldless(first)) return first;
  return second && !fieldless(second) ? `${first}, ${second}` : '';
}

/**
 * The résumé's first three job titles, each once: a résumé lists its jobs newest first, and its
 * dates can't always be read. Internships only when there is nothing else.
 */
export function suggestedTitles(read: ResumeSuggestions | undefined): string[] {
  const titles: string[] = [];
  for (const job of read?.experience ?? []) {
    const title = searchable(job.title);
    if (!title || title.length > TITLE_MAX) continue;
    if (!titles.some((each) => each.toLowerCase() === title.toLowerCase())) titles.push(title);
  }
  const jobs = titles.filter((title) => !TRAINING.test(title));
  return (jobs.length > 0 ? jobs : titles).slice(0, MAX_TITLES);
}

/**
 * A title that ends in IT's building work, with or without a grade: "Data Engineer", "Software
 * Engineer II". Only these are read for a level: the level leaves jobs out, and the same words
 * elsewhere mean other things ("Vice Principal", "Art Director", "Graduate Admissions").
 */
const FIELD =
  'software|web|front[ -]?end|back[ -]?end|full[ -]?stack|mobile|ios|android|cloud|devops|platform|' +
  'infrastructure|security|network|systems?|data|database|machine learning|ml|ai|qa|test|automation|' +
  'site reliability|java|python|javascript|typescript|react|node\\.js|\\.net|salesforce';
const RANK = 'principal|senior staff|staff|lead|senior|sr\\.?|mid|mid-level|junior|jr\\.?|graduate';
const CRAFT = new RegExp(
  `(?:^|\\s)(?:${FIELD}|${RANK})(?: development)? (?:engineer|developer|programmer|scientist|architect)(?: (i|ii|iii|iv|v|[1-9]))?$`,
  'i',
);
/** The words before the craft that place it, and those that say a level the set-up can't. */
const RANKS: readonly [RegExp, Level][] = [
  [/^(?:(?:senior|sr\.?) )?principal /i, 'principal'],
  [/^(?:(?:senior|sr\.?) )?staff /i, 'lead'],
  [/^(?:(?:senior|sr\.?|tech|technical) )?lead /i, 'lead'],
  [/^(?:senior|sr\.?) /i, 'senior'],
  [/^mid(?:[ -]level)? /i, 'mid'],
  [/^(?:junior|jr\.?|graduate|entry[ -]level) /i, 'junior'],
];
const UNPLACED = /\b(?:associate|assistant|deputy|vice|chief|head|distinguished|fellow|sales)\b/i;
/** IT's managers and directors, in the forms that say so. */
const LEADERS: readonly [RegExp, Level][] = [
  [/^(?:tech|technical) lead$/i, 'lead'],
  [
    /^(?:senior )?(?:(?:software|data|platform) )?engineering manager$|^(?:senior )?manager, software engineering$|^software development manager$/i,
    'manager',
  ],
  [/^(?:director|head)(?: of|,) (?:software |data |platform )?engineering$/i, 'director'],
];

/** `none`: an IT title that says no level. Undefined: not a title to read one from. */
function levelSaid(title: string): Level | 'none' | undefined {
  const role = searchable(title);
  const leads = LEADERS.find(([form]) => form.test(role))?.[1];
  if (leads) return leads;
  const craft = CRAFT.exec(role);
  if (!craft || TRAINING.test(role) || UNPLACED.test(role)) return undefined;
  const rank = RANKS.find(([words]) => words.test(role))?.[1];
  if (rank) return rank;
  // A level said further in ("Java Lead Developer", "Senior/Lead Engineer") is not read as none.
  if (new RegExp(`\\b(?:${RANK})(?![\\w])`, 'i').test(role)) return undefined;
  const grade = craft[1]?.toLowerCase();
  if (!grade) return 'none';
  // Companies differ on III and up.
  if (grade === 'i' || grade === '1') return 'junior';
  return grade === 'ii' || grade === '2' ? 'mid' : undefined;
}

/**
 * The level to start from, for IT titles only: what the latest one says, else the years since the
 * first job when every job is IT's (a chef's years make no senior engineer). Undefined (the
 * screen's "Any level") for anything else: a wrong level costs more than none.
 */
export function suggestedLevel(read: ResumeSuggestions | undefined): Level | undefined {
  const [latest, ...earlier] = read?.experience ?? [];
  if (!latest) return undefined;
  const said = levelSaid(latest.title);
  if (said !== 'none') return said;
  const years = read?.profile?.yearsExperience;
  if (years === undefined || earlier.some((job) => !levelSaid(job.title))) return undefined;
  if (years < 2) return 'junior';
  return years < 5 ? 'mid' : 'senior';
}

/** Level words as the job filter reads them in any title (`LEVEL_OF` in its job-filter.ts). */
const LEVEL_WORDS: readonly [RegExp, readonly Level[]][] = [
  [/\bintern\b/i, ['intern']],
  [/\b(?:junior|jr|graduate|entry)\b/i, ['junior']],
  [/\bassociate\b/i, ['junior', 'mid']],
  [/\b(?:senior|sr)\b/i, ['senior']],
  [/\b(?:staff|lead)\b/i, ['lead']],
  [/\bprincipal\b/i, ['principal']],
  [/\bmanager\b/i, ['manager']],
  [/\b(?:director|head)\b/i, ['director']],
];

/**
 * The levels saved for a guessed level and the titles chosen with it. Every level word a title of
 * any kind says adds its level: with only "Lead" saved, someone who picks "Senior product manager"
 * would see no senior job. Adding one only ever lets more jobs in.
 */
export function levelsWith(guess: Level, titles: readonly string[]): Level[] {
  const said = titles.flatMap((title) =>
    LEVEL_WORDS.flatMap(([word, levels]) => (word.test(title) ? levels : [])),
  );
  return [...new Set([guess, ...said])];
}
