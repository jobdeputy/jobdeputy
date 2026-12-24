import { resumeText, type StructuredResume } from './resume.js';

// #51 (decision 0015): the ATS match score. The LLM only lists a job's keywords (the
// `job-keywords` task); this code keeps those the posting really contains and computes the
// score, so the same résumé and job always get the same score, whichever model tailored it.

export const KEYWORD_KINDS = [
  'hard_skill',
  'title',
  'certification',
  'education',
  'soft_skill',
] as const;
export type KeywordKind = (typeof KEYWORD_KINDS)[number];

export interface JobKeyword {
  /** As the posting writes it, for example "Kubernetes" or "Bachelor's degree". */
  term: string;
  kind: KeywordKind;
  /** The posting asks for it ("must", "required"), rather than prefers it ("nice to have"). */
  required: boolean;
}

/** The recommended score before applying (decision 0013). */
export const MATCH_THRESHOLD = 80;

/**
 * A keyword may appear this many times in a tailored résumé (no keyword stuffing): the skills
 * list, the summary, and two bullets. The prompt asks for at most 3, leaving a margin. Here, not
 * in the checks (`packages/llm`), so the API's writing guidelines for assistants say the same
 * number (#273).
 */
export const KEYWORD_REPEAT_CAP = 4;

/**
 * The job-keywords prompt's version (`packages/llm` `jobKeywordsTask`), here so the API can
 * tell a cached job's keywords are current as the worker does (#273, get_tailoring_packet).
 */
export const JOB_KEYWORDS_VERSION = 2;
export const JOB_KEYWORDS_PROMPT = `job-keywords@v${JOB_KEYWORDS_VERSION}`;

/**
 * A job's cached keywords, if made for its current description by the current prompt: the one
 * rule the tailoring worker and the tailoring packet both use (else none: asked again).
 */
export function cachedKeywords(job: {
  descriptionHash?: string;
  keywords?: { descriptionHash: string; promptVersion: string; terms: JobKeyword[] };
}): JobKeyword[] | undefined {
  const cached = job.keywords;
  return cached &&
    cached.descriptionHash === (job.descriptionHash ?? '') &&
    cached.promptVersion === JOB_KEYWORDS_PROMPT
    ? cached.terms
    : undefined;
}

/**
 * #611 (decision 0015, amended 2026-12-20): where a job's keywords came from. `ai`: the
 * `job-keywords` prompt read the description (cached on the job). `word_list`: no current AI
 * keywords, so code found the description's skills in the catalog's IT skills list
 * (`@jobdeputy/catalog/skill-keywords`): skills only, never titles, degrees or soft skills, so a
 * score made from them is a skills score, never the full match score.
 */
export const KEYWORD_SOURCES = ['ai', 'word_list'] as const;
export type KeywordSource = (typeof KEYWORD_SOURCES)[number];

/**
 * The score code's version, stored with every score (decision 0015): raise it when weights,
 * aliases, or matching change, so scores made by different code are never compared.
 */
export const MATCH_SCORE_VERSION = 3;
/**
 * Fewer skills found in code than this give no score (#611), and no count beside a job (#1023):
 * with one or two, a single skill moves the share by 50 points or more, which says nothing.
 */
export const MIN_WORD_LIST_SKILLS = 3;
/** At most this many keywords are kept per job. */
export const MAX_JOB_KEYWORDS = 30;
/** Longer "keywords" are sentences, not keywords. */
const MAX_TERM_TOKENS = 5;
/**
 * #170: a soft skill is a word or two ("communication", "stakeholder management"); a longer one
 * is a description of the work ("product and business intuition"), which no ATS looks for.
 */
const MAX_SOFT_SKILL_TOKENS = 3;

/**
 * Weights (decision 0015, after Jobscan's order): hard skills count most, then titles; a
 * certification or degree counts only when required; soft skills count a little.
 */
export function keywordWeight(keyword: JobKeyword): number {
  switch (keyword.kind) {
    case 'hard_skill':
      return keyword.required ? 3 : 2;
    case 'title':
      return 2;
    case 'certification':
    case 'education':
      return keyword.required ? 2 : 0;
    case 'soft_skill':
      return 0.5;
  }
}

/**
 * Names that mean the same thing. The first name is the canonical one; every name is
 * normalised like the text, so "Amazon Web Services" in a job matches "AWS" in a résumé.
 */
