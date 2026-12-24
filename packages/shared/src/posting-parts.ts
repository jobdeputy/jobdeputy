/**
 * #1024: a posting's plain text split at its own headings into what the job is, what it asks
 * for, what it would like and what comes with it. Rules only, no AI. It moves the posting's lines
 * and never writes one: every line that is not blank comes back once, exactly as written.
 * The line helpers at the top are shared with the scoring excerpt (`llm/src/posting-excerpt.ts`,
 * #172), which ranks sections by its own rules.
 *
 * The text comes from outside, so every step is linear in its length.
 */
import {
  HEADING_LEAD_WORDS,
  POSTING_HEADINGS,
  type PostingHeadingKind,
  type PostingPartName,
} from './posting-headings.js';

export type { PostingPartName } from './posting-headings.js';

/** A list item's mark, as `htmlToText` and Markdown write it. */
export const BULLET = /^(?:[-•*–·▪◦]\s|\d+[.)]\s)/;

/** `text` without the asterisks at its end (a loop: `/\*+$/` is quadratic on a long run). */
function withoutEndStars(text: string): string {
  let end = text.length;
  while (end > 0 && text[end - 1] === '*') end -= 1;
  return text.slice(0, end);
}

/** A heading without Markdown marks, symbols, or a closing colon ("### **Requirements:**"). */
export function headingText(line: string): string {
  const unmarked = line
    .trim()
    .replace(/^#+\s*/, '')
    .replace(/^\*+/, '');
  return withoutEndStars(withoutEndStars(unmarked).replace(/[:：]\s*$/, ''))
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .trim();
}

/** A line that reads as a heading: short, a few words, not a bullet or a sentence. */
export function isHeading(line: string): boolean {
  const text = headingText(line);
  return (
    text.length >= 3 &&
    text.length <= 60 &&
    text.split(/\s+/).length <= 8 &&
    !BULLET.test(line.trim()) &&
    /^\p{L}/u.test(text) &&
    !/[.,;!]$/.test(text)
  );
}

/** Lines under one heading. Both are the posting's own, as written. */
export interface PostingSection {
  /** The heading line; none for text before the first heading or set apart by its words. */
  heading?: string;
  lines: string[];
}

export interface PostingParts {
  /** Each part's sections in the posting's order. `other` is what no rule could place. */
  parts: Record<PostingPartName, PostingSection[]>;
  /** The company's story and equal-opportunity statements, for the caller to leave out. */
  boilerplate: PostingSection[];
  /** The parts found with a line in them, `other` not counted. */
  found: Exclude<PostingPartName, 'other'>[];
  /** False below `MIN_PARTS` found parts: show the posting's text as it is. */
  split: boolean;
  /** Up to the first two sentences of the duties, each a quote; empty when there are none. */
  opening: string[];
}

/** Fewer parts than this and the split says too little to replace the text. */
export const MIN_PARTS = 2;

const NAMED_PARTS = ['duties', 'mustHave', 'niceToHave', 'benefits'] as const;
/** The longest line read as a heading, and the longest sentence quoted. */
const MAX_HEADING = 100;
const MAX_QUOTE = 400;

/** Any list item, also marks only some boards use, with or without a space ("•Go", "-Go"). */
const ITEM = /^(?:[-*–—·]\s|[-–—](?=[\p{L}\p{N}])|[•▪◦●‣⁃■○➢✓✔]|\d+[.)]\s)/u;
const EQUAL_OPPORTUNITY =
  /\bequal(?:[- ]employment)?[- ]opportunit(?:y|ies)\b|\b(?:without regard to|regardless of)(?: their| your)? (?:race|age|gender|sex|colou?r|religion)\b|\bprovide reasonable accommodations?\b/i;
const MONEY = /[$£€₹]\s?\d|\b\d+ ?LPA\b/i;
/** How a paragraph about the job or the company starts or speaks; a requirement does not. */
const SMALL_PRINT =
  /^\*?(?:we|this|these|the|if|you|please|at|for|in|as|by|to|all|it|not|note|a note|interested|applicants?|candidates?)\b|\b(?:we|our)\b|\bplease\b/i;
