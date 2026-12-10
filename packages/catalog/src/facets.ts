/**
 * #381 (0034, "Facts of one field"; docs/flows/catalog.md, "Descriptions"): the facts a field
 * pack reads from a job's description, written to the job's `facets`. Word lists only: no AI
 * and no network, a few milliseconds a job.
 *
 * IT, the one field at launch, reads `skills`: the technologies the text names, by their
 * common names, each once, in the order of this list (so the same text always gives the same
 * facts). A field with no facts yet gives none. A later field adds its own entry here (for
 * healthcare: licence and shift), with no schema change.
 */

/** A skill's name as stored, and the ways a description writes it. */
type Skill = readonly [name: string, ...patterns: RegExp[]];

/** After a name that is also an everyday word: it stands in a list of skills. */
const IN_A_LIST = '(?= ?[,/)]| and | or )';

/**
 * Words on both sides: a letter, digit or one of `+#.` next to the match makes it part of
 * another word ("Java" in "JavaScript", "C" in "C++", ".NET" in "ASP.NET" is its own entry).
 */
const word = (body: string, flags = 'i') =>
  new RegExp(
    `(?<![\\p{L}\\p{N}+#.])(?:${body})(?![\\p{L}\\p{N}+#]|\\.[\\p{L}\\p{N}])`,
    `u${flags}`,
  );

/**
 * IT's skills. Names that are also everyday words ("Go", "Rust", "Swift", "Spring", "R") are
 * matched only in a form a description uses for the technology.
 */
