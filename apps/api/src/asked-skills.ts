import { IT_SKILLS } from '@jobdeputy/catalog/classify';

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
/** How each other skill is written, the longest first: "react native" is no "react". */
const WAYS = Object.entries(IT_SKILLS)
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
  let rest = work.replace(/\bgo(?= (?:developer|engineer|programmer)s?\b)/i, 'golang');
  for (const { name, pattern } of WAYS) {
    if (!pattern.test(rest)) continue;
    skills.add(name);
    rest = rest.replace(pattern, ' ');
  }
  if (skills.size === 0) return undefined;
  const others = rest
    .replace(/[\s,/&+]+/g, ' ')
    .replace(/^ ?and | and ?$/gi, '')
    .trim();
  // "Python jobs" asks for nothing else.
  const role = /^(?:(?:jobs?|roles?|positions?|openings?|work) ?)+$/i.test(others) ? '' : others;
  return { skills: [...skills], rest: [role, ...employer].join(' at ').trim() };
}
