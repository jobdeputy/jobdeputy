/**
 * #377: the IT facts read from a job's description (decision 0034, section 4: a field's facts
 * go in the job's `facets` map). Word lists, written by hand, and the one function that reads
 * them. Nothing calls it yet: descriptions are fetched by #381, and the visit writes `facets`
 * once the classifier is wired (#380).
 *
 * Precision first: a word that is also plain English ("Go", "Swift", "Spark", "Node") is
 * only read in a form that names the technology ("Golang", "SwiftUI", "Apache Spark",
 * "Node.js"), and a statement about sponsorship is read only when it says so outright, in a description
 * that speaks of visas or the right to work ("we sponsor hackathons" is no visa).
 */

/** The skills, each as we name it and the ways a description writes it. */
export const IT_SKILLS: Readonly<Record<string, readonly string[]>> = {
  // Languages.
  Java: ['java'],
  Python: ['python'],
  JavaScript: ['javascript', 'ecmascript'],
  TypeScript: ['typescript'],
  Go: ['golang'],
  Rust: ['rust'],
  Kotlin: ['kotlin'],
  SwiftUI: ['swiftui'],
  'C++': ['c++', 'cpp'],
  'C#': ['c#', 'csharp'],
  '.NET': ['.net', 'dotnet', 'asp.net', '.net core'],
  PHP: ['php'],
  Ruby: ['ruby', 'ruby on rails'],
  Scala: ['scala'],
  SQL: ['sql', 't-sql', 'pl/sql'],
  // The web and mobile.
  React: ['react', 'react.js', 'reactjs'],
  'React Native': ['react native'],
  Angular: ['angular', 'angularjs'],
  Vue: ['vue', 'vue.js', 'vuejs'],
  'Node.js': ['node.js', 'nodejs'],
  'Next.js': ['next.js', 'nextjs'],
  GraphQL: ['graphql'],
  iOS: ['ios'],
  Android: ['android'],
  Flutter: ['flutter'],
  // Data stores and data work.
  PostgreSQL: ['postgresql', 'postgres'],
  MySQL: ['mysql'],
  MongoDB: ['mongodb'],
  Redis: ['redis'],
  Kafka: ['kafka', 'apache kafka'],
  Spark: ['apache spark', 'pyspark', 'spark sql'],
  Hadoop: ['hadoop'],
  Snowflake: ['snowflake'],
  Databricks: ['databricks'],
  Airflow: ['airflow', 'apache airflow'],
  dbt: ['dbt'],
  Tableau: ['tableau'],
  'Power BI': ['power bi', 'powerbi'],
  Looker: ['looker'],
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
  Docker: ['docker'],
  Terraform: ['terraform'],
  Ansible: ['ansible'],
  Jenkins: ['jenkins'],
  'CI/CD': ['ci/cd', 'continuous integration'],
  Linux: ['linux'],
  Git: ['git'],
  // Security and testing.
  SIEM: ['siem'],
  Splunk: ['splunk'],
  Selenium: ['selenium'],
  Cypress: ['cypress'],
  Playwright: ['playwright'],
  // Platforms.
  Salesforce: ['salesforce'],
  SAP: ['sap'],
  ServiceNow: ['servicenow'],
};

/** The security clearances a job asks for, each as we name it and as it is written. */
export const IT_CLEARANCES: Readonly<Record<string, readonly string[]>> = {
  // United States.
  'TS/SCI': ['ts/sci', 'ts-sci', 'ts sci', 'top secret/sci', 'top secret sci'],
  'Top Secret': ['top secret'],
  Secret: ['secret clearance', 'secret security clearance', 'active secret', 'dod secret'],
  'Public Trust': ['public trust'],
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
 * line on transfers is a no. A word for no stands within a few words before "sponsor", with
 * no full stop or comma between.
 */
const SPONSOR_NOT = [
  /\b(?:no|not|unable to|cannot|can ?not|can ?t|won ?t|will not|do not|does not|don ?t|doesn ?t|without)\b[^.,;:!?\n]{0,30}\bsponsor/,
  /\bsponsorship\b[^.,;:!?\n]{0,20}\b(?:not|unavailable)\b/,
  /\bsponsorship\s*:\s*(?:no|none|not available)\b/,
];
const SPONSOR_OFFERED = [
  /\b(?:will|can|able to|happy to|glad to)\s+sponsor\b/,
  /\b(?:offers?|provides?|offering|providing)\s+(?:visa\s+|h-?1b\s+)?sponsorship\b/,
  /\bsponsorship\s+(?:is\s+)?(?:available|offered|provided)\b/,
  /\bsponsorship\s*:\s*(?:yes|available)\b/,
];

/** Sponsorship is read only in a description that speaks of visas or the right to work. */
const VISAS =
  /\b(?:visas?|h-?1b|work permits?|work authori[sz]ation|immigration|skilled worker|right to work|authori[sz]ed to work|green card)\b/;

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

const compile = (lists: Readonly<Record<string, readonly string[]>>) =>
  Object.entries(lists).map(([name, phrases]) => ({ name, patterns: phrases.map(wholeWord) }));

const SKILLS = compile(IT_SKILLS);
const CLEARANCES = compile(IT_CLEARANCES);

/** The IT facts a description states. Plain text: the description step strips the markup. */
export function readItFacts(description: string): ItFacts {
  const text = description
    .slice(0, MAX_DESCRIPTION)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‘’`]/g, "'")
    .replace(/'/g, ' ')
    .replace(/\s+/g, ' ');
  const found = (list: typeof SKILLS) =>
    list
      .filter(({ patterns }) => patterns.some((pattern) => pattern.test(text)))
      .map((one) => one.name);
  const skills = found(SKILLS);
  const named = found(CLEARANCES);
  const clearances = named.filter(
    (name) => !(NAMED_BY[name] ?? []).some((higher) => named.includes(higher)),
  );
  const visas = VISAS.test(text);
  const sponsorship: Sponsorship | undefined = !visas
    ? undefined
    : SPONSOR_NOT.some((pattern) => pattern.test(text))
      ? 'not_offered'
      : SPONSOR_OFFERED.some((pattern) => pattern.test(text))
        ? 'offered'
        : undefined;
  return {
    skills,
    ...(sponsorship !== undefined ? { sponsorship } : {}),
    ...(clearances.length > 0 ? { clearances } : {}),
  };
}
