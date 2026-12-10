/**
 * #377: the IT field pack (docs/flows/catalog.md, "Classifying a job, in code"). Data only:
 * the classifier core (#376, `../classify.ts`) reads it as `pack.ts` describes.
 *
 * Written by hand from general knowledge of how IT jobs are titled; no list or job site was
 * copied. The occupation codes are O*NET-SOC 2019 (as O*NET 31.0 uses them) and ISCO-08, the
 * codes of the title table (`data/titles/README.md`).
 *
 * Precision over coverage: a title the pack is not sure of is left to the tables, and a
 * title the tables give to another field stays `unclassified`. What is left out on purpose
 * is in the tests (`test/classify-it-cases.ts`), so the labelled set (#379) can measure it.
 * Hardware and electrical engineering are not IT here.
 */
import type { FieldPack, TitleRule } from '../pack.js';

/** The IT pack's job families (decision 0034, section 4). Each is a snapshot's folder name. */
export const IT_FAMILIES = [
  'software',
  'data',
  'cloud',
  'security',
  'qa',
  'it-support',
  'product',
  'design',
  'tpm',
] as const;
export type ItFamily = (typeof IT_FAMILIES)[number];

/**
 * Words that make a title another field's, wherever the title has them: who hires, sells to,
 * teaches or audits engineers, and the engineering that is not software. A rule's own `none`
 * adds to these.
 */
const NOT_IT = [
  'recruiter',
  'recruiting',
  'recruitment',
  'sourcer',
  'talent',
  'sales',
  'account',
  'marketing',
  'attorney',
  'lawyer',
  'counsel',
  'paralegal',
  'legal',
  'teacher',
  'professor',
  'lecturer',
  'tutor',
  'auditor',
  'audit',
  'mechanical',
  'electrical',
  'civil',
  'structural',
  'chemical',
  'hardware',
  'manufacturing',
  'construction',
  'hvac',
  'instructor',
  'faculty',
  'trainer',
] as const;

type Rule = Omit<TitleRule, 'family' | 'none'> & { none?: readonly string[] };

/** One family's rules, each with the words that make a title another field's. */
const rules = (family: ItFamily, ...list: Rule[]): TitleRule[] =>
  list.map((rule) => ({ ...rule, family, none: [...NOT_IT, ...(rule.none ?? [])] }));

/** A technology before the role's name: "Java Developer", not "Java Barista". */
const builds = (...techs: string[]): Rule[] =>
  techs.flatMap((tech) => [
    { all: [tech, 'developer'] },
    { all: [tech, 'engineer'] },
    { all: [tech, 'programmer'] },
  ]);

/** Beside "Infrastructure Engineer", "Platform Engineer" or "Technical Lead": not computers. */
const NOT_COMPUTERS = [
  'water',
  'highway',
  'rail',
  'transport',
  'utility',
  'power',
  'gas',
  'oil',
  'energy',
];

/**
 * Step 2, in order: the first rule that matches decides. The narrower families come first,
 * so "Software Engineer in Test" is QA, "Machine Learning Software Engineer" data and "IT
 * Project Manager" TPM; the bare "IT" and "ICT" come last of all.
 */
