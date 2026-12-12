/**
 * #377: the IT field pack (docs/flows/catalog.md, "Classifying a job, in code"). Data only:
 * the classifier core (#376, `../classify.ts`) reads it as `pack.ts` describes.
 *
 * Written by hand from general knowledge of how IT jobs are titled; no list or job site was
 * copied. The occupation codes are O*NET-SOC 2019 (as O*NET 31.0 uses them) and ISCO-08, the
 * codes of the title table (`data/titles/README.md`).
 *
 * Precision over coverage: IT titles are named by rules, each with its own codes and the
 * words that make a title another field's; the pack claims one occupation code from the
 * tables (software developers), because the tables file many titles of other fields under
 * the computing codes. A title no rule names stays `unclassified`. What is left out on purpose is in the
 * tests (`test/classify-it-cases.ts`), so the labelled set (#379) can measure it. Hardware
 * and electrical engineering are not IT here.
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
 * Words that make a title another field's: who hires, sells to, teaches or audits engineers,
 * and the engineering that is not software. A rule refuses them wherever the title has them,
 * and its own `none` adds to these. As the pack's `never` they also hold for the tables, the
 * pack's names and a hint, in the part of the title that is read ("Marketing Software
 * Engineer" is no IT job; "Software Engineer, Marketing Platform" is).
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
  'teaching',
  'educator',
  'librarian',
  'archivist',
  'workforce',
  'procurement',
  'purchasing',
  'buyer',
  'purchaser',
  'salesperson',
  'seller',
  'marketer',
  'journalist',
  'transportation',
] as const;

type Rule = Omit<TitleRule, 'family' | 'none'> & { none?: readonly string[] };

/**
 * #515: of `NOT_IT`, the words that name a team rather than a role or a kind of engineering
 * (the pack's `teams`). Behind the part a rule reads they say whose team it is ("Data
 * Engineer - Talent Acquisition Operations", "Software Engineer, Marketing Technology"); in
 * that part or before it they refuse it ("Marketing Data Scientist", "Talent Acquisition -
 * Data Engineer"). Not "sales", "account" or "legal": behind an engineering manager they are
 * pre-sales or a lawyer's work ("Engineering Manager, Sales Engineering"); nor
 * "transportation", which is engineering of its own.
 */
const TEAMS: ReadonlySet<string> = new Set([
  ...['recruiting', 'recruitment', 'talent', 'marketing', 'workforce', 'procurement'],
  'purchasing',
]);

/**
 * The families whose roles build or run software, where a team's word behind the role is
 * whose software it is. A product manager's, designer's, programme manager's or IT
 * administrator's team word is the job's own ("Product Manager, Marketing"), so theirs refuse.
 */
const BUILDERS: ReadonlySet<ItFamily> = new Set(['software', 'data', 'cloud', 'security', 'qa']);

/**
 * A rule's words that name analysis, not building: a marketing or hiring team's own analyst
 * or data scientist ("Data Analyst - Marketing") is that team's job.
 */
const ANALYSIS: ReadonlySet<string> = new Set([
  'analyst',
  'analytics',
  'analysis',
  'intelligence',
  'scientist',
  'science',
  'mining',
]);

/** Whether a rule takes a team's word behind the role: a builder's family, and no analyst. */
const takesTeams = (family: ItFamily, rule: Rule): boolean =>
  BUILDERS.has(family) &&
  ![rule.phrase ?? '', ...(rule.all ?? [])]
    .flatMap((words) => words.toLowerCase().split(/\s+/))
    .some((word) => ANALYSIS.has(word));

/** One family's rules, each with the words that make a title another field's. */
const rules = (family: ItFamily, ...list: Rule[]): TitleRule[] =>
  list.map((rule) => ({
    ...rule,
    family,
    none: [
      ...NOT_IT.filter((word) => !(TEAMS.has(word) && takesTeams(family, rule))),
      ...(rule.none ?? []),
    ],
  }));

/** A technology before the role's name: "Java Developer", not "Java Barista". */
const builds = (...techs: string[]): Rule[] =>
  techs.flatMap((tech) => [
    { all: [tech, 'developer'] },
    { all: [tech, 'engineer'] },
    { all: [tech, 'programmer'] },
  ]);

