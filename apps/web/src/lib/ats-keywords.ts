import { readItFacts } from '@jobdeputy/catalog/facts';
import { type JobKeyword, TermIndex } from '@jobdeputy/shared/match-score';
import { CASED_TERMS, CERTIFICATES, TERMS } from './ats-terms.ts';
import { isJobTitle } from './ats-view.ts';

/**
 * #1290: what a job post asks for, read by plain rules in the browser: the skills and certificates
 * we know by name, for every field; the names the post itself uses in its requirements ("Kronos",
 * "SAP FICO"); its degree; and its title. The résumé is then looked up under every way each one is
 * written. No AI and no request.
 */
const MAX_KEYWORDS = 30;
/** The post's own names, past the ones we know: few, so a long post doesn't drown the real ones. */
const MAX_OWN_NAMES = 10;
/** Fewer than this many (the title aside) say too little for a match (as MIN_WORD_LIST_SKILLS). */
export const MIN_JOB_KEYWORDS = 3;

const REQUIRED =
  /^(?:(?:key|minimum|basic|essential|job|core|required|technical)\s+)*(?:requirements?|qualifications?|required|essentials?|must[- ]haves?|skills|skills (?:and|&) (?:experience|qualifications)|experience|what you(?:['’]ll| will)? (?:need|bring|have)|what we(?:['’]re| are) looking for|who you are|you have|about you|your (?:profile|background|skills)|(?:the )?ideal candidate)\b.{0,25}$/i;