const IT_RULES: readonly TitleRule[] = [
  ...rules(
    'tpm',
    { phrase: 'technical program manager' },
    { phrase: 'technical project manager' },
    { phrase: 'engineering program manager' },
    { phrase: 'software program manager' },
    { phrase: 'software project manager' },
    { phrase: 'it program manager' },
    { phrase: 'it project manager' },
    { phrase: 'ict project manager' },
    { phrase: 'information technology project manager' },
    { phrase: 'information technology program manager' },
    { phrase: 'technology project manager' },
    { phrase: 'web project manager' },
    { phrase: 'website project manager' },
    { phrase: 'scrum master' },
    { phrase: 'agile coach' },
  ),
  ...rules(
    'qa',
    { phrase: 'software engineer in test' },
    { phrase: 'software development engineer in test' },
    { phrase: 'test automation' },
    { phrase: 'automation tester' },
    { phrase: 'software tester' },
    { phrase: 'manual tester' },
    { phrase: 'software quality' },
    { phrase: 'qa engineer' },
    { phrase: 'qa analyst' },
    { phrase: 'qa tester' },
    { phrase: 'qa automation' },
    { all: ['selenium'] },
  ),
  ...rules(
    'security',
    { phrase: 'information security' },
    { phrase: 'it security' },
    { phrase: 'ict security' },
    { phrase: 'information technology security' },
    { all: ['cybersecurity'] },
    { phrase: 'application security' },
    { phrase: 'product security' },
    { phrase: 'cloud security' },
    { phrase: 'network security' },
    { phrase: 'security engineer', none: ['physical'] },
    { phrase: 'security architect', none: ['physical'] },
    { phrase: 'security operations center' },
    { phrase: 'soc analyst' },
    { phrase: 'penetration tester' },
    { all: ['pentester'] },
    { phrase: 'ethical hacker' },
    { phrase: 'threat intelligence' },
    { phrase: 'threat hunter' },
    { phrase: 'detection engineer', none: ['leak', 'fire', 'gas'] },
    // Not a police or social care "Vulnerability Officer".
    ...['management', 'analyst', 'engineer', 'researcher'].map((role) => ({
      phrase: `vulnerability ${role}`,
    })),
    { phrase: 'incident responder' },
    { phrase: 'digital forensic' },
    { phrase: 'identity and access' },
    { phrase: 'iam engineer' },
    { all: ['devsecops'] },
  ),
  ...rules(
    'data',
    { phrase: 'machine learning' },
    { phrase: 'deep learning' },
    { phrase: 'computer vision' },
    { all: ['nlp', 'engineer'] },
    { all: ['nlp', 'scientist'] },
    { phrase: 'natural language processing' },
    { phrase: 'artificial intelligence engineer' },
    { phrase: 'artificial intelligence developer' },
    { phrase: 'artificial intelligence scientist' },
    { phrase: 'artificial intelligence researcher' },
    { phrase: 'artificial intelligence architect' },
    { all: ['llm', 'engineer'] },
    { phrase: 'prompt engineer' },
    { all: ['mlops'] },
    { phrase: 'data engineer' },
    { phrase: 'data scientist' },
    { phrase: 'data science' },
    { phrase: 'data analyst', none: ['entry'] },
    { phrase: 'data analytics', none: ['entry'] },
    { phrase: 'data architect' },
    { phrase: 'data platform' },
    { phrase: 'big data' },
    { all: ['datawarehouse'] },
    { phrase: 'analytics engineer' },
    { phrase: 'business intelligence' },
    { phrase: 'etl developer' },
    { phrase: 'etl engineer' },
    ...builds('spark', 'hadoop', 'snowflake', 'databricks', 'tableau'),
  ),
  ...rules(
    'cloud',
    { all: ['devops'] },
    { phrase: 'site reliability' },
    { phrase: 'cloud engineer' },
    { phrase: 'cloud architect' },
    { phrase: 'cloud developer' },
    { phrase: 'cloud administrator' },
    { phrase: 'cloud infrastructure' },
    { phrase: 'cloud operations' },
    { phrase: 'cloud platform' },
    { phrase: 'platform engineer', none: NOT_COMPUTERS },
    { phrase: 'infrastructure engineer', none: NOT_COMPUTERS },
    { phrase: 'release engineer', none: ['design'] },
    { phrase: 'build engineer', none: ['tool'] },
    { phrase: 'solutions architect' },
    ...builds('kubernetes', 'aws', 'azure', 'gcp', 'terraform', 'linux'),
  ),
  ...rules(
    'design',
    { phrase: 'ux designer' },
    { phrase: 'ui designer' },
    { phrase: 'ux researcher' },
    { phrase: 'ux writer' },
    { phrase: 'ux research' },
    { phrase: 'ux design' },
    { phrase: 'user experience' },
    { phrase: 'user interface designer' },
    { phrase: 'user researcher' },
    { phrase: 'interaction designer' },
    { phrase: 'game designer' },
    { phrase: 'level designer' },
    {
      phrase: 'product designer',
      none: ['industrial', 'furniture', 'apparel', 'fashion', 'packaging', 'jewelry', 'toy'],
    },
  ),
  ...rules(
    'product',
    {
      phrase: 'product manager',
      // A bank's, a shop's or an insurer's products are not software.
      none: [
        ...['bank', 'banking', 'credit', 'card', 'mortgage', 'saving', 'loan', 'insurance'],
        ...['food', 'beverage', 'apparel', 'fashion', 'clothing', 'footwear', 'leather'],
        ...['merchandise', 'tourism'],
      ],
    },
    { phrase: 'product owner' },
    { phrase: 'product management' },
    { phrase: 'technical product' },
  ),
  ...rules(
    'it-support',
    { phrase: 'help desk' },
    { all: ['helpdesk'] },
    { phrase: 'service desk' },
    { phrase: 'desktop support' },
    { phrase: 'it support' },
    { phrase: 'technical support engineer' },
    { phrase: 'system administrator' },
    { phrase: 'network administrator' },
    { phrase: 'network engineer', none: ['telecommunication', 'rf', 'wireless', 'optical'] },
    { phrase: 'database administrator' },
    { phrase: 'salesforce administrator' },
    ...['linux', 'unix', 'windows', 'vmware', 'citrix', 'office 365', 'm365'].map((tech) => ({
      all: [tech, 'administrator'],
    })),
    ...['1st', '2nd', '3rd', 'first', 'second', 'third'].map((line) => ({
      phrase: `${line} line support`,
    })),
    { phrase: 'servicenow administrator' },
    { phrase: 'active directory' },
  ),
  ...rules(
    'software',
    { phrase: 'software engineer' },
    { phrase: 'software developer' },
    { phrase: 'software development' },
    { phrase: 'software architect' },
    { phrase: 'application developer' },
    { phrase: 'applications developer' },
    { phrase: 'web developer' },
    { phrase: 'app developer' },
    { phrase: 'low code developer' },
    { phrase: 'web engineer' },
    { phrase: 'mobile developer' },
    { phrase: 'mobile engineer', none: ['equipment'] },
    { all: ['backend'] },
    { phrase: 'back end developer' },
    { phrase: 'back end engineer' },
    { phrase: 'frontend developer' },
    { phrase: 'frontend engineer' },
    { phrase: 'full stack' },
    { phrase: 'firmware engineer' },
    { phrase: 'firmware developer' },
    { phrase: 'game developer' },
    { phrase: 'game programmer' },
    { phrase: 'game engineer' },
    { phrase: 'tech lead' },
    { phrase: 'technical lead', none: NOT_COMPUTERS },
    { phrase: 'developer advocate' },
    { phrase: 'developer relation' },
    { phrase: 'blockchain' },
    { phrase: 'sap consultant' },
    ...builds(
      'java',
      'python',
      'javascript',
      'typescript',
      'golang',
      'ruby',
      'rust',
      'scala',
      'kotlin',
      'swift',
      'php',
      '.net',
      'c#',
      'c++',
      'react',
      'angular',
      'vue',
      'node',
      'django',
      'ios',
      'android',
      'flutter',
      'salesforce',
      'sap',
      'mainframe',
      'cobol',
      'sql',
      'embedded',
      'unity',
      'unreal',
    ),
  ),
  // The bare words, last of all: "IT Analyst", "Director, IT", "ICT Consultant". Not a shop
  // that sells computers, nor "Do It Yourself".
  ...rules(
    'it-support',
    ...['information technology', 'ict', 'it'].map((words) => ({
      phrase: words,
      none: ['shop', 'store', 'superstore', 'retail', 'yourself', 'italian'],
    })),
  ),
];

