/**
 * #376: the title table the classifier looks titles up in: O*NET's job titles, the UK coding
 * index and ESCO's labels, as one lookup from a title's words to its occupation codes
 * (`build-table.ts` makes it; `data/titles/README.md` has each list's licence and credit).
 */
import { type Joins, titleKey } from './words.js';

/** The table as it is stored: compact text, parsed once when first used. */
export interface TitleTableData {
  /** The lists' releases, for the record. */
  release: string;
  /** Every O*NET-SOC code a title names; a title holds places in this list, in base 36. */
  onet: string[];
  /** One `key<TAB>O*NET places<TAB>ISCO-08 codes` per line, each list with commas. */
  titles: string;
  /** One `two words<TAB>one word` per line. */
  joins: string;
}

/** The codes a title has, the likeliest first. More than one of a kind: the title is unsure. */
export interface TitleEntry {
  onet: readonly string[];
  isco: readonly string[];
}

export interface CloseTitle {
  key: string;
  entry: TitleEntry;
  /** 0 to 1: how much of both titles the shared words are. */
  score: number;
}

export interface TitleTable {
  release: string;
  size: number;
  joins: Joins;
  /** The entry of exactly these words (as `titleWords` gives them). */
  exact(words: readonly string[]): TitleEntry | undefined;
  /** The table's title closest to these words, when one is close enough. */
  closest(words: readonly string[]): CloseTitle | undefined;
}

/**
 * How close a table's title must be (`CloseTitle.score`). The score is the weight of the
 * words both have, over that plus the table title's other words (in full) and the posting's
 * other words (by `EXTRA_WORD`): a posting may say more than the occupation's name ("Backend
 * Software Engineer" is a "Software Engineer"), but a table title that says something the
 * posting does not is another job.
 */
export const CLOSE_ENOUGH = 0.6;
const EXTRA_WORD = 0.5;
/**
 * A role is named by its last word. A table title whose last word stands elsewhere in the
 * posting ("project assistant" for "Assistant Project Manager") counts for this much less,
 * so it is taken only when no title that ends as the posting does is close.
 */
const NAME_ELSEWHERE = 0.75;
/** A word no title in the table has (a product, a team) says little about the occupation. */
const UNKNOWN_WORD = 1.5;

/** Parses stored data into a table. The closest-match index is built when first asked for. */
export function loadTitleTable(data: TitleTableData): TitleTable {
  const entries = new Map<string, TitleEntry>();
  for (const line of data.titles.split('\n')) {
    if (line === '') continue;
    const [key, onet = '', isco = ''] = line.split('\t') as [string, string?, string?];
    entries.set(key, {
      onet:
        onet === ''
          ? []
          : onet.split(',').map((at) => data.onet[Number.parseInt(at, 36)] as string),
      isco: isco === '' ? [] : isco.split(','),
    });
  }
  const joins = new Map<string, string>();
  for (const line of data.joins.split('\n')) {
    if (line === '') continue;
    const [pair, one] = line.split('\t') as [string, string];
    joins.set(pair, one);
  }

  let index: { byLast: Map<string, string[]>; weight: Map<string, number> } | undefined;
  const indexed = () => {
    if (index) return index;
    const byLast = new Map<string, string[]>();
    const count = new Map<string, number>();
    for (const key of entries.keys()) {
      const words = key.split(' ');
      const last = words[words.length - 1] as string;
      const list = byLast.get(last);
      if (list) list.push(key);
      else byLast.set(last, [key]);
      for (const word of new Set(words)) count.set(word, (count.get(word) ?? 0) + 1);
    }
    // A word many titles have says less than a word few have.
    const weight = new Map<string, number>();
    for (const [word, n] of count) weight.set(word, Math.log(1 + entries.size / n));
    index = { byLast, weight };
    return index;
  };

  return {
    release: data.release,
    size: entries.size,
    joins,
    exact: (words) => (words.length === 0 ? undefined : entries.get(titleKey(words))),
    closest(words) {
      if (words.length === 0) return undefined;
      const { byLast, weight } = indexed();
      const mine = new Set(words);
      const own = words[words.length - 1];
      const weigh = (word: string) => weight.get(word) ?? UNKNOWN_WORD;
      let total = 0;
      for (const word of mine) total += weigh(word);
      let best: CloseTitle | undefined;
      let bestShared = 0;
      // An occupation is named by its last word ("engineer", "manager"): only a table title
      // whose last word the posting has can be the posting's occupation.
      for (const last of mine) {
        for (const key of byLast.get(last) ?? []) {
          let shared = 0;
          let missing = 0;
          for (const word of new Set(key.split(' '))) {
            if (mine.has(word)) shared += weigh(word);
            else missing += weigh(word);
          }
          const score =
            (shared / (shared + missing + EXTRA_WORD * (total - shared))) *
            (last === own ? 1 : NAME_ELSEWHERE);
          if (score < CLOSE_ENOUGH) continue;
          const better =
            best === undefined ||
            score > best.score ||
            (score === best.score &&
              (shared > bestShared || (shared === bestShared && key < best.key)));
          if (better) {
            best = { key, entry: entries.get(key) as TitleEntry, score };
            bestShared = shared;
          }
        }
      }
      return best;
    },
  };
}
