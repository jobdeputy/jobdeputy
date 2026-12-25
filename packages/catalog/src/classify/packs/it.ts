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

/** #1184: beside who researches or detects threats: a country's, a border's or a disease's. */
const NOT_CYBER_RESEARCH = [
  ...NOT_CYBER,
  ...['national', 'international', 'homeland', 'global', 'food', 'social', 'energy', 'nuclear'],
  ...['border', 'climate', 'water', 'health', 'economic', 'biodefense', 'biological', 'cbrn'],
  ...['chemical', 'radiological', 'explosive', 'drone', 'missile', 'airborne'],
];

/** #1184: a grid's or a railway's network and infrastructure. */
const NOT_COMPUTER_NETWORKS = [
  ...['electric', 'grid', 'distribution', 'substation', 'railway', 'railroad', 'transmission'],
];

/** #1188: who runs a team is named by a later rule, or by none. */
const RUNS_A_TEAM = ['manager', 'director', 'head', 'president', 'leader', 'vp', 'chief'];

/** #1188: "API" is also a drug's active ingredient, and crystals and films are grown. */
const NOT_SOFTWARE_TEAM = [
  ...NOT_COMPUTERS,
  ...RUNS_A_TEAM,
  ...['pharma', 'pharmaceutical', 'process', 'synthesis', 'drug', 'gmp', 'biotech', 'cell'],
  ...['crystal', 'epitaxy', 'epitaxial', 'epi', 'mbe', 'mocvd', 'cvd', 'film', 'wafer', 'sic'],
  ...['gan', 'semiconductor', 'plant', 'laser'],
];

/** #1188: storage that is not a computer's. */
const NOT_COMPUTER_STORAGE = [
  ...NOT_COMPUTERS,
  ...RUNS_A_TEAM,
  ...['battery', 'bess', 'thermal', 'hydrogen', 'cold', 'warehouse', 'tank', 'fuel', 'cryogenic'],
  ...['carbon', 'co2', 'grid', 'hydro', 'solar', 'grain', 'nuclear', 'waste', 'geological'],
];

/** #1190: how a title says its work is AI's. One word of a pair is other fields' too. */
const SAYS_AI = [
  ...['artificial intelligence', 'machine learning', 'deep learning', 'reinforcement learning'],
  ...['computer vision', 'natural language', 'language model', 'foundation model'],
  ...['generative model', 'generative modeling', 'machine translation', 'machine perception'],
  ...['model training', 'distributed training', 'multimodal', 'multi modal'],
  ...['llm', 'llms', 'nlp', 'genai', 'rl', 'pretraining', 'pre training', 'post training'],
  ...['posttraining', 'finetuning', 'fine tuning', 'interpretability'],
];

/**
 * #1190: beside AI research: who runs or serves the team. A bank's "Vice President" is a
 * researcher's grade, but "VP of Inference Engineering" runs one.
 */
const NOT_THE_ENGINEER = [...RUNS_A_TEAM, 'coordinator', 'administrator'];
const NOT_THE_RESEARCHER = NOT_THE_ENGINEER.filter((word) => word !== 'president' && word !== 'vp');

