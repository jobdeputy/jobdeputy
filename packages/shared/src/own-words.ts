import { z } from 'zod';
import { expectedVersion } from './profile.js';
import type { StructuredResume } from './resume.js';
import { cutAtWord } from './text.js';

/**
 * #1267: what the person did in each job, in their own words (`users` → `OWN_WORDS`), so a résumé
 * can be written from them and not from an older résumé an AI wrote. Kept as typed: nothing
 * rewrites, shortens or corrects them. Kept with the person, not a file: a new upload, another
 * default or a deleted résumé never loses them, so each job here has its own title and employer.
 */

/** Jobs kept, at most: as many as a résumé has. */
export const MAX_OWN_WORDS_JOBS = 12;
/**
 * One answer, at most. 12 jobs × 3 answers × 2,000 characters of 3 bytes (Devanagari, CJK) is
 * 216 kB, inside DynamoDB's 400 kB an item.
 */
export const OWN_WORDS_MAX = 2000;

/** The three questions: what they did, what they're proud of, and what changed because of them. */
export const OWN_WORDS_QUESTIONS = ['did', 'proud', 'changed'] as const;
export type OwnWordsQuestion = (typeof OWN_WORDS_QUESTIONS)[number];

const words = z.string().trim().min(1).max(OWN_WORDS_MAX).optional();
const name = z.string().trim().min(1).max(120);
/** As the résumé writes it, for example "Mar 2021" (`resumeExperience`). */
const date = z.string().trim().min(1).max(40).optional();

const ownWordsJobInput = z
  .strictObject({
    /** The app's own (a UUID): the same job keeps it when its title or dates are corrected. */
    id: z.uuid(),
    title: name,
    employer: name,
    start: date,
    end: date,
    did: words,
    proud: words,
    changed: words,
  })
  .refine((job) => OWN_WORDS_QUESTIONS.some((question) => job[question] !== undefined), {
    message: 'Answer at least one question.',
    path: ['did'],
  });

/**
 * `PUT /me/own-words` (the person's own, in the app): every job as it is to be, at the version
 * read. One left out is deleted.
 */
export const ownWordsInput = z.strictObject({
  version: expectedVersion,
  jobs: z
    .array(ownWordsJobInput)
    .max(MAX_OWN_WORDS_JOBS)
    .refine((jobs) => new Set(jobs.map((job) => job.id)).size === jobs.length, {
      message: 'Each job once.',
    }),
});
export type OwnWordsInput = z.infer<typeof ownWordsInput>;

/** One job's words, as stored and shown. */
export type OwnWordsJob = OwnWordsInput['jobs'][number] & {
  /** When the person last changed it (ISO time). */
  at: string;
};

/** `GET /me/own-words`: every job, with the item's version (0: none saved). */
export interface OwnWords {
  version: number;
  jobs: OwnWordsJob[];
}

/** What tailoring reads of one job's words, and of all of them (characters), so a prompt has a size. */
export const OWN_WORDS_READ_PER_JOB = 3_000;
export const OWN_WORDS_READ = 12_000;

/** A résumé entry's own words: its ID in that résumé, and what the person wrote about it. */
export interface EntryWords {
  id: string;
  text: string;
}

/** Someone else, as people write it. */
const OTHERS = String.raw`(?:(?:another|other|a different|a separate) (?:teams?|person|people|departments?|company|group)|(?:someone|somebody) else|(?:colleagues?|co-?workers?|teammates?|contractors?|vendors?|managers?|boss|consultants?))`;
const DID = String.raw`(?:ran|runs?|did|does|handled|handles|built|wrote|kept|led|leads|set up|took (?:care|over)|managed|manages|owned|owns|looked after|maintained|used|uses|made|designed|created|developed|(?:was|were|is|are) (?:responsible|in charge))`;

