/**
 * #377: the IT facts read from a job's description (decision 0034, section 4: a field's facts
 * go in the job's `facets` map). Word lists, written by hand, and the one function that reads
 * them. The visit calls it through `readFacets` (#381) for a job classified IT, so it writes
 * `facets` once the classifier is wired (#380).
 *
 * Precision first:
 * - a word that is also plain English ("Go", "Swift", "Spark", "Node") is only read in a form
 *   that names the technology ("Golang", "SwiftUI", "Apache Spark", "Node.js");
 * - a name that is also a word, a person or a place ("React", "Rust", "Jenkins", "Cypress")
 *   only as the product writes it, and not after a first name or before a state;
 * - sponsorship only when said outright, in a description that speaks of visas, the right to
 *   work or sponsorship ("we sponsor hackathons" is no visa);
 * - a clearance only with a word that makes it one ("Top Secret clearance", not "our top
 *   secret recipe").
 *
 * Read only the descriptions of jobs the pack classified IT: the lists are IT's.
 */

/**
 * How a description writes a skill: in any case, or (`cased`) only as the product writes it.
 * A `name` is also a surname or a place: not after a capitalised word ("Sarah Jenkins") nor
 * before a state ("Cypress, TX"). `unless`: an employer's name with the word in it; a description
 * that has it says nothing by the word alone.
 */
export type SkillWord = string | { cased: string; name?: true; unless?: string };

/** The skills, each as we name it and the ways a description writes it. */
export const IT_SKILLS: Readonly<Record<string, readonly SkillWord[]>> = {
  // Languages.
  Java: ['java'],
  Python: ['python'],
  JavaScript: ['javascript', 'ecmascript'],
  TypeScript: ['typescript'],
  Go: ['golang'],
  Rust: [{ cased: 'Rust' }],
  Kotlin: ['kotlin'],
  SwiftUI: ['swiftui'],
  'C++': ['c++', 'cpp'],
  'C#': ['c#', 'csharp'],
  '.NET': ['.net', 'dotnet', 'asp.net', '.net core'],
  PHP: ['php'],
  Ruby: [{ cased: 'Ruby', name: true }, 'ruby on rails'],
  Scala: ['scala'],
  SQL: ['sql', 't-sql', 'pl/sql'],
  // The web and mobile.
  React: [{ cased: 'React' }, 'react.js', 'reactjs'],
  'React Native': ['react native'],
  Angular: [{ cased: 'Angular' }, 'angularjs'],
  Vue: ['vue', 'vue.js', 'vuejs'],
  'Node.js': ['node.js', 'nodejs'],
  'Next.js': ['next.js', 'nextjs'],
  GraphQL: ['graphql'],
  iOS: ['ios'],
  Android: ['android'],
  // #1059: Flutter Entertainment owns FanDuel, whose every description says so.
  Flutter: [
    { cased: 'Flutter', unless: 'Flutter Entertainment' },
    'flutter sdk',
    'flutter and dart',
    'flutter/dart',
    'dart/flutter',
  ],
  // Data stores and data work.
  PostgreSQL: ['postgresql', 'postgres'],
  MySQL: ['mysql'],
  MongoDB: ['mongodb'],
  Redis: ['redis'],
  Kafka: [{ cased: 'Kafka', name: true }, 'apache kafka'],
  Spark: ['apache spark', 'pyspark', 'spark sql'],
  Hadoop: ['hadoop'],
  Snowflake: [{ cased: 'Snowflake' }],
  Databricks: ['databricks'],
  Airflow: [{ cased: 'Airflow' }, 'apache airflow'],
  dbt: [{ cased: 'dbt' }],
  Tableau: ['tableau'],
  'Power BI': ['power bi', 'powerbi'],
  Looker: [{ cased: 'Looker' }],
  // Machine learning.
  'Machine learning': ['machine learning'],
  'Large language models': ['llm', 'llms', 'large language model', 'large language models'],
  PyTorch: ['pytorch'],
  TensorFlow: ['tensorflow'],
  'scikit-learn': ['scikit-learn', 'sklearn'],
  Pandas: ['pandas'],
  // Cloud and operations.
  AWS: ['aws', 'amazon web services'],
  Azure: ['azure', 'microsoft azure'],
  GCP: ['gcp', 'google cloud', 'google cloud platform'],
  Kubernetes: ['kubernetes', 'k8s'],
  Docker: [{ cased: 'Docker' }],
  Terraform: [{ cased: 'Terraform' }],
  Ansible: ['ansible'],
  Jenkins: [{ cased: 'Jenkins', name: true }, 'jenkinsfile', 'jenkins pipeline'],
  'CI/CD': ['ci/cd', 'continuous integration'],
  Linux: ['linux'],
  Git: ['git'],
  // Security and testing.
  SIEM: ['siem'],
  Splunk: ['splunk'],
  Selenium: [{ cased: 'Selenium' }],
  Cypress: [{ cased: 'Cypress', name: true }, 'cypress.io'],
  Playwright: [{ cased: 'Playwright' }],
  // Platforms.
  Salesforce: ['salesforce'],
  SAP: [{ cased: 'SAP' }],
  ServiceNow: ['servicenow'],
};