/**
 * Step 3: names the tables lack or give to another field. Each is a whole title (its level
 * and place words aside).
 */
const IT_ALIASES: FieldPack['aliases'] = {
  'Member of Technical Staff': { family: 'software', onet: '15-1252.00', isco: '2512' },
  'Member Technical Staff': { family: 'software', onet: '15-1252.00', isco: '2512' },
  'Analyst Programmer': { family: 'software', onet: '15-1251.00', isco: '2514' },
  'Programmer Analyst': { family: 'software', onet: '15-1251.00', isco: '2514' },
  'Analyst Developer': { family: 'software', onet: '15-1252.00', isco: '2512' },
  'Systems Analyst': { family: 'software', onet: '15-1211.00', isco: '2511' },
  'Enterprise Architect': { family: 'software', onet: '15-1299.08', isco: '2511' },
  CTO: { family: 'software', onet: '11-3021.00', isco: '1330' },
  'Chief Technology Officer': { family: 'software', onet: '11-3021.00', isco: '1330' },
  CIO: { family: 'it-support', onet: '11-3021.00', isco: '1330' },
  'Chief Information Officer': { family: 'it-support', onet: '11-3021.00', isco: '1330' },
  CISO: { family: 'security', onet: '11-3021.00', isco: '1330' },
  'Chief Information Security Officer': { family: 'security', onet: '11-3021.00', isco: '1330' },
  'Founding Engineer': { family: 'software', onet: '15-1252.00', isco: '2512' },
  'Forward Deployed Engineer': { family: 'software', onet: '15-1252.00', isco: '2512' },
  'Web Designer': { family: 'design', onet: '15-1255.00', isco: '2166' },
  'UI/UX Designer': { family: 'design', onet: '15-1255.00', isco: '2166' },
};