const IT_SKILLS: readonly Skill[] = [
  ['Python', word('python')],
  ['Java', word('java')],
  ['JavaScript', word('javascript|ecmascript')],
  ['TypeScript', word('typescript')],
  [
    'Go',
    word(
      'golang|go(?= ?(?:language|lang|programming|developer|engineer|services|microservices)\\b)',
    ),
    word(`Go${IN_A_LIST}`, ''),
  ],
  [
    'Rust',
    word('rust(?= ?(?:language|lang|programming|developer|engineer)\\b)'),
    word(`Rust${IN_A_LIST}`, ''),
  ],
  ['C', word('C(?= ?(?:/|and|or|,) ?C\\+\\+)|C language|ANSI C|embedded C', '')],
  ['C++', word('c\\+\\+')],
  ['C#', word('c#|c sharp')],
  ['.NET', word('\\.net|dotnet|asp\\.net')],
  ['Kotlin', word('kotlin')],
  [
    'Swift',
    word('swiftui|swift(?= ?(?:language|developer|engineer|programming)\\b)'),
    word(`Swift${IN_A_LIST}`, ''),
  ],
  ['Objective-C', word('objective-c')],
  ['Scala', word('scala')],
  ['Ruby', word('ruby')],
  ['Ruby on Rails', word('rails|ruby on rails')],
  ['PHP', word('php')],
  ['Perl', word('perl')],
  [
    'R',
    word('R(?= ?(?:language|programming|studio|shiny)\\b)|RStudio', ''),
    word(`R${IN_A_LIST}`, ''),
  ],
  ['SQL', word('sql|t-sql|pl/sql')],
  ['Bash', word('bash|shell scripting')],
  ['PowerShell', word('powershell')],
  ['React', word('react(?:\\.js|js)?|react native')],
  ['Angular', word('angular(?:js)?')],
  ['Vue', word('vue(?:\\.js|js)?')],
  ['Node.js', word('node(?:\\.js|js)')],
  ['Next.js', word('next\\.js|nextjs')],
  ['Django', word('django')],
  ['Flask', word('flask')],
  ['FastAPI', word('fastapi')],
  ['Spring', word('spring ?boot|spring framework|spring mvc')],
  ['GraphQL', word('graphql')],
  ['REST', word('rest(?:ful)?(?= ?apis?\\b)|REST', '')],
  ['gRPC', word('grpc')],
  ['Kafka', word('kafka')],
  ['RabbitMQ', word('rabbitmq')],
  [
    'Spark',
    word('apache spark|pyspark|spark(?= ?(?:streaming|sql|jobs?)\\b)'),
    word(`Spark${IN_A_LIST}`, ''),
  ],
  ['Hadoop', word('hadoop')],
  ['Airflow', word('airflow')],
  ['dbt', word('dbt')],
  ['Snowflake', word('snowflake')],
  ['Databricks', word('databricks')],
  ['PostgreSQL', word('postgres(?:ql)?')],
  ['MySQL', word('mysql')],
  ['Oracle Database', word('oracle (?:db|database)|pl/sql')],
  ['SQL Server', word('sql server|mssql')],
  ['MongoDB', word('mongo(?:db)?')],
  ['DynamoDB', word('dynamodb')],
  ['Cassandra', word('cassandra')],
  ['Redis', word('redis')],
  ['Elasticsearch', word('elasticsearch|opensearch')],
  ['AWS', word('aws|amazon web services')],
  ['Azure', word('azure')],
  ['Google Cloud', word('gcp|google cloud(?: platform)?')],
  ['Docker', word('docker')],
  ['Kubernetes', word('kubernetes|k8s|eks|aks|gke')],
  ['Terraform', word('terraform')],
  ['Ansible', word('ansible')],
  ['Jenkins', word('jenkins')],
  ['GitHub Actions', word('github actions')],
  ['GitLab CI', word('gitlab(?: ci)?')],
  ['CI/CD', word('ci/cd|ci ?cd|continuous (?:integration|delivery|deployment)')],
  ['Linux', word('linux|unix')],
  ['Git', word('git')],
  ['Machine learning', word('machine learning|ml engineering')],
  ['Deep learning', word('deep learning')],
  ['PyTorch', word('pytorch')],
  ['TensorFlow', word('tensorflow')],
  ['scikit-learn', word('scikit-learn|sklearn')],
  ['Pandas', word('pandas')],
  ['NLP', word('nlp|natural language processing')],
  ['LLMs', word('llms?|large language models?')],
  ['Tableau', word('tableau')],
  ['Power BI', word('power ?bi')],
  [
    'Excel',
    word('(?:microsoft |ms )excel|excel(?= ?(?:skills|spreadsheets?|macros|vba)\\b)'),
    word(`Excel${IN_A_LIST}`, ''),
  ],
  ['Salesforce', word('salesforce')],
  ['SAP', word('SAP', '')],
  ['ServiceNow', word('servicenow')],
  ['Selenium', word('selenium')],
  ['Cypress', word('cypress')],
  ['Playwright', word('playwright')],
  ['Jira', word('jira')],
  ['Figma', word('figma')],
  ['Android', word('android')],
  ['iOS', word('ios', '')],
  ['Microservices', word('microservices?')],
  ['Networking', word('tcp/ip|networking|cisco|ccna')],
  ['Security', word('siem|soc 2|iso 27001|penetration testing|owasp|cybersecurity')],
  ['Active Directory', word('active directory|entra id')],
];

/** At most this many skills are kept: a text naming more is a list of everything. */
export const MAX_SKILLS = 40;

/** The facts each field reads. */
const FIELD_FACTS: Readonly<Record<string, (text: string) => Record<string, unknown> | undefined>> =
  {
    it: (text) => {
      const skills = IT_SKILLS.filter(([, ...patterns]) => patterns.some((p) => p.test(text)))
        .map(([name]) => name)
        .slice(0, MAX_SKILLS);
      return skills.length > 0 ? { skills } : undefined;
    },
  };

/** The field's facts from a job's (scrubbed) description; `undefined` when there are none. */
export function readFacets(field: string, text: string): Record<string, unknown> | undefined {
  return Object.hasOwn(FIELD_FACTS, field) ? FIELD_FACTS[field]?.(text) : undefined;
}
