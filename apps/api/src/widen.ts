import { IT_CLEARANCES } from '@jobdeputy/catalog/classify';
import { ANY_CLEARANCE, askedSkills } from './asked-skills.js';
import { NO_FIELD as CATALOG_NO_FIELD, CONTRACT, LINKS, TEMPORARY_WORK } from './catalog-search.js';
import {
  eitherPlace,
  HURRY_END,
  isAnyTechJob,
  isFullJob,
  placeLast,
  readWish,
  SAID,
} from './typed-wish.js';

/**
 * #986: "paid", "paid or unpaid" and a student's visa before an internship: no title says them.
 * "Paid search" and "CPT coding" are the work itself, and "unpaid" alone is not left out.
 */
const PAID = 'paid(?! (?:search|social|media|ads?|advertising|acquisition)\\b)';
const VISA_OF_STUDENTS =
  '(?:f-?1|cpt|opt)\\b(?! (?:cod(?:ing|ers?)|billing|medical)\\b)(?: students?\\b)?(?: visas?\\b)?(?! sponsor)';
const UNSAID_OF_INTERNSHIPS = new RegExp(
  `,? ?\\b(?:unpaid(?: or | ?/ ?)${PAID}|${PAID}(?:(?: or | ?/ ?)unpaid)?|${VISA_OF_STUDENTS}(?:(?: or | and | ?/ ?)${VISA_OF_STUDENTS})?)(?= (?:[\\w-]{1,20} ){0,4}intern(?:s|ships?)?\\b)`,
  'gi',
);
/**
 * #989: every job here is an IT job, so "IT" or "tech" beside an industry adds nothing. Not of
 * "automotive tech", a mechanic.
 */
const INDUSTRY =
  '(?:(?:federal |us )?government|federal|public sector|health ?care|financ(?:e|ial)|banking|insurance|defen[cs]e|education|retail|pharma|energy|aerospace)';