/** #1190: research of people, markets, rules or a laboratory, whatever it uses. */
const NOT_AI_RESEARCH = [
  ...NOT_THE_RESEARCHER,
  ...['user', 'ux', 'market', 'economic', 'economics', 'people'],
  ...['life', 'biology', 'biological', 'chemistry', 'clinical', 'medicinal', 'molecule', 'drug'],
  ...['disease', 'physics', 'material', 'materials', 'quantitative', 'equity', 'investment'],
  ...['medical', 'health', 'education', 'sport', 'athlete', 'military'],
];
const NOT_AI_RESEARCHER = [
  ...['policy', 'design', 'customer'].flatMap((what) => [`${what} research`, `${what} researcher`]),
  ...['artificial intelligence policy', 'public policy'],
  ...['multimodal', 'multi modal'].flatMap((how) => [`${how} transport`, `${how} freight`]),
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

/**
 * #515: a plant's, a grid's, a vehicle's, a ship's or a spacecraft's systems, not a company's
 * own business applications.
 */
const NOT_COMPANY_SYSTEMS = [
  ...NOT_COMPUTERS,
  ...['plant', 'aerospace', 'flight', 'avionics', 'telemetry', 'aircraft', 'vehicle'],
  ...['automotive', 'ship', 'vessel', 'marine', 'maritime', 'satellite', 'spacecraft', 'space'],
  ...['railway', 'railroad', 'spaceflight', 'rocket', 'locomotive', 'rolling', 'train'],
  ...['nuclear', 'building', 'process', 'controls', 'scada', 'plc', 'industrial'],
  ...['instrumentation', 'dcs'],
];

/**
 * #379's scope ruling (2026-12-12): a solutions architect, or a professional-services engineer
 * or architect, is software's, unless the title says pre-sales or names goods, a plant, a
 * building or a network of wires or radio. A support or customer-success engineer stays outside.
 */
const NOT_SOFTWARE_SOLUTIONS = [
  ...NOT_COMPANY_SYSTEMS,
  ...NOT_DATA_NETWORKS,
  // Not `service`: the rule's own phrase is "professional service".
  ...NOT_CYBER.filter((word) => word !== 'service'),
  ...['pre', 'presale', 'presales', 'supply', 'logistics', 'warehouse', 'packaging', 'print'],
  ...['insurance', 'payroll', 'medical', 'clinical', 'pharma', 'pharmaceutical', 'device'],
  ...['lighting', 'landscape', 'interior', 'furniture', 'energy', 'solar', 'hvac', 'support'],
  ...['success', 'customer', 'audio', 'av', 'surveillance', 'video', '5g', 'lte'],
  ...['electronic', 'electronics', 'semiconductor', 'silicon', 'optic', 'optics', 'photonic'],
  ...['photonics', 'automation', 'robotics', 'mining', 'food', 'beverage', 'laboratory', 'lab'],
  ...['agriculture', 'agricultural', 'manufacturing', 'factory', 'chemical', 'battery'],
  // The review of #565: radio networks, other forms of the words above, and a team's lead.
  ...['radio', 'ran', 'microwave', 'cellular', 'broadband', 'telco', 'wifi', 'fi', 'satcom'],
  ...['printing', 'printer', 'printed', 'warehousing', 'robotic', 'facility', 'facilities'],
  ...['manager', 'management', 'director', 'head', 'lead', 'vp', 'president', 'chief'],
  // Pre-sales by its segment.
  ...['gtm', 'commercial', 'market', 'smb', 'partner', 'alliance', 'channel'],
];

/**
 * #566: words of that list that are ordinary beside a cloud's name, so a cloud solutions architect
 * keeps them: Power Platform and Power BI, a data warehouse, infrastructure automation, video
 * streaming, mobile apps, identity and access management, capital markets, customer identity, a
 * bank's vice president, a lead, and Finland's code (`fi` is there for "Wi-Fi"). "Customer Success"
 * is still refused, by `success`, and a manager or a director by their own words.
 */
const CLOUD_WORDS = new Set([
  ...['power', 'warehouse', 'warehousing', 'automation', 'video', 'mobile', 'management'],
  ...['market', 'customer', 'president', 'vp', 'lead', 'fi'],
]);
const NOT_CLOUD_SOLUTIONS = NOT_SOFTWARE_SOLUTIONS.filter((word) => !CLOUD_WORDS.has(word));

/**
 * Another family's solutions architect ("Security Solutions Architect", "Data Solutions
 * Architect") is not software's, and only the cloud family has its own rule for one: the
 * software rule refuses these, and the title stays unclassified.
 */
const OTHER_FAMILY_SOLUTIONS = [
  ...['security', 'cyber', 'cybersecurity', 'network', 'networking', 'data', 'analytics'],
  ...['ai', 'ml', 'machine', 'learning', 'genai', 'generative', 'cloud', 'aws', 'azure', 'gcp'],
  ...['infrastructure', 'identity', 'iam', 'database', 'storage', 'iot', 'datacenter'],
  ...['datacentre', 'blockchain', 'web3', 'crypto'],
];

/**
 * #379: beside an architect of a named technology ("Salesforce Architect"): pre-sales, support, a
 * manager, a building's architect, and another family's words. An industry or a module ("SAP
 * Architect, Energy", "Workday Payroll Architect") is what the technology is used for. "Business"
 * is refused because a "Business Architect" may be an analyst.
 */
const NOT_TECHNOLOGY_ARCHITECT = [
  ...['pre', 'presale', 'presales', 'partner', 'alliance', 'channel', 'gtm', 'commercial', 'smb'],
  ...['success', 'support', 'manager', 'director', 'head', 'chief', 'business'],
  ...['landscape', 'interior', 'lighting', 'building', 'urban', 'residential'],
  // "Salesforce Data 360" and "Commerce Cloud" are products; a data or a cloud architect is
  // already its own family's by an earlier rule.
  ...OTHER_FAMILY_SOLUTIONS.filter((word) => word !== 'data' && word !== 'cloud'),
];

/**
 * #379: technologies whose name means nothing else in a title, as the words to find. "Dynamics"
 * alone may be a vehicle's, so it needs its maker or its number.
 */
const NAMED_TECHNOLOGIES: readonly (readonly string[])[] = [
  ...[
    ...['java', 'salesforce', 'servicenow', 'sharepoint', 'mulesoft', 'pega', 'workday'],
    ...['oracle', 'sap', 'd365'],
  ].map((tech) => [tech]),
  ['microsoft', 'dynamics'],
  ['dynamics', '365'],
];

/** #398: beside an "Analytics Lead": a lead of another field's strategy, pay, risk or people. */
const NOT_ANALYTICS_LEAD = [
  ...['strategy', 'compensation', 'reward', 'people', 'hr', 'workforce', 'revenue', 'risk'],
  ...['compliance', 'finance', 'financial', 'operation', 'clinical', 'laboratory', 'web', 'seo'],
  ...['pricing', 'fraud', 'credit', 'reporting', 'gtm', 'commercial', 'sport'],
  ...['payroll', 'benefit', 'employee', 'actuarial', 'supply', 'merchandising', 'investment'],
  ...['media', 'research', 'learning', 'sustainability', 'logistics', 'inventory', 'insurance'],
];

/**
 * #398: beside a technical lead or a functional consultant of a named technology: pre-sales,
 * support, a manager, and who writes or teaches about it. A cloud, a database or "Business
 * Central" is what the lead works with: no other family has a rule for one.
 */
const NOT_TECHNOLOGY_LEAD = [
  ...['pre', 'presale', 'presales', 'partner', 'alliance', 'channel', 'gtm', 'commercial', 'smb'],
  ...['success', 'support', 'manager', 'director', 'head', 'chief'],
  ...['writer', 'writing', 'documentation', 'training', 'trainer', 'curriculum', 'instructor'],
  ...['education', 'enablement', 'content'],
];

/** #1192: what is built of matter, beside an engineer of any field. */
const HARDWARE_WORK = [
  ...['optical', 'transceiver', 'silicon', 'chip', 'memory', 'rf', 'asic', 'fpga', 'soc', 'dram'],
  ...['hbm', 'nand', 'pcb', 'npi', 'rack', 'cooling', 'hydraulic', 'hydraulics', 'motion'],
  ...['semiconductor', 'wafer', 'battery', 'medical', 'device', 'factory', 'packaging'],
  ...['material', 'materials', 'thermal', 'validation', 'field', 'defense', 'radar'],
];
const NOT_SOFTWARE_WORK = [
  ...NOT_SOFTWARE_TEAM,
  ...NOT_COMPANY_SYSTEMS,
  ...NOT_TECHNOLOGY_LEAD,
  ...HARDWARE_WORK,
  ...['gpu', 'server', 'supply', 'customer'],
];

/** #1192: the same beside a role that works with computers by its name, whatever they serve. */
const NOT_COMPUTER_WORK = [
  ...RUNS_A_TEAM,
  ...NOT_TECHNOLOGY_LEAD.filter((word) => word !== 'commercial' && word !== 'content'),
];

/** #398: beside a SIEM or SecOps role. A "SIEM Content Engineer" writes its detection rules. */
const NOT_SIEM_ROLE = [...NOT_TECHNOLOGY_LEAD.filter((word) => word !== 'content'), 'customer'];

/** #515: print and graphic design, not a website's. */
const NOT_WEB = ['print', 'printing', 'printed', 'graphic', 'graphics', 'packaging', 'signage'];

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
  // #1004: titles on dev's boards.
  ...['weld', 'welding', 'cable', 'substation', 'material', 'materials'],
];

