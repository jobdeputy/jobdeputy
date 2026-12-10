/**
 * #376: builds the classifier's title table from the three trimmed lists in `data/titles/`
 * (`scripts/build-titles.ts` writes the result; a test builds it again and compares, so the
 * table in the repo is always the one these lists and these rules give). Not part of any
 * Lambda: only the script and the tests import it.
 */
import type { TitleTableData } from './table.js';
import { comparable, type Joins, rawWords, titleKey } from './words.js';

/** The trimmed lists: one `code<TAB>kind<TAB>title` per line. */
export interface TitleSources {
  /** O*NET: `o` an occupation's title, `r` a reported title, `a1` to `a9` an alternate title (with how many of O*NET's sources have it). */
  onet: string;
  /** The UK coding index: ISCO-08 codes; `d` a default entry, `p` plain, `q` qualified. */
  ukSoc: string;
  /** ESCO: ISCO-08 codes; `p` a preferred label, `a` an alternative one. */
  esco: string;
}

/** How much a line says that its title means its code, when one title has several. */
const WEIGHT = {
  onet: { o: 12, r: 6, a1: 1, a2: 2, a3: 3, a4: 4, a5: 5, a6: 6, a7: 7, a8: 8, a9: 9 },
  ukSoc: { d: 4, p: 3, q: 1 },
  esco: { p: 3, a: 2 },
} as const;

/** A title longer than this is a description, not a name. */
const MAX_WORDS = 8;
/** At most this many codes of one kind for a title, the likeliest first. */
const MAX_CODES = 3;

interface Line {
  system: 'onet' | 'isco';
  code: string;
  weight: number;
  /** The title's spellings, as words: "CEO (Chief Executive Officer)" has two. */
  spellings: string[][];
}

/**
 * The spellings of a table's title. Brackets hold a longer form of the name or a note; both
 * the title without them and, when it is a name of its own, their content count. A catch-all
 * ("Managers, All Other") names no job, and an exception ("…, Except Legal") is left off.
 */
function spellings(title: string): string[][] {
  if (/\ball other\b/i.test(title)) return [];
  const plain = title.replace(/,?\s+except\b.*$/i, '');
  const inside = [...plain.matchAll(/\(([^()]*)\)/g)].map((m) => m[1] as string);
  const outside = plain.replace(/\([^()]*\)/g, ' ');
  const name = rawWords(outside);
  // A name of its own is the title's longer or shorter form: it ends as the title does
  // ("CEO (Chief Executive Officer)" does by its initials). Not a note of what the job is in:
  // "social worker (mental health)".
  // Or it spells the title out word by word: "X-Ray Tech (X-Ray Technologist)", "Travel RN
  // (Travel Registered Nurse)".
  const spells = (short: string[], long: string[]): boolean => {
    const [word, ...rest] = short;
    if (word === undefined) return long.length === 0;
    if (long[0]?.startsWith(word) && spells(rest, long.slice(1))) return true;
    const initials = long
      .slice(0, word.length)
      .map((w) => w[0])
      .join('');
    return word.length > 1 && initials === word && spells(rest, long.slice(word.length));
  };
  const same = (words: string[]) =>
    words.length > 1 &&
    (words[words.length - 1] === name[name.length - 1] ||
      spells(name, words) ||
      spells(words, name));
  return [name, ...inside.map((text) => rawWords(text)).filter(same)].filter(
    (words) => words.length > 0,
  );
}

function lines(text: string, system: Line['system'], weights: Record<string, number>): Line[] {
  const out: Line[] = [];
  for (const line of text.split('\n')) {
    if (line === '') continue;
    const [code, kind, title] = line.split('\t');
    const weight = weights[kind ?? ''];
    if (code === undefined || title === undefined || weight === undefined) {
      throw new Error(`Not a title line: ${line}`);
    }
    out.push({ system, code, weight, spellings: spellings(title) });
  }
  return out;
}

/**
 * Pairs of words that the lists also write as one word ("front end" and "frontend"), so both
 * spellings come to the same key: a pair is joined when the joined word is itself a word of
 * some title.
 */
