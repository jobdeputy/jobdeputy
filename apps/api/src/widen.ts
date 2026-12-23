import { HURRY_END } from './typed-wish.js';

/** What a person says of themselves or the employer, which no job lists. */
const UNLISTED = [
  // "5+ years of experience", "0-2 yrs exp", "3 yoe".
  /(?:,? ?\b(?:with|and|requir(?:es|ing))(?: an?)?)?(?:,? ?\b(?:(?<!\b(?:user|customer|client|guest|patient|employee|member|digital|developer|product|candidate) )experience|minimum(?: of)?|min|at least|over|more than)){0,2} ?\b\d{1,2}(?:\.\d)?\+?(?: ?(?:-|–|to) ?\d{1,2}(?:\.\d)?\+?)? ?(?:years?|yrs?|yoe)\b['’]?(?: of)?(?: (?:(?:work|professional|relevant|industry) )?(?:experience|exp)\b)?(?: (?:required|needed|minimum|min)\b)?/gi,
  /,? ?\b(?:with )?(?:no|without an?|without) (?:college |cs |university )?degree\b(?: (?:required|needed)\b)?/gi,
  /(?:,? ?\b(?:at|in|for)(?: an?)?)? ?\b(?:early[ -]stage )?start-?ups?\b/gi,
];
const NO_EXPERIENCE =
  /,? ?\b(?:with )?(?:no|without|zero)(?: (?:prior|previous|work))? experience\b(?: (?:required|needed)\b)?/i;
/** #929: other names for a job's level, its kind of contract and the work. */
const STARTERS =
  '(?:(?:new|recent|fresh|college|university) ){0,2}(?:freshers?|graduates?|grads?|trainees?)\\b(?! (?:programs?|programmes?|schools?|teaching|research\\w*|students?|assistants?|admissions?)\\b)';
const CONTRACTS =
  '(?:freelance(?:rs?)?|c2c|corp[- ]to[- ]corp|1099|contract[- ]to[- ]hire|temp[- ]to[- ](?:hire|perm(?:anent)?)|temp(?:orary)?)\\b';
/** Every one said: "C2C or 1099", "fresher graduate". */
const all = (words: string) =>
  new RegExp(`,? ?\\b${words}(?: ?(?:or |/|, ?|and )?${words}){0,3}`, 'gi');
const STARTER = all(STARTERS);
const ON_CONTRACT = new RegExp(`\\b${CONTRACTS}`, 'i');
/** "W2" says nothing of the job itself. */
const HIRED_AS = all(`(?:${CONTRACTS}|w-?2\\b(?: only\\b)?)`);
const PROGRAMMER = /\b(?:computer |software )?(?:programmer analyst|programmer|coder)(s?)\b/gi;
/** "No C2C or 1099", "no freshers": left out, and not asked for. */
const RULED_OUT = new RegExp(
  `,? ?\\b(?:no|not|without) (?:${CONTRACTS}|w-?2\\b|${STARTERS})(?: ?(?:or |/|, ?|and )(?:no )?(?:${CONTRACTS}|w-?2\\b|${STARTERS})){0,3}`,
  'gi',
);
/** Whose programmers and coders write no software: "medical coder", "CNC programmer". */
const OTHER_TRADE =
  /\b(?:medical|clinical|billing|records|hcc|icd(?:-?10)?|cpc|inpatient|outpatient|hospital|health|cnc|plc|machine(?! learning)|machinist|robot)\b/i;
/** Frameworks the catalog does not list, by the language they are written in. */
const WRITTEN_IN: readonly (readonly [string, RegExp])[] = [
  ['Python', /\b(?:django|flask|fastapi)\b/gi],
  ['Java', /\b(?:spring[ -]?boot|spring(?= (?:developer|engineer)s?\b)|hibernate)\b/gi],
  ['PHP', /\b(?:laravel|symfony|wordpress|drupal|magento)\b/gi],
];

/**
 * #925: a search that found nothing, without the words no job lists: "software engineer 5 years
 * experience" is "software engineer", "django developer" a Python one. Undefined when it has none,
 * or nothing else.
 */
export function widened(query: string): string | undefined {
  // The search reads no brackets either: "engineer (no C2C)".
  const typed = query
    .replace(/[()[\]]/g, ' ')
    .split(/\s+/)
    .join(' ')
    .trim();
  let line = typed;
  /** Takes the words out, and says whether there were any. */
  const take = (words: RegExp): boolean => {
    const left = line.replace(words, ' ');
    const isThere = left !== line;
    line = left;
    return isThere;
  };
  // Read at the end of the line alone, where the level goes below.
  take(HURRY_END);
  take(RULED_OUT);
  const isNew = [take(NO_EXPERIENCE), take(STARTER)].includes(true);
  const isContract = ON_CONTRACT.test(line);
  take(HIRED_AS);
  if (!OTHER_TRADE.test(line)) line = line.replace(PROGRAMMER, 'developer$1');
  for (const words of UNLISTED) line = line.replace(words, ' ');
  for (const [language, framework] of WRITTEN_IN) {
    line = line
      .replace(framework, language)
      // Said twice then: "Java Spring Boot developer", "Django or Flask developer".
      .replace(
        new RegExp(`\\b(${language})(?:(?: ?[,/&] ?| (?:or|and) | )${language}\\b){1,5}`, 'gi'),
        '$1',
      );
  }
  line = line
    .split(/\s/)
    .filter((word) => word !== '' && word !== ',')
    .join(' ')
    .replace(/^,|,$/g, '')
    .trim();
  // "Django developer or Flask developer" is one job. "OR" may be Oregon.
  const jobs = line.split(' or ');
  line = jobs
    .filter((job, at) => jobs.findIndex((one) => one.toLowerCase() === job.toLowerCase()) === at)
    .join(' or ');
  // "Fresher" alone, and "startups in Seattle", name no work.
  if (line === '' && (isNew || isContract)) line = 'jobs';
  if (/^(?:in|near|around) /i.test(line)) line = `jobs ${line}`;
  if (line === typed || !/\p{L}/u.test(line)) return undefined;
  // At the end: "looking for a …" is read only at the start.
  return [line, isNew && 'entry level', isContract && 'contract'].filter(Boolean).join(' ');
}