/**
 * The occupation codes that are IT's, each with its family: a title the tables give one of
 * these as its likeliest code is IT's. Codes that are IT's only for some titles are left
 * out, and a rule above names the IT titles among them: research scientists, telecommunications,
 * clinical data, and two the table gives odd titles ("Content Creator" is a video game
 * designer there, "Technical Manager" and "PM" an IT project manager).
 */
const IT_ONET: Readonly<Record<string, ItFamily>> = {
  '11-3021.00': 'it-support', // Computer and Information Systems Managers
  '15-1211.00': 'software', // Computer Systems Analysts
  '15-1212.00': 'security', // Information Security Analysts
  '15-1231.00': 'it-support', // Computer Network Support Specialists
  '15-1232.00': 'it-support', // Computer User Support Specialists
  '15-1241.00': 'it-support', // Computer Network Architects
  '15-1242.00': 'it-support', // Database Administrators
  '15-1243.00': 'data', // Database Architects
  '15-1243.01': 'data', // Data Warehousing Specialists
  '15-1244.00': 'it-support', // Network and Computer Systems Administrators
  '15-1251.00': 'software', // Computer Programmers
  '15-1252.00': 'software', // Software Developers
  '15-1253.00': 'qa', // Software Quality Assurance Analysts and Testers
  '15-1254.00': 'software', // Web Developers
  '15-1255.00': 'design', // Web and Digital Interface Designers
  '15-1299.01': 'it-support', // Web Administrators
  '15-1299.04': 'security', // Penetration Testers
  '15-1299.05': 'security', // Information Security Engineers
  '15-1299.06': 'security', // Digital Forensics Analysts
  '15-1299.07': 'software', // Blockchain Engineers
  '15-1299.08': 'cloud', // Computer Systems Engineers/Architects
  '15-2051.00': 'data', // Data Scientists
  '15-2051.01': 'data', // Business Intelligence Analysts
};