function findJoins(all: readonly Line[]): Map<string, string> {
  const vocabulary = new Set<string>();
  const pairs = new Set<string>();
  for (const line of all) {
    for (const spelling of line.spellings) {
      const words = comparable(spelling);
      for (let i = 0; i < words.length; i++) {
        vocabulary.add(words[i] as string);
        if (i + 1 < words.length) pairs.add(`${words[i]} ${words[i + 1]}`);
      }
    }
  }
  const joins = new Map<string, string>();
  for (const pair of pairs) {
    const [first, second] = pair.split(' ') as [string, string];
    const one = first + second;
    // Not "a" + "b": both parts are words (or a letter before a word, as in "e commerce").
    if (second.length < 3 || one.length < 5 || /\d/.test(one)) continue;
    if (vocabulary.has(one)) joins.set(pair, one);
  }
  return joins;
}

/**
 * A title's codes, the likeliest first. Of two the lists weigh the same, the one whose
 * occupation is named with more of the title's words comes first ("UX Designer" is a "Web and
 * Digital Interface Designer" before it is a "Software Quality Assurance Analyst"); then the
 * code's own order, so the table is always the same.
 */
const byWeight = (codes: Map<string, number>, named?: (code: string) => number): string[] =>
  [...codes]
    .sort(
      ([a, wa], [b, wb]) =>
        wb - wa || (named ? named(b) - named(a) : 0) || (a < b ? -1 : a > b ? 1 : 0),
    )
    .slice(0, MAX_CODES)
    .map(([code]) => code);

/** The words of each O*NET occupation's own name, catch-alls ("…, All Other") included. */
function occupationNames(onet: string, joins: Joins): Map<string, Set<string>> {
  const names = new Map<string, Set<string>>();
  for (const line of onet.split('\n')) {
    const [code, kind, title] = line.split('\t');
    if (kind !== 'o' || code === undefined || title === undefined) continue;
    names.set(code, new Set(comparable(rawWords(title), joins)));
  }
  return names;
}

/** The table, from the lists. The same lists always give the same table, byte for byte. */
export function buildTitleTable(sources: TitleSources, release: string): TitleTableData {
  const all = [
    ...lines(sources.onet, 'onet', WEIGHT.onet),
    ...lines(sources.ukSoc, 'isco', WEIGHT.ukSoc),
    ...lines(sources.esco, 'isco', WEIGHT.esco),
  ];
  const joins: Joins = findJoins(all);
  const titles = new Map<string, { onet: Map<string, number>; isco: Map<string, number> }>();
  for (const line of all) {
    for (const spelling of line.spellings) {
      const words = comparable(spelling, joins);
      if (words.length === 0 || words.length > MAX_WORDS) continue;
      const key = titleKey(words);
      let entry = titles.get(key);
      if (entry === undefined) {
        entry = { onet: new Map(), isco: new Map() };
        titles.set(key, entry);
      }
      const codes = entry[line.system];
      codes.set(line.code, (codes.get(line.code) ?? 0) + line.weight);
    }
  }
  // O*NET's codes are long and few: each is written once, and a title names its place.
  const onet = [...new Set(all.filter((l) => l.system === 'onet').map((l) => l.code))].sort();
  const place = new Map(onet.map((code, i) => [code, i.toString(36)]));
  const keys = [...titles.keys()].sort();
  const names = occupationNames(sources.onet, joins);
  return {
    release,
    onet,
    titles: keys
      .map((key) => {
        const entry = titles.get(key) as { onet: Map<string, number>; isco: Map<string, number> };
        const words = key.split(' ');
        const named = (code: string) => words.filter((word) => names.get(code)?.has(word)).length;
        const o = byWeight(entry.onet, named).map((code) => place.get(code));
        return `${key}\t${o.join(',')}\t${byWeight(entry.isco).join(',')}`;
      })
      .join('\n'),
    joins: [...joins]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([pair, one]) => `${pair}\t${one}`)
      .join('\n'),
  };
}