/** A line that is only an amount: "$90,000 - $110,000 USD". */
const AMOUNT = /^[A-Z]{0,3} ?[$£€₹]\s?\d[^\n]{0,50}$/;
const PAY = /\b(?:salary|pay|compensation|remuneration)\b/i;
/** A line that says itself that it is a wish ("- Nice to have: Kafka"). */
const WISH = /^(?:nice[- ]to[- ]have|good to have|bonus points)\b/i;

const EXACT = new Map<string, PostingHeadingKind>();
const STARTS = new Map<string, PostingHeadingKind>();
const ENDS = new Map<string, PostingHeadingKind>();
const WITHIN: [string, PostingHeadingKind][] = [];
// The longest phrase first: "Recommended qualifications" is a wish, "qualifications" is not.
for (const list of POSTING_HEADINGS) {
  for (const [kind, phrases] of Object.entries(list)) {
    for (const phrase of phrases) {
      if (/^\*.*\*$/.test(phrase)) {
        WITHIN.push([` ${phrase.replaceAll('*', '')} `, kind as PostingHeadingKind]);
        continue;
      }
      const at = phrase.startsWith('*') ? ENDS : phrase.endsWith('*') ? STARTS : EXACT;
      at.set(phrase.replaceAll('*', ''), kind as PostingHeadingKind);
    }
  }
}
WITHIN.sort(([a], [b]) => b.length - a.length);

