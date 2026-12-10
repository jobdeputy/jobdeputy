/**
 * #376: the words of a job title, as the title tables and the classifier compare them. The
 * table's builder and the classifier use these same functions, so a title in a table and the
 * same title in a posting always come to the same words.
 */

/** Words that say nothing of the job. */
const STOP_WORDS: ReadonlySet<string> = new Set([
  'a',
  'an',
  'and',
  'the',
  'for',
  'in',
  'at',
  'to',
  'with',
  'or',
  'on',
  'by',
]);

/**
 * One spelling per word. Short forms recruiters write, and the British spellings of the UK
 * coding index beside the American ones of O*NET, so the two tables meet on one word.
 */
const CANONICAL: ReadonlyMap<string, string> = new Map(
  Object.entries({
    sr: 'senior',
    snr: 'senior',
    jr: 'junior',
    jnr: 'junior',
    mgr: 'manager',
    mngr: 'manager',
    eng: 'engineer',
    engr: 'engineer',
    engineering: 'engineer',
    dev: 'developer',
    asst: 'assistant',
    assoc: 'associate',
    admin: 'administrator',
    exec: 'executive',
    dir: 'director',
    coord: 'coordinator',
    rep: 'representative',
    supv: 'supervisor',
    mgmt: 'management',
    ops: 'operations',
    vp: 'vice president',
    svp: 'senior vice president',
    evp: 'executive vice president',
    avp: 'assistant vice president',
    hr: 'human resources',
    // British to American.
    programme: 'program',
    organisation: 'organization',
    organisational: 'organizational',
    organiser: 'organizer',
    centre: 'center',
    labour: 'labor',
    labourer: 'laborer',
    counsellor: 'counselor',
    colour: 'color',
    behaviour: 'behavior',
    behavioural: 'behavioral',
    paediatric: 'pediatric',
    anaesthetist: 'anesthetist',
    anaesthetic: 'anesthetic',
    theatre: 'theater',
    licence: 'license',
    catalogue: 'catalog',
    jewellery: 'jewelry',
    jeweller: 'jeweler',
    tyre: 'tire',
    defence: 'defense',
    specialised: 'specialized',
    analyser: 'analyzer',
    moulder: 'molder',
  }),
);

/** Two words written as one, or one as two: "front end" and "frontend" (from the table). */
export type Joins = ReadonlyMap<string, string>;

/** A plural as its singular, for the common English endings only. */
function singular(word: string): string {
  if (word.length < 5) return word;
  if (word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (/(ss|us|is|os|ics)$/.test(word)) return word;
  if (word.endsWith('s')) return word.slice(0, -1);
  return word;
}

/** A field pack's own spellings: a word, as the words it stands for. */
export type Spellings = ReadonlyMap<string, readonly string[]>;

/**
 * The words as written: lower case, without accents or punctuation, each in its one
 * spelling. What names a technology keeps its signs ("c++", "c#", "node.js").
 */
export function rawWords(text: string, spellings?: Spellings): string[] {
  const words = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9+#.\s]/g, ' ')
    .split(/\s+/)
    .map((word) => word.replace(/^[.+#]+|\.+$/g, ''))
    .filter(Boolean);
  const out: string[] = [];
  for (const word of words) {
    const own = spellings?.get(word);
    const canonical = CANONICAL.get(word);
    if (own !== undefined) out.push(...own);
    else if (canonical === undefined) out.push(word);
    else out.push(...canonical.split(' '));
  }
  return out;
}

/**
 * "Director of Engineering" as "Engineering Director", and "Assistant to the CEO" as "CEO
 * Assistant": the role's name comes last.
 */
function nameLast(words: readonly string[]): readonly string[] {
  // Whom the role serves: only "to the", since "Procure to Pay" and the like name the work.
  const to = words.findIndex((word, i) => i > 0 && word === 'to' && words[i + 1] === 'the');
  if (to > 0 && to + 2 < words.length) {
    return [...nameLast(words.slice(to + 2)), ...nameLast(words.slice(0, to))];
  }
  const at = words.indexOf('of');
  if (at <= 0 || at === words.length - 1) return words.filter((word) => word !== 'of');
  const name = words.slice(0, at);
  const what = words.slice(at + 1).filter((word) => word !== 'of');
  return [...what, ...name];
}

/** Joins each pair of words that the table also knows as one word. */
function joined(words: readonly string[], joins: Joins | undefined): string[] {
  if (joins === undefined || joins.size === 0) return [...words];
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const one = i + 1 < words.length ? joins.get(`${words[i]} ${words[i + 1]}`) : undefined;
    if (one === undefined) {
      out.push(words[i] as string);
    } else {
      out.push(one);
      i += 1;
    }
  }
  return out;
}

/** From words as written (`rawWords`) to the words that are compared. */
export function comparable(words: readonly string[], joins?: Joins): string[] {
  const kept = nameLast(words)
    .filter((word) => !STOP_WORDS.has(word))
    .map(singular);
  return joined(kept, joins);
}

/** The words of a title that are compared: no filler words, singular, the role's name last. */
export function titleWords(text: string, joins?: Joins, spellings?: Spellings): string[] {
  return comparable(rawWords(text, spellings), joins);
}

/** A title's key in the tables. */
export const titleKey = (words: readonly string[]): string => words.join(' ');
