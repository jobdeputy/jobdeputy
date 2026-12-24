import {
  headingText,
  type PostingSectionInOrder,
  type PostingSectionKind,
  postingSections,
} from '@jobdeputy/shared/posting-parts';
import { copy } from '@/copy/index.ts';

const names = copy.jobsPage.preview.sectionNames;

/** One foldable block of the posting, as the pane shows it. */
export interface PostingBlock {
  /** The employer's own heading, or our plain name for text that has none. */
  name: string;
  kind: PostingSectionKind;
  open: boolean;
  lines: string[];
}

/** Which blocks come first: the job itself, what else it says, then the company and small print. */
const PLACE: Record<PostingSectionKind, number> = {
  duties: 0,
  mustHave: 0,
  niceToHave: 1,
  benefits: 1,
  other: 1,
  company: 2,
  legal: 2,
};

/**
 * #1024: a posting in blocks under the employer's own headings, or null when too few headings are
 * known, so it is shown as it is. The rules choose only what comes first and what starts open;
 * inside each of the three groups the posting's order stays. A start that only repeats the job's
 * `title`, already over the pane, gets no block.
 */
export function postingBlocks(description: string, title: string): PostingBlock[] | null {
  const { sections, split } = postingSections(description);
  if (!split) return null;
  const blocks: PostingBlock[] = [];
  /** Text with no heading, joined by kind: two blocks of ours never have the same name. */
  const unnamed = new Map<string, PostingBlock>();
  const add = (name: string, { kind, lines }: PostingSectionInOrder) => {
    const block = { name, kind, open: PLACE[kind] === 0, lines: [...lines] };
    blocks.push(block);
    return block;
  };
  for (const [at, section] of sections.entries()) {
    if (section.heading !== undefined) {
      add(section.heading, section);
      continue;
    }
    if (at === 0 && section.lines.length === 1 && sameWords(section.lines[0], title)) continue;
    const name = at === 0 && section.kind === 'other' ? names.start : names[section.kind];
    const same = unnamed.get(name);
    if (same) same.lines = same.lines.concat(section.lines);
    else unnamed.set(name, add(name, section));
  }
  // The leftovers after the last heading are read last in their group.
  const rest = unnamed.get(names.other);
  const place = (block: PostingBlock) => PLACE[block.kind] + (block === rest ? 0.5 : 0);
  return blocks.sort((a, b) => place(a) - place(b));
}

const sameWords = (line: string | undefined, title: string) =>
  line !== undefined && headingText(line).toLowerCase() === headingText(title).toLowerCase();

/** A block is cut only when it is longer than these, so a cut always hides something worth it. */
const LONG = { lines: 8, characters: 700 };
const SHOWN = { lines: 6, characters: 600 };

/** How many of a block's lines show before Show more: all of them when it isn't long. */
export function shownLines(lines: string[]): number {
  const size = lines.reduce((sum, line) => sum + line.length, 0);
  if (lines.length <= LONG.lines && size <= LONG.characters) return lines.length;
  let characters = 0;
  let count = 0;
  for (const line of lines) {
    characters += line.length;
    if (count > 0 && (count >= SHOWN.lines || characters > SHOWN.characters)) break;
    count += 1;
  }
  return count;
}