/** A heading as the lists write it: "What You’ll Do?" → "what you will do". */
export function headingKey(line: string): string {
  return headingText(line)
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/'ll\b/g, ' will')
    .replace(/'re\b/g, ' are')
    .replace(/\b(what|it)'s\b/g, '$1 is')
    .replace(/&/g, ' and ')
    .replace(/[-‐‑/]/g, ' ')
    .replace(/[^\p{L}\p{N}\s']/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The kind of the longest listed phrase the words start with. */
function startKind(words: string[]): PostingHeadingKind | undefined {
  for (let n = words.length; n > 0; n--) {
    const kind = STARTS.get(words.slice(0, n).join(' '));
    if (kind) return kind;
  }
  return undefined;
}

function endKind(words: string[]): PostingHeadingKind | undefined {
  for (let n = 0; n < words.length; n++) {
    const kind = ENDS.get(words.slice(n).join(' '));
    if (kind) return kind;
  }
  return undefined;
}

interface Known {
  kind: PostingHeadingKind;
  /** The whole heading is listed. */
  whole: boolean;
  /** Only words inside it are listed, so it must also have text under it. */
  loose?: boolean;
}

/** What a heading is known as. */
function known(line: string): Known | undefined {
  if (line.length > MAX_HEADING) return undefined;
  const words = headingKey(line).split(' ');
  let from = 0;
  do {
    const rest = words.slice(from);
    const phrase = rest.join(' ');
    const whole = EXACT.get(phrase) ?? STARTS.get(phrase);
    if (whole) return { kind: whole, whole: true };
    const kind = startKind(rest);
    if (kind) return { kind, whole: false };
  } while (HEADING_LEAD_WORDS.has(words[from++] as string) && from < words.length);
  const kind = /[:：]\W*$/.test(line) ? endKind(words) : undefined;
  if (kind) return { kind, whole: false };
  // "About Example Co": the company, when it is not about the role, the team or the reader.
  const company =
    words[0] === 'about' &&
    words.length > 1 &&
    !/^(?:the|this|your?|our|an?)$/.test(words[1] as string);
  if (company && isHeading(line.replace(/\.$/, ''))) return { kind: 'boilerplate', whole: false };
  if (words.length > 14 || /[.,;!]$/.test(headingText(line).replace(/\.{3}$/, '')))
    return undefined;
  const all = ` ${words.join(' ')} `;
  const within = WITHIN.find(([phrase]) => all.includes(phrase));
  return within && { kind: within[1], whole: false, loose: true };
}

interface Open extends PostingSection {
  kind: PostingHeadingKind;
  /** It has lines of its own, more than an introduction ("You will:") or a sub-heading. */
  filled: boolean;
  /** Its first lines are sub-headings, so the next unlisted heading is one of them too. */
  nested: boolean;
  /** It is a line that carries its own label ("Experience: 3 years"). */
  field?: boolean;
  /** Its last line is a list item, so a paragraph after it closes the list. */
  listed?: boolean;
  /** Pay with no heading of its own: it ends at the first paragraph about something else. */
  pay?: boolean;
}

/**
 * The posting's sections, each with its kind. A line whose words belong to another part ("Nice to
 * have: Kafka" among the requirements) goes to that part, or, `inPlace`, stays under the heading
 * the employer put it under, so the lines keep the posting's order from one section to the next.
 */
function sections(text: string, inPlace = false): Open[] {
  const all = text.split(/\r\n?|\n/);
  const out: Open[] = [];
  const start = (kind: PostingHeadingKind, heading?: string): Open => {
    const section: Open = { kind, lines: [], filled: false, nested: false };
    if (heading !== undefined) section.heading = heading;
    out.push(section);
    return section;
  };
  let current = start('other');
  /** Puts one line in another part and leaves the current section open. */
  const setApart = (kind: PostingHeadingKind, line: string) => {
    if (inPlace) {
      current.lines.push(line);
      return;
    }
    const last = out.at(-1) as Open;
    // The current section when it is already this kind, so the part keeps its order.
    const target = last.kind === kind ? last : current.kind === kind ? current : start(kind);
    target.lines.push(line);
  };

  const filled = all.flatMap((line, at) => (line.trim() === '' ? [] : [at]));
  for (const [nth, at] of filled.entries()) {
    const raw = all[at] as string;
    const line = raw.trim();
    const item = ITEM.test(line);
    const before = nth === 0 ? '' : (all[at - 1] as string).trim();
    const marked = /^(?:#+\s|\*\*)/.test(line) || /[:：]\**$/.test(line);
    const next = (all[filled[nth + 1] ?? all.length] ?? '').trim();
    // Followed by a list or a paragraph. In a list with no bullets, short lines follow.
    const heads = ITEM.test(next) || next.length > 80 || /[.!?]$/.test(next);
    const opens = before === '' || marked || ITEM.test(before) || /[.!?]$/.test(before);

    if (!item) {
      // "Requirements: 5+ years of Go": the line can't be cut, so it stays whole in its part.
      const colon = line.slice(0, MAX_HEADING).search(/[:：]\**\s/);
      const label = colon > 0 ? known(line.slice(0, colon)) : undefined;
      // "Location: Pune" straight under a heading is a fact about that part, not a new one.
      const fact = label?.kind === 'other' && current.heading !== undefined && !current.filled;
      if (
        label &&
        !label.loose &&
        !fact &&
        opens &&
        !(current.kind === 'benefits' && label.kind === 'niceToHave')
      ) {
        if (label.kind === 'benefits' && MONEY.test(line)) setApart('benefits', raw);
        else {
          current = start(label.kind);
          current.lines.push(raw);
          current.filled = true;
          current.field = true;
        }
        continue;
      }
      // "Experience: 3 years", then "Job type: Full time": a list of facts, not a part.
      if (current.field && before !== '' && colon > 0 && colon <= 30) {
        // In place, the fact above it is one of them too.
        if (inPlace && current.lines.length === 1) {
          current.kind = 'other';
          current.field = false;
        } else current = start('other');
      }
      const found = colon > 0 ? undefined : known(line);
      // The first line is the job's title ("Benefits Analyst") unless the whole of it is listed.
      const title =
        nth === 0 && found !== undefined && !found.whole && found.kind !== 'boilerplate';
      // "Bonus" and "Plus" among the benefits are pay, not wishes.
      const pay = current.kind === 'benefits' && /^(?:bonus|plus)$/.test(headingKey(line));
      const holds = found?.whole || (opens && (heads || !found?.loose));
      if (found && !title && !pay && holds && !/[.,;]$/.test(line.replace(/\.{3}$/, ''))) {
        if (found.kind === current.kind && !current.filled && current.heading !== undefined) {
          current.lines.push(raw);
        } else current = start(found.kind, raw);
        continue;
      }
      const unlisted = nth > 0 && opens && heads && colon < 0 && isHeading(line);
      if (unlisted && !/^\p{Ll}/u.test(headingText(line))) {
        if (current.heading !== undefined && current.kind !== 'other' && !current.filled) {
          current.nested = true;
        }
        if (current.nested) current.lines.push(raw);
        else current = start('other', raw);
        current.listed = false;
        continue;
      }
    }

    if (current.kind !== 'boilerplate' && line.length > 40 && EQUAL_OPPORTUNITY.test(line)) {
      // In place, a statement of its own is a section of its own; a list item stays in its list.
      if (inPlace && !item) start('boilerplate').lines.push(raw);
      else setApart('boilerplate', raw);
      // What follows the statement is small print, not more of the list above it.
      if (!item) current = start('other');
      continue;
    }
    const list = /^(?:duties|mustHave|niceToHave)$/.test(current.kind);
    // A paragraph after a list closes it: small print, or the company again. Not when the list
    // goes on after it.
    const closes =
      current.listed && !item && before === '' && !ITEM.test(next) && SMALL_PRINT.test(line);
    const pays = PAY.test(line) && (MONEY.test(line) || /\branges?\b/i.test(line));
    const introducesPay = current.kind === 'other' && AMOUNT.test(next);
    if (!item && current.kind !== 'benefits' && (pays || introducesPay)) {
      // In the middle of a part's own list, only the line is about pay.
      if (list && ITEM.test(next)) setApart('benefits', raw);
      else {
        current = start('benefits');
        current.pay = true;
        current.lines.push(raw);
        current.filled = true;
      }
      continue;
    }
    if (item && pays && MONEY.test(line) && current.kind === 'other') {
      setApart('benefits', raw);
      continue;
    }
    const about = pays || AMOUNT.test(line) || AMOUNT.test(next) || PAY.test(line);
    if ((closes && list) || (current.pay && line.length > 80 && !about)) {
      current = start('other');
    }
    if (
      item &&
      current.kind === 'mustHave' &&
      WISH.test(line.slice(0, 40).replace(/^[^\p{L}]+/u, ''))
    ) {
      setApart('niceToHave', raw);
      continue;
    }
    current.lines.push(raw);
    current.listed = item;
    if (!/[:：]\**$/.test(line)) current.filled = true;
  }
  return out;
}

/** Ends that are not a sentence's: "e.g. ", "U.S. ". */
const SHORT_FORM =
  /(?:^|[\s(])(?:e\.g|i\.e|etc|vs|approx|incl|inc|ltd|co|st|dr|mr|ms|mrs|no|(?:\p{L}\.)*\p{L})\.$/iu;

/** The first `max` sentences of a line, each as written there. */
function sentences(line: string, max: number): string[] {
  const text = line.trim().replace(ITEM, '').trim();
  const out: string[] = [];
  let from = 0;
  for (const end of text.matchAll(/[.!?](?=\s+[\p{Lu}\p{N}"“])/gu)) {
    const to = end.index + 1;
    if (SHORT_FORM.test(text.slice(Math.max(from, to - 12), to))) continue;
    out.push(text.slice(from, to).trim());
    from = to;
    if (out.length === max) return out;
  }
  out.push(text.slice(from).trim());
  return out;
}

function openingOf(duties: PostingSection[]): string[] {
  const out: string[] = [];
  for (const { lines } of duties) {
    for (const line of lines) {
      // An introduction or a sub-heading says nothing by itself.
      if (/[:：]\W*$/.test(line)) continue;
      if (!ITEM.test(line.trim()) && isHeading(line)) continue;
      for (const sentence of sentences(line, 2 - out.length)) {
        if (sentence.length > MAX_QUOTE) return out;
        out.push(sentence);
      }
      if (out.length >= 2) return out;
    }
  }
  return out;
}

/** Splits a posting's plain text into its parts. See `PostingParts`. */
export function postingParts(text: string): PostingParts {
  const parts: PostingParts['parts'] = {
    duties: [],
    mustHave: [],
    niceToHave: [],
    benefits: [],
    other: [],
  };
  const boilerplate: PostingSection[] = [];
  for (const { kind, heading, lines } of sections(text)) {
    if (heading === undefined && lines.length === 0) continue;
    const section = heading === undefined ? { lines } : { heading, lines };
    (kind === 'boilerplate' ? boilerplate : parts[kind]).push(section);
  }
  const found = NAMED_PARTS.filter((name) => parts[name].some((s) => s.lines.length > 0));
  return {
    parts,
    boilerplate,
    found,
    split: found.length >= MIN_PARTS,
    opening: openingOf(parts.duties),
  };
}

/** What a section is about, as far as its heading says. `other`: a heading no rule knows. */
export type PostingSectionKind =
  | 'duties'
  | 'mustHave'
  | 'niceToHave'
  | 'benefits'
  | 'company'
  | 'legal'
  | 'other';

/** A run of the posting's lines under one heading. */
export interface PostingSectionInOrder {
  /** The employer's own words, without the marks around them; none when it has no heading. */
  heading?: string;
  kind: PostingSectionKind;
  /** As written. */
  lines: string[];
}

export interface PostingSections {
  /** In the posting's order: read one after another, they are the posting without blank lines. */
  sections: PostingSectionInOrder[];
  /**
   * False when fewer than `MIN_PARTS` sections have a heading known as the duties, must have,
   * nice to have or benefits, and text under it: show the posting as it is.
   */
  split: boolean;
  /** As `PostingParts.opening`. */
  opening: string[];
}

/** A `boilerplate` heading about hiring rules, not about the company. */
const LEGAL =
  /\b(?:equal (?:employment|opportunit(?:y|ies))|eeo|diversity|inclusion|accommodations?|privacy|disclaimer|fraud)\b/;

function sectionKind({ kind, heading, lines }: Open): PostingSectionKind {
  if (kind !== 'boilerplate') return kind;
  const first = heading ?? (lines[0] as string);
  const legal =
    LEGAL.test(headingKey(first.slice(0, MAX_HEADING))) ||
    (heading === undefined && EQUAL_OPPORTUNITY.test(first));
  return legal ? 'legal' : 'company';
}

/**
 * The posting in sections under the employer's own headings, in its own order, for a person to
 * read. Unlike `postingParts`, no line leaves the heading it was written under, and a heading no
 * rule knows keeps its name. Every line that is not blank comes back once.
 */
export function postingSections(text: string): PostingSections {
  const out: PostingSectionInOrder[] = [];
  for (const section of sections(text, true)) {
    const { heading, lines } = section;
    if (heading === undefined && lines.length === 0) continue;
    const kind = sectionKind(section);
    const last = out.at(-1);
    if (heading !== undefined) out.push({ heading: headingText(heading), kind, lines });
    else if (last && last.heading === undefined && last.kind === kind) {
      for (const line of lines) last.lines.push(line);
    } else out.push({ kind, lines });
  }
  const known = out.filter(
    ({ heading, kind, lines }) =>
      heading !== undefined &&
      lines.length > 0 &&
      (NAMED_PARTS as readonly string[]).includes(kind),
  );
  return {
    sections: out,
    split: known.length >= MIN_PARTS,
    opening: openingOf(sections(text).filter(({ kind }) => kind === 'duties')),
  };
}

/** A line as a list item: its text without the mark, and its number when it has one. */
export function listItem(line: string): { text: string; number?: number } | undefined {
  const trimmed = line.trim();
  const mark = ITEM.exec(trimmed)?.[0];
  if (mark === undefined) return undefined;
  const text = trimmed.slice(mark.length).trim();
  const number = Number.parseInt(mark, 10);
  return Number.isNaN(number) ? { text } : { text, number };
}
