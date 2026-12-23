/** What a person says of themselves or the employer, which no job lists. */
const UNLISTED = [
  // "5+ years of experience", "0-2 yrs exp", "3 yoe".
  /(?:,? ?\b(?:with|and|requir(?:es|ing))(?: an?)?)?(?:,? ?\b(?:(?<!\b(?:user|customer|client|guest|patient|employee|member|digital|developer|product|candidate) )experience|minimum(?: of)?|min|at least|over|more than)){0,2} ?\b\d{1,2}(?:\.\d)?\+?(?: ?(?:-|–|to) ?\d{1,2}(?:\.\d)?\+?)? ?(?:years?|yrs?|yoe)\b['’]?(?: of)?(?: (?:(?:work|professional|relevant|industry) )?(?:experience|exp)\b)?(?: (?:required|needed|minimum|min)\b)?/gi,
  /,? ?\b(?:with )?(?:no|without an?|without) (?:college |cs |university )?degree\b(?: (?:required|needed)\b)?/gi,
  /(?:,? ?\b(?:at|in|for)(?: an?)?)? ?\b(?:early[ -]stage )?start-?ups?\b/gi,
];
const NO_EXPERIENCE =
  /,? ?\b(?:with )?(?:no|without|zero)(?: (?:prior|previous|work))? experience\b(?: (?:required|needed)\b)?/i;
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
  let line = query;
  const isNew = NO_EXPERIENCE.test(line);
  if (isNew) line = line.replace(NO_EXPERIENCE, ' ');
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
  // "Startups in Seattle" names a place and no work.
  if (/^(?:in|near|around) /i.test(line)) line = `jobs ${line}`;
  if (line === query.trim() || !/\p{L}/u.test(line)) return undefined;
  // At the end: "looking for a …" is read only at the start.
  return isNew ? `${line} entry level` : line;
}