/** The security clearances a job asks for, each as we name it and as it is written. */
export const IT_CLEARANCES: Readonly<Record<string, readonly string[]>> = {
  // United States.
  'TS/SCI': ['ts/sci', 'ts-sci', 'ts sci', 'top secret/sci', 'top secret sci'],
  // "Top Secret" and "Public Trust" only with a word that makes them a clearance.
  'Top Secret': [
    'top secret clearance',
    'top secret security clearance',
    'top secret cleared',
    'top secret eligible',
    'top secret eligibility',
    'top secret position',
    'ts clearance',
  ],
  Secret: ['secret clearance', 'secret security clearance', 'secret cleared', 'dod secret'],
  'Public Trust': [
    'public trust clearance',
    'public trust position',
    'public trust eligible',
    'public trust eligibility',
    'public trust background',
  ],
  Polygraph: ['polygraph'],
  // United Kingdom.
  DV: ['dv clearance', 'dv cleared', 'developed vetting'],
  SC: ['sc clearance', 'sc cleared', 'security check clearance'],
  CTC: ['ctc clearance', 'ctc cleared', 'counter terrorist check'],
  BPSS: ['bpss'],
  NPPV: ['nppv'],
};

/** A clearance that a higher one already names: "Top Secret/SCI" is not also "Secret". */
const NAMED_BY: Readonly<Record<string, readonly string[]>> = {
  'Top Secret': ['TS/SCI'],
  Secret: ['TS/SCI', 'Top Secret'],
};

/**
 * Visa sponsorship, said outright. "Not offered" is read first: "we cannot sponsor" beside a
 * line on transfers is a no. A refusal is a phrase, not any "no" or "not" before "sponsor"
 * ("whether or not", "not only do we sponsor", "no problem", "no cap" are none).
 */
const SPONSOR_NOT = [
  /\b(?:unable to|cannot|can ?not|can ?t|won ?t|will not|do not|does not|don ?t|doesn ?t|(?:is|are) not able to|not in a position to)\s+(?:\w+\s+){0,3}?sponsor/,
  /\bno\s+(?:visa\s+|h-?1b\s+|work\s+)?sponsorship\b/,
  /\bwithout\s+(?:\w+\s+){0,4}?sponsorship\b/,
  /\bnot\s+(?:\w+\s+){0,2}?(?:eligible|available|offered|provided)\s+(?:\w+\s+){0,2}?(?:for\s+)?(?:visa\s+)?sponsorship\b/,
  /\bsponsorship\s+is\s+not\s+something\b/,
  /\bsponsorship\b(?:\s+\w+){0,3}\s*:?\s*(?:is\s+|are\s+)?(?:not\s+(?:available|offered|provided|possible)|unavailable)\b/,
  /\bsponsorship\s*:\s*(?:no|none|n\/a)\b/,
  // #417: the role needs someone already allowed to work there, which sponsorship isn't.
  /\bmust\s+(?:already\s+)?(?:be\s+)?(?:legally\s+|currently\s+)?authori[sz]ed\s+to\s+work\b/,
  /\bmust\s+(?:already\s+)?(?:have|hold|possess)\s+(?:\w+\s+){0,3}?(?:right\s+to\s+work|work\s+authori[sz]ation|work\s+permit)\b/,
  /\bmust\s+be\s+(?:an?\s+)?(?:(?:us|u\.s\.|united\s+states|uk|british|indian|eu|canadian|australian)\s+)?(?:citizen|permanent\s+resident|green\s+card\s+holder)/,
  /\b(?:citizens?|permanent\s+residents?|green\s+card\s+holders?)\s+(?:\w+\s+){0,3}?only\b/,
  /\brequir\w*\s+(?:\w+\s+){0,2}?citizenship\b/,
  /\b(?:requir\w*|needs?|needing|in need of)\s+(?:\w+\s+){0,3}?sponsorship\b[^.]{0,80}\b(?:not eligible|ineligible|will not be considered|cannot be considered)\b/,
];
const SPONSOR_OFFERED = [
  /\b(?:will|can|able to|happy to|glad to)\s+sponsor\b/,
  /\bwe\s+(?:\w+\s+)?sponsor\s+(?:visas?|h-?1b|work)/,
  /\b(?:offers?|provides?|offering|providing)\s+(?:visa\s+|h-?1b\s+)?sponsorship\b/,
  /\bsponsorship\s+(?:is\s+)?(?:available|offered|provided)\b/,
  /\bsponsorship\s*:\s*(?:yes|available|offered)\b/,
];