const ALIASES: string[][] = [
  ['javascript', 'js', 'ecmascript'],
  ['typescript', 'ts'],
  ['nodejs', 'node.js', 'node js'],
  ['react', 'react.js', 'reactjs'],
  ['vue', 'vue.js', 'vuejs'],
  ['nextjs', 'next.js'],
  ['kubernetes', 'k8s'],
  ['postgresql', 'postgres', 'psql'],
  ['aws', 'amazon web services'],
  ['gcp', 'google cloud platform', 'google cloud'],
  ['azure', 'microsoft azure'],
  ['ml', 'machine learning'],
  ['ai', 'artificial intelligence'],
  ['llm', 'large language model'],
  ['nlp', 'natural language processing'],
  ['cicd', 'ci cd', 'continuous integration continuous delivery'],
  ['frontend', 'front end'],
  ['backend', 'back end'],
  ['fullstack', 'full stack'],
  ['csharp', 'c#'],
  ['cpp', 'c++'],
  ['mssql', 'sql server', 'ms sql'],
  ['ux', 'user experience'],
  [
    'bachelor',
    'bachelors',
    'bs',
    'bsc',
    'b.sc',
    'b.s',
    'btech',
    'b.tech',
    'beng',
    'b.eng',
    'undergraduate degree',
  ],
  ['master', 'masters', 'msc', 'm.sc', 'm.s', 'mtech', 'm.tech', 'meng', 'm.eng'],
  // #170: a master's degree, but not every master's degree is one.
  ['mba', 'master of business administration'],
  ['phd', 'ph.d', 'doctorate'],
];