/**
 * ISCO-08 decides only where a title's O*NET code does not (the UK index and ESCO). The
 * groups that also hold web content, search marketing, CNC programming, service delivery,
 * customer service or chief executives (2511 to 2514, 2519, 2522, 1330, 3512 to 3514) are
 * left to the rules: whole groups of them were not IT in the table.
 */
const IT_ISCO: Readonly<Record<string, ItFamily>> = {
  '2523': 'it-support', // Computer network professionals
  '2529': 'security', // Database and network professionals not elsewhere classified
  '3511': 'it-support', // ICT operations technicians
};

/**
 * Step 5: a source's department or job family (a Greenhouse department, a Workday job
 * family), read only when the title says nothing the tables know. A department as broad as
 * "Engineering" or "Technology" is not one: it holds hardware and plant engineers too.
 */
const IT_HINTS: FieldPack['hints'] = [
  { phrase: 'Technical Program Management', family: 'tpm' },
  { phrase: 'Information Security', family: 'security' },
  { phrase: 'Cybersecurity', family: 'security' },
  { phrase: 'Security Engineering', family: 'security' },
  { phrase: 'Machine Learning', family: 'data' },
  { phrase: 'Data Science', family: 'data' },
  { phrase: 'Data Engineering', family: 'data' },
  { phrase: 'Site Reliability', family: 'cloud' },
  { phrase: 'DevOps', family: 'cloud' },
  { phrase: 'Cloud Engineering', family: 'cloud' },
  { phrase: 'Software Quality', family: 'qa' },
  { phrase: 'Product Management', family: 'product' },
  { phrase: 'Product Design', family: 'design' },
  { phrase: 'User Experience', family: 'design' },
  { phrase: 'Software Engineering', family: 'software' },
  { phrase: 'Software Development', family: 'software' },
  { phrase: 'Information Technology', family: 'it-support' },
  { phrase: 'IT', family: 'it-support' },
];

/**
 * The sector's level words, read once a job is IT's. The first that the title has decides,
 * so the longer come first. Company ladders ("L5", "IC4") mean different levels at
 * different employers: they are kept as the grade the core reads, with no level of ours.
 */
const IT_LEVELS: FieldPack['levels'] = [
  { phrase: 'Senior Member of Technical Staff', level: 'senior' },
  { phrase: 'Principal Member of Technical Staff', level: 'principal' },
  { phrase: 'Member of Technical Staff' },
  { phrase: 'Member Technical Staff' },
  // "SDE-2" and "SDE 2" are the same words; "Software Development Engineer II" is "SDE II".
  { phrase: 'SDE-1', level: 'junior', grade: true },
  { phrase: 'SDE I', level: 'junior', grade: true },
  { phrase: 'SDE-2', level: 'mid', grade: true },
  { phrase: 'SDE II', level: 'mid', grade: true },
  { phrase: 'SDE-3', level: 'senior', grade: true },
  { phrase: 'SDE III', level: 'senior', grade: true },
  { phrase: 'Senior Staff', level: 'principal' },
  { phrase: 'Staff', level: 'lead' },
  { phrase: 'Module Lead', level: 'lead' },
  { phrase: 'Fresher', level: 'junior' },
];

export const itPack: FieldPack = {
  id: 'it',
  families: IT_FAMILIES,
  rules: IT_RULES,
  aliases: IT_ALIASES,
  spellings: {
    swe: 'software engineer',
    sde: 'software development engineer',
    sdet: 'software development engineer in test',
    sre: 'site reliability engineer',
    mle: 'machine learning engineer',
    ml: 'machine learning',
    ai: 'artificial intelligence',
    fullstack: 'full stack',
    sysadmin: 'system administrator',
    infosec: 'information security',
    appsec: 'application security',
    k8s: 'kubernetes',
    bi: 'business intelligence',
  },
  occupations: { onet: IT_ONET, isco: IT_ISCO },
  hints: IT_HINTS,
  levels: IT_LEVELS,
};