/** Beside "Infrastructure Engineer", "Platform Engineer" or "Network Engineer": not computers. */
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
  'electricity',
  ...['drainage', 'bridge', 'flood', 'road', 'tunnel', 'sewer', 'telecom', 'telecoms'],
  ...['offshore', 'drilling'],
];

/** A network of wires, fibre or radio is telecoms engineering. */
const NOT_DATA_NETWORKS = [
  ...NOT_COMPUTERS,
  ...['telecom', 'telecoms', 'telecommunication', 'fibre', 'fiber', 'cable'],
  ...['rf', 'wireless', 'optical', 'maritime', 'marine', 'vessel', 'ship'],
];

/** Security that is cameras, alarms and locks, installed and serviced in the field. */
const NOT_CYBER = [
  ...['physical', 'fire', 'alarm', 'cctv', 'intruder', 'installer', 'installation'],
  ...['field', 'mobile', 'service'],
];

/** Goods that are not software: a product manager for these is another field's. */
const NOT_SOFTWARE_GOODS = [
  ...['pharma', 'pharmaceutical', 'medical', 'device', 'chemical', 'building', 'consumer'],
  ...['fmcg', 'energy', 'fuel', 'biodiesel', 'biofuel', 'geothermal'],
  ...['financial', 'insurance', 'mortgage', 'bank', 'banking', 'credit', 'card', 'saving'],
  ...['loan', 'food', 'beverage', 'apparel', 'fashion', 'clothing', 'footwear', 'leather'],
  ...['merchandise', 'tourism', 'supply'],
];

/** Quality in a plant or a laboratory. */
const NOT_SOFTWARE_QUALITY = [
  ...['food', 'pharmaceutical', 'pharma', 'laboratory', 'lab', 'gmp', 'clinical', 'research'],
  ...['water', 'environmental'],
];

/** #515: the data systems of a plant, a grid or a test flight, not a company's computers. */
const NOT_PLANT_DATA = [
  ...NOT_COMPUTERS,
  ...['plant', 'aerospace', 'flight', 'avionics', 'telemetry', 'aircraft'],
];

/** #515: a chip's, a car's or a cabin's design systems, not a user interface's. */
const NOT_UI_DESIGN = [
  ...NOT_PLANT_DATA,
  ...['ic', 'asic', 'chip', 'semiconductor', 'silicon', 'pcb', 'electronic', 'electronics'],
  ...['automotive', 'vehicle', 'interior', 'interiors', 'cabin'],
];

/** A front desk that is not IT's. */
const NOT_IT_DESKS = [
  ...['rental', 'hire', 'hotel', 'facilities', 'reception', 'guest', 'housing', 'customer'],
];

/**
 * #379, the maintainer's ruling (https://github.com/jobdeputy/jobdeputy/issues/379#issuecomment-7636638957): an "Engineering Manager" or "Engineering Team Lead" with none
 * of these is a software team's. They are a plant's, a building's, a hotel's, a lab's or a
 * clinic's, engineering that is not software, or pre-sales ("Solutions Engineering Manager").
 * A rule's `none` is read over the whole title, so none of these may be a word a software
 * team's name uses ("Machine Learning", "Customer Growth", "Media", "Patient").
 */
const NOT_SOFTWARE_ENGINEERING = [
  ...NOT_COMPUTERS,
  ...['plant', 'maintenance', 'facility', 'facilities', 'process', 'production', 'quality'],
  ...['site', 'field', 'test', 'reliability', 'project', 'design', 'validation', 'controls'],
  ...['automation', 'instrumentation', 'equipment', 'tooling', 'industrial', 'automotive'],
  ...['vehicle', 'aerospace', 'avionics', 'nuclear', 'environmental', 'biomedical', 'clinical'],
  ...['medical', 'device', 'pharmaceutical', 'packaging', 'mining', 'marine', 'offshore'],
  ...['hotel', 'hospitality', 'resort', 'casino', 'building', 'estate', 'property', 'broadcast'],
  ...['solution', 'application', 'rf'],
  // The review of #501.
  ...['electronic', 'electronics', 'semiconductor', 'silicon', 'optic', 'optics', 'optical'],
  ...['photonic', 'photonics', 'propulsion', 'aircraft', 'aviation', 'powertrain', 'chassis'],
  ...['battery', 'solar', 'wind', 'renewable', 'fluid', 'structure', 'mep', 'food'],
  ...['beverage', 'pharma', 'hospital', 'shift'],
];