const IT = '(?:information\\s+technology|it|tech|technology)';
const PLAIN_FILTER = '(?:remote|hybrid|on-?site|(?:full|part)[- ]time|entry[- ]level)';
/** Nothing more of the job's own name, as in "healthcare IT remote support". */
const JOB_ENDED = `(?=(?:\\s+${PLAIN_FILTER}){0,3}(?:\\s*(?:,|$)|\\s+(?:in|near)\\b))`;
const JOBS_WORD = '(?:jobs?|roles?|positions?|careers?)\\b';
/** #992: "in the tech industry", "in this industry": every job here is in it. */
const OUR_INDUSTRY = new RegExp(
  `\\s+in\\s+(?:(?:the|this)|(?:(?:the|this)\\s+)?(?:${IT}|software))\\s+(?:industry|sector)\\b`,
  'gi',
);
/** A word of an industry's name. */
const NAMED = '(?!(?:in|the|this|public|private)\\b)[\\w-]{1,20}';
const IT_OF_INDUSTRY: readonly (readonly [RegExp, string])[] = [
  // #992: "in the defense industry". Titles do say "Public Sector".
  [OUR_INDUSTRY, ''],
  // #1057: titles say "game". Not "at Microsoft Gaming".
  [
    /(?<!\bat (?:[\w&.'-]+ ){1,3})\b(?:(?:in|for|at) (?:(?:an?|the) )?)?(?:video[ -]?gam(?:es?|ing)|gaming)\b(?: (?:industry|sector|compan(?:y|ies)|studios?))?/gi,
    'game',
  ],
  [
    new RegExp(`\\bin\\s+(?:the\\s+)?(${NAMED}(?:\\s+${NAMED})?)\\s+(?:industry|sector)\\b`, 'gi'),
    'in $1',
  ],
  [
    new RegExp(`(?<![\\w-])(${INDUSTRY})\\s+${IT}(?:(?=\\s+${JOBS_WORD})|${JOB_ENDED})`, 'gi'),
    '$1',
  ],
  // Not "health tech jobs in government", which asks for more.
  [
    new RegExp(
      `(?<=^\\s*|(?<![\\w-])(?:${PLAIN_FILTER}|senior|junior)\\s+)${IT}\\s+(${JOBS_WORD})\\s+in\\s+(?:the\\s+)?(${INDUSTRY})${JOB_ENDED}`,
      'gi',
    ),
    '$2 $1',
  ],
];
/** #999: the kind of employer, one or more: "at a FAANG or Fortune 500 company". */
const KIND_OF_EMPLOYER =
  '(?:(?:faang|maang|big[ -]tech|fortune[ -](?:50|100|500|1000)|yc|y combinator)(?: (?:compan(?:y|ies)|start-?ups?))?|(?:(?:top|good) )?(?:mncs?|(?:product|service)[ -]based)(?: compan(?:y|ies))?|(?:top|best)(?: tech)? compan(?:y|ies)|(?:early[ -]stage )?start-?ups?)\\b';
const KINDS_OF_EMPLOYER = new RegExp(
  `,? ?\\b(?:(?:at|in|for)(?: an?| the)? )?${KIND_OF_EMPLOYER}(?:(?:,? (?:or|and) | ?[/,] ?)(?:an? )?${KIND_OF_EMPLOYER}){0,3}`,
  'gi',
);
/**
 * #999: what it pays beside the salary, said last after who does the job. "Compensation and
 * benefits analyst" and "home equity" are the work itself.
 */
const BENEFIT =
  '(?:(?:(?:good|great|best|full) )?benefits|unlimited (?:pto|vacation)|equity|stock options)';
const BENEFITS_SAID = `${BENEFIT}(?:(?:,? and |, ?| )${BENEFIT}){0,2}\\b`;
const BENEFITS = new RegExp(
  `,? with ${BENEFITS_SAID}(?! (?:admin\\w*|analy\\w*|manage\\w*|research\\w*|experience|knowledge|and)\\b)|(?<=\\b(?:engineer|developer|analyst|designer|manager|scientist|architect|administrator|technician|specialist|tester|job|role|remote|intern|internship)s?),? ${BENEFITS_SAID}(?=\\s*(?:,|$)| (?:in|near|${PLAIN_FILTER})\\b)`,
  'gi',
);
/** As before one, above: "internship paid or unpaid", but not "intern paid social". */
const PAID_AFTER = new RegExp(
  `(?<=\\bintern(?:s|ships?)?),? (?:unpaid(?: or | ?/ ?)${PAID}|${PAID}(?:(?: or | ?/ ?)unpaid)?)\\b`,
  'gi',
);
/** #945, #1053: a right to work. "In the US citizens only" keeps its country. */
const RIGHT_TO_WORK = [
  String.raw`(?<!\bin (?:the )?)(?:us |u\.s\. )?permanent residents?`,
  'green ?card holders?',
  String.raw`(?<!\b(?:in (?:the )?|non[- ]))(?:us|u\.s\.) citizens?`,
  String.raw`(?<=\bin (?:the )?(?:us|u\.s\.) )citizens?`,
  String.raw`(?<!\bnon[- ](?:(?:us|u\.s\.) )?)citizens?(?= only\b)`,
].join('|');
const WHO_ASKS = new RegExp(
  String.raw`,? ?\b(?:(?:not an?|as|for)(?: an?)? )?(?:${RIGHT_TO_WORK})\b(?:(?: or | and | ?/ ?)(?:an? )?(?:${RIGHT_TO_WORK})\b)*(?: only\b)?`,
  'gi',
);
/**
 * #1131: said of the pay or of applying, at the end of a line or of its work: "engineer salary in
 * Seattle", "average salary for a data analyst". Not the work of a "salary analyst".
 */
const PAY_SAID =
  '(?:(?:average|high|higher|good|great|best|top|competitive) )?salar(?:y|ies)(?: ranges?)?(?: and benefits)?|(?:high|higher|good|great|better|competitive) pay|pay (?:ranges?|scales?|rates?)';
const APPLYING_SAID = 'apply(?: (?:now|online|here|today))?|job descriptions?';
const NO_WORK_AFTER =
  '(?=,|$| (?:in|near|remote|hybrid|on-?site|full|part|contract|entry|junior|mid|senior)\\b)';
const APPLYING = [
  // Either: "contract or direct hire". Not who wants none: "no direct hire".
  new RegExp(`,? contract(?: or | ?/ ?)direct[ -]hires?${NO_WORK_AFTER}`, 'gi'),
  // "Contract to direct hire", but "Salem, OR" is a place.
  new RegExp(
    `(?<!\\b[Nn](?:o|ot|on)),? (?:(?:or|and|to) )?[Dd]irect[ -][Hh]ires?${NO_WORK_AFTER}`,
    'g',
  ),
  new RegExp(`,? (?:${APPLYING_SAID})${NO_WORK_AFTER}`, 'gi'),
];
const PAY = [
  new RegExp(`,? (?:with (?:an? )?)?(?:${PAY_SAID})${NO_WORK_AFTER}`, 'gi'),
  // "Software engineer salary New York".
  new RegExp(
    `(?<=\\b(?:engineer|developer|programmer|analyst|designer|manager|scientist|architect|administrator|technician|specialist|tester|consultant|intern)s?) (?:${PAY_SAID})(?= (?!(?:ranges?|and|surveys?|planning|benchmark\\w*|admin\\w*|analysis)\\b))`,
    'gi',
  ),
];
/** Said first: "average salary for a data analyst", "apply now software engineer". */
const PAY_FIRST = new RegExp(
  `^(?:${PAY_SAID}|${APPLYING_SAID}|direct hire)(?: (?:for|to|as|of))?(?: an?)? (?=\\S+ \\S)`,
  'i',
);
/** "Salary 150000", "150k salary": the word says what the number is, so it stays. */
const HAS_AMOUNT = /[$£€₹]|\d,\d{3}|\b(?!20\d\d\b)\d{4,}|\d ?(?:k|l|lpa|lakhs?|crores?)\b/i;
/** #1131: the line without words about the pay or about applying. */
function withoutPay(line: string, home: readonly string[]): string {
  const after = line.replace(PAY_FIRST, '');
  // Only a job we know: a "salary survey analyst" and "Apply Digital" are the words themselves.
  if (after !== line) return isFullJob(readWish(after, home).call.query ?? '') ? after : line;
  if (new RegExp(`^(?:${PAY_SAID}|${APPLYING_SAID})\\b`, 'i').test(line)) return line;
  const words = HAS_AMOUNT.test(line.replace(/\b401 ?\(?k\b/gi, ''))
    ? APPLYING
    : [...APPLYING, ...PAY];
  return words.reduce((left, one) => left.replace(one, ''), line).trim();
}
/** #1132: "engineer opportunities in Texas" are jobs. Not "business" or "exciting opportunities". */
const OPPORTUNITIES =
  /(?<=\S)(?<!\b(?:equal|business|sales|investment|growth|market|new|great|good|best|better|exciting|amazing|other|more|any|all|the|^remote|jobs?|careers?|work|employment)) (?:(?:jobs?|careers?|work|employment) )?(?:opportunities\b|opportunity(?=,|$| (?:in|near|nearby|remote|hybrid|on-?site)\b))(?! (?:manage\w*|analy\w*|assess\w*))/gi;
const LAST_SAID =
  "(?:nearby|in my (?:area|city|town)|latest|urgent|(?:(?:i am|i['’]m) )?(?:(?:willing|able|ready|open|happy) to (?:relocate|relocation|move)|will relocate|relocation (?:package|offered|provided))|(?:with )?(?:401 ?\\(?k\\)?|flexible (?:hours|schedule)))";
/** #1132: where the job has been said. Not who is "not willing to relocate". */
const SAID_AFTER = new RegExp(
  `(?<=\\S)(?<!\\b(?:not|no|never|without)(?: \\w+)?),? (?:and )?(?:who (?:is|are) )?${LAST_SAID}(?:(?:,? and|,)? ${LAST_SAID}){0,3}${NO_WORK_AFTER}`,
  'gi',
);
/** What a person says of themselves or the employer, which no job lists. */
const UNLISTED = [
  // "5+ years of experience", "0-2 yrs exp", "3 yoe".
  /(?:,? ?\b(?:with|and|requir(?:es|ing))(?: an?)?)?(?:,? ?\b(?:(?<!\b(?:user|customer|client|guest|patient|employee|member|digital|developer|product|candidate) )experience|minimum(?: of)?|min|at least|over|more than)){0,2} ?\b\d{1,2}(?:\.\d)?\+?(?: ?(?:-|–|to) ?\d{1,2}(?:\.\d)?\+?)? ?(?:years?|yrs?|yoe)\b['’]?(?: of)?(?: (?:(?:work|professional|relevant|industry) )?(?:experience|exp)\b)?(?: (?:required|needed|minimum|min)\b)?/gi,
  /,? ?\b(?:with )?(?:no|without an?|without) (?:college |cs |university )?degree\b(?: (?:required|needed)\b)?/gi,
  KINDS_OF_EMPLOYER,
  // #937: "anywhere in the US" keeps its country. Nationwide is an employer too.
  /,? ?\b(?:anywhere|(?<!\b(?:at|for|with|by) )nation-?wide(?! (?:insurance|mutual|building|financial|bank)\b)|country-?wide)\b/gi,
  // #945: what a person is, not the job. Before "only" is taken.
  WHO_ASKS,
  // #954: "remote US only", "Seattle only".
  /(?<!\bread[ -]?) ?\bonly\b/gi,
  // #1053: the person needs none, so any job will do.
  /,? ?\b(?:with )?(?:no|without|(?:(?:and )?(?:i|we) )?(?:don['’]?t|do not) need|not needing) (?:any )?(?:(?:visa|h-?1b|work) )?sponsorship(?: (?:needed|required|necessary))?\b/gi,
  // #1054: "engineers wanted", "jobs that pay well", "at big companies".
  /,? ?\b(?<!\bhelp )(?:urgently )?(?:wanted|needed|required)(?=\s*(?:,|$)| (?:in|near|remote|hybrid|on-?site|full|part|contract)\b)/gi,
  /(?<=\b(?:engineer|developer|programmer|analyst|designer|manager|scientist|architect|administrator|technician|specialist|tester|intern)s?),? (?:urgently )?(?:wanted|needed)\b/gi,
  /,? ?\b(?:that |which )?pay(?:s|ing)? (?:well|good|the most|a lot)\b/gi,
  /,? ?\b(?:(?:at|in|for|with) (?:an? )?)?(?:big|large|small|mid(?:dle)?[- ]?sized?|medium(?:[- ]sized)?|well[- ]known|famous|good|great) (?:companies|company|employers?|firms?)\b/gi,
  // #942: "High paying" names no amount.
  /,? ?\b(?:(?:high|highest|best|top|good|well)[- ](?:paying|paid))\b/gi,
  // Not "at Worldwide Express", an employer.
  /,? ?\b(?:(?<=\b[Rr]emote,? )[Ww]orld-?wide\b(?! \p{Lu})|(?<!\b(?:at|for|with|by) )[Ww]orld-?wide(?= [Rr]emote\b|\s*$))/gu,
  /,? ?\b(?:with )?walk[- ]?ins?(?: (?:interviews?|drives?))?\s*$/gi,
  /,? ?\b(?:with )?(?:(?:easy|quick|one[- ]click) apply|(?:immediate|urgent) (?:start|hire|hiring|joiners?)|hiring immediately)\b/gi,
  /,? ?\b(?:(?:with|no|without) )?(?:an? )?(?:masters?|master['’]s|bachelors?|bachelor['’]s|college|university|graduate|associates?|associate['’]s)(?:(?: or (?:an? )?| ?\/ ?| and )(?:masters?|master['’]s|bachelors?|bachelor['’]s|college|university|graduate|associates?|associate['’]s)){0,2} degree\b(?: (?:required|needed|preferred)\b)?/gi,
  /,? ?\b(?:with )?(?:no|without an?|without) (?:security )?clearance\b(?: (?:required|needed)\b)?/gi,
  /,? ?\b(?:self[- ]taught|career[- ]chang(?:e|er|ers|ing))\b/gi,
  // #999: who is asking. Not the work of a "veteran affairs analyst".
  /,? ?\b(?:for (?:military )?veterans|veterans?[- ]friendly|military[- ]friendly|(?:for )?women in (?:tech|stem)|for women)\b(?!['’]| (?:affairs|health\w*|services?|benefits)\b)/gi,
  BENEFITS,
  PAID_AFTER,
  UNSAID_OF_INTERNSHIPS,
];
/** "Posted today", "in the last 24 hours": the newest come first anyway. Not "USA Today". */
const POSTED =
  // "Posted today", "in the last 24 hours"; not "USA Today".
  /,? ?\b(?:(?:posted|added|listed) )?(?:(?<!\busa )today|yesterday|(?:in |within )?(?:the )?(?:this|last|past) (?:\d{1,3} |few )?(?:hours?|days?|weeks?|months?))\b/gi;
/**
 * #937: a student visa's right to work. CPT alone is a list of medical codes: "CPT auditor".
 */
const STUDENT_VISA =
  /,? ?\b(?:(?:(?:for|on|with) )?(?:f-?1 )?(?:stem )?opt\b(?: ?(?:\/|or|and) ?cpt\b)?|(?:(?:for|on) (?:f-?1 )?|f-?1 )cpt\b(?: ?(?:\/|or|and) ?(?:stem )?opt\b)?|cpt ?(?:\/|or|and) ?(?:stem )?opt\b|cpt(?= (?:students?|visas?)\b))(?: (?:students?|visas?|candidates?|friendly|holders?)\b)?(?![ -](?:cod\w*|out)\b)(?!-in\b| in$)/gi;
const NO_EXPERIENCE =
  /,? ?\b(?:with )?(?:no|without|zero)(?: (?:prior|previous|work))? experience\b(?: (?:required|needed)\b)?/i;
/** #929: other names for a job's level, its kind of contract and the work. */
const STARTERS =
  '(?:(?:new|recent|fresh|college|university|boot ?camp) ){0,2}(?:freshers?|graduates?|grads?|trainees?)\\b(?! (?:programs?|programmes?|schools?|teaching|research\\w*|students?|assistants?|admissions?|degrees?|levels?|certificat\\w*)\\b)';
const CONTRACTS = `(?:freelance(?:rs?)?|(?:(?:inside|outside)(?:(?: or | ?/ ?)(?:inside|outside))?(?: of)? )?ir35|c2c|c2h|corp[- ]to[- ]corp|1099|contract[- ]to[- ](?:hire|perm(?:anent)?)|temp[- ]to[- ](?:hire|perm(?:anent)?)|(?<!\\b(?:high|low)[ -])temp(?:orary)?(?! ${TEMPORARY_WORK}))\\b`;
/**
 * Every one said: "C2C or 1099", "fresher graduate"; with the word that joins them to another
 * thing asked for: "part time or freelance".
 */
const all = (words: string) =>
  new RegExp(
    `(,? ?\\b(?:or|and) |,? ?/ ?)?,? ?\\b(?:(?<!\\b(?:looking|searching|hunting) )(?:for|on|as)(?: an?)? )?${words}(?: only\\b)?(?: ?(?:or |/|, ?|and )?${words}(?: only\\b)?){0,3}( ?/ ?| (?:or|and)\\b)?`,
    'gi',
  );
const OR = '(?: ?/ ?|, ?| (?:or|and) )';
/** The filters' own word beside a new one says it twice: "freelance or contract". */
const once = (known: string, words: string): [RegExp, string][] => [
  [new RegExp(`\\b(?:${known})${OR}(?=${words})`, 'gi'), ''],
  [new RegExp(`\\b(${words})${OR}(?:${known})\\b(?![- ]to\\b)`, 'gi'), '$1'],
];
const SAID_TWICE = [
  ...once(
    'junior|jr\\.?|entry[- ]level|(?:no|without|zero)(?: (?:prior|previous|work))? experience',
    STARTERS,
  ),
  ...once('contract(?:or|ing)?', CONTRACTS),
];
const STARTER = all(STARTERS);
const ON_CONTRACT = new RegExp(`\\b${CONTRACTS}`, 'i');
/** "W2" says nothing of the job itself. */
const HIRED_AS = all(`(?:${CONTRACTS}|w-?2\\b)`);
const PROGRAMMER = /\b(?:computer |software )?(?:programmer analyst|programmer|coder)(s?)\b/gi;
/** "No C2C or 1099", "no freshers": left out, and not asked for. */
const REFUSED = `(?:${CONTRACTS}|w-?2\\b|${STARTERS})`;
const RULED_OUT = new RegExp(
  `,? ?\\b(?:no|not|non|without)[ -](?:(?:on|for|as) )?(?:an? )?(?:(?:contract(?:or|ing)?|junior|jr|entry[- ]level)(?: ?/ ?| or ))?${REFUSED}(?:(?: ?/ ?| or |,? and |, ?)(?:no )?${REFUSED}(?! only\\b)|(?: ?/ ?| or )(?:contract(?:or|ing)?|junior|entry[- ]level)\\b(?! only\\b)){0,3}`,
  'gi',
);
/** What may stand on the other side of "or": "part time or freelance". */
const OTHER_SIDE = '(?:(?:part|full)[- ]time|remote|hybrid|on-?site|senior|mid[- ]level)';
/** Either will do, and no filter asks for the other: "freelance or permanent". */
const EITHER = new RegExp(
  `,? ?\\b(?:(?:permanent|experienced)(?: ?/ ?| or )${REFUSED}|${REFUSED}(?: ?/ ?| or )(?:permanent|experienced)\\b)`,
  'gi',
);
const SIDE_BEFORE = new RegExp(`\\b${OTHER_SIDE}$`, 'i');
const SIDE_AFTER = new RegExp(`^ ?${OTHER_SIDE}\\b`, 'i');
const ONLY = /\b(contract|(?:part|full)[- ]time|remote|junior|entry[- ]level) only\b/gi;
/** Words before "programmer" that name no field: "senior programmer" is a software developer. */
const NO_FIELD =
  /^(?:\s|,|senior|sr\.?|junior|jr\.?|lead|principal|staff|remote|hybrid|on[- ]?site|(?:part|full)[- ]?time|mid(?:dle)?[- ]?level|intern(?:ship)?|entry[- ]level|contract|looking for|an?\b|jobs? (?:for|as))*$/i;
/** Whose programmers and coders write no software: "medical coder", "CNC programmer". */
const OTHER_TRADE =
  /\b(?:medical|clinical|billing|records|hcc|icd(?:-?10)?|cpc|cpt|inpatient|outpatient|hospital|health|cnc|plc|machine(?! learning)|machinist|robot)\b/i;
/** #936: the UK's own words for a sponsored visa: "skilled worker visa", "tier 2 sponsorship". */
const UK_VISA =
  /\b(?:skilled worker|tier ?2)(?: \(?general\)?)?(?: (?:visas?|sponsor(?:ship|ed)?|route)){1,3}\b/gi;
/** The job itself, not the work of an "internship program manager". */
const INTERNSHIP =
  /\binternships?\b(?! (?:(?:program(?:me)?s?|and|recruitment) ){0,2}(?:managers?|coordinators?|leads?|directors?|specialists?|administrators?|officers?|recruiters?|assistants?|advis[eo]rs?)\b)/i;
const SPONSORS_UK = new RegExp(`\\b(sponsor(?:s|ing)?)(?: for)?(?: an?)? ${UK_VISA.source}`, 'gi');
/** #936: a student's year in work, not a "placement officer" or an "ad placement". */
const PLACEMENT =
  /(?<!\b(?:ads?|product|job|student|recruitment|media|private|permanent|executive|staff|temp|temporary|career|nurse|care) )\b(?:(?:industrial|sandwich) )?placements?(?: (?:years?|students?))?\b(?! (?:officers?|consultants?|coordinators?|managers?|advis[eo]rs?|specialists?|executives?|teams?|services?|administrators?|assistants?|recruiters?|recruitment|agenc(?:y|ies)|leads?|support|directors?|counsell?ors?|fees?|tests?)\b)/gi;
/** #994: the UK's other names for that year. "2 year in industry" is experience. */
const YEAR_IN_WORK =
  /\b(?:(?:with|for|on|as) )?(?:an? )?(?:(?:sandwich|industrial) year(?: in (?:an? |the )?industry)?|(?:(?:sandwich|industrial) )?placement year in (?:an? |the )?industry)\b(?: (?:placements?|students?)\b)?|(?<!\b(?:\d{1,2}\+?|one|two|three|four|five|six|seven|eight|nine|ten|a|first|last|per)[ -])\byear in (?:an? )?industry\b(?: placements?\b)?/gi;
/** #994: how India's new graduates say it: "2026 batch", "batch of 2025 or 2026". */
const YEARS = '20[2-4]\\d(?:(?: ?[/,&–-] ?| or | and | to )20[2-4]\\d){0,3}';
const LEFT_COLLEGE =
  '(?:(?:batch(?:es)?|pass(?:ed|ing)?[ -]?outs?)(?: (?:students?|pass(?:ed|ing)?[ -]?outs?|batch(?:es)?))?)';
const BATCH = `(?:(?:for|from) )?(?:${YEARS} ${LEFT_COLLEGE}|${LEFT_COLLEGE} (?:of )?${YEARS})\\b`;
const NEW_BY_YEAR = new RegExp(
  `(?: ?/|,? ?\\b(?:or|and)\\b)?,? ?\\b${BATCH}(?:(?: ?[/,&] ?| or | and )${BATCH}){0,3}(?: ?/| (?:or|and)\\b)?`,
  'gi',
);
/** Left out with the other years of experience, below. */
const FIRST_YEAR = /\b0 ?(?:-|–|to) ?1 ?(?:years?|yrs?)\b/i;
const DRIVE = '(?: (?:drives?|hiring|recruitment|placements?|interviews?))';
const CAMPUS_DRIVE = new RegExp(
  `,? ?\\b(?:off[ -]campus${DRIVE}{0,3}|(?:on|pool)[ -]campus${DRIVE}{1,3})\\b(?!${DRIVE}{0,3} (?:managers?|coordinators?|specialists?|leads?|officers?|recruiters?|executives?|associates?|teams?)\\b)`,
  'gi',
);
/** A degree, which no title says. */
const DEGREE = '(?:b\\.? ?tech|m\\.? ?tech|[bm]\\.e|bca|mca|b\\.?sc|m\\.?sc)\\b\\.?';
const JOINED = '(?: ?[/,&] ?| or | and )';
/** "BE" and "ME" without dots are words too, so only beside another degree: "BE/BTech". */
const DEGREES = `(?:[bm]e${JOINED}){0,2}${DEGREE}(?:${JOINED}(?:${DEGREE}|[bm]e\\b)){0,4}(?: (?:degree|graduates?|students?|candidates?)\\b)?(?: (?:is )?(?:required|needed|preferred|mandatory)\\b)?`;
const NO_DEGREE = new RegExp(
  `,? ?\\b(?:(?:no|without|non)[ -](?:an? )?${DEGREES}|${DEGREES} (?:is )?not (?:required|needed|preferred|mandatory|necessary)\\b)`,
  'gi',
);
const DEGREE_IN_INDIA = new RegExp(
  `(?:,? ?\\b(?:or|and))?,? ?\\b(?:(?:for|with) (?:an? )?)?${DEGREES}(?: (?:or|and)\\b)?(?! [\\w-]+ (?:teacher|tutor|professor|lecturer|faculty)\\b)`,
  'gi',
);
/** What follows a joining word that joins no second job: "2026 batch or fresher", "in Pune". */
const NO_SECOND_JOB = new RegExp(`^(?:$|(?:in|near|${STARTERS})\\b)`, 'i');
/** #942: a field of study, or what is done all day, for the job itself. */
const STUDY = '(?:computer science|comp sci|cs)';
const CODING = '(?:computer )?(?:coding|programming)';
const JOBS = '(?:jobs?|roles?|positions?|careers?)';
const GRADS = '(?:(?:recent|new|fresh) )?(?:graduates?|grads?)';
const CODING_JOBS = new RegExp(
  `(?<!\\b(?:no|not|non|without)[ -](?:computer )?)\\b(?:${[
    `${STUDY} (?<young>${GRADS})(?: ${JOBS}|(?=$| (?:in|near|remote)\\b))`,
    `(?:${STUDY}(?: (?:majors?|students?|degree))?|${CODING}) (?:${JOBS}|(?<intern>intern(?:ship)?s?))`,
    `(?:${JOBS}|(?<interns>internships?)) (?:for|in|with) (?:an? )?(?:(?<fresh>recent|new|fresh) )?(?:${STUDY}(?: (?:majors?|degree|(?<grads>graduates?|grads?)(?: students?)?|students?))?|${CODING})`,
  ].join('|')})\\b`,
  'gi',
);
/** Never just left out: the jobs found would be the ones not wanted. */
const NOT_REMOTE = /\b(?:not|non|no)[ -]remote\b/gi;
/** A visa another employer takes over, and the step after it. */
const VISA_TRANSFER =
  /\b(?:(?:h-?1b|visa)(?: visa)? transfers?|green ?card sponsor(?:ship|s|ed)?)\b/gi;
const SIX_FIGURES =
  /\b(?:(?:with|paying|making|earning|over|above|at least|more than|minimum(?: of)?) ){0,3}(?:an? )?(?:six|6)[- ]figures?(?: (?:salary|pay|income))?\b/gi;
/** #945: a UK graduate's first job, not the "graduate programme manager" who runs one. */
const GRADUATE_SCHEME =
  /(?<!\b(?:managers?|coordinators?|directors?|heads?|deans?|chairs?|administrators?|officers?|recruiters?|advis[eo]rs?),?(?: (?:-|–|of|for|the)){0,2} )(?<!\b(?:leads?|specialists?|assistants?|associates?|analysts?)(?:,| (?:-|–|of|for)) )\b(?:graduate|grad) (?:schemes?|program(?:me)?s?(?! (?:analysts?|associates?|support|faculty|staff|instructors?|professors?|lecturers?|heads?|chairs?|deans?|admin|students?|success|operations|services|admissions?|marketing|outreach)\b))\b(?! (?:(?:and|delivery|recruitment) ){0,2}(?:managers?|coordinators?|leads?|directors?|specialists?|administrators?|officers?|recruiters?|assistants?|advis[eo]rs?)\b)/gi;
/** Stands for a scheme until its "or" is gone too. */
const SCHEME = '\u0000';
const SCHEME_JOINED = new RegExp(
  `(?:,? (?:or|and|&) | ?/ ?|, ?| )?${SCHEME}(?:(?:,? (?:or|and|&) | ?/ ?)(?! ))?`,
  'gi',
);
/** After "contract", these say it is the work itself: "contract manager". */
const CONTRACT_WORK =
  '(?:managers?|management|administrat\\w*|specialists?|analysts?|officers?|coordinators?|negotiat\\w*|lawyers?|attorneys?|counsel|paralegals?|directors?|executives?|assistants?|associates?|leads?|law|compliance|surveyors?)\\b';
/** A contract, then: "not permanent", "non-permanent". */
const NOT_PERMANENT = new RegExp(
  `,? ?\\b(?:not|no|non)[ -](?:an? )?(?:permanent|perm)\\b(?: (?:jobs?|roles?|positions?|contracts?(?! ${CONTRACT_WORK}))\\b)?(?! residen)`,
  'gi',
);
/** Most jobs are, and few say so. A "permanent way engineer" works on railways. */
const PERMANENT = new RegExp(
  [
    '(?:,? ?\\b(?:(?:looking|searching) for|must be|on|as|for|in)(?: an?)? | ?/ ?|,? (?:or|and|-|–) |,? ?)\\b(?:permanent|perm)\\b',
    // "Or full time" goes on below: a full-time job.
    `(?: (?:jobs?|roles?|positions?|basis|(?:employ(?:ees?|ment)|staff)(?=$|,| (?:in|at|near|only|jobs?|roles?|positions?)\\b)|contract(?! ${CONTRACT_WORK}))\\b)?`,
    `(?:,? (?:not?|non)[ -](?:contract(?:s|ors?|ing)?|temp(?:orary)?)\\b(?! ${CONTRACT_WORK}))?(?: only\\b)?`,
    '(?:(?: ?/ ?| or )(?=full[- ]time))?',
    '(?! ?/| or\\b| (?:way|make-?up|secretary|magnets?|placements?|recruit\\w*|residen\\w*)\\b)',
  ].join(''),
  'gi',
);
/** "12 month contract": no job lists the months. */
const TERM =
  '(?:(?:(?:ftc|fixed[- ]term|temp(?:orary)?|freelance) )?contract|ftc|fixed[- ]term|temp(?:orary)?|freelance|internship|placement)';
const MONTHS = '\\d{1,2}(?: ?(?:-|–|to) ?\\d{1,2})?[- ]?(?:months?|mths?|weeks?)';
const FOR_MONTHS = new RegExp(
  `\\b${MONTHS}[- ](?=${TERM}\\b)|(?<=\\b${TERM}),? (?:(?:for|of) )?${MONTHS}\\b`,
  'gi',
);
/** Either will do: "permanent or contract", "FTC / perm". */
const PERMANENT_OR = new RegExp(
  `,? ?\\b(?<!\\bto[- ])(?:(?:permanent|perm)${OR}${TERM}|${TERM}${OR}(?:permanent|perm))(?:${OR}(?:permanent|perm|${TERM})){0,2}\\b(?![- ]to\\b)(?! (?:managers?|administrators?|way|recruit\\w*)\\b)`,
  'gi',
);
/** #956: a distance. A job gives its city, so it is the cities around. */
const WITHIN =
  /\b(?:(?:with)?in(?: an?)? )?(?:\d{1,3}[ -]?(?:miles?|mi|kms?|kilomet(?:er|re)s?)(?: radius)?|(?:commut(?:e|ing)|driving) distance|(?:(?<=\b(?:with)?in )(?:\d{1,3} minutes?|an hour)|(?:\d{1,3} minutes?|an hour)(?= drive\b))(?: drive)?) (?:of|from|to|around)\b/gi;
/** #956: a search said as a sentence, by the words of asking alone. */
const ASKING: readonly (readonly [RegExp, string])[] = [
  [
    /^(?:(?:hi|hello|hey|please|(?:can|could) you),? ){0,2}(?:(?:help me|where can i|where do i|how can i|how do i)(?: to)? )?(?:(?:find|search for|look for)(?: me)?|(?:get|show|give|list) me|get(?= an? ))(?: (?:an?|some|any|all)(?: the)?)? /i,
    '',
  ],
  [
    /^(?:what|which|are there|is there)(?: (?:kinds?|types?) of)?(?: (?:any|an?|the))? (?=(?:\S+ ){0,6}(?:jobs?|roles?|positions?|openings?)\b)/i,
    '',
  ],
  [
    /\b(jobs?|roles?|positions?|openings?)(?: that| which)?(?: is| are)\b(?: (?:currently|now|there|available|open)\b){0,2}/gi,
    '$1',
  ],
  [/\b(jobs?|roles?|positions?|openings?)(?: (?:currently|now))? available\b/gi, '$1'],
  [/^(?:an? )?(?:jobs?|roles?|positions?|work|career) as (?:an? )?/i, ''],
];
/** #963: "best software engineer jobs", before a job known here: "Best Western jobs" is an employer's. */
const BEST = /^(?:the )?(?:best|top|good|great|all|any) (.{1,80}?)((?: (?:in|near) .{1,80})?)$/i;
/** #956: who hires students from abroad sponsors visas; not the work of an adviser to them. */
const HIRES_ABROAD =
  /\b(?:(?:that|which|who|is|are|willing to|open to|can|will) ){0,4}(?:hir(?:e|es|ing)|accept(?:s|ing)?|open to|open for|welcom(?:e|es|ing)|(?<=(?:^|\b(?:jobs?|roles?|positions?|openings?|internships?|work) (?:(?:that|which|is|are) ){0,2}))for) (?:international|foreign|overseas) (?:students?|candidates?|applicants?|workers?|graduates?|grads?)\b(?! (?:advis|coordinat|recruit|service|office|program|admission|affairs|support|success)\w*)/gi;
/** #963: a whole line of words that name no work, and what is asked by them. */
const ALONE: readonly (readonly [RegExp, string])[] = [
  // As for students from abroad (#956).
  [
    /^(?:(?:jobs?|roles?|(?<interns>internships?)) (?:for|on|with) (?:an? )?)?(?:(?:(?:f-?1|student) )?(?:stem )?(?:opt|cpt)(?: ?(?:\/|or|and) ?(?:stem )?(?:opt|cpt))?(?: (?:students?|visas?|candidates?|friendly|holders?))?|(?:f-?1|student)(?: student)? visas?)(?: sponsor(?:ship|s)?)?$/i,
    'visa sponsorship jobs',
  ],
  // #972: beside other words it may be the work: "sponsorship manager".
  [/^(?:sponsorships?|sponsored|sponsoring)$/i, 'visa sponsorship jobs'],
  [
    /^(?:(?:computer )?(?:programming|coding|programmers?|coders?)|computer science(?: (?:majors?|degree))?|cs (?:majors?|degree))$/i,
    'software developer',
  ],
  // #973: the language, not the payments network, when nothing is beside it.
  [/^swift$/i, 'swift developer'],
  // #997
  [/^(?:tech|technology) intern(?:s|ships?)?$/i, 'internship'],
  [
    // #997: "best tech jobs", "highest paying jobs".
    /^(?:(?:the|all|any|best|good|great|top|latest|newest|new|recent|more|open|w-?2(?: only)?|(?:high|highest|best|top|good|well)[- ](?:paying|paid))(?: |$)){0,3}(?:tech|technology)?$/i,
    'jobs',
  ],
];
/** #1040: the words of a line that asks for no more than the newest jobs. */
const UNIT = '(?:hours?|days?|weeks?|months?)';
// A number only in "last 24 hours" or "2 days old": a "4 day week" and "6 month roles" are the work's.
const LATELY = new RegExp(
  `^(?:(?:the|all|any|new|newest|latest|recent|recently|newly|just|fresh|posted|added|listed|jobs?|roles?|positions?|openings?|vacancies|today|yesterday|(?:(?:in|within|from) (?:the )?)?(?:this|last|past) (?:\\d{1,3} |few )?${UNIT}|(?:\\d{1,3} )?${UNIT} old)(?: |$)){1,12}$`,
  'i',
);
const POSTED_JOBS = /\b(?:posted|jobs?|roles?|positions?|openings?|vacancies)\b/i;
const SAYS_WHEN =
  /\b(?:new|newest|latest|recent|recently|newly|just|fresh|posted|today|yesterday|this|last|past|old)\b/i;
const isLately = (words: string): boolean =>
  LATELY.test(words) && POSTED_JOBS.test(words) && SAYS_WHEN.test(words);

/**
 * #963: "stem opt", "programming jobs" or "latest jobs", with or without a place after them: read
 * before anything is searched, as "opt" starts "optical". Empty when any job will do; undefined for
 * every other line.
 */
export function aloneWords(typed: string, home: readonly string[] = []): string | undefined {
  const line = typed
    .trim()
    .split(/\s+/)
    .join(' ')
    .replace(SAID, '')
    // "Near US" is the country, unless the whole line is in capitals.
    .replace(/ (?:near|around|close to) (?:me|us)$/i, (said) =>
      /(?:ME|US)$/.test(said) && /\p{Ll}/u.test(typed) ? said : '',
    )
    .replace(OUR_INDUSTRY, '')
    // #997: "jobs in tech in Seattle".
    .replace(
      /^(?:jobs?|roles?|careers?|positions?|openings?) (?:in|at|with) (?:tech|technology)(?: compan(?:y|ies))?(?= (?:in|near) |$)/i,
      'all jobs',
    )
    // #1125: "jobs IT" as "IT jobs".
    .replace(
      /^(jobs|roles|positions|openings|vacancies),? (it|information technology|tech|technology)(?= (?:in|near) |$)/i,
      '$2 $1',
    );
  if (/^(?:jobs?|openings?|vacancies)$/i.test(line) || isLately(line)) return '';
  // "Jobs posted in the last week in Seattle": the last "in" is the place's.
  const [, lately = '', at = ''] = /^(.*)( (?:in|near) .+)$/i.exec(line) ?? [];
  if (isLately(lately)) return `jobs${at}`;
  const [, words = '', jobs, where = ''] =
    /^(.{1,60}?)( (?:jobs?|roles?|positions?|careers?|openings?|vacancies))?( (?:in|near) .{1,80})?$/i.exec(
      line,
    ) ?? [];
  if (jobs && isAnyTechJob(`${words}${jobs}`, home)) return where && `jobs${where}`;
  for (const [said, asked] of ALONE) {
    const found = said.exec(words);
    if (!found) continue;
    if (found.groups?.interns) return `visa sponsorship internships${where}`;
    if (asked !== 'jobs') return `${asked}${where}`;
    // "New" or "top" without "jobs" may be anything. With no place, the ones they saved count.
    if (jobs || /^w/i.test(words)) return where && `jobs${where}`;
  }
  return undefined;
}

/** #958: "L2 support", "tier 1 help desk": what the UK calls a line. A third is seldom help desk work. */
const LINE_OF_SUPPORT =
  /\b(?:l|level|tier)[ -]?(?:(1|i)|2|ii)\b(?: (?:it|technical|desktop)\b)?(?= (?:support|help ?desk|service ?desk)\b)/gi;
/** #1147: "java developer 30 days notice", said in India of when a person can start. */
const NOTICE = String.raw`(?:(?:(?:\d{1,2} ?(?:-|–|to|or) ?)?\d{1,2}[ -]days?|(?:one|two|three|\d) months?|short|immediate)(?:['’]s?)? notice(?: period)?|notice period(?: (?:of )?(?:\d{1,2} days?|(?:one|two|three|\d) months?))?)`;
const STARTS_AT_ONCE = '(?:immediate(?:ly)? (?:joiners?|joining|available)|available immediately)';
const NOTICE_PERIOD = new RegExp(
  `,? ?\\b(?:${STARTS_AT_ONCE}(?: or | ?/ ?))?(?:(?:with|on|currently|serving|up to|less than|(?<!3ds )max(?:imum)?|an?) ){0,3}${NOTICE}(?:(?: or | ?/ ?)${STARTS_AT_ONCE})?(?=,|$| (?:in|near|remote|hybrid|on-?site)\\b)`,
  'gi',
);
const WHO_ASKS_FOR_IT =
  '(?<=\\b(?:engineer|developer|programmer|analyst|designer|manager|scientist|architect|administrator|technician|specialist|tester|consultant|intern|job|role)s?)';
const NOTHING_AFTER = '(?=,|$| (?:in|near|remote|hybrid|on-?site)\\b)';
/** #1147: "engineer, needs visa", "engineer work visa": asks for sponsorship. */
const VISA_NEEDED = new RegExp(
  `${WHO_ASKS_FOR_IT},? (?:(?:needs?|needing|requires?|on) (?:an? )?visa|(?:(?:with|needs?|needing|requires?|on) (?:an? )?)?(?:work visa|skilled worker))${NOTHING_AFTER}`,
  'gi',
);
/** The same of "engineer visa" alone. Visa is an employer too: "at Visa", "engineer, Visa". */
const VISA_ASKED = new RegExp(`${WHO_ASKS_FOR_IT}(?: with(?: an?)?)? visa${NOTHING_AFTER}`, 'gi');
/** #1147: "2nd line", "2nd/3rd line", alone or before a place: the UK's help desk. */
const LINE_ALONE =
  /^((?:1st|2nd|3rd|first|second|third)(?: ?\/ ?(?:2nd|3rd|second|third))? line)(?=$| in )/i;
/** Frameworks the catalog does not list, by the language they are written in. */
const WRITTEN_IN: readonly (readonly [string, RegExp])[] = [
  ['Python', /\b(?:django|flask|fastapi)\b/gi],
  // Not "JEE" alone, an exam in India, nor "Java 8 LPA".
  [
    'Java',
    /\b(?:spring[ -]?boot|spring(?= (?:developer|engineer)s?\b)|hibernate|(?:j2ee|(?:java|jakarta) ee|java (?:jee|se))(?: (?:[5-9]|1\d|2[0-5])\b\+?(?!\+| ?(?:-|–|to) ?\d| ?(?:lpa|lakhs?|lacs?|l|k)\b))?|java ?(?:8|11|17|21)\b(?:\+|(?: ?[/,&] ?| (?:or|and) )(?:[5-9]|1\d|2[0-5])\b\+?)*(?!\+|\.\d|\d| ?[/,&] ?\d| (?:or|and) \d| ?(?:-|–|to) ?(?:\d|hours?)| ?(?:lpa|lakhs?|lacs?|l|k|hours?|hrs?|days?|weeks?|months?|years?|yrs?|yoe)\b))(?!\w)/gi,
  ],
  // Beside Java, once that is read: not a "spring 2027" internship, nor the "data" of a data engineer.
  [
    'Java',
    /(?<=\bjava(?: |, ?|\/))spring\b(?: (?:mvc|framework)\b| (?:security|cloud|batch|data)\b(?! (?:engineer|architect|analyst|scientist)))?(?! ?(?:of )?(?:20\d\d|summer|fall|intern\w*|co-?op)\b)/gi,
  ],
  ['PHP', /\b(?:laravel|symfony|wordpress|drupal|magento)\b/gi],
];

/** What joins two skills, each in one way only: more would take exponential time. */
const JOINS = '(?:, (?:and|&) |,? and | ?[,/&+-] ?| )';
const WITH_HTML = String.raw`(?:css(?: ?3)?|javascript|(?<!\b(?:node|react|vue|next|angular|express) )js)`;
/** #1138: "html css javascript developer". No title says HTML. */
const WEB_PAGES = new RegExp(
  String.raw`(?:(?: ?[-–:,]| with| using| and| in| knowledge of){1,4} | |^)(?:${WITH_HTML}${JOINS}){0,6}html(?: ?5)?\b(?:${JOINS}(?:css(?: ?3)?|javascript|js|bootstrap|jquery)\b(?!\.)){0,6}(?: (?:experience|skills)\b)?`,
  'gi',
);
const DOES_THE_WORK =
  /\b(?:engineer|developer|programmer|analyst|designer|manager|architect|administrator|specialist|tester|writer|intern)s?\b/i;
/** "Senior developer", "remote intern": no kind of work is said yet. */
const NO_KIND =
  /^(?:(?:senior|junior|sr\.?|jr\.?|lead|principal|staff|mid|entry|level|remote|hybrid|freelance|contract|full|part|time|software) ?)*(?:engineer|developer|programmer|intern)s?$/i;
const KIND =
  '(?:front[ -]?end|back[ -]?end|full[ -]?stack|web|ui|php|java|python|\\.net|wordpress)';
const KIND_BEFORE = new RegExp(`(?:^|[ /])${KIND}$`, 'i');
const KIND_AFTER = new RegExp(`^ ${KIND} `, 'i');
/** Front end work, unless a job is said before it: "web developer html css". Emails are other work. */
function withoutHtml(line: string): string {
  if (/\be-?mails?\b/i.test(line)) return line;
  return line
    .replace(WEB_PAGES, (said: string, at: number) => {
      const before = line.slice(0, at);
      const after = line.slice(at + said.length);
      if (KIND_BEFORE.test(before) || KIND_AFTER.test(after)) return '';
      if (/^ (?:engineer|developer|programmer|designer|coder)s?\b/i.test(after)) {
        const isNextJob = /^(?:,| and\b)/i.test(said) && DOES_THE_WORK.test(before);
        return isNextJob ? ' and front end' : ' front end';
      }
      const isJobSaid = DOES_THE_WORK.test(before) && !NO_KIND.test(before);
      return isJobSaid && !/ or$/.test(before) ? '' : ' front end';
    })
    .trim();
}
/**
 * #925: a search that found nothing, without the words no job lists: "software engineer 5 years
 * experience" is "software engineer", "django developer" a Python one. Undefined when it has none,
 * or nothing else.
 */
export function widened(
  query: string,
  home: readonly string[] = [],
  now = new Date(),
): string | undefined {
  // The search reads no brackets either: "engineer (no C2C)".
  const typed = query
    .replace(/[()[\]]/g, ' ')
    .split(/\s+/)
    .join(' ')
    .trim();
  let line = typed
    .replace(NOTICE_PERIOD, '')
    .replace(VISA_NEEDED, ' visa sponsorship')
    // "Data scientist Visa", with its capital, is the employer; "Data Scientist Visa" may be either.
    .replace(VISA_ASKED, (said: string, at: number, whole: string) =>
      said.endsWith(' Visa') && /(?:^| )[a-z]\S*$/.test(whole.slice(0, at))
        ? said
        : ' visa sponsorship',
    )
    .replace(LINE_ALONE, '$1 support')
    .trim();
  /** Takes the words out, and says whether there were any. */
  const take = (words: RegExp): boolean => {
    const left = line.replace(words, ' ');
    const isThere = left !== line;
    line = left;
    return isThere;
  };
  /** As `take`, but "Java developer 2026 batch or Python developer" keeps the "or" of two jobs. */
  const takeBesideJobs = (words: RegExp): boolean => {
    let isThere = false;
    line = line.replace(words, (said: string, ...rest: unknown[]) => {
      isThere = true;
      const at = rest.find((one) => typeof one === 'number') as number;
      const isJoined = /^,? ?(?:(?:or|and)\b|\/)|(?:\b(?:or|and)|\/)$/i.test(said);
      const after = line.slice(at + said.length).trim();
      return isJoined && line.slice(0, at).trim() !== '' && !NO_SECOND_JOB.test(after)
        ? ' or '
        : ' ';
    });
    return isThere;
  };
  /** The same, and whether they are asked for: "part time or freelance" leaves the choice open. */
  const takeAsked = (words: RegExp, asked: RegExp): boolean => {
    let isAsked = false;
    line = line.replace(
      words,
      (said: string, before = '', after = '', at: number, whole: string) => {
        // "Portland OR c2c" is in Oregon.
        const isOregon = /^,? ?OR $/.test(before) && /[a-z]/.test(whole);
        const joined = isOregon ? '' : before;
        const isKnown =
          (!joined || SIDE_BEFORE.test(whole.slice(0, at))) &&
          (!after || SIDE_AFTER.test(whole.slice(at + said.length)));
        // "Data analyst or graduate engineer" is two jobs: as typed.
        if (!isKnown) return said;
        if (asked.test(said) && !/or|\//i.test(joined + after)) isAsked = true;
        if (isOregon) return before;
        return joined && after ? after : ' ';
      },
    );
    return isAsked;
  };
  // Before "that are open" goes: "jobs that are open to international students".
  line = line.replace(HIRES_ABROAD, (said, at: number, whole: string) =>
    /\b(?:not|no longer|never|cannot|(?:do|does|wo|ca|is|are)n['’]?t)\b/i.test(whole.slice(0, at))
      ? said
      : 'visa sponsorship',
  );
  for (const [words, left] of ASKING) line = line.replace(words, left);
  line = line.replace(BEST, (said, job: string, where: string) =>
    isFullJob(job) ? `${job}${where}` : said,
  );
  line = line.replace(WITHIN, 'near');
  take(POSTED);
  take(STUDENT_VISA);
  line = line.replace(/\bwork(?:ing)? from anywhere\b/gi, 'remote');
  // Read at the end of the line alone, where the level goes below.
  take(HURRY_END);
  line = line.replace(NOT_REMOTE, 'onsite').replace(VISA_TRANSFER, 'visa sponsorship');
  const isSixFigures = take(SIX_FIGURES);
  // Before "grads" goes, which is the level: "jobs for CS grads".
  if (!OTHER_TRADE.test(line)) {
    line = line.replace(CODING_JOBS, (...said) => {
      const { young, intern, interns, fresh, grads } = said.at(-1) as Record<string, string>;
      if (intern || interns) return 'software developer internship';
      return young || fresh || grads ? 'software developer graduate' : 'software developer';
    });
  }
  const isScheme = GRADUATE_SCHEME.test(line);
  GRADUATE_SCHEME.lastIndex = 0;
  if (isScheme) {
    line = line
      .replace(GRADUATE_SCHEME, SCHEME)
      // "Internship or graduate scheme": with its "or", which may be Oregon after a place.
      .replace(SCHEME_JOINED, (said) =>
        /^,? OR /.test(said) && /[a-z]/.test(line) ? `${said.replace(SCHEME, '').trimEnd()} ` : ' ',
      );
  }
  const isNotPermanent = take(NOT_PERMANENT);
  line = line.replace(FOR_MONTHS, '');
  take(PERMANENT_OR);
  if (home[0] === 'GB') line = line.replace(/\bftc\b/gi, 'fixed term');
  const isInIndia = home[0] === 'IN';
  // Who left college before last year has experience by now: "2021 batch".
  const lastYear = now.getUTCFullYear() - 1;
  const leftIn = (line.match(NEW_BY_YEAR)?.join(' ').match(/\d{4}/g) ?? []).map(Number);
  takeBesideJobs(NEW_BY_YEAR);
  const isNewInIndia = [
    leftIn.some((year) => year >= lastYear),
    FIRST_YEAR.test(line),
    isInIndia && take(CAMPUS_DRIVE),
  ].includes(true);
  if (isInIndia) take(NO_DEGREE);
  // The degree with no work beside it, only "jobs", a place or a filter: who has just taken it.
  let isNewByDegree = false;
  if (isInIndia && takeBesideJobs(DEGREE_IN_INDIA)) {
    const rest =
      `jobs ${line.trim().replace(/^(?:(?:jobs?|roles?|openings?|vacanc(?:y|ies)|positions?|careers?)\b ?){1,3}/i, '')}`
        .trim()
        .replace(/ +/g, ' ');
    const { query, titles, level } = readWish(rest, home).call;
    isNewByDegree = !level && !/\d/.test(rest) && ((!query && !titles) || rest === 'jobs');
    if (isNewByDegree) line = rest;
  }
  line = line.replace(YEAR_IN_WORK, 'internship');
  // Before "temporary" goes: a "temporary placement" is no internship.
  line = line.replace(PLACEMENT, 'internship');
  take(RULED_OUT);
  take(EITHER);
  for (const [words, left] of SAID_TWICE) line = line.replace(words, left);
  line = line.replace(ONLY, '$1');
  const isNew = [
    isScheme,
    isNewInIndia,
    isNewByDegree,
    take(NO_EXPERIENCE),
    takeAsked(STARTER, /./),
  ].includes(true);
  const isContract = takeAsked(HIRED_AS, ON_CONTRACT) || (isNotPermanent && !CONTRACT.test(line));
  if (!OTHER_TRADE.test(line)) {
    line = line.replace(
      PROGRAMMER,
      (_, many: string, at: number, whole: string) =>
        `${NO_FIELD.test(whole.slice(0, at)) ? 'software ' : ''}developer${many}`,
    );
  }
  line = line.replace(SPONSORS_UK, '$1 visas').replace(UK_VISA, 'visa sponsorship');
  line = line.replace(PERMANENT, (said, at: number, whole: string) => {
    // "Portland, OR permanent" is in Oregon.
    const oregon = /^,? OR (?!.*\bOR\b)/.exec(said)?.[0];
    if (oregon && /[a-z]/.test(whole) && !SIDE_BEFORE.test(whole.slice(0, at))) return oregon;
    if (!/ (?:job|role|position)/i.test(said) || !NO_FIELD.test(whole.slice(0, at))) return ' ';
    // "Permanent jobs in London" keeps its jobs, as a place alone is no search; "permanent role
    // software engineer" says the work itself.
    const after = whole.slice(at + said.length).trim();
    const { query, titles } = readWish(`jobs ${after}`, home).call;
    return after === '' || (!query && !titles) ? ' jobs' : ' ';
  });
  for (const words of UNLISTED) line = line.replace(words, ' ').replace(/ {2,}/g, ' ');
  line = line.trim().replace(OPPORTUNITIES, ' jobs').replace(SAID_AFTER, '');
  // Again after the pay: "willing to relocate, competitive salary".
  line = withoutPay(line, home).replace(SAID_AFTER, '');
  for (const [words, left] of IT_OF_INDUSTRY) line = line.replace(words, left);
  for (const [language, framework] of WRITTEN_IN) {
    line = line
      .replace(framework, language)
      // Said twice then: "Java Spring Boot developer", "Django or Flask developer".
      .replace(
        new RegExp(`\\b(${language})(?:(?: ?[,/&] ?| (?:or|and) | )${language}\\b){1,5}`, 'gi'),
        '$1',
      );
  }
  line = withoutHtml(line);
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
  // "Fresher" alone, and "startups in Seattle", name no work.
  if (line === '' && (isNew || isContract)) line = 'jobs';
  line = placeLast(line, home) ?? line;
  line = eitherPlace(line, home) ?? line;
  // A place that alone is read as something else: "permanent DMV".
  if (line !== typed && readWish(line, home).call.query) {
    const { country, query, titles } = readWish(`jobs ${line}`, home).call;
    if (country && !query && !titles) line = `jobs ${line}`;
  }
  // #986: "university graduate 2027": the level goes back beside the year.
  const isYear = isNew && /^20[2-4]\d$/.test(line);
  if (line === typed || !(isYear || /\p{L}/u.test(line))) return undefined;
  // A bare amount says no pay in India: thousands or lakhs.
  const isPaid = isSixFigures && (readWish(line, home).call.country ?? home[0]) !== 'IN';
  // At the end: "looking for a …" is read only at the start.
  return (
    [
      line,
      isNew && !INTERNSHIP.test(line) && 'entry level',
      isContract && 'contract',
      isPaid && 'over 100k',
    ]
      .filter(Boolean)
      .join(' ')
      // "Data contract" is a thing, and no kind of job.
      .replace(/\b(data|government|general|smart) contract(?=$| over 100k$)/i, '$1, contract')
  );
}

const SAID_BEFORE =
  '(?:(?:senior|sr\\.?|junior|jr\\.?|lead|principal|staff|entry level|it|technical|remote|hybrid|on-?site|contract|(?:full|part)[ -]time) ){0,2}';
/** The work is DevOps: not "java developer azure devops", nor "AWS DevOps internship". */
const NO_ROLE_NEXT =
  '(?! (?:[a-z]+ )?(?:engineer|developer|programmer|architect|admin|administrator|consultant|specialist|manager|director|head|lead|master|analyst|intern|internship|trainer|trainee|tester|technician|support|sre)s?\\b)';
const CLOUD_DEVOPS = new RegExp(
  `^(${SAID_BEFORE})(?:(aws|azure|gcp) dev[ -]?ops|dev[ -]?ops (aws|azure|gcp))${NO_ROLE_NEXT}(?=$|[ ,])`,
  'i',
);
const BA_FIRST = new RegExp(`^(${SAID_BEFORE})ba(?=$|[ ,])`, 'i');
/** "BA (recent) graduate"; a graduate scheme is a job. */
const BA_DEGREE =
  /\bba[\s()[\],]{1,4}(?:(?:new|recent|fresh|college|university)\s{1,4}){0,2}(?:graduates?|grads?|degrees?)\b(?!\s{1,4}(?:schemes?|program(?:me)?s?)\b)/i;
/** Research Triangle Park, alone, after "in" or a job. A network protocol too: "RTP engineer". */
const RTP =
  /(?<=^|\b(?:in|near|engineer|developer|programmer|analyst|designer|manager|scientist|architect|administrator|technician|specialist|tester|intern|job|role)s?,? )rtp(?=$|,? nc$| (?:jobs?|remote|hybrid|on-?site|(?:full|part)[ -]time)$)/i;

/** #1151: web work said twice: "full stack web developer", "front end UI engineer". */
const FULL_STACK_WEB =
  /\bfull[ -]?stack web (?:application |app )?(?=(?:developer|engineer|programmer)s?\b)/gi;
const FRONT_END_UI =
  /\b(?:front[ -]?end (?:ui|user interface)|(?:ui|user interface) front[ -]?end) (?=(?:web )?(?:developer|engineer|programmer)s?\b)/gi;

const BUILDER = '(?:developer|engineer|programmer)s?\\b';
/** #1163: who builds what people see, or with C#. Not "UX/UI developer", who also designs. */
const UI_ALONE = new RegExp(
  `(?<!\\b(?:ux|user experience) ?(?:[-/&,]|and)? ?)\\b(?:ui|user interface) (?=(?:web )?${BUILDER})`,
  'gi',
);
const C_SHARP = new RegExp(`\\bc(?:#| sharp) (?=${BUILDER})`, 'gi');
/** Vulnerability assessment and penetration testing, as India says it. */
const VAPT =
  /\bvapt(?: (?:security(?! clear)|testing|engineer|analyst|tester|specialist|consultant)s?){0,3}\b/gi;
/** The entry level of a role, as every such job is stored. Not an associate director or degree. */
const ASSOCIATE = new RegExp(
  `^associate (?!(?:director|principal|staff|lead|senior|vice|partner|manager|degree)\\b)(?=(?:[.\\w][^\\s,]* ){0,3}(?:analysts?\\b|${BUILDER}))`,
  'i',
);

/** #1149: a try of its own, by the name the search knows: "Azure AD" is Entra ID's old one. */
export function byKnownName(
  typed: string,
  home: readonly string[] = [],
  /** Before it was cleaned: "BA graduate" is "BA entry level" by then. */
  first = typed,
): string | undefined {
  const asked = typed.replace(OPENING, '');
  let line = asked
    .replace(/\bazure (?:ad|active directory)\b/gi, 'entra id')
    .replace(/\bsecurity[ -]cleared\b/gi, 'security clearance')
    .replace(/\bwebsite (?=(?:developer|engineer|programmer|designer)s?\b)/gi, 'web ')
    .replace(FULL_STACK_WEB, 'full stack ')
    .replace(FRONT_END_UI, 'front end ')
    .replace(UI_ALONE, 'front end ')
    .replace(C_SHARP, '.net ')
    .replace(/\bgo[ -]lang\b/gi, 'golang')
    .replace(VAPT, 'penetration tester')
    .replace(ASSOCIATE, 'junior ')
    .replace(/\b(?:(asp)[ .])?dot[ -]net\b/gi, '$1.net')
    .replace(
      CLOUD_DEVOPS,
      (_, level: string, before?: string, after?: string) =>
        `${level}devops engineer ${before ?? after}`,
    );
  if (home[0] === 'US') line = line.replace(RTP, 'research triangle park');
  if (BA_FIRST.test(line) && !BA_DEGREE.test(first)) {
    // "BA in psychology" is a degree, and "BA" alone is one in India.
    const rest = line
      .replace(BA_FIRST, 'jobs')
      .replace(/^jobs (?:jobs?|roles?|openings?|vacanc(?:y|ies)|positions?|careers?)\b/i, 'jobs');
    const { query, titles, country } = readWish(rest, home).call;
    if ((rest === 'jobs' || (!query && !titles)) && (country ?? home[0]) !== 'IN')
      line = line.replace(BA_FIRST, '$1business analyst');
  }
  return line === asked ? undefined : line;
}

/** #958: "L2 support" as "second line support": a try of its own, as titles say "L2" too. */
export function inSupportLines(line: string): string | undefined {
  const left = line.replace(LINE_OF_SUPPORT, (_, one?: string) =>
    one ? 'first line' : 'second line',
  );
  return left === line ? undefined : left;
}

/**
 * #1091: a support tier, or a few: "L1", "tier 2", "level 1/2", "L1 or L2", "1st, 2nd & 3rd line".
 * Not "IAT level 2", "entry level 2 years", the years of "tier 1 and 2 years", or "L3 Harris".
 */
const TIER = (() => {
  const and = '(?:,? (?:or|and|to|through|&) | ?[-–/&+] ?|, ?)';
  const notThese = '(?<!\\b(?:entry|mid|iat|iam|iasae)[ -]|\\bat )';
  // "LI" is Long Island.
  const grade = `${notThese}(?:l[ -]?[0-4](?:\\.5)?(?: (?:level|tier)(?! ?\\d))?|(?:levels?|tiers?)[ -]?(?:[0-4](?:\\.5)?|i{1,3}))(?:\\+(?=[ ,]|$)| (?:or|and) (?:higher|above|up)\\b)?`;
  const end =
    '(?!\\w|\\+(?! ?(?:l|level|tier)?[ -]?[0-4])|\\.\\d|[ -]?harris\\b| (?:communications|technologies)\\b|(?: ?[-–] ?\\d+| to \\d+)?\\+?[ -]?(?:years?|yrs?|months?)\\b)';
  // "Tier 1 day shift" is a tier, "tier 1, 3 days a week" one and a count.
  const count =
    '(?!:|-\\d|/\\d\\d| to \\d|[ -]?(?:am|pm|on-?site|openings?|weeks?|days?|nights?|times|hours?|hrs?|shifts?|lpa|lakhs?|lacs?)\\b| (?:or|-) \\d+ (?:lpa|lakhs?|lacs?)\\b)';
  const nth = '(?:1st|2nd|3rd|first|second|third)';
  const named = '[ -](?:line|level|tier)';
  const grades = `${grade}${end}(?:${and}(?:${grade}|[0-4]${count}|i{2,3})${end}){0,3}`;
  const lines = `${nth}(?:(?:${named})?${and}${nth}){0,2}${named}`;
  return new RegExp(`(?<!\\w)(?:${grades}|${lines})(?!\\w)`, 'gi');
})();
/** Work done in tiers. "Software engineer L2" and "SoC design engineer L2" are grades. */
const TIERED_WORK =
  /\b(?:support|help[ -]?desk|service[ -]?desk|noc|soc (?:(?:senior|junior|lead|security|cyber ?security) ){0,2}analysts?|(?:security|network) operations (?:cent(?:er|re)|analyst|engineer|technician|specialist)s?)\b/i;
/**
 * A job by its field and noun: "software engineer L2, customer support" has the engineer's grade.
 * "SOC - L1 analyst" names no other field.
 */
const NAMED_JOB =
  /(?<!\w)(?!(?:senior|sr|junior|jr|lead|staff|principal)\b)[a-z][\w+#.]* (?:engineer|developer|analyst|administrator|admin|architect|manager|scientist|designer|consultant|programmer|tester)s?\b/i;
/** Beside `NO_FIELD` and `LINKS`, words before "support" that name no field: "2nd shift support". */
const NO_SUPPORT_FIELD = new Set(
  [
    'sr snr jr jnr all my our some any good urgent urgently hiring immediate bilingual and or',
    'day days night nights evening evenings morning weekend weekends weekday weekdays overnight',
    'graveyard swing rotating rotational shift shifts first second third 1st 2nd 3rd 24 7 24x7',
    'job jobs role roles position positions work opening openings vacancy vacancies career careers',
    'on site office person home based local nearby new best top paid paying high well experience now asap please',
  ].flatMap((words) => words.split(' ')),
);
/** The words of a support job. */
const SUPPORT_JOB = new Set(
  [
    'support help desk helpdesk service servicedesk noc soc security network operations center centre',
    'it ict technical tech desktop deskside application applications app software hardware system',
    'systems infrastructure production product cloud database server end user customer client field',
    'computer pc device mobile web website platform enterprise remote office maintenance cyber',
    'cybersecurity cyber information data search engine business process',
    'engineer engineers analyst analysts technician technicians specialist specialists agent agents',
    'associate associates executive executives representative representatives consultant consultants',
    'administrator administrators admin admins manager managers coordinator officer professional',
    'supervisor advisor operator operators staff team fully week schedule 365 sap salesforce',
  ].flatMap((words) => words.split(' ')),
);
/**
 * Whether every word is one of a support job, a filler, a skill, or an employer after "at". Where one
 * is not, the tier may be its own: "level 3 clearance", "L2 switching", "tier 1 bank", "not L1".
 */
function isAllSupport(work: string): boolean {
  // A clearance has levels of its own, and `askedSkills` would hide it here.
  if (/\b(?:clear(?:ances?|ed|able)|vetted|vetting|nppv)\b/i.test(work)) return false;
  const said = work
    .replace(/ at [^,]+$/i, '')
    // "3 pm to 11 pm", "4:30", "2-3 days", "4/10".
    .replace(
      /\b\d{1,2}(?::\d\d)?(?: ?[ap]m)?(?:(?: to | ?[-–/] ?)\d{1,2}(?::\d\d)?)?(?: ?[ap]m)?\b/gi,
      ' ',
    );
  const words = (askedSkills(said)?.rest ?? said).toLowerCase().split(/[^a-z0-9+#]+/);
  return (
    // "Software engineer L2 customer support": the engineer's grade.
    !/\b(?:engineer|analyst|administrator|admin|manager|consultant|coordinator|supervisor)s?\b.*\b(?:support|(?:help|service)?desk|noc|soc)\b/i.test(
      said,
    ) &&
    // "L1 support/L2 support" is two.
    !['support', 'noc', 'soc', 'desk'].some(
      (one) => words.indexOf(one) !== words.lastIndexOf(one),
    ) &&
    words.every(
      (word) =>
        !word ||
        SUPPORT_JOB.has(word) ||
        NO_SUPPORT_FIELD.has(word) ||
        LINKS.has(word) ||
        CATALOG_NO_FIELD.has(word),
    )
  );
}
/** Support with nothing that says of what: "support executive" and "support for SAP" say it. */
function isAny(kind: 'support' | 'soc', work: string): boolean {
  const [before = '', after] = work.toLowerCase().split(new RegExp(`\\b${kind}\\b(.*)`, 's'), 2);
  // "Office support" is a kind of work; "in office support" says where.
  if (after === undefined || /(?<!\b(?:in|from)[ -])\b(?:office|home|career)s? $/.test(before))
    return false;
  if (/^ (?:associate|lead|staff)s?\b/.test(after)) return false;
  return `${before} ${after.replace(/ at .*$/, '')}`
    .split(/[^a-z0-9]+/)
    .every(
      (word) =>
        !word ||
        NO_SUPPORT_FIELD.has(word) ||
        (kind === 'soc' && /^(?:cyber|cybersecurity|security|clearance|cleared)$/.test(word)) ||
        LINKS.has(word) ||
        CATALOG_NO_FIELD.has(word),
    );
}
/** "L1 visa", "L1 or H1B", "L2 EAD": the visa. */
const L_VISA =
  /\bl-?[12](?: (?:visas?|ead|sponsor(?:ship|ed|s)?|transfer)|(?: or | and | ?\/ ?)h-?[14]-?b?)\b|\bh-?[14]-?b?(?: or | and | ?\/ ?)l-?[12]\b/i;
/** A visa named by its tier or grade ("tier 4 visa", "visa L1"): without it, "visa" finds the company. */
const SOME_VISA = /(?<!\b(?:h-?1-?b|sponsor(?:s|ing)?|at) )\bvisas?\b(?! sponsor)/i;
/** Before a job of one word, where the wish reader leaves them. */
const OPENING =
  /^(?:(?:i|i['’]?m|i am|we|we['’]?re|we are|please) )?(?:want|need|looking for|searching for|search for|find(?: me)?|show me|get me) (?:(?:an?|some|any) )?/i;
/** Where the work is done, as people say it. */
const WORKPLACE =
  /\b(?:(?:fully|100%)[ -])?(?:remote|hybrid|on[ -]?site|in[ -](?:office|person)|work from home|wfh)(?:(?: or | and | ?\/ ?)(?:remote|hybrid|on[ -]?site))?\b,?/i;
/** Two jobs, which `eitherJob` reads. "Windows/Linux support" and "support and maintenance" are one. */
const TWO_JOBS =
  /(?:^| )or |\bsupport, support\b|\b(?:support|(?:help|service)?desk|noc|analyst|engineer|developer|technician|administrator|manager)s? ?(?:\/|and (?!(?:maintenance|operations)\b)(?=.{0,60}\b(?:support|desk|noc|soc|analyst|engineer|developer|technician|administrator|manager)s?\b))/i;

/**
 * #1091: a support job without its tier, wherever that stands, as titles seldom say one: "help desk
 * tier 1" is "help desk". After `inSupportLines`, which keeps the line.
 */
export function withoutTier(typed: string, home: readonly string[] = []): string | undefined {
  const line = typed
    .replace(/ [-–] (?=\d{1,2}[ -]?(?:month|week|year)s?[ -]contract)/gi, ', ')
    .replace(/[()[\]]| [-–|] (?![$£€₹\d])/g, ' ')
    .replace(/\band ?\/ ?or\b/gi, 'or')
    // "Tier 1, 2 or 3 years experience" is one tier. No job lists the years.
    .replace(
      /,? ?\b\d{1,2} or (?:more|\d{1,2})\+? ?(?:years?|yrs?)\b(?: of)?(?: experience)?/gi,
      ' ',
    )
    .split(/\s+/)
    .join(' ')
    .trim();
  if (line.search(TIER) < 0 || SOME_VISA.test(line)) return undefined;
  if (L_VISA.test(line) || line.search(UK_VISA) >= 0) return undefined;
  const marked = line
    .replace(TIER, ' \n ')
    // "NOC/L1 analyst", and "L1 support or L2 in Austin".
    .replace(/\/ +(?=\n)/g, ' ')
    .replace(
      /(?<=\n.*\b(?:support|desk|noc|soc|analyst|engineer|technician)s?) (?:or|and) +(?=\n +(?:$|,|in |near |remote|hybrid))/gi,
      ' ',
    )
    // Only beside a tier that went, as "IN" and "or" may be Indiana and Oregon: "L1 and 2nd line".
    .replace(/\n +(?:(?:and|or|&|,|\/) +)?(?=\n)/gi, '');
  // "At a tier 1 bank": the employer's.
  if (/ at [^,]*\n/i.test(marked)) return undefined;
  const isGrade = typed
    // "Software engineer L2 - customer support", "software engineer (L2) customer support".
    .replace(/[)\]]| [-–|] (?![$£€₹\d])/g, ',')
    .replace(TIER, ' \n ')
    .split(',')
    .some(
      (part) =>
        part.includes('\n') &&
        NAMED_JOB.test(part) &&
        !/\b(?:support|(?:help|service)?desk|noc|soc|operations)\b/i.test(part),
    );
  if (isGrade) return undefined;
  const left = marked
    .replace(/(?: with(?: an?)?)? +\n +experience\b/gi, ' ')
    // "Support for L2 in Austin".
    .replace(
      /(?<=\b(?:support|(?:help|service)?desk|noc|soc|analyst|engineer|technician|specialist)s?(?: jobs?| roles?)?)(?: (?:with|for|in|as|at|of)){1,3} +(?=\n)/gi,
      (words) => (/ IN\b/.test(words) && /[a-z]/.test(line) ? words : ' '),
    )
    .replace(/(?: (?:with|for|in|as|at|of)){1,3} +\n *$/, '')
    // "Tier 1 and 3 month contract": the word that joined them.
    .replace(/\n +(?:and|&|or) (?=\d)/gi, ' ')
    // "L2 support or L3". "Portland OR tier 1" is a place, as is "tier 1 help desk portland or".
    .replace(/^ *\n +(?:or|and) | (?:or|and) +\n *$/g, ' ')
    .split(/\s+/)
    .join(' ')
    .replace(/(?: ?,)+/g, ',')
    .replace(/^[-–/&+:, ]{1,9}|(?:[-–/&:, ]| \+){1,9}$/g, '')
    .trim();
  // First without what no job lists, or "support 5 years experience" would end as any support. This
  // reads "Seattle desktop support" too.
  const asked = left.replace(OPENING, '');
  const job = widened(asked, home) ?? asked;
  // Of the work alone, as `withoutSkills`: a place may have its own "or".
  const work = (readWish(job, home).call.query ?? '')
    .replace(
      /^(?:senior|sr\.?|junior|jr\.?|staff|principal|lead|mid[ -]level|entry[ -]level|remote|hybrid|on-?site) /i,
      '',
    )
    .replace(/^(?:jobs?|roles?|positions?|work|openings?|vacancies|careers?) (?:in|for) /i, '')
    .replace(/(?: (?:jobs?|roles?|positions?|work|openings?|vacanc(?:y|ies)|careers?)){1,3}$/i, '');
  if (!isAllSupport(work)) return undefined;
  // "SOC" and "support" with nothing beside them are IT's; "SoC verification engineer" is a chip's.
  const named = isAny('soc', work)
    ? job.replace(/\bsoc\b/i, 'SOC analyst')
    : isAny('support', work) && !TWO_JOBS.test(work)
      ? job.replace(/\bsupport\b/i, 'IT support').replace(/\ba (?=IT support)/i, 'an ')
      : TIERED_WORK.test(work) && !TWO_JOBS.test(work)
        ? job
        : undefined;
  if (named === undefined) return undefined;
  // "Remote desktop support" and "onsite support" are kinds of work: the wish then goes last.
  const isKept = (one: string) => {
    const [was, is] = [line, one].map((said) => readWish(said, home).call);
    // "Onsite support" may say more once it is "onsite IT support", never less.
    return (
      (was?.remote ?? is?.remote) === is?.remote &&
      (was?.workplace ?? is?.workplace) === is?.workplace &&
      (!was?.employmentType || is?.employmentType !== undefined) &&
      (!was?.place || JSON.stringify(was.place) === JSON.stringify(is?.place))
    );
  };
  const wishLast = (wish: RegExp) => {
    const [said = ''] = wish.exec(named) ?? [];
    return `${named.replace(wish, ' ')} ${said.replace(',', '')}`.split(/\s+/).join(' ').trim();
  };
  // "Contract operations" is work too.
  return [named, wishLast(WORKPLACE), wishLast(/\bcontract\b,?/i)].find(isKept);
}

/** Skills and trades the catalog does not list, or few titles say (#1144). Cisco is an employer too, but beside network work. */
const MORE_SKILLS =
  /(?<!\b(?:at|for) )\b(?:(?:apache )?spark|cisco(?=.{0,40}\bnetwork)|(?<=\bnetwork .{0,40})cisco|ccna|ccnp|nlp|spring|ssis|ssrs|excel|jira|agile|fintech|health ?care|banking|insurance|e-?commerce|redux|express(?:[ .]?js)?|(?:rest(?:ful)?|soap) apis?|micro-?services?|big ?query|redshift|synapse|(?:informatica|talend)(?=.{0,40}\b(?:data|etl)\b)|(?<=\b(?:data|etl)\b.{0,40})(?:informatica|talend)|glue|power ?shell|bash|shell scripting|rabbit ?mq|cassandra|jest|webpack|tailwind(?: ?css)?|bootstrap|jquery|bitbucket|github actions|argo ?cd|helm|grafana|prometheus)\b/gi;
const ONLY_WHO =
  /^(?:(?:senior|junior|sr\.?|jr\.?|lead|staff|principal) ){0,2}(?:engineer|developer|programmer)s?(?: (?:jobs?|roles?|positions?))?$/i;
/**
 * #958: the last try: a job without the skills typed beside it, where no open job names them all:
 * "aws data engineer" is a data engineer. Undefined unless a job said in full is left: a "Python
 * developer" is not any developer.
 */
export function withoutSkills(typed: string, home: readonly string[] = []): string | undefined {
  // The search reads no such signs either: "data engineer (AWS)", "data engineer - AWS".
  const line = typed
    .replace(/[()[\]]| [-–|] (?![$£€₹\d])/g, ' ')
    .split(/\s+/)
    .join(' ')
    .trim();
  const without = (words: string) => {
    // "Data engineer with Spark experience", "Spark and NLP engineer": the words that join them go too.
    const left = words
      .replace(MORE_SKILLS, ' ')
      .split(/\s+/)
      .join(' ')
      .replace(/(?:[ ,]|\b(?:with|and|in|using|experience|skills|knowledge|of)\b){1,10}$/i, '')
      .replace(/^(?:[ ,]|\b(?:with|and|in|using|experience)\b){1,8}/i, '')
      .trim();
    const asked = askedSkills(left);
    // A clearance is asked of the person: a job without it is another job.
    if (asked?.skills.some((name) => name === ANY_CLEARANCE || name in IT_CLEARANCES))
      return undefined;
    // "React redux developer": the skill the catalog knows says what kind of developer.
    if (left !== words && asked && ONLY_WHO.test(asked.rest ?? '')) return left;
    return asked?.rest ?? (left === words ? undefined : left);
  };
  const work = readWish(line, home).call.query;
  const job = work && without(work);
  if (!job || !(isFullJob(job) || ONLY_WHO.test(askedSkills(job)?.rest ?? ''))) return undefined;
  // Of the work alone: a place may have its own "or", "New York or New Jersey".
  if (line.includes(work)) return line.replace(work, () => job);
  // "AWS remote data engineer": each word that went, where it stands.
  const bare = (word: string) => word.replace(/,$/, '');
  const kept = job.split(' ').map(bare);
  const gone = work
    .split(' ')
    .map(bare)
    .filter((word) => {
      const at = kept.indexOf(word);
      if (at >= 0) kept.splice(at, 1);
      return at < 0;
    });
  return line
    .split(' ')
    .filter((word) => {
      const at = gone.indexOf(bare(word));
      if (at >= 0) gone.splice(at, 1);
      return at < 0;
    })
    .join(' ')
    .replace(/,$/, '');
}