/** A sentence that says what the person did not do, does not know, or that someone else did. */
const DENIED = new RegExp(
  [
    String.raw`\b(?:not|never|nobody|cannot|neither|nor|none|hardly|barely|unfamiliar|no longer|yet to)\b`,
    String.raw`\bno (?:\w+ )?(?:experience|exposure|knowledge|training|involvement|part|idea)\b`,
    String.raw`\b(?:did|do|does|was|were|have|has|had|is|are|ca|could|would|wo)n['’]?t\b`,
    String.raw`\b${OTHERS} ${DID}\b`,
    String.raw`\b(?:was|were|is|are|by|belonged to) (?:(?:a|my|our|the) )?${OTHERS}\b`,
    // "Kafka was handled by Sarah"; not "used by 40 stores", nor "built by hand".
    String.raw`\b(?:handled|run|done|built|managed|owned|maintained|looked after|led|written|set up|designed|developed|created) by (?!me\b|us\b|myself\b|hand\b|my\b|our\b|\d)`,
    String.raw`\b(?:want|wanted|hope|hoped|plan|planned|like|love) to (?:learn|try|use|get into|know)\b`,
  ].join('|'),
  'i',
);

/**
 * A denial that only points back ("I never touched it", "That was another team"): what it denies
 * is named in the sentence before it. Not one that names it itself ("the Kafka part was another
 * team, I never used it"), nor one about how the thing did ("It never fails now").
 */
const POINTS_BACK = new RegExp(
  [
    String.raw`^\W*(?:(?:but|and|though|although|so)\s+)?(?:I|we)\b[^,;]*(?:\b(?:not|never|cannot)\b|n['’]?t\b)[^,;]*\b(?:it|that|this|them|those|these)\b`,
    String.raw`^\W*(?:(?:but|and|though|although|so)\s+)?(?:it|that|this|they|those|these)\b[^,;]*(?:\b${OTHERS}\b|(?:\bnot|n['’]?t)\s+(?:me|mine|my|us|ours?)\b|\bby (?!me\b|us\b|hand\b|my\b|our\b|\d))`,
  ].join('|'),
  'i',
);

/**
 * "without Kafka", "without downtime": what comes after it was not there; the rest was. The whole
 * list goes ("without Kafka, Flink or Spark"), and a clause after a comma stays. Word by word and
 * not one pattern: on text made for it, a pattern for a list can take for ever.
 */
function dropWithout(sentence: string): string {
  const [first = '', ...rest] = sentence.split(/\bwithout\b/i);
  const kept = rest.map((part) => {
    const clauses = part.split(/(?=[,;])/);
    let end = 1;
    for (let i = 1; i < clauses.length; i++) {
      const words = (clauses[i] ?? '').slice(1).trim().split(' ');
      const joins = words.findIndex((word) => /^(?:or|and|nor)$/i.test(word));
      if (joins >= 0 && joins <= 2) end = i + 1;
      if (joins >= 0 || words.length > 2) break;
    }
    return clauses.slice(end).join('');
  });
  return [first.trimEnd(), ...kept].join('');
}

const ILLNESS =
  '(?:cancer|stroke|heart attack|surgery|operation|miscarriage|breakdown|depression|anxiety|illness|injury|accident|chemo\\w*|baby)';
/**
 * A sentence about the person's own health or leave, or how a job ended: never a résumé's
 * business. Work about those ("maternity leave requests", "a cancer ward") is.
 */
const PRIVATE = new RegExp(
  [
    String.raw`\boff (?:sick|work)\b`,
    String.raw`\bI(?:['’]\w+)? (?:\w+ )?(?:(?:was|went|am|been) (?:\w+ )?on|took|had|needed) (?:[\w-]+ ){0,4}leave\b(?! (?:requests?|cases?|policy|system))`,
    String.raw`\b(?:was|went) on (?:\w+ )?leave\b|\bmy (?:\w+ ){0,2}leave\b`,
    String.raw`\b(?:was|were|got|been|being|felt) (?:sick|ill|pregnant|fired|laid off|let go|made redundant|depressed|diagnosed|hospitali[sz]ed|in hospital)\b`,
    String.raw`\bmy (?:own |mental |physical )?(?:health|pregnancy|divorce|disability|${ILLNESS})\b`,
    String.raw`\bI (?:\w+ )?(?:had|have|got|suffered|survived) (?:(?:a|an|my|some|bad|major|minor|serious) ){0,2}(?:[a-z]+ )?${ILLNESS}\b(?! (?:patients?|wards?|units?|clinics?|cases?|teams?|research|claims?))`,
    String.raw`\b(?:off|out|away|break) (?:for|because of|due to|with|after) (?:[\w-]+ ){0,3}(?:health|treatment|family reasons|personal reasons|${ILLNESS})\b`,
    String.raw`\bcareer break\b|\bburn(?:ed|t) out\b`,
  ].join('|'),
  'i',
);