/**
 * Sponsorship is read only in a description that speaks of visas, the right to work or
 * "sponsorship" itself: "we sponsor hackathons" is no visa.
 */
const VISAS =
  /\b(?:sponsorship|visas?|h-?1b|work permits?|work authori[sz]ation|immigration|skilled worker|right to work|authori[sz]ed to work|green card|citizens?(?:hip)?|permanent residents?)\b/;

export type Sponsorship = 'offered' | 'not_offered';

export interface ItFacts {
  /** As `IT_SKILLS` names them, in its order. */
  skills: string[];
  sponsorship?: Sponsorship;
  /** As `IT_CLEARANCES` names them. */
  clearances?: string[];
}

/** How much of a description is read: a longer one is a page, not a job. */
export const MAX_DESCRIPTION = 100_000;

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\/#-]/g, '\\$&');

/**
 * A phrase as a whole word: not inside a longer one ("Java" in "JavaScript", "Go" in "good",
 * ".NET" in "ASP.NET"), and not before a dot that goes on as a word ("React" in "React.js"
 * is that spelling's).
 */
const wholeWord = (phrase: string) =>
  new RegExp(`(?<![a-z0-9+#.])${escaped(phrase)}(?![a-z0-9+#]|\\.[a-z0-9])`);

/** As the product writes it, read in the description as written. */
const casedWord = ({ cased, name }: { cased: string; name?: true }) =>
  new RegExp(
    `${name ? '(?<![A-Z][a-z]+ )' : ''}(?<![A-Za-z0-9+#.])${escaped(cased)}(?![A-Za-z0-9+#]|\\.[A-Za-z0-9])${
      name ? '(?!,\\s*(?:[A-Z]{2}\\b|Texas|California))' : ''
    }`,
  );

interface Pattern {
  pattern: RegExp;
  /** Read in the description as written, not in lower case. */
  cased: boolean;
  unless?: string | undefined;
}

const compile = (lists: Readonly<Record<string, readonly SkillWord[]>>) =>
  Object.entries(lists).map(([name, words]) => ({
    name,
    patterns: words.map(
      (word): Pattern =>
        typeof word === 'string'
          ? { pattern: wholeWord(word), cased: false }
          : { pattern: casedWord(word), cased: true, unless: word.unless },
    ),
  }));

const SKILLS = compile(IT_SKILLS);
const CLEARANCES = compile(IT_CLEARANCES);

/** Sponsorship as `text` (lowercased, quotes as spaces) says it outright, or nothing. */
function sponsorshipIn(text: string): Sponsorship | undefined {
  if (!VISAS.test(text)) return undefined;
  if (SPONSOR_NOT.some((pattern) => pattern.test(text))) return 'not_offered';
  return SPONSOR_OFFERED.some((pattern) => pattern.test(text)) ? 'offered' : undefined;
}

/**
 * #399: only what a description says of visa sponsorship, as `readItFacts` reads it, without
 * the skill and clearance patterns (a crawl reads every job's text for this alone).
 */
export function readSponsorship(description: string): Sponsorship | undefined {
  const written = description.slice(0, MAX_DESCRIPTION).normalize('NFKC').replace(/\s+/g, ' ');
  return sponsorshipIn(written.toLowerCase().replace(/[‘’`']/g, ' '));
}

/** The IT facts a description states. Plain text: the description step strips the markup. */
export function readItFacts(description: string): ItFacts {
  const written = description.slice(0, MAX_DESCRIPTION).normalize('NFKC').replace(/\s+/g, ' ');
  const text = written.toLowerCase().replace(/[‘’`']/g, ' ');
  const found = (list: typeof SKILLS) =>
    list
      .filter(({ patterns }) =>
        patterns.some(
          ({ pattern, cased, unless }) =>
            pattern.test(cased ? written : text) && !(unless && written.includes(unless)),
        ),
      )
      .map((one) => one.name);
  const skills = found(SKILLS);
  const named = found(CLEARANCES);
  const clearances = named.filter(
    (name) => !(NAMED_BY[name] ?? []).some((higher) => named.includes(higher)),
  );
  const sponsorship = sponsorshipIn(text);
  return {
    skills,
    ...(sponsorship !== undefined ? { sponsorship } : {}),
    ...(clearances.length > 0 ? { clearances } : {}),
  };
}
