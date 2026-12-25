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

/** #1167: every name of a skill, those that are a kind of job too: "Salesforce" is also an employer. */
const SKILL_NAMES = new Set(
  Object.entries<readonly SkillWord[]>(IT_SKILLS).flatMap(([name, words]) =>
    [name, ...words.map((word) => (typeof word === 'string' ? word : word.cased))].map((one) =>
      one.toLowerCase(),
    ),
  ),
);
export const isSkillName = (words: string): boolean => SKILL_NAMES.has(words.toLowerCase());

/** #918: a job that asks for any security clearance has this one too. One named is that one
 * alone: a "secret clearance" does not find the jobs that name a higher one, which may need it. */
export const ANY_CLEARANCE = 'Any clearance';
/** Not "customs clearance specialist". */
const SOME_CLEARANCE =
  /\bsecurity clearances?\b|(?<!\bcustoms )\bclearance (?=jobs?\b|required\b|needed\b)|(?<=\bwith (?:a |an )?)clearances?$|^cleared\b/i;
/** #973: words that are plain English or a kind of job too, a skill as the whole line: "go jobs". */
const WHOLE_LINE: readonly (readonly [RegExp, string])[] = [
  [/^go$/i, 'golang'],
  [/^node$/i, 'nodejs'],
  [/^spark$/i, 'apache spark'],
  // #1058
  [/^rails$/i, 'ruby on rails'],
];
/** Not "payment rails engineer". */
const RAILS =
  /(?<!\bruby on )(?<!\b(?:bank|banking|payments?|card|money|crypto|guard|hand) )\brails(?= (?:developer|engineer|programmer)s?\b)/i;
/** The catalog lists no C by itself: "C/C++", "C or C++". */
const C_OR_CPP = /(?<![\p{L}\p{N}+#.-])(?<!objective )c ?(?:\/|,|&|and|or) ?c\+\+/giu;
const LLM = /^(?:llms?|large language models?)$/i;
/** "Data engineer spark", "Spark developer". Not "delivery driver spark", nor "Apache Spark", one as it is. */
const SPARK =
  /(?<!\bapache )\bspark(?= (?:developer|engineer|programmer)s?\b)|(?<=\b(?:developer|engineer|programmer|architect|data (?:analyst|scientist)|big data)s? (?:(?:with|in|using|and) )?)spark(?=(?: (?:jobs?|roles?|positions?|openings?|vacancies|experience|skills))*\s*$)/i;
/** "Go developer", "go backend engineer", "software engineer go" (#1165). Not "go to market engineer". */
const GO =
  /(?<!\b(?:ready to|on the|grab and) )\bgo(?= (?:(?:senior|lead|staff|back[ -]?end|full[ -]?stack|software|platform|cloud|web|api) ){0,2}(?:developer|engineer|programmer)s?\b)|(?<=\b(?:developer|engineer|programmer)s? (?:(?:with|in|using) )?)go(?=(?: (?:jobs?|roles?|positions?|openings?|vacancies|experience|skills))*\s*$)/i;
const NODE = /\bnode\b(?![ .]?js)/i;

/**
 * #909: the skills a search names, as the catalog's jobs list them, and its other words: "senior
 * python developer" is Python and "senior developer". Undefined when it names none.
 */
export function askedSkills(typed: string): { skills: string[]; rest: string } | undefined {
  const query = typed.replace(C_OR_CPP, 'c++');
  // One of two is not both: "PHP or Python developer".
  if (/\bor\b/i.test(query)) return undefined;
  // After "at" comes an employer, whatever else its name is: "engineer at Databricks".
  const [work = '', ...employer] = query.split(/ at /i);
  const skills = new Set<string>();
  const line = work
    .trim()
    .split(/\s+/)
    .filter((word) => !JOBS.has(word.toLowerCase()))
    .join(' ');
  if (LLM.test(line))
    return { skills: ['Large language models'], rest: ['', ...employer].join(' at ').trim() };
  // "Go" is a skill only before who writes it: descriptions, and people, use the word too.
  let rest = (WHOLE_LINE.find(([word]) => word.test(line))?.[1] ?? work)
    .replace(SPARK, 'apache spark')
    .replace(RAILS, 'ruby on rails')
    .replace(/\bgo[ -]lang\b/i, 'golang')
    .replace(GO, 'golang')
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
  // "Python go", last: not "ready to go".
  if (WAYS.some(({ pattern }) => pattern.test(rest)))
    rest = rest.replace(/(?<!\b(?:to|the|and) )\bgo$/i, 'golang');
  // "Spark python": beside another skill it is one.
  if (WAYS.some(({ name, pattern }) => name !== 'Spark' && pattern.test(rest)))
    rest = rest.replace(/(?<!\bapache )\bspark\b(?! sql\b)/i, 'apache spark');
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
