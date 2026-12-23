import { IT_CLEARANCES, IT_SKILLS, type SkillWord } from '@jobdeputy/catalog/classify';

/**
 * #909: skills that are a kind of job themselves: a "machine learning engineer" is not every engineer
 * whose text names machine learning, and "ios developer" is found by its title.
 */
const KINDS_OF_JOB = new Set([
  'Machine learning',
  'Large language models',
  'iOS',
  'Android',
  'Salesforce',
  'SAP',
  'ServiceNow',
]);
const KNOWING = new Set(['experience', 'skills', 'knowledge']);
const JOINING = new Set(['and', 'with', 'in', 'using']);
const JOBS = new Set(
  'job jobs role roles position positions opening openings vacancy vacancies career careers work'.split(
    ' ',
  ),
);
/** How each other skill is written, the longest first: "react native" is no "react". */
const WAYS = Object.entries<readonly SkillWord[]>({
  ...IT_SKILLS,
  ...IT_CLEARANCES,
  // A person typing "top secret" means the clearance; a description may not.
  'Top Secret': [...(IT_CLEARANCES['Top Secret'] ?? []), 'top secret'],
})
  .filter(([name]) => !KINDS_OF_JOB.has(name))
  .flatMap(([name, words]) =>
    words.map((word) => ({
      name,
      way: (typeof word === 'string' ? word : word.cased).toLowerCase(),
    })),
  )
  .sort((a, b) => b.way.length - a.way.length)
  .map(({ name, way }) => ({
    name,
    pattern: new RegExp(
      `(?<![\\p{L}\\p{N}+#.])${way.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(?![\\p{L}\\p{N}+#])`,
      'iu',
    ),
  }));

/** #918: a job that asks for any security clearance has this one too. One named is that one
 * alone: a "secret clearance" does not find the jobs that name a higher one, which may need it. */
export const ANY_CLEARANCE = 'Any clearance';
/** Not "customs clearance specialist". */
const SOME_CLEARANCE =
  /\bsecurity clearances?\b|(?<!\bcustoms )\bclearance (?=jobs?\b|required\b|needed\b)|(?<=\bwith (?:a |an )?)clearances?$|^cleared\b/i;
const NODE = /\bnode\b(?![ .]?js)/i;

/**
 * #909: the skills a search names, as the catalog's jobs list them, and its other words: "senior
 * python developer" is Python and "senior developer". Undefined when it names none.
 */
export function askedSkills(query: string): { skills: string[]; rest: string } | undefined {
  // One of two is not both: "PHP or Python developer".
  if (/\bor\b/i.test(query)) return undefined;
  // After "at" comes an employer, whatever else its name is: "engineer at Databricks".
  const [work = '', ...employer] = query.split(/ at /i);
  const skills = new Set<string>();
  // "Go" is a skill only before who writes it: descriptions, and people, use the word too.
  let rest = work
    .replace(/\bgo(?= (?:developer|engineer|programmer)s?\b)/i, 'golang')
    .replace(/\basp\.net core\b/gi, 'asp.net')
    .replace(/\b(node|react|vue|next|angular)[ .]js\b/gi, '$1js')
    .replace(/\b(?:active|current) (?=(?:dod|ts|top secret|secret|security)\b)/i, '')
    // "DoD secret" alone is one; before "secret clearance" it adds nothing.
    .replace(/\bdod (?=(?:ts|top secret|security)\b|secret (?:security )?clear)/i, '');
  // #918: "react and node developer"; a node alone may be a network's.
  if (
    /\bnode (?:developer|engineer|programmer)s?\b/i.test(rest) ||
    (NODE.test(rest) && WAYS.some(({ pattern }) => pattern.test(rest)))
  )
    rest = rest.replace(NODE, 'nodejs');
  for (const { name, pattern } of WAYS) {
    if (!pattern.test(rest)) continue;
    skills.add(name);
    // Each time it is said: "Python developer with Python experience".
    rest = rest.split(pattern).join(' ');
  }
  // "TS/SCI cleared engineer", "TS/SCI clearance": which one is said.
  if ([...skills].some((name) => name in IT_CLEARANCES))
    rest = rest.replace(/\b(?:security )?(?:cleared|clearances?)\b/gi, ' ');
  else if (SOME_CLEARANCE.test(rest)) {
    skills.add(ANY_CLEARANCE);
    rest = rest.replace(SOME_CLEARANCE, ' ');
  }
  if (skills.size === 0) return undefined;
  // "Clearance not required", "no TS/SCI": most jobs that need none don't say so.
  const asksClearance = [...skills].some((name) => name === ANY_CLEARANCE || name in IT_CLEARANCES);
  if (asksClearance && /\b(?:no|not|non|without)\b/i.test(work)) return undefined;
  // "Developer with Python experience" is a developer; "jobs in Python" asks for nothing else.
  const words = rest.split(/[\s,/&+]+/).filter((word) => !/^(?:required|needed)?$/i.test(word));
  const isOneOf = (set: ReadonlySet<string>, word = '') => set.has(word.toLowerCase());
  while (isOneOf(JOINING, words.at(-1)) || isOneOf(KNOWING, words.at(-1))) words.pop();
  // "Experience with Python", but an "experience designer" is one.
  if (isOneOf(KNOWING, words[0]) && isOneOf(JOINING, words[1])) words.shift();
  while (isOneOf(JOINING, words[0])) words.shift();
  const role = words.every((word) => isOneOf(JOBS, word)) ? '' : words.join(' ');
  return { skills: [...skills], rest: [role, ...employer].join(' at ').trim() };
}