/** Digits that could be a phone number: `isPhone` tells them from years, ranges and counts. */
const DIGITS = /(?<![\w.,])\+?\(?\d(?:[\s().-]{0,2}\d){6,14}(?![\w,])/g;
const ASKS_TO_CALL =
  /(?:\b(?:call|ring|text|phone|reach|contact)\s+(?:me|him|her|them|us|my \w+)|\b(?:phone|tel|telephone|mobile|cell)(?:\s+number)?)\b[^\d.]{0,12}$/i;
function isPhone(found: string, before: string): boolean {
  if (/^[+(]/.test(found) || ASKS_TO_CALL.test(before)) return true;
  const groups = found.match(/\d+/g) ?? [];
  if (groups.length === 1) return found.length >= 10;
  return groups.map((group) => group.length).join('-') === '3-3-4' || /^0\d{2,4}\D/.test(found);
}

/** Where a sentence ends: not after "e.g." and the like, or what follows would lose its start. */
const SENTENCE_END =
  /(?<=[.!?;])(?<!\b(?:e\.g|i\.e|eg|ie|etc|vs|incl|approx|dr|mr|mrs|ms|st|sr|jr|inc|ltd|co|corp)\.)\s+/i;
const LIST_ITEM = /^(\s*)(?:[-•*–]|\d+[.)])\s+/;

/**
 * The part of a person's words that can prove a skill or a number: every sentence but those that
 * deny something ("the Kafka part was another team, I never used it"), so naming a tool to say
 * they didn't use it never counts as using it. The list under a denied line goes with it, and so
 * does the sentence a denial points back to ("There was also Kafka. I never touched it."). A
 * sentence that does both proves nothing: too little is safe here, too much is a false claim.
 * Private things (health, leave) and phone numbers are left out too. The model is given only this
 * part: shown the rest and told to leave it out, it still worked some of it in (#1267).
 *
 * Best effort, by phrases, and English only: "Sarah ran Kafka" is not known for a denial, and
 * elsewhere the model's own rule stands alone. Read whole answers: one already cut may have lost
 * its denial.
 */
export function claimedText(text: string): string {
  const kept: string[] = [];
  /** Under a denied line: skip to a gap (it ended in ":"), or its list items deeper than this. */
  let under: { heading: boolean; indent: number } | undefined;
  for (const line of text.split('\n')) {
    if (line.trim() === '') {
      if (under?.heading) under = undefined;
      continue;
    }
    const indent = LIST_ITEM.exec(line)?.[1]?.length;
    if (under && (under.heading || (indent !== undefined && indent > under.indent))) continue;
    under = undefined;
    // Without its marker: "3." is no number of the person's, and would stand between sentences.
    for (const whole of line.replace(LIST_ITEM, '').replace(/\s+/g, ' ').split(SENTENCE_END)) {
      const denied = DENIED.test(whole);
      if (denied || PRIVATE.test(whole)) {
        const short = whole.trim().split(/\s+/).length <= 3;
        if (denied && (POINTS_BACK.test(whole) || short)) kept.pop();
        under = { heading: whole.trimEnd().endsWith(':'), indent: indent ?? -1 };
        continue;
      }
      under = undefined;
      const sentence = dropWithout(whole)
        .replace(DIGITS, (found: string, at: number, all: string) =>
          isPhone(found, all.slice(0, at)) ? ' ' : found,
        )
        .trim();
      if (/[\p{L}\p{N}]/u.test(sentence)) kept.push(sentence);
    }
  }
  return kept.join('\n');
}

/** Tools named by everyday words, so that prose can hold the word and not mean the tool. */
const EVERYDAY =
  /\b(?:spring|excel|swift|chef|react|express|rust|access|word|outlook|teams|slack|puppet|spark|helm|salt|oracle|dart|segment|sketch|notion|monday|beam|storm|flask|node|shell|lambda|glue|vault|unity|angular|assembly|less|r)\b/gi;
/** Of those, the ones that in a list, or after "in" and "with", are hardly ever anything else. */
const MOSTLY_TOOLS =
  /^(?:excel|react|puppet|spark|helm|dart|flask|node|lambda|angular|shell|sketch|oracle|r)$/i;
const MAKES_A_TOOL =
  /^(?:uses?|used|using|microsoft|ms|apache|office|aws|learned|learnt|learn|wrote)$/i;
const JOINS = /^(?:[,/&]|and|or)$/i;
/** Whether what comes next is right after a word that makes it a tool, or in the list it began. */
function namedAsTool(before: string): boolean {
  const words = before.slice(-200).replace(/[,/&]/g, ' $& ').trim().split(/\s+/);
  let at = words.length - 1;
  const word = () => words[at] ?? '';
  const makes = () => MAKES_A_TOOL.test(word()) || /^coded in$/i.test(`${words[at - 1]} ${word()}`);
  while (at >= 0) {
    if (makes()) return true;
    if (!JOINS.test(word())) return false;
    while (at >= 0 && JOINS.test(word())) at--;
    // The item before: a word, or two ("google sheets").
    at--;
    if (at >= 0 && !makes() && !JOINS.test(word())) at--;
  }
  return false;
}
const TOOL_NOUN =
  /^(?:\.js\b|\s+(?:js|native|reports?|spreadsheets?|sheets?|macros?|formulas?|dashboards?|scripts?|apps?|services?|jobs?|components?|charts?|boot|mvc|framework|security)\b)/i;

/**
 * Claimed words (`claimedText`) as proof of skills: "in spring 2022" is not Spring, nor "i excel
 * at" Excel. An everyday word counts written as a name inside a sentence ("reports in Excel"),
 * after a word that makes it a tool ("i used excel"), before one ("excel macros"), or for the
 * plainer tools, in a list ("python, react, node").
 */
export function skillProof(claimed: string): string {
  return claimed.replace(EVERYDAY, (word: string, at: number) => {
    const before = claimed.slice(0, at);
    const after = claimed.slice(at + word.length);
    const line = before.slice(before.lastIndexOf('\n') + 1).trimEnd();
    const lower = word.toLowerCase();
    const named = /^\p{Lu}/u.test(word);
    const starts = line === '' || /[.!?;]$/.test(line);
    if (lower === 'r' && /^\s*&\s*D\b/i.test(after)) return ' ';
    // "less effort", "used less": only the name, or beside the other style languages.
    if (lower === 'less') {
      const styles = /\b(?:css|sass|scss)\b/i.test(line) || /^\W+(?:css|sass|scss)\b/i.test(after);
      return styles || (named && !starts) ? word : ' ';
    }
    if (TOOL_NOUN.test(after) && !(lower === 'spring' && /^\s+(?:reports?|jobs?)\b/i.test(after)))
      return MOSTLY_TOOLS.test(word) || lower === 'spring' || named ? word : ' ';
    if (lower === 'spring') {
      if (/^\s+(?:of\s+)?(?:19|20)\d{2}\b/i.test(after)) return ' ';
      if (/\b(?:last|next|this|each|every|early|late|the|by|since|during)$/i.test(line)) return ' ';
      if (/\bin$/i.test(line))
        return named && /\b(?:built|build|wrote|written|coded|developed)\b/i.test(line)
          ? word
          : ' ';
    }
    if ((named && !starts) || namedAsTool(line)) return word;
    if (!MOSTLY_TOOLS.test(word)) return ' ';
    const listed =
      /(?:[,/&]|\b(?:and|or))$/i.test(line) || /^\s*(?:[,/&]|(?:and|or)\b)/i.test(after);
    return listed || /\b(?:in|with)$/i.test(line) ? word : ' ';
  });
}

/** Skills written like a site: named in the own words, they are no link (`checkTailored`). */
export const DOTTED_SKILL = /\b(?:(?:asp|ado|vb|ml)\.net|(?:socket|draw)\.io|h2o\.ai)\b/gi;

/**
 * A name as two spellings of it share it: one form of each accent (a PDF often splits them), no
 * case, no punctuation.
 */
const nameKey = (value: string) =>
  value
    .normalize('NFKC')
    .toLocaleLowerCase('en')
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ')
    .trim();

/** One title is the other with more words, and neither is a trainee's alone. */
function likeTitle(a: string, b: string): boolean {
  const [one, two] = [a, b].map((title) => new Set(nameKey(title).split(' '))) as [
    Set<string>,
    Set<string>,
  ];
  const learner = (words: Set<string>) =>
    ['intern', 'internship', 'trainee', 'apprentice', 'student'].some((word) => words.has(word));
  const within = (x: Set<string>, y: Set<string>) => [...x].every((word) => y.has(word));
  return learner(one) === learner(two) && (within(one, two) || within(two, one));
}

const yearOf = (date: string | undefined) => /\b(?:19|20)\d{2}\b/.exec(date ?? '')?.[0];

/** Both say when it started, in different years: two jobs, whatever their names. */
const otherTime = (a: { start?: string | undefined }, b: { start?: string | undefined }) => {
  const [one, two] = [yearOf(a.start), yearOf(b.start)];
  return one !== undefined && two !== undefined && one !== two;
};

/** Shares `room` out: each gets what it needs, or an even part of what the smaller ones leave. */
function shares(needs: readonly number[], room: number): number[] {
  const given = needs.map(() => 0);
  let left = room;
  const smallest = needs.map((need, i) => ({ need, i })).sort((a, b) => a.need - b.need);
  for (const [done, { need, i }] of smallest.entries()) {
    const part = Math.min(need, Math.floor(left / (smallest.length - done)));
    given[i] = part;
    left -= part;
  }
  return given;
}

/**
 * The person's job each experience entry of a résumé is, by the entry's ID. The words are kept
 * with the person and not a file, so they are matched by employer, title and start; else by
 * employer and title where only one of each has them; else by an employer that both name once,
 * when one title is the other with more words ("Analyst", "Senior Analyst"). Never two that
 * started in different years, and never a guess: words that could be about two entries, or a job
 * the résumé doesn't have, are left out. The page shows what this gives, as tailoring reads it.
 */
export function matchOwnWords(
  experience: StructuredResume['experience'],
  jobs: readonly OwnWordsJob[],
): Map<string, OwnWordsJob> {
  type Named = Pick<OwnWordsJob, 'employer' | 'title'> & { start?: string | undefined };
  const sameEmployer = (a: Named, b: Named) => nameKey(a.employer) === nameKey(b.employer);
  const sameJob = (a: Named, b: Named) =>
    sameEmployer(a, b) && nameKey(a.title) === nameKey(b.title);
  const sameStart = (a: Named, b: Named) =>
    a.start !== undefined && b.start !== undefined && nameKey(a.start) === nameKey(b.start);
  const matched = new Map<string, OwnWordsJob>();
  const taken = new Set<OwnWordsJob>();
  // The exact ones first, so a looser match never takes another entry's words.
  for (const same of [
    (a: Named, b: Named) => sameJob(a, b) && sameStart(a, b),
    sameJob,
    sameEmployer,
  ]) {
    const could = (a: Named, b: Named) => same(a, b) && !otherTime(a, b);
    for (const entry of experience) {
      if (matched.has(entry.id)) continue;
      const found = jobs.filter((job) => could(entry, job));
      const job = found[0];
      if (!job || found.length > 1 || taken.has(job)) continue;
      if (experience.filter((other) => could(other, job)).length > 1) continue;
      if (same === sameEmployer && !likeTitle(entry.title, job.title)) continue;
      matched.set(entry.id, job);
      taken.add(job);
    }
  }
  return matched;
}

/**
 * The words tailoring reads for each experience entry of a résumé, in its order (`matchOwnWords`).
 * Only what `claimedText` keeps, read before any cut.
 */
export function wordsForResume(
  experience: StructuredResume['experience'],
  jobs: readonly OwnWordsJob[],
): EntryWords[] {
  const matched = matchOwnWords(experience, jobs);
  // Cut each answer, not the end of all of them: the last says what changed, and is the shortest.
  const written = experience.flatMap(({ id }) => {
    const job = matched.get(id);
    const answers = job
      ? OWN_WORDS_QUESTIONS.flatMap((question) => claimedText(job[question] ?? '') || [])
      : [];
    return answers.length > 0 ? [{ id, answers }] : [];
  });
  const size = (answers: readonly string[]) =>
    answers.reduce((sum, answer) => sum + answer.length + 1, 0);
  const rooms = shares(
    written.map(({ answers }) => Math.min(size(answers), OWN_WORDS_READ_PER_JOB)),
    OWN_WORDS_READ,
  );
  return written.map(({ id, answers }, i) => {
    const parts = shares(
      answers.map((answer) => answer.length),
      (rooms[i] ?? 0) - answers.length,
    );
    return { id, text: answers.map((answer, n) => cutAtWord(answer, parts[n] ?? 0)).join('\n') };
  });
}