/**
 * #1180: what a build engineer's title says when the build is software's. Without one it is mostly
 * who builds the product: "Build Engineer (Starship)", "Build Engineer, Castings".
 */
const SOFTWARE_BUILDS = [
  ...['software', 'sw', 'release', 'ci', 'cd', 'devops', 'pipeline', 'cloud', 'platform'],
  ...['infrastructure', 'linux', 'windows', 'macos', 'android', 'ios', 'mobile', 'web', 'game'],
  ...['compiler', 'jenkins', 'bazel', 'gradle', 'docker', 'kubernetes', 'aws', 'azure', 'gcp'],
  ...['python', 'java', 'c++', 'unreal', 'unity', 'firmware', 'embedded', 'developer', 'sdk'],
];

/** #1004: a building's fire safety. "Fire" alone is a product's name too ("Fire TV"). */
const FIRE_SAFETY = ['protection', 'safety', 'alarm', 'suppression', 'sprinkler'].map(
  (what) => `fire ${what}`,
);

/**
 * #1180, #1182: engineering that is not software's, unless the title also says software. Phrases
 * where a word alone names software teams too: "Bare Metal", "Supplier Platform", "Brand Safety".
 */
const HARDWARE_TEAMS = [
  ...['build engineer', 'cost engineer', 'component engineer', 'system safety'],
  ...['supplier development', 'supplier quality', 'product sourcing', 'launch and recovery'],
  ...['body metal', 'sheet metal', 'pcb', 'pcba', 'smt', 'npi', 'sustaining', 'mechanism'],
  'reactor',
];

/** What overrides them. "AI" is read as "artificial intelligence". */
const SAYS_SOFTWARE = [...SOFTWARE_BUILDS, 'artificial', 'ui', 'frontend'];