/** The occupation codes a rule gives (O*NET-SOC 2019 and ISCO-08), so no rule asks the tables. */
type Codes = Pick<TitleRule, 'onet' | 'isco'>;
const SOFTWARE: Codes = { onet: '15-1252.00', isco: '2512' };
const PROGRAMMER: Codes = { onet: '15-1251.00', isco: '2514' };
const WEB: Codes = { onet: '15-1254.00', isco: '2513' };
const SYSTEMS_ANALYST: Codes = { onet: '15-1211.00', isco: '2511' };
const QA: Codes = { onet: '15-1253.00', isco: '2519' };
const SECURITY_ANALYST: Codes = { onet: '15-1212.00', isco: '2529' };
const SECURITY_ENGINEER: Codes = { onet: '15-1299.05', isco: '2529' };
const PENETRATION_TESTER: Codes = { onet: '15-1299.04', isco: '2529' };
const FORENSICS: Codes = { onet: '15-1299.06', isco: '2529' };
const DATA_SCIENCE: Codes = { onet: '15-2051.00' };
const BUSINESS_INTELLIGENCE: Codes = { onet: '15-2051.01' };
const DATA_ENGINEERING: Codes = { onet: '15-1243.00', isco: '2521' };
const DATABASE_ADMINISTRATOR: Codes = { onet: '15-1242.00', isco: '2521' };
const SYSTEMS_ENGINEER: Codes = { onet: '15-1299.08' };
const NETWORK: Codes = { onet: '15-1241.00', isco: '2523' };
const SYSTEMS_ADMINISTRATOR: Codes = { onet: '15-1244.00', isco: '2522' };
const USER_SUPPORT: Codes = { onet: '15-1232.00', isco: '3512' };
const NETWORK_SUPPORT: Codes = { onet: '15-1231.00', isco: '3513' };
const WEB_ADMINISTRATOR: Codes = { onet: '15-1299.01', isco: '3514' };
const INTERFACE_DESIGNER: Codes = { onet: '15-1255.00', isco: '2166' };
const IT_PROJECT_MANAGER: Codes = { onet: '15-1299.09' };
const BLOCKCHAIN: Codes = { onet: '15-1299.07' };
const IT_MANAGER: Codes = { onet: '11-3021.00', isco: '1330' };

/** Rules with the codes they stand for, where a rule names none of its own. */
const coded = (codes: Codes, ...list: Rule[]): Rule[] =>
  list.map((rule) => ({ ...codes, ...rule }));

/**
 * Step 2, in order: the first rule that matches decides. The narrower families come first,
 * so "Software Engineer in Test" is QA, "Machine Learning Software Engineer" data and "IT
 * Project Manager" TPM; the bare "IT" and "ICT" come last of all.
 */