const PREFERRED =
  /^(?:preferred|nice[- ]to[- ]haves?|bonus|pluses|desired|desirable|good[- ]to[- ]have|it(?:['’]s| is) a plus|extra credit)\b.{0,30}$/i;
/** Not what the job asks of a person: nothing here is a keyword. */
const ASIDE =
  /^(?:benefits|perks|what we offer|we offer|why (?:join|work)|compensation|salary|pay|about (?:us|the company|our)|who we are|our (?:values|culture|company)|equal (?:opportunity|employment)|eeo|diversity|how to apply|to apply|privacy)\b.{0,40}$/i;
const DUTIES =
  /^(?:(?:key|main|your|core)\s+)*(?:responsibilities|duties|what you(?:['’]ll| will) (?:do|be doing)|the role|about the (?:role|job|position)|job (?:description|summary)|overview|day to day)\b.{0,25}$/i;
/** A line that says so itself, whatever heading it is under. */
const SAYS_PREFERRED =
  /\b(?:preferred|nice to have|a (?:big |strong )?plus|bonus|desirable|advantageous)\b/i;

type Part = 'required' | 'preferred' | 'duties' | 'aside' | 'other';
interface Line {
  text: string;
  part: Part;
}

function partsOf(post: string): Line[] {
  let part: Part = 'other';
  return post.split(/\r?\n/).flatMap((raw) => {
    const text = raw.trim();
    const heading = text.replace(/^[#*\s]+/, '').replace(/[:：*\s]+$/, '');
    if (!heading) return [];
    const starts: [RegExp, Part][] = [
      [ASIDE, 'aside'],
      [PREFERRED, 'preferred'],
      [REQUIRED, 'required'],
      [DUTIES, 'duties'],
    ];
    const next =
      /[.!?]$/.test(heading) || /^[-•*▪]/.test(text)
        ? undefined
        : starts.find(([re]) => re.test(heading));
    if (next) part = next[1];
    return [{ text, part: part !== 'aside' && SAYS_PREFERRED.test(text) ? 'preferred' : part }];
  });
}

/** Words with a capital that name nothing a résumé could have. */
const NOT_A_NAME = new Set(
  (
    'a an the i we you our your us usa uk eu uae eeo pto est pst cst mst cet gmt am pm ok tbd faq ' +
    'hr it ceo cto cfo vp id ids etc nb usd gbp eur inr ote wfh dei llc ltd inc plc ' +
    'ability able strong excellent good great proven solid deep minimum must should will experience ' +
    'experienced knowledge understanding familiarity familiar proficiency proficient working hands-on ' +
    'demonstrated previous prior degree bachelor bachelors master masters phd bs ba ms ma mba bsc msc ' +
    'btech mtech be bsn msn diploma university college school computer science engineering or and with ' +
    'in of for to at on as is if by from this that these those are be have has full-time part-time ' +
    'remote hybrid onsite monday tuesday wednesday thursday friday saturday sunday january february ' +
    'march april may june july august september october november december required preferred ' +
    'requirements qualifications skills years year new york london india california texas america ' +
    'united states kingdom communication teamwork leadership bonus plus ideally candidate candidates'
  ).split(' '),
);

/** Names a requirement line uses that no list has: acronyms, "HubSpot"-style and capitalised ones. */
function ownNames(line: string): string[] {
  const names: string[] = [];
  const text = line.replace(/^[-•*▪◦–\s]+/, '');
  for (const sentence of text.split(/[.!?;:]\s+/)) {
    for (const [at, item] of sentence.split(/\s*[,()/|]\s*|\s+(?:and|or)\s+/).entries()) {
      const words = item.split(/\s+/).filter(Boolean);
      let run: string[] = [];
      const close = () => {
        if (run.length > 0 && run.length <= 3) names.push(run.join(' '));
        run = [];
      };
      words.forEach((raw, i) => {
        const word = raw.replace(/^['"“‘]+|['"”’.,;:]+$/g, '');
        const acronym = /^[A-Z][A-Z0-9&+-]{1,6}$/.test(word);
        const camel = /^[A-Za-z][a-z0-9]*[A-Z][A-Za-z0-9]*$/.test(word);
        // The sentence's own first word has a capital anyway, unless it stands alone in a list.
        const capital = /^[A-Z][a-z0-9]{2,}$/.test(word) && (i > 0 || at > 0);
        if ((acronym || camel || capital) && !NOT_A_NAME.has(word.toLowerCase())) run.push(word);
        else close();
      });
      close();
    }
  }
  return names;
}

const BACHELOR =
  /\b(?:bachelor(?:['’]?s)?|b\.?sc|b\.?tech|b\.?eng?|bsn|bba|undergraduate degree)\b|\bB\.?[SA]\.?(?=\s|\/|,|$)/i;
const MASTER =
  /\bmaster(?:['’]?s\b(?=\s+(?:degree|in|or|level))|\s+of\b)|\bM\.?Sc\b|\bM\.?Tech\b|\bMBA\b|\bMSN\b/i;
const DOCTOR = /\bph\.?\s?d\b|\bdoctorate\b/i;
const ANY_DEGREE =
  /\b(?:a|college|university|relevant|related|\p{L}+ing|science)\s+degree\b(?!\s+of\b)/iu;

function degreeIn(line: string): string | null {
  if (BACHELOR.test(line.replace(/\bBA\b(?!\s*[/,]|\s+(?:in|or|degree))/g, '')))
    return "Bachelor's degree";
  if (MASTER.test(line)) return "Master's degree";
  if (DOCTOR.test(line)) return 'PhD';
  return ANY_DEGREE.test(line) ? 'Degree' : null;
}

/** The post's title: named as one, else among its first lines the one that reads as a job. */
export function jobTitle(post: string): string | null {
  const named = /^\s*(?:job title|title|position|role)\s*[:：-]\s*(.{3,80})$/im.exec(post)?.[1];
  const lines = post
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 8);
  const reads = (l: string) =>
    l.split(/\s+/).length <= 9 && !/[.!?:]$/.test(l) && !/^[-•*]/.test(l);
  const first = lines[0] ?? '';
  const boilerplate = [REQUIRED, PREFERRED, ASIDE, DUTIES].some((re) => re.test(first));
  const found =
    named ??
    lines.find((l) => reads(l) && isJobTitle(l)) ??
    (reads(first) && !boilerplate && /^\p{Lu}/u.test(first) ? first : undefined);
  if (!found) return null;
  const title = found
    .replace(/\s*\([^)]*\)/g, '')
    .split(/\s+(?:at|@)\s+|\s+[-–—|]\s+|\s*[|·•,]\s*/)[0]
    ?.trim();
  return title || null;
}

/** Every way a keyword is written, for looking it up in the résumé. */
const WAYS = new Map<string, readonly string[]>(
  [...TERMS, ...CERTIFICATES].map((names) => [names[0] as string, names]),
);
/** Every way the résumé may write a keyword; itself when no list has it. */
export const waysOf = (term: string): readonly string[] => {
  if (term === "Bachelor's degree" || term === "Master's degree") return [];
  return term === 'Microsoft Excel' ? [term, 'Excel'] : (WAYS.get(term) ?? [term]);
};
const CASED = new Map(CASED_TERMS.map(({ term, as }) => [term, as]));

/** What the post asks for, the required ones first. */
export function readJobPost(post: string): JobKeyword[] {
  const lines = partsOf(post).filter((l) => l.part !== 'aside');
  const text = lines.map((l) => l.text).join('\n');
  const headed = lines.some((l) => l.part === 'required' || l.part === 'preferred');
  const found = new Map<string, JobKeyword>();
  /** Required if any line under a "requirements" heading (or, with none, any line) names it. */
  const add = (term: string, kind: JobKeyword['kind'], names: (line: string) => boolean) => {
    const where = lines.filter((l) => names(l.text)).map((l) => l.part);
    const required = where.length === 0 || where.some((p) => p !== 'preferred');
    // The shared score leaves out a certificate that is only preferred; here it is still listed.
    const as = kind === 'certification' && !required ? 'hard_skill' : kind;
    found.set(term.toLowerCase(), { term, kind: as, required });
  };

  const title = jobTitle(post);
  const index = new TermIndex(text);
  for (const skill of readItFacts(text).skills) {
    add(skill, 'hard_skill', (l) => readItFacts(l).skills.includes(skill));
  }
  for (const [lists, kind] of [
    [TERMS, 'hard_skill'],
    [CERTIFICATES, 'certification'],
  ] as const) {
    for (const names of lists) {
      if (!names.some((n) => index.has(n))) continue;
      add(names[0] as string, kind, (l) => {
        const line = new TermIndex(l);
        return names.some((n) => line.has(n));
      });
    }
  }
  for (const { term, as } of CASED_TERMS) {
    if (as.test(text)) add(term, 'hard_skill', (l) => as.test(l));
  }

  // The post's own names, from what it asks for only (its story names people and places).
  const known = new TermIndex(
    [...found.values()].flatMap((k) => WAYS.get(k.term) ?? [k.term]).join('\n'),
  );
  const asks = lines.filter((l) =>
    headed ? l.part === 'required' || l.part === 'preferred' : /^[-•*▪]/.test(l.text),
  );
  let own = 0;
  for (const { text: line } of asks) {
    for (const name of ownNames(line)) {
      if (own >= MAX_OWN_NAMES) break;
      const same = known.has(name) || found.has(name.toLowerCase()) || name === title;
      if (same || [...found.values()].some((k) => new TermIndex(name).has(k.term))) continue;
      add(name, 'hard_skill', (l) => l.includes(name));
      own += 1;
    }
  }

  const degree = lines.map((l) => ({ ...l, degree: degreeIn(l.text) })).find((l) => l.degree);
  if (degree?.degree) {
    found.set('degree', {
      term: degree.degree,
      kind: 'education',
      required: degree.part !== 'preferred',
    });
  }
  const skills = [...found.values()].sort((a, b) => Number(b.required) - Number(a.required));
  return [
    ...skills.slice(0, MAX_KEYWORDS),
    ...(title ? [{ term: title, kind: 'title', required: true } as const] : []),
  ];
}

/** Whether the post named enough for a match to mean something. */
export const enoughKeywords = (keywords: readonly JobKeyword[]): boolean =>
  keywords.filter((k) => k.kind !== 'title').length >= MIN_JOB_KEYWORDS;

/** Degrees the shared matcher doesn't know, written as ones it does. */
const DEGREE_WORDS: [RegExp, string][] = [
  [/\bBSN\b/g, 'Bachelor in Nursing'],
  [/\bMSN\b/g, 'Master in Nursing'],
  [/\bB\.?B\.?A\b\.?/g, 'Bachelor in Business'],
  [/\bB\.?Com\b\.?/gi, 'Bachelor in Commerce'],
  [/\bB\.?C\.?A\b\.?/g, 'Bachelor in Computer Applications'],
  [/\bM\.?C\.?A\b\.?/g, 'Master in Computer Applications'],
  [/\bB\.?E\b\.?(?=\s|,|$)/g, 'Bachelor in Engineering'],
  [/\bB\.?Ed\b\.?/g, 'Bachelor in Education'],
  [/\bLL\.?B\b\.?|\bMBBS\b/g, 'Bachelor'],
  [/\bJ\.?D\b\.?(?=\s|,|$)/g, 'PhD'],
];
/** A line that is about a degree, for a résumé whose Education heading we can't find. */
const DEGREE_LINE =
  /\bbachelor|\bmaster(?:['’]?s\b|\s+of\b|\s+in\b)|\bph\.?d|\b[BM]\.?(?:Sc|Tech|Eng|Com)\b|\bBSN\b|\bMSN\b|\bMBA\b|\bB\.?[SA]\.?\s+(?:in|of)\b/i;

function degreeLines(resume: string, education: readonly string[]): string[] {
  const lines =
    education.length > 0 ? education : resume.split(/\r?\n/).filter((l) => DEGREE_LINE.test(l));
  return lines.map((line) => DEGREE_WORDS.reduce((l, [re, words]) => l.replace(re, words), line));
}

/** The résumé, looked up under every way a keyword is written. */
export class ResumeTerms extends TermIndex {
  private readonly skills: ReadonlySet<string>;
  private readonly anyDegree: boolean;
  private readonly text: string;

  constructor(text: string, education: readonly string[] = []) {
    const degrees = degreeLines(text, education);
    super(text, { education: degrees });
    this.text = text;
    this.skills = new Set(readItFacts(text).skills);
    this.anyDegree = super.matches({
      term: "Bachelor's degree",
      kind: 'education',
      required: true,
    });
  }

  override count(term: string): number {
    const ways = WAYS.get(term) ?? [term];
    return Math.max(...ways.map((way) => super.count(way)));
  }

  override matches(keyword: JobKeyword): boolean {
    if (keyword.kind === 'education' && keyword.term === 'Degree') return this.anyDegree;
    if (this.skills.has(keyword.term) || CASED.get(keyword.term)?.test(this.text)) return true;
    return super.matches(keyword);
  }
}