const TOKEN = /[a-z0-9+#]+(?:\.[a-z0-9+#]+)*/g;

function rawTokens(text: string): string[] {
  const plain = text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[’`]/g, "'")
    .replace(/'s\b/g, '')
    // ".NET" would otherwise lose its dot and read as "net".
    .replace(/(^|[^a-z0-9])\.net\b/g, '$1dotnet');
  return (plain.match(TOKEN) ?? []).map(stem);
}

/** A light plural fold, applied to both sides: "APIs" matches "API", "services" "service". */
function stem(token: string): string {
  return token.length >= 4 && token.endsWith('s') && !token.endsWith('ss') && !token.includes('.')
    ? token.slice(0, -1)
    : token;
}

/** Each alias as normalised tokens, longest first, with its canonical token. */
const ALIAS_TABLE: { tokens: string[]; canonical: string }[] = ALIASES.flatMap((names) => {
  const canonical = `=${names[0]}`;
  return names.map((name) => ({ tokens: rawTokens(name), canonical }));
}).sort((a, b) => b.tokens.length - a.tokens.length);

/**
 * "GO" in capitals as the word, not the language: "GO/NO-GO", "GO-LIVE", "GO live", "GO ahead",
 * "GO getter", "ready to GO", "on the GO", "let's GO", "ready, set, GO", "no GO".
 */
const GO_BEFORE = /(?:[/-]|\b(?:ready[ \t]+to|on[ \t]+the|let['’]?s|set,?|no)[ \t]+)$/i;
const GO_AFTER = /^(?:[-/]|[ \t]+(?:live|ahead|getter|team|figure)\b)/i;
function goPhrase(text: string, at: number): boolean {
  return (
    GO_BEFORE.test(text.slice(Math.max(0, at - 16), at)) ||
    GO_AFTER.test(text.slice(at + 2, at + 12))
  );
}

/**
 * Technology names that are also common words ("the go-live", "the rest of the team") count
 * only as written for the technology: "Go", "GO" or "golang", "REST" or "RESTful".
 */
const CASED: [RegExp, string | ((match: string, at: number, text: string) => string)][] = [
  [/\bGo\b(?!-)(?!['’](?!s\b))/g, 'golang'],
  // "GO" in capitals (#117: "a MERN and GO starter framework", "Skills: JAVA GO SQL"), unless it
  // is the word in one of its common phrases (goPhrase).
  [
    /\bGO\b(?!['’](?![sS]\b))/g,
    (go, at: number, text: string) => (goPhrase(text, at) ? go : 'golang'),
  ],
  [/\bREST(?:ful)?\b|\bRest[Ff]ul\b|\brestful\b/g, 'restful'],
];

/**
 * Where a phrase cannot continue: a new line or list punctuation. Not a full stop: it also ends
 * abbreviations ("Ph.D. in Physics", "Sr. Engineer"), which must match their undotted forms.
 */
const BOUNDARY = /[\n,;:|•()[\]]/;
/**
 * A full stop then a capital starts a new sentence ("in SQL. Server costs" is not SQL Server),
 * unless it ends an abbreviation ("Sr. Software Engineer").
 */
const SENTENCE_END = /\b([A-Za-z][\w.]*)\.(?=\s+[A-Z])/g;
export const ABBREVIATIONS: ReadonlySet<string> = new Set(
  [
    'sr',
    'jr',
    'dr',
    'mr',
    'ms',
    'mrs',
    'st',
    'no',
    'vs',
    'inc',
    'ltd',
    'co',
    'corp',
    'dept',
  ].concat([
    'ph.d',
    'b.s',
    'm.s',
    'b.sc',
    'm.sc',
    'b.a',
    'm.a',
    'b.tech',
    'm.tech',
    'e.g',
    'i.e',
    'etc',
  ]),
);

/** Stands for a boundary among the tokens; no word normalises to it. */
const BREAK = '¦';

/**
 * Text as normalised tokens: lower case, no accents, plurals folded, every alias replaced by
 * one canonical token (marked with `=`, so it never collides with an ordinary word), and a
 * BREAK at every boundary, so "Node, JS tooling" never reads as "Node.js".
 */
export function normalisedTokens(text: string): string[] {
  let cased = text.replace(SENTENCE_END, (all, word: string) =>
    ABBREVIATIONS.has(word.toLowerCase()) ? all : `${word}\n`,
  );
  for (const [pattern, word] of CASED) {
    cased =
      typeof word === 'string'
        ? cased.replace(pattern, word)
        : cased.replace(pattern, (match: string, at: number, text: string) =>
            word(match, at, text),
          );
  }
  const out: string[] = [];
  for (const segment of cased.split(BOUNDARY)) {
    const tokens = rawTokens(segment);
    if (tokens.length === 0) continue;
    if (out.length > 0) out.push(BREAK);
    for (let i = 0; i < tokens.length; ) {
      const alias = ALIAS_TABLE.find(({ tokens: a }) => a.every((t, k) => tokens[i + k] === t));
      if (alias) {
        out.push(alias.canonical);
        i += alias.tokens.length;
      } else {
        out.push(tokens[i] as string);
        i += 1;
      }
    }
  }
  return out;
}

/** The key two terms share when they mean the same thing ("K8s" and "kubernetes"). */
export function termKey(term: string): string {
  return normalisedTokens(term).join(' ');
}

/**
 * #170: a skill never ends in what work produces: "experiment results", "roadmap decisions",
 * "cross-functional technical initiatives", "product and business intuition". Models list
 * them however the prompt asks (job-keywords v2 eval), so grounding drops them, when written in
 * lower case: a capitalised one is a name ("Application Insights", "Objectives and Key Results").
 */
const OUTCOME_ENDINGS: ReadonlySet<string> = new Set(
  ['results', 'decisions', 'initiatives', 'outcomes', 'insights', 'goals', 'priorities']
    .concat(['deliverables', 'intuition', 'impact'])
    .flatMap(rawTokens),
);

/**
 * #170: words that give a title's level, left out when a title is matched, so "Staff Software
 * Engineer" in a job matches "Sr. Software Development Engineer" in a résumé. Not "lead" or
 * "associate": "Tech Lead" and "Sales Associate" are roles.
 */
const SENIORITY: ReadonlySet<string> = new Set(
  ['staff', 'senior', 'sr', 'principal', 'junior', 'jr']
    .concat(['i', 'ii', 'iii', 'iv', '1', '2', '3', '4'])
    .flatMap(rawTokens),
);
/** Names of one role, for titles only (elsewhere "software development" stays itself). */
const TITLE_SYNONYMS: { tokens: string[]; as: string[] }[] = [
  'software development engineer',
  'software developer',
  'sde',
  'swe',
].map((name) => ({ tokens: rawTokens(name), as: rawTokens('software engineer') }));

/** Tokens as titles are matched: synonyms as one name, seniority words left out. */
function titleTokens(tokens: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < tokens.length; ) {
    const synonym = TITLE_SYNONYMS.find(({ tokens: s }) => s.every((t, k) => tokens[i + k] === t));
    if (synonym) {
      out.push(...synonym.as);
      i += synonym.tokens.length;
    } else {
      const token = tokens[i] as string;
      if (!SENIORITY.has(token)) out.push(token);
      i += 1;
    }
  }
  return out;
}

/** Degree levels by their canonical token; a higher degree meets a lower one's requirement. */
const DEGREE_LEVEL: ReadonlyMap<string, number> = new Map([
  ['=bachelor', 1],
  ['=master', 2],
  ['=mba', 2],
  ['=phd', 3],
]);
/** Degrees a keyword names as themselves: only that degree meets them (an MBA, not any master's). */
const NAMED_DEGREES: ReadonlySet<string> = new Set(['=mba']);
/**
 * Two-letter degrees that are also ordinary words ("MS Office", "MA" for Massachusetts), so not
 * aliases: in an education entry, a degree as "MS in Physics", "B.A. of Arts", or at the start of
 * a line ("MS", "MS Computer Science", "BA, Economics": the entry's degree).
 */
const SHORT_DEGREE_IN_ENTRY: [RegExp, number][] = [
  [/\bB\.?[AS]\.?(?=\s+(?:in|of)\s)|^[ \t]*B\.?[AS]\.?(?=[ \t,/]|$)/m, 1],
  [/\bM\.?[AS]\.?(?=\s+(?:in|of)\s)|^[ \t]*M\.?[AS]\.?(?=[ \t,/]|$)/m, 2],
];
/** In a degree keyword, "BS/MS" names the degrees, whatever follows them. */
const SHORT_DEGREE_IN_KEYWORD: [RegExp, number][] = [
  [/\bB\.?A\b/, 1],
  [/\bM\.?[AS]\b/, 2],
];
/** In a degree keyword, words that do not name a field: "a related field", "or equivalent". */
const NOT_A_FIELD =
  /\b(?:related|equivalent|similar|relevant|technical|quantitative|field|discipline|area|experience)\b/i;

/** "CS" as a field, in a degree keyword or an education entry only ("the CS team" is not one). */
const asField = (text: string) => text.replace(/\bCS\b/g, 'Computer Science');

function degreeLevels(tokens: readonly string[], text: string, short: [RegExp, number][]) {
  return [
    ...tokens.flatMap((t) => DEGREE_LEVEL.get(t) ?? []),
    ...short.flatMap(([pattern, level]) => (pattern.test(text) ? [level] : [])),
  ];
}

/**
 * The fields a degree keyword names: the words after "in", split at "or", commas and slashes,
 * without "a related field" and the like. "Master's degree in Computer Science or a related
 * field" names Computer Science; "Computer Science and Engineering" is one field.
 */
function degreeFields(term: string): string[] {
  const at = term.search(/\bin\s/i);
  if (at < 0) return [];
  return asField(term.slice(at + 3))
    .split(/,|\/|\bor\b/i)
    .map((part) => part.trim().replace(/^(?:a|an|the)\s+/i, ''))
    .filter((part) => part !== '' && !NOT_A_FIELD.test(part));
}

interface EducationEntry {
  level: number;
  index: TermIndex;
}

export interface TermIndexOptions {
  /**
   * #170: the résumé's education entries, each its degree and field (one per line): degrees are
   * matched by level and field only there (resumeIndex). Without them, only as written: a line
   * of plain text cannot tell "Master of Science" from "Scrum Master" or "Boston, MA".
   */
  education?: readonly string[];
}

/** A text, normalised once, that terms are looked up in as whole-word phrases. */
export class TermIndex {
  private readonly tokens: string[];
  private readonly education: readonly string[] | undefined;
  private titles: string[] | undefined;
  private entries: EducationEntry[] | undefined;

  constructor(text: string, options: TermIndexOptions = {}) {
    this.tokens = normalisedTokens(text);
    this.education = options.education;
  }

  /** How many times the term appears. */
  count(term: string): number {
    return countTokens(this.tokens, normalisedTokens(term));
  }

  has(term: string): boolean {
    return this.count(term) > 0;
  }

  /**
   * #170: whether a job's keyword is in the text, by its kind. A title matches without its
   * seniority words; a degree matches an education entry with a degree of at least its level,
   * in one of the fields it names.
   */
  matches(keyword: JobKeyword): boolean {
    if (this.has(keyword.term)) return true;
    if (keyword.kind === 'title') {
      // One word left ("engineer" of "Principal Engineer") would match "worked with engineers".
      const core = titleTokens(normalisedTokens(keyword.term));
      if (core.length < 2) return false;
      this.titles ??= titleTokens(this.tokens);
      return countTokens(this.titles, core) > 0;
    }
    if (keyword.kind === 'education') return this.hasDegree(keyword.term);
    return false;
  }

  private hasDegree(term: string): boolean {
    const all = normalisedTokens(term);
    const named = all.filter((t) => NAMED_DEGREES.has(t));
    if (named.some((t) => this.educationEntries().some((e) => e.index.tokensHave(t)))) return true;
    // "Master's degree or MBA": any master's meets the rest; "MBA or equivalent" needs the MBA.
    const tokens = all.filter((t) => !NAMED_DEGREES.has(t));
    const levels = degreeLevels(tokens, term, SHORT_DEGREE_IN_KEYWORD);
    if (named.length > 0 && levels.length === 0) return false;
    const fields = degreeFields(term);
    if (levels.length === 0 && fields.length === 0) return false;
    // With no level, "a degree in Physics" needs any degree, in that field.
    const needed = levels.length > 0 ? Math.min(...levels) : 1;
    return this.educationEntries().some(
      (entry) =>
        entry.level >= needed &&
        (fields.length === 0 || fields.some((field) => entry.index.has(field))),
    );
  }

  /** Whether the text has this normalised token (an alias's canonical one, "=mba"). */
  tokensHave(token: string): boolean {
    return this.tokens.includes(token);
  }

  private educationEntries(): EducationEntry[] {
    this.entries ??= (this.education ?? []).flatMap((entry) => {
      const level = Math.max(
        0,
        ...degreeLevels(normalisedTokens(entry), entry, SHORT_DEGREE_IN_ENTRY),
      );
      return level > 0 ? [{ level, index: new TermIndex(asField(entry)) }] : [];
    });
    return this.entries;
  }
}

function countTokens(tokens: readonly string[], needle: readonly string[]): number {
  if (needle.length === 0) return 0;
  let found = 0;
  for (let i = 0; i + needle.length <= tokens.length; i++) {
    if (needle.every((t, k) => tokens[i + k] === t)) found += 1;
  }
  return found;
}

/** #170: a structured résumé's text, indexed with its education entries. */
export function resumeIndex(resume: StructuredResume): TermIndex {
  return new TermIndex(resumeText(resume), {
    education: resume.education.map((d) => [d.degree, d.field].filter(Boolean).join('\n')),
  });
}

/**
 * Prompt-injection rule 4 (decision 0010) for keywords: keeps only terms the posting really
 * contains, of a sensible length, once each (a repeat makes the kept one required if either is,
 * and of the stricter kind), at most MAX_JOB_KEYWORDS. Returns the kept keywords and how many were dropped for
 * not being in the posting or being too long (repeats and those past the cap are not counted).
 */
export function groundKeywords(
  keywords: readonly JobKeyword[],
  posting: string,
): { kept: JobKeyword[]; dropped: number } {
  const index = new TermIndex(posting);
  const byKey = new Map<string, JobKeyword>();
  let dropped = 0;
  for (const keyword of keywords) {
    const key = termKey(keyword.term);
    const size = key.split(' ').length;
    const known = byKey.get(key);
    if (
      key === '' ||
      size > MAX_TERM_TOKENS ||
      (keyword.kind === 'soft_skill' && size > MAX_SOFT_SKILL_TOKENS) ||
      ((keyword.kind === 'hard_skill' || keyword.kind === 'soft_skill') &&
        size > 1 &&
        keyword.term === keyword.term.toLowerCase() &&
        OUTCOME_ENDINGS.has(key.slice(key.lastIndexOf(' ') + 1))) ||
      !index.has(keyword.term)
    ) {
      dropped += 1;
    } else if (known) {
      if (keyword.required) known.required = true;
      if (STRICTNESS[keyword.kind] > STRICTNESS[known.kind]) known.kind = keyword.kind;
    } else if (byKey.size < MAX_JOB_KEYWORDS) {
      byKey.set(key, { term: keyword.term.trim(), kind: keyword.kind, required: keyword.required });
    }
  }
  return { kept: [...byKey.values()], dropped };
}

/** A term listed twice keeps its strictest kind (a hard skill is never checked as a soft one). */
const STRICTNESS: Record<KeywordKind, number> = {
  hard_skill: 4,
  certification: 3,
  education: 2,
  title: 1,
  soft_skill: 0,
};

export interface MatchScore {
  /** 0–100, or null when the job has no keyword that counts. */
  score: number | null;
  matched: JobKeyword[];
  missing: JobKeyword[];
}

/** Weighted keyword coverage of a résumé's text (decision 0015). */
export function matchScore(
  keywords: readonly JobKeyword[],
  resume: string | TermIndex,
): MatchScore {
  const index = typeof resume === 'string' ? new TermIndex(resume) : resume;
  let total = 0;
  let found = 0;
  const matched: JobKeyword[] = [];
  const missing: JobKeyword[] = [];
  for (const keyword of keywords) {
    const weight = keywordWeight(keyword);
    if (weight === 0) continue;
    total += weight;
    if (index.matches(keyword)) {
      found += weight;
      matched.push(keyword);
    } else {
      missing.push(keyword);
    }
  }
  return { score: total === 0 ? null : Math.round((100 * found) / total), matched, missing };
}