const IT_RULES: readonly TitleRule[] = [
  ...rules(
    'tpm',
    ...coded(
      IT_PROJECT_MANAGER,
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
      // "IT Project Coordinator", not an "IT Project Accountant".
      ...['it', 'ict'].flatMap((it) =>
        ['coordinator', 'lead', 'officer', 'analyst', 'administrator', 'support'].map((role) => ({
          phrase: `${it} project ${role}`,
        })),
      ),
      { phrase: 'scrum master' },
      { phrase: 'agile coach' },
    ),
  ),
  ...rules(
    'qa',
    ...coded(
      QA,
      ...[
        'software engineer in test',
        'software development engineer in test',
        'test automation',
        'automation tester',
        'software tester',
        'software test',
        'manual tester',
        'software quality',
        'qa engineer',
        'qa analyst',
        'qa tester',
        'qa automation',
        'quality assurance automation',
        'test analyst',
        'performance tester',
        'application tester',
        'game tester',
        'system tester',
      ].map((phrase) => ({ phrase, none: NOT_SOFTWARE_QUALITY })),
      { all: ['sqa'], none: NOT_SOFTWARE_QUALITY },
      { all: ['selenium'], none: NOT_SOFTWARE_QUALITY },
    ),
  ),
  ...rules(
    'security',
    ...coded(
      SECURITY_ENGINEER,
      { phrase: 'security engineer', none: NOT_CYBER },
      { phrase: 'security architect', none: NOT_CYBER },
      { phrase: 'application security' },
      { phrase: 'product security' },
      { phrase: 'cloud security' },
      { phrase: 'detection engineer', none: ['leak', 'fire', 'gas'] },
      { phrase: 'iam engineer' },
      { phrase: 'identity and access' },
      { phrase: 'secure software' },
      { all: ['devsecops'] },
      { all: ['pki'] },
    ),
    ...coded(
      PENETRATION_TESTER,
      { phrase: 'penetration tester' },
      { phrase: 'penetration test' },
      { all: ['pentester'] },
      { phrase: 'ethical hacker' },
      { phrase: 'white hat' },
      { phrase: 'red team' },
      { phrase: 'security tester' },
      { phrase: 'vulnerability assessment' },
      { phrase: 'vulnerability assessor' },
    ),
    ...coded(
      FORENSICS,
      { phrase: 'digital forensic' },
      { phrase: 'computer forensic' },
      { phrase: 'cyber forensic' },
      { all: ['malware'] },
    ),
    ...coded(
      SECURITY_ANALYST,
      { phrase: 'information security' },
      { phrase: 'it security' },
      { phrase: 'ict security' },
      { phrase: 'information technology security' },
      { phrase: 'computer security' },
      { phrase: 'system security' },
      { phrase: 'data security' },
      { phrase: 'network security' },
      { all: ['cybersecurity'] },
      // "Cyber Database Administrator" is a database administrator, below.
      {
        all: ['cyber'],
        none: ['insurance', 'underwriter', 'underwriting', 'broker', 'claim', 'database'],
      },
      { phrase: 'it compliance' },
      { phrase: 'ict compliance' },
      { phrase: 'information assurance' },
      { phrase: 'security operations center' },
      { phrase: 'soc analyst' },
      { phrase: 'security analyst', none: [...NOT_CYBER, 'guard'] },
      { phrase: 'threat intelligence' },
      // #515.
      ...['engineer', 'analyst', 'researcher'].map((role) => ({
        phrase: `threat research ${role}`,
        none: ['bio', 'biodefense', 'chemical', 'nuclear', 'counterterrorism', 'physical'],
      })),
      { phrase: 'threat hunter' },
      { phrase: 'insider threat' },
      { phrase: 'intrusion detection' },
      { phrase: 'blue team' },
      // Not a police or social care "Vulnerability Officer" or "Vulnerability Manager".
      ...['management', 'analyst', 'engineer', 'researcher'].map((role) => ({
        phrase: `vulnerability ${role}`,
      })),
      { phrase: 'incident responder' },
      {
        phrase: 'incident response',
        none: [
          ...['emergency', 'hazmat', 'spill', 'environmental', 'worker', 'insurance', 'claim'],
          ...['care', 'social', 'housing', 'police'],
        ],
      },
      { all: ['cissp'] },
      { all: ['isso'] },
    ),
  ),
  ...rules(
    'data',
    ...coded(
      DATA_SCIENCE,
      { phrase: 'machine learning' },
      { phrase: 'deep learning' },
      { phrase: 'computer vision' },
      { all: ['nlp', 'engineer'] },
      { all: ['nlp', 'scientist'] },
      { phrase: 'natural language processing' },
      ...['engineer', 'developer', 'scientist', 'researcher', 'architect'].map((role) => ({
        phrase: `artificial intelligence ${role}`,
      })),
      { all: ['llm', 'engineer'] },
      { phrase: 'prompt engineer' },
      { all: ['mlops'] },
      { phrase: 'data scientist' },
      { phrase: 'data science' },
      { phrase: 'data mining' },
    ),
    ...coded(
      BUSINESS_INTELLIGENCE,
      { phrase: 'data analyst', none: ['entry'] },
      { phrase: 'data analytics', none: ['entry'] },
      { phrase: 'business intelligence' },
      // "BI" only before a role: not "Bi Tri Operator".
      ...['analyst', 'developer', 'engineer', 'consultant', 'architect'].map((role) => ({
        all: ['bi', role],
      })),
      { phrase: 'analytics engineer' },
      ...builds('tableau'),
    ),
    ...coded(
      DATABASE_ADMINISTRATOR,
      { phrase: 'database administrator' },
      { phrase: 'database administration' },
    ),
    ...coded(
      DATA_ENGINEERING,
      { phrase: 'data engineer' },
      { phrase: 'data architect' },
      { phrase: 'data platform' },
      { phrase: 'big data' },
      { phrase: 'data modeler' },
      { phrase: 'data modeling' },
      { phrase: 'data warehousing' },
      { all: ['datawarehouse'] },
      { phrase: 'data migration' },
      // #515 and the labelled set: a database's or a data platform's reliability engineer.
      ...['database reliability', 'data reliability', 'data system engineer'].map((phrase) => ({
        phrase,
        none: NOT_PLANT_DATA,
      })),
      { all: ['etl'] },
      ...['engineer', 'developer', 'architect', 'programmer', 'designer'].map((role) => ({
        phrase: `database ${role}`,
      })),
      ...builds('spark', 'hadoop', 'snowflake', 'databricks'),
    ),
  ),
  ...rules(
    'cloud',
    ...coded(
      SYSTEMS_ENGINEER,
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
      // #515: ITIL's incident management, as an engineer's job.
      { phrase: 'incident management engineer', none: [...NOT_COMPUTERS, 'traffic'] },
      { phrase: 'build engineer', none: ['tool'] },
      // A solutions architect or engineer is mostly pre-sales, as a sales engineer is, unless
      // the title names what is built.
      ...['cloud', 'aws', 'azure', 'gcp'].map((cloud) => ({
        all: [cloud, 'solution', 'architect'],
      })),
      ...builds('kubernetes', 'aws', 'azure', 'gcp', 'terraform', 'linux'),
    ),
    ...coded(
      NETWORK,
      { phrase: 'network engineer', none: NOT_DATA_NETWORKS },
      { phrase: 'network architect', none: NOT_DATA_NETWORKS },
      { phrase: 'noc engineer' },
    ),
    ...coded(NETWORK_SUPPORT, { phrase: 'cloud support engineer' }),
    ...coded(
      SYSTEMS_ADMINISTRATOR,
      { phrase: 'network administrator', none: NOT_DATA_NETWORKS },
      ...['lan', 'wan'].flatMap((net) =>
        ['administrator', 'engineer'].map((role) => ({ all: [net, role] })),
      ),
    ),
  ),
  ...rules(
    'design',
    ...coded(
      INTERFACE_DESIGNER,
      { all: ['ux'] },
      ...['designer', 'developer', 'engineer', 'architect'].map((role) => ({
        all: ['ui', role],
      })),
      { phrase: 'user experience' },
      { phrase: 'user interface' },
      { phrase: 'user researcher' },
      { phrase: 'interaction designer' },
      { phrase: 'interface designer' },
      { phrase: 'website designer' },
      // #515: "Staff Web Designer", "Web Design Engineer", "Design Systems Engineer".
      // (A rule comes before the tables: a bare "Web Designer" is 0.9 sure, not the alias's 0.95.)
      { phrase: 'web designer' },
      { phrase: 'web design engineer' },
      ...['engineer', 'designer', 'developer'].map((role) => ({
        phrase: `design system ${role}`,
        none: NOT_UI_DESIGN,
      })),
      { phrase: 'game designer', none: ['lottery', 'gambling', 'casino', 'slot'] },
      { phrase: 'level designer' },
      {
        phrase: 'product designer',
        none: [
          ...['industrial', 'furniture', 'apparel', 'fashion', 'clothing', 'footwear'],
          ...['leather', 'textile', 'garment', 'packaging', 'jewelry', 'toy', 'ceramic'],
        ],
      },
    ),
  ),
  ...rules(
    'product',
    { phrase: 'product manager', none: NOT_SOFTWARE_GOODS },
    { phrase: 'product owner', none: NOT_SOFTWARE_GOODS },
    { phrase: 'product management', none: NOT_SOFTWARE_GOODS },
    { phrase: 'technical product', none: NOT_SOFTWARE_GOODS },
  ),
  ...rules(
    'it-support',
    ...coded(
      USER_SUPPORT,
      { phrase: 'help desk', none: NOT_IT_DESKS },
      { all: ['helpdesk'], none: NOT_IT_DESKS },
      { phrase: 'service desk', none: NOT_IT_DESKS },
      { phrase: 'desktop support' },
      ...['technician', 'analyst', 'engineer'].map((role) => ({ phrase: `desktop ${role}` })),
      { phrase: 'it support' },
      {
        phrase: 'technical support engineer',
        none: ['medical', 'device', 'equipment', 'lift', 'elevator', 'machine', 'boiler'],
      },
      ...['analyst', 'engineer'].map((role) => ({ phrase: `application support ${role}` })),
      { phrase: 'end user support' },
      ...['technician', 'tech', 'support', 'operator'].map((role) => ({
        phrase: `computer ${role}`,
      })),
      ...['technician', 'tech', 'support', 'specialist'].map((role) => ({ phrase: `pc ${role}` })),
      ...['1st', '2nd', '3rd', 'first', 'second', 'third'].map((line) => ({
        phrase: `${line} line support`,
      })),
    ),
    ...coded(
      NETWORK_SUPPORT,
      { phrase: 'network support', none: NOT_DATA_NETWORKS },
      { phrase: 'network technician', none: NOT_DATA_NETWORKS },
      { phrase: 'network operation center' },
      { all: ['noc'] },
    ),
    ...coded(
      SYSTEMS_ADMINISTRATOR,
      { phrase: 'system administrator' },
      { phrase: 'server administrator' },
      { phrase: 'salesforce administrator' },
      { phrase: 'servicenow administrator' },
      ...['linux', 'unix', 'windows', 'vmware', 'citrix', 'office 365', 'm365'].map((tech) => ({
        all: [tech, 'administrator'],
      })),
      { phrase: 'active directory' },
      // #515: the laptops and phones a company manages.
      // Not a clinical trial's endpoints ("Endpoint Adjudication Specialist").
      ...['engineer', 'administrator'].map((role) => ({
        all: ['endpoint', role],
        none: [...['clinical', 'trial', 'adjudication', 'study', 'safety', 'efficacy', 'medical']],
      })),
      // A data centre's own IT staff, not its guards, cleaners or builders.
      ...['technician', 'engineer', 'administrator', 'operator', 'architect'].map((role) => ({
        phrase: `data center ${role}`,
        none: [
          ...['electrician', 'mechanic', 'facility', 'facilities', 'security', 'officer'],
          ...['guard', 'cleaner', 'construction'],
        ],
      })),
    ),
    ...coded(
      WEB_ADMINISTRATOR,
      { all: ['webmaster'] },
      { phrase: 'web administrator' },
      { phrase: 'website administrator' },
      { phrase: 'sharepoint administrator' },
    ),
    { phrase: 'information system', none: ['geographic', 'geographical'] },
  ),
  ...rules(
    'software',
    ...coded(
      SOFTWARE,
      { phrase: 'software engineer' },
      { phrase: 'software developer' },
      { phrase: 'software development' },
      { phrase: 'software architect' },
      { phrase: 'application developer' },
      { phrase: 'applications developer' },
      { phrase: 'app developer' },
      { phrase: 'low code developer' },
      { phrase: 'mobile developer' },
      { phrase: 'mobile app' },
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
      { phrase: 'developer advocate' },
      { phrase: 'developer relation' },
      // #515: any forward-deployed engineer ("Forward Deployed Reliability Engineer"). A field
      // service's is refused here, though the tables' exact name may still give it (a known limit).
      { all: ['forward', 'deployed', 'engineer'], none: ['field', 'maintenance', 'aircraft'] },
      ...['mixed reality', 'augmented reality', 'virtual reality', 'xr'].flatMap((what) =>
        ['developer', 'engineer'].map((role) => ({ phrase: `${what} ${role}` })),
      ),
      // A company's own business applications, built and run by its IT team.
      ...['business system', 'enterprise application', 'people system'].flatMap((what) =>
        ['engineer', 'developer'].map((role) => ({
          phrase: `${what} ${role}`,
          none: NOT_PLANT_DATA,
        })),
      ),
      { all: ['software', 'solution', 'architect'] },
      // IT or ICT and a role that builds software, before the bare words below.
      ...['it', 'ict'].flatMap((it) =>
        ['developer', 'programmer', 'architect'].map((role) => ({ all: [it, role] })),
      ),
      { phrase: 'sap consultant' },
      { phrase: 'erp consultant' },
      ...builds(
        ...['java', 'python', 'javascript', 'typescript', 'golang', 'ruby', 'rust', 'scala'],
        ...['kotlin', 'swift', 'php', '.net', 'c#', 'c++', 'react', 'angular', 'vue', 'node'],
        ...['node.js', 'django', 'ios', 'android', 'flutter', 'salesforce', 'sap', 'mainframe'],
        ...['cobol', 'sql', 'embedded', 'unity', 'unreal'],
      ),
    ),
    ...coded(
      WEB,
      ...['web', 'website', 'internet', 'intranet'].flatMap((web) =>
        ['developer', 'programmer', 'engineer', 'architect'].map((role) => ({
          phrase: `${web} ${role}`,
        })),
      ),
      ...builds('html', 'wordpress', 'jquery'),
    ),
    ...coded(
      PROGRAMMER,
      ...['computer', 'software', 'application', 'applications'].map((what) => ({
        phrase: `${what} programmer`,
      })),
    ),
    ...coded(SYSTEMS_ANALYST, {
      phrase: 'system analyst',
      none: ['geographic', 'geographical', 'gis'],
    }),
    ...coded(BLOCKCHAIN, ...builds('blockchain'), { all: ['blockchain', 'architect'] }),
    // #379's ruling, the narrow option. Not a bare director, head or VP of engineering, a chief
    // engineer, an "Engineering Lead", or a bare staff or principal engineer: those say
    // nothing of software.
    ...coded(
      IT_MANAGER,
      ...['engineering manager', 'engineering team lead', 'engineering team leader'].map(
        // #515: the marketing team's engineers build software; a hiring or buying team's
        // engineering manager is as often its head.
        (phrase) => ({
          phrase,
          none: [...NOT_SOFTWARE_ENGINEERING, ...[...TEAMS].filter((word) => word !== 'marketing')],
        }),
      ),
    ),
  ),
  // The bare words, last of all: "IT Analyst", "Director, IT", "ICT Consultant". Not a shop
  // that sells computers, nor "Do It Yourself".
  ...rules(
    'it-support',
    ...['information technology', 'ict', 'it'].map((words) => ({
      phrase: words,
      none: ['shop', 'store', 'superstore', 'retail', 'yourself', 'italian', 'commercial'],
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
  DBA: { family: 'data', onet: '15-1242.00', isco: '2521' },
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
 * these as its likeliest code is IT's, unless the part that is read has one of the pack's
 * `never` words. The core does not ask a later part ("Platform Engineer - Oil and Gas" is the
 * tables' computer systems engineer), and the tables file many other fields' titles under the
 * computing codes, so a code is claimed here only when nearly every title the tables give
 * it is IT's, and those are software developers alone. The sweep of the whole table that
 * found the rest wrong ("IT Account Manager", "Customer Liaison", "Digital Analyst", "Data
 * Administrator", "Web Producer", "Support Engineer (HVAC)" and more) is in #461. Every
 * other IT title is named by a rule, which gives its own codes.
 */
const IT_ONET: Readonly<Record<string, ItFamily>> = {
  '15-1252.00': 'software', // Software Developers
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

/** What "Staff" stands right before when it is the level above senior. */
const STAFF_BEFORE = [
  ...['engineer', 'developer', 'scientist', 'designer', 'architect', 'analyst', 'sre'],
  ...['software', 'data', 'machine learning', 'ml', 'security', 'backend', 'frontend'],
  ...['full stack', 'platform', 'infrastructure', 'cloud', 'site reliability', 'product'],
  ...['research', 'applied', 'mobile', 'ios', 'android', 'qa', 'test', 'network'],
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
  // "Staff" only right before the role or its specialty: "IT Support Staff" is no staff engineer.
  ...STAFF_BEFORE.map((role) => ({ phrase: `Senior Staff ${role}`, level: 'principal' as const })),
  ...STAFF_BEFORE.map((role) => ({ phrase: `Staff ${role}`, level: 'lead' as const })),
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
    // #515: a feed's own spelling.
    backendengineer: 'backend engineer',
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
  },
  occupations: { onet: IT_ONET },
  never: NOT_IT,
  teams: [...TEAMS],
  hints: IT_HINTS,
  levels: IT_LEVELS,
};