/** #1004: a nurse's "NOC" is the night shift. #1008: a chip's "NoC" is its network. */
const NOT_A_NOC = [
  ...['nurse', 'nursing', 'lpn', 'lvn', 'rn', 'cna', 'caregiver', 'carer'],
  // Not "soc" or "silicon": "NOC/SOC Technician", "NOC Technician, Silicon Valley".
  ...['rtl', 'asic', 'chip'],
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
/** The title tables' codes for a solutions or enterprise architect. */
const SOLUTIONS_ARCHITECT: Codes = { onet: '15-1299.08', isco: '2511' };
const IT_MANAGER: Codes = { onet: '11-3021.00', isco: '1330' };

/** Rules with the codes they stand for, where a rule names none of its own. */
const coded = (codes: Codes, ...list: Rule[]): Rule[] =>
  list.map((rule) => ({ ...codes, ...rule }));

/**
 * Step 2, in order: the first rule that matches decides. The narrower families come first,
 * so "Software Engineer in Test" is QA, "Machine Learning Software Engineer" data and "IT
 * Project Manager" TPM; the bare "IT" and "ICT" come after
 * every named role, and the roles of any field (#1192) last of all.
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
        'sw engineer in test',
        'sw development engineer in test',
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
      // #1184
      ...['servicenow', 'sap'].map((tech) => ({
        all: [tech, 'tester'],
        none: ['penetration', 'security'],
      })),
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
      {
        phrase: 'detection engineer',
        none: [
          'leak',
          'fire',
          'gas',
          'biological',
          'biodefense',
          'cbrn',
          'radiological',
          'explosive',
        ],
      },
      { phrase: 'iam engineer' },
      { phrase: 'identity and access' },
      { phrase: 'secure software' },
      { all: ['devsecops'] },
      // #1184
      { all: ['secdevops'] },
      // #1188: "mobile" is a guard's word, not beside a phone's system.
      {
        phrase: 'security engineer',
        none: NOT_CYBER.filter((word) => word !== 'mobile'),
        anyOf: ['android', 'ios'],
      },
      ...['cryptography', 'identity', 'identity governance', 'security tooling'].map((what) => ({
        phrase: `${what} engineer`,
        none: RUNS_A_TEAM,
      })),
      { phrase: 'security response engineer', none: [...NOT_CYBER_RESEARCH, ...RUNS_A_TEAM] },
      ...['operation', 'automation', 'research', 'assurance'].map((what) => ({
        phrase: `security ${what} engineer`,
        none: NOT_CYBER_RESEARCH,
      })),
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
      // #1005
      { phrase: 'computer network defense' },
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
      // #1194: cameras, alarms and dispatch are watched from one too.
      {
        phrase: 'security operations center',
        none: ['global', 'physical', 'operator', 'watch', 'officer', 'guard'],
      },
      {
        phrase: 'security operations center',
        anyOf: [
          ...['cyber', 'cybersecurity', 'information', 'siem'],
          ...['analyst', 'engineer', 'architect'],
        ],
      },
      { phrase: 'soc analyst' },
      // #398: the tools and the team of a security operations centre, beside who runs them.
      ...['siem', 'secops'].flatMap((what) =>
        ['analyst', 'engineer', 'architect', 'administrator', 'specialist', 'consultant'].map(
          (role) => ({ all: [what, role], none: NOT_SIEM_ROLE }),
        ),
      ),
      { phrase: 'security analyst', none: [...NOT_CYBER, 'guard'] },
      { phrase: 'threat intelligence' },
      { phrase: 'threat hunter' },
      // #1184
      { phrase: 'threat researcher', none: NOT_CYBER_RESEARCH },
      { phrase: 'threat research engineer', none: NOT_CYBER_RESEARCH },
      {
        phrase: 'threat detection',
        anyOf: ['engineer', 'analyst', 'architect'],
        none: NOT_CYBER_RESEARCH,
      },
      { phrase: 'security researcher', none: NOT_CYBER_RESEARCH },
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
      // #1184
      { phrase: 'genai engineer' },
      ...['automation', 'enablement', 'operation', 'application', 'product', 'reliability'].map(
        (what) => ({ phrase: `artificial intelligence ${what} engineer` }),
      ),
      { phrase: 'applied scientist', anyOf: ['llm', 'artificial', 'nlp', 'recommender'] },
      // #1190: the tables' "Research Engineer" is any field's; the words after it say whose.
      ...[
        ...['research engineer', 'research scientist', 'applied scientist', 'researcher'],
        'model engineer',
      ].map((phrase) => ({
        phrase,
        anyPhrase: SAYS_AI,
        none: NOT_AI_RESEARCH,
        noneOf: NOT_AI_RESEARCHER,
      })),
      { phrase: 'model engineer', anyOf: ['inference'], none: NOT_THE_ENGINEER },
      { phrase: 'inference engineer', none: [...NOT_THE_ENGINEER, 'serverless'] },
      ...['agent', 'performance', 'system'].map((what) => ({
        phrase: `artificial intelligence ${what} engineer`,
        none: NOT_THE_ENGINEER,
      })),
      { phrase: 'prompt engineer' },
      // #1188
      ...['platform architect', 'technical architect', 'agent developer'].map((role) => ({
        phrase: `artificial intelligence ${role}`,
      })),
      { phrase: 'artificial intelligence integration engineer' },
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
      { phrase: 'analytics lead', none: NOT_ANALYTICS_LEAD },
      ...builds('tableau'),
    ),
    ...coded(
      DATABASE_ADMINISTRATOR,
      { phrase: 'database administrator' },
      { phrase: 'database administration' },
      // #1184: beside a word of databases, as "DBA" is also "doing business as" and a degree.
      ...[
        'cloud',
        'sql',
        'postgresql',
        'postgres',
        'mysql',
        'oracle',
        'hana',
        'mongodb',
        'db2',
      ].map((what) => ({ all: [what, 'dba'] })),
      { phrase: 'database support engineer' },
      // #1186
      { phrase: 'dba engineer' },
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
      // #515 and the labelled set: a database's reliability engineer.
      { phrase: 'database reliability engineer' },
      // #1184
      ...['infra', 'api', 'visualization', 'operation'].map((what) => ({
        phrase: `data ${what} engineer`,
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
      // #1005
      { phrase: 'cloud system engineer' },
      // #1184
      ...['service', 'computing', 'performance', 'application', 'deployment'].map((what) => ({
        phrase: `cloud ${what} engineer`,
      })),
      ...['hpc', 'high performance computing'].flatMap((hpc) =>
        ['engineer', 'system engineer', 'cluster engineer'].map((role) => ({
          phrase: `${hpc} ${role}`,
        })),
      ),
      { phrase: 'observability engineer' },
      { phrase: 'platform monitoring engineer' },
      // #1188
      { phrase: 'platform operation engineer', none: [...NOT_COMPUTERS, ...RUNS_A_TEAM] },
      ...builds('vmware', 'ansible').map((rule) => ({ ...rule, none: NOT_TECHNOLOGY_LEAD })),
      ...['infrastructure reliability engineer', 'infrastructure operation engineer'].map(
        (phrase) => ({ phrase, none: [...NOT_COMPUTERS, ...NOT_COMPUTER_NETWORKS] }),
      ),
      { phrase: 'production engineer', anyOf: ['python', 'linux', 'kubernetes', 'devops'] },
      { phrase: 'cloud architect' },
      { phrase: 'cloud developer' },
      { phrase: 'cloud administrator' },
      { phrase: 'cloud infrastructure' },
      { phrase: 'cloud operations' },
      { phrase: 'cloud platform' },
      { phrase: 'platform engineer', none: NOT_COMPUTERS },
      { phrase: 'infrastructure engineer', none: NOT_COMPUTERS },
      { phrase: 'release engineer', none: ['design'] },
      { phrase: 'build engineer', none: ['tool'], anyOf: SOFTWARE_BUILDS },
      // A cloud solutions architect is cloud's; these come before the software rule for a
      // solutions architect (#379's scope ruling), and refuse nearly the same words (#566).
      ...['cloud', 'aws', 'azure', 'gcp'].map((cloud) => ({
        all: [cloud, 'solution', 'architect'],
        none: NOT_CLOUD_SOLUTIONS,
      })),
      ...builds('kubernetes', 'aws', 'azure', 'gcp', 'terraform', 'linux'),
    ),
    ...coded(
      NETWORK,
      { phrase: 'network engineer', none: NOT_DATA_NETWORKS },
      { phrase: 'network architect', none: NOT_DATA_NETWORKS },
      { phrase: 'noc engineer' },
      // #1005: the engineer only; a health plan has a "Network Operations Manager".
      ...[
        'network operation engineer',
        'network automation engineer',
        'network reliability engineer',
      ].map((phrase) => ({
        phrase,
        none: [...NOT_DATA_NETWORKS, ...NOT_COMPUTER_NETWORKS],
      })),
    ),
    ...coded(
      NETWORK_SUPPORT,
      { phrase: 'cloud support engineer' },
      // #1005
      { phrase: 'cloud support specialist' },
    ),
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
      // #515: what the "Web Designer" name misses; a bare one is the name's (0.95 sure).
      ...['staff web designer', 'web design engineer'].map((phrase) => ({ phrase, none: NOT_WEB })),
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
      // #1005
      { phrase: 'network operation technician', none: NOT_DATA_NETWORKS },
      { all: ['noc'], none: NOT_A_NOC },
    ),
    ...coded(
      SYSTEMS_ADMINISTRATOR,
      { phrase: 'system administrator' },
      { phrase: 'server administrator' },
      { phrase: 'salesforce administrator' },
      { phrase: 'servicenow administrator' },
      // #1184
      { phrase: 'sys admin' },
      { phrase: 'basis administrator' },
      { phrase: 'desktop system engineer' },
      ...['linux', 'unix', 'windows', 'vmware', 'citrix', 'office 365', 'm365'].map((tech) => ({
        all: [tech, 'administrator'],
      })),
      { phrase: 'active directory' },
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
      // #1184: a bare "Mobile Engineer" may drive to the machines they mend.
      {
        phrase: 'mobile engineer',
        anyOf: ['ios', 'android', 'flutter', 'react', 'kotlin', 'swift'],
      },
      {
        phrase: 'forward deployed engineer',
        none: ['partner', 'alliance', 'coordinator'],
        noneOf: ['program manager', 'project manager', 'operation manager'],
      },
      { phrase: 'compiler engineer' },
      { phrase: 'compiler developer' },
      { phrase: 'developer experience engineer' },
      { phrase: 'low latency developer' },
      { phrase: 'trading system engineer' },
      { phrase: 'trading system developer' },
      { phrase: 'cno developer' },
      // #1188
      ...builds('drupal', 'magento', 'shopify', 'servicenow', 'powerbuilder').map((rule) => ({
        ...rule,
        none: NOT_TECHNOLOGY_LEAD,
        noneOf: ['business developer'],
      })),
      // A game's: who codes how its characters act.
      { phrase: 'artificial intelligence programmer' },
      { phrase: 'edi developer' },
      { phrase: 'o365 developer' },
      { phrase: 'ui programmer' },
      { phrase: 'mobile programmer' },
      { phrase: 'gameplay system programmer' },
      ...['sw engineer', 'sw development engineer', 'sw dev engineer'].map((phrase) => ({
        phrase,
      })),
      // A team written after "Engineer" is read before it: "Staff Engineer, Storage".
      ...['storage', 'storage service', 'storage operation'].map((what) => ({
        phrase: `${what} engineer`,
        none: NOT_COMPUTER_STORAGE,
      })),
      ...[
        ...['api', 'middleware', 'distributed system', 'growth', 'payment', 'kernel'],
        ...['query execution', 'serverless inference', 'enterprise browser', 'web gateway'],
        ...['compute service', 'compute foundation'],
      ].map((what) => ({ phrase: `${what} engineer`, none: NOT_SOFTWARE_TEAM })),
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
      // #1005: a game's programmers. A "Graphics Engineer" may build chips, an artist's team too.
      ...['gameplay', 'graphics', 'rendering', 'engine'].map((what) => ({
        phrase: `${what} programmer`,
        none: ['cnc'],
      })),
      { phrase: 'gameplay engineer' },
      { phrase: 'software integration engineer' },
      { phrase: 'integration developer', none: NOT_TECHNOLOGY_LEAD },
      { phrase: 'quantitative developer' },
      { phrase: 'quant developer' },
      { phrase: 'tech lead' },
      { phrase: 'developer advocate' },
      { phrase: 'developer relation' },
      // #515: a developer builds software; an AR or VR engineer may build optics or displays.
      ...['mixed reality', 'augmented reality', 'virtual reality', 'xr'].map((what) => ({
        phrase: `${what} developer`,
        none: [
          ...['optic', 'optics', 'optical', 'display', 'displays', 'waveguide', 'photonic'],
          'photonics',
        ],
      })),
      // A company's own business applications, built and run by its IT team.
      ...['business system', 'enterprise application', 'people system'].flatMap((what) =>
        ['engineer', 'developer'].map((role) => ({
          phrase: `${what} ${role}`,
          none: NOT_COMPANY_SYSTEMS,
        })),
      ),
      { all: ['software', 'solution', 'architect'] },
      // #379's scope ruling: after the cloud rules, so a cloud solutions architect stays cloud's.
      // An architect has the title tables' architect codes, as "AWS Solutions Architect" has.
      {
        phrase: 'solution architect',
        none: [...NOT_SOFTWARE_SOLUTIONS, ...OTHER_FAMILY_SOLUTIONS],
        ...SOLUTIONS_ARCHITECT,
      },
      ...['architect', 'technical architect'].map((role) => ({
        phrase: `professional service ${role}`,
        none: [...NOT_SOFTWARE_SOLUTIONS, ...OTHER_FAMILY_SOLUTIONS],
        ...SOLUTIONS_ARCHITECT,
      })),
      {
        phrase: 'professional service engineer',
        none: [...NOT_SOFTWARE_SOLUTIONS, ...OTHER_FAMILY_SOLUTIONS],
      },
      // #398: a technical lead of a named technology, and the consultant who sets it up (India's
      // "Techno-Functional Consultant"). A bare "Technical Lead" leads any field's work.
      ...NAMED_TECHNOLOGIES.flatMap((tech) => [
        { all: [...tech, 'technical', 'lead'], none: [...NOT_TECHNOLOGY_LEAD, 'architect'] },
        {
          all: [...tech, 'functional', 'consultant'],
          none: NOT_TECHNOLOGY_LEAD,
          ...SYSTEMS_ANALYST,
        },
      ]),
      // #1005: a developer of a named technology, with its module between ("Oracle ERP Technical
      // Developer"). Java's and Salesforce's come from the plain rules below.
      ...[...NAMED_TECHNOLOGIES, ['ms', 'dynamics'], ['power', 'platform']].map((tech) => ({
        all: [...tech, 'developer'],
        none: NOT_TECHNOLOGY_LEAD,
        // The phrase only: "E-Business Suite" and "Business Central" are products.
        noneOf: ['business developer'],
      })),
      // #379: an architect of a named technology.
      ...NAMED_TECHNOLOGIES.flatMap((tech) => [
        {
          all: [...tech, 'architect'],
          none: [...NOT_TECHNOLOGY_ARCHITECT, 'solution'],
          ...SOLUTIONS_ARCHITECT,
        },
        // A solutions architect of another family is left out, as without the technology.
        {
          all: [...tech, 'solution', 'architect'],
          none: [...NOT_TECHNOLOGY_ARCHITECT, ...OTHER_FAMILY_SOLUTIONS, 'field'],
          ...SOLUTIONS_ARCHITECT,
        },
      ]),
      // Products with "Business" in their name.
      ...[
        ['sap', 'business', 'technology', 'platform'],
        ['sap', 'business', 'object'],
        ['oracle', 'business', 'suite'],
      ].map((product) => ({
        all: [...product, 'architect'],
        none: NOT_TECHNOLOGY_ARCHITECT.filter((word) => word !== 'business'),
        ...SOLUTIONS_ARCHITECT,
      })),
      // Next to the role only: the dot is not read, and a "Net Zero Architect" is no developer.
      ...['architect', 'technical architect', 'solution architect', 'application architect'].map(
        (role) => ({
          phrase: `.net ${role}`,
          none: NOT_TECHNOLOGY_ARCHITECT,
          ...SOLUTIONS_ARCHITECT,
        }),
      ),
      // IT or ICT and a role that builds software, before the bare words below.
      ...['it', 'ict'].flatMap((it) =>
        ['developer', 'programmer', 'architect'].map((role) => ({ all: [it, role] })),
      ),
      { phrase: 'sap consultant' },
      // #1184: with its module between.
      { all: ['sap', 'consultant'], none: NOT_TECHNOLOGY_LEAD },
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
    // #1184
    ...coded(SYSTEMS_ANALYST, { all: ['servicenow', 'analyst'] }),
    ...coded(BLOCKCHAIN, ...builds('blockchain'), { all: ['blockchain', 'architect'] }),
    ...coded(
      SOFTWARE,
      // A developer whose language comes after a comma: "Market Access Developer - C++".
      {
        all: ['developer'],
        anyOf: ['c++', 'c#', 'java', 'python', 'javascript', 'typescript', 'golang', 'kotlin'],
        none: [...NOT_TECHNOLOGY_LEAD, 'course', 'instructional', 'test'],
        noneOf: ['business developer'],
      },
    ),
    // #379's ruling, the narrow option. Not a bare director, head or VP of engineering, a chief
    // engineer, an "Engineering Lead", or a bare staff or principal engineer: those say
    // nothing of software.
    ...coded(
      IT_MANAGER,
      ...['engineering manager', 'engineering team lead', 'engineering team leader'].flatMap(
        (phrase) => {
          const rule = { phrase, none: NOT_SOFTWARE_ENGINEERING };
          return [
            { ...rule, noneOf: [...FIRE_SAFETY, ...HARDWARE_TEAMS] },
            { ...rule, noneOf: FIRE_SAFETY, anyOf: SAYS_SOFTWARE },
          ];
        },
      ),
    ),
  ),
  // The bare words, after every named role: "IT Analyst", "Director, IT", "ICT Consultant". Not a shop
  // that sells computers, nor "Do It Yourself".
  ...rules(
    'it-support',
    ...['information technology', 'ict', 'it'].map((words) => ({
      phrase: words,
      none: ['shop', 'store', 'superstore', 'retail', 'yourself', 'italian', 'commercial'],
    })),
  ),
  // #1192: the role is any field's, and the words beside it say it is software's. After every
  // other rule, so a title that one of them reads keeps its family and its codes.
  ...rules(
    'software',
    ...coded(
      SOFTWARE,
      {
        phrase: 'product engineer',
        anyPhrase: [
          ...['software', 'backend', 'frontend', 'full stack', 'api', 'kubernetes', 'mobile'],
          ...['artificial intelligence', 'data science', 'web development', 'saas'],
          'cloud automation',
        ],
        none: NOT_SOFTWARE_WORK,
      },
      { phrase: 'app engineer', none: [...NOT_SOFTWARE_WORK, 'automation'] },
      { phrase: 'platform developer', none: NOT_SOFTWARE_WORK, noneOf: ['business developer'] },
      { phrase: 'developer tooling engineer', none: NOT_COMPUTER_WORK },
      ...['integration engineer', 'integration architect'].map((phrase) => ({
        phrase,
        anyPhrase: ['workday', 'oracle', 'netsuite', 'salesforce', 'sap', 'mulesoft'],
        none:
          phrase === 'integration architect'
            ? [...NOT_TECHNOLOGY_ARCHITECT, ...NOT_COMPUTER_WORK, ...NOT_COMPANY_SYSTEMS]
            : [...NOT_COMPUTER_WORK, ...NOT_COMPANY_SYSTEMS, ...HARDWARE_WORK, 'server', 'gpu'],
        ...(phrase === 'integration architect' ? SOLUTIONS_ARCHITECT : {}),
      })),
    ),
  ),
  ...rules(
    'data',
    ...coded(DATA_ENGINEERING, {
      phrase: 'data integration engineer',
      none: [...NOT_COMPUTER_WORK, 'avionics', 'flight', 'vehicle', 'scada', 'plc'],
    }),
    ...coded(DATA_SCIENCE, {
      phrase: 'autonomy engineer',
      anyPhrase: ['deep learning', 'machine learning', 'computer vision'],
      none: NOT_THE_ENGINEER,
    }),
  ),
  ...rules(
    'cloud',
    ...coded(
      SYSTEMS_ENGINEER,
      { phrase: 'cloud infra engineer', none: NOT_COMPUTER_WORK },
      {
        phrase: 'system engineer',
        anyPhrase: ['linux', 'kubernetes', 'devops', 'network automation'],
        none: [...[...NOT_COMPUTER_WORK, ...NOT_COMPANY_SYSTEMS, ...HARDWARE_WORK], 'security'],
      },
    ),
  ),
  ...rules(
    'security',
    ...coded(SECURITY_ENGINEER, {
      phrase: 'endpoint security developer',
      none: NOT_TECHNOLOGY_LEAD,
    }),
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
  // #515.
  ...['web', 'database', 'xr', 'mixed reality', 'augmented reality', 'virtual reality'],
  // Level phrases are read as written, not made singular: both forms.
  ...['business system', 'enterprise application', 'people system'],
  ...['business systems', 'enterprise applications', 'people systems'],
  // #799: real titles that had no level.
  ...['technical program', 'technical product', 'technical project', 'forward deployed'],
  ...['solution architect', 'solutions architect', 'embedded', 'firmware', 'flight software'],
  ...['ai', 'computer vision', 'robotics', 'analytics', 'business intelligence'],
  ...['devops', 'client platform', 'observability', 'kubernetes', 'aws', 'hpc', 'gpu'],
  ...['application security', 'information security', 'enterprise security', 'cyber', 'iam'],
  ...['offensive security', 'corporate security', 'systems security', 'mission software'],
  ...['ux', 'user researcher', 'front end', 'back end', 'salesforce'],
];

/** The roles "Staff" is a level of wherever it starts the title (#892). */
const STAFF_ROLES = [
  ...['engineer', 'developer', 'scientist', 'designer', 'architect', 'analyst', 'researcher'],
  'manager',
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
  // #1194
  { phrase: 'Members of Technical Staff' },
  { phrase: 'Member of the Technical Staff' },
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
  // Here and not in `spellings`, which would change the fields these titles get too.
  ...STAFF_BEFORE.map((role) => ({
    phrase: `Senior Staff+ ${role}`,
    level: 'principal' as const,
  })),
  ...STAFF_BEFORE.map((role) => ({ phrase: `Staff+ ${role}`, level: 'lead' as const })),
  // #1194: "Product Manager (Staff level)".
  { phrase: 'Engineer Staff level', level: 'lead' },
  { phrase: 'Manager Staff level', level: 'lead' },
  { phrase: 'Module Lead', level: 'lead' },
  { phrase: 'Fresher', level: 'junior' },
  // Any other IT role a title starts with "Staff" before (#892): "Staff Spacecraft Platform
  // Engineer", "Staff C++ Software Engineer". Last, so the lists above decide first.
  // Only before a role of the ladder: "Staff IT Technician" is the IT team's staff.
  { phrase: 'Senior Staff', level: 'principal', first: true, roles: STAFF_ROLES },
  { phrase: 'Staff', level: 'lead', first: true, roles: STAFF_ROLES },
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
    backendengineers: 'backend engineers',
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
  hints: IT_HINTS,
  levels: IT_LEVELS,
};
