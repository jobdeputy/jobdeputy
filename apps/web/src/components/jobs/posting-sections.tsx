import { headingText, listItem } from '@jobdeputy/shared/posting-parts';
import { useId, useState } from 'react';
import { Folded } from '@/components/jobs/folded.tsx';
import { MoreButton } from '@/components/jobs/more-button.tsx';
import { type PostingBlock, shownLines } from '@/components/jobs/posting-blocks.ts';
import { copy, fill } from '@/copy/index.ts';
import { cn } from '@/lib/utils.ts';

const text = copy.jobsPage.preview;

/**
 * #1024: the posting in sections, each under the employer's own heading and closed or open by
 * itself: the work and what they look for start open, the company's story and legal text come
 * last. Plain rows with a rule between them (the prototype's `.jobs-posting`): the boxes in the
 * pane are for things to do. Everything in them is the posting's own words, as text.
 */
export function PostingSections({ blocks }: { blocks: PostingBlock[] }) {
  return (
    <div className="grid divide-y divide-line-soft">
      {blocks.map((block, index) => (
        // The posting never changes order while it is shown; two headings can read the same.
        // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list, possibly with repeats.
        <Section key={index} block={block} />
      ))}
    </div>
  );
}

function Section({ block }: { block: PostingBlock }) {
  const { name, open, lines } = block;
  const [all, setAll] = useState(false);
  const id = useId();
  const heading = (
    <h5 className="m-0 min-w-0 flex-1 text-sm font-[650] text-ink-soft [overflow-wrap:anywhere]">
      {name}
    </h5>
  );
  // A heading with nothing under it ("Job description", then "Responsibilities"): nothing to open.
  if (lines.length === 0) return <div className="flex py-3">{heading}</div>;
  const count = shownLines(lines);
  // One long paragraph is cut by its height instead.
  const tall = count === 1 && (lines[0] as string).length > 600;
  return (
    // Folded's plain form is pulled in by 4px each side; the padding keeps it off the rules.
    <div className="py-1">
      <Folded plain open={open} title={heading}>
        <div className="grid justify-items-start gap-2 ps-[21px] pb-1">
          <div id={id} className="grid w-full min-w-0 gap-2 text-sm text-ink-soft">
            <Lines lines={all ? lines : lines.slice(0, count)} clamp={tall && !all} />
          </div>
          {(tall || count < lines.length) && (
            <MoreButton open={all} controls={id} onClick={() => setAll((was) => !was)}>
              {all ? text.sectionLess : text.sectionMore}
              <span className="sr-only"> {fill(text.sectionOf, { section: name })}</span>
            </MoreButton>
          )}
        </div>
      </Folded>
    </div>
  );
}

type Item = { text: string; number?: number };
type Piece = { list: Item[] } | { subheading: string } | { paragraph: string };

/** Lines as paragraphs, sub-headings (marked as Markdown marks them) and lists. */
function pieces(lines: string[]): Piece[] {
  const out: Piece[] = [];
  for (const line of lines) {
    const item = listItem(line);
    const last = out.at(-1);
    if (item) {
      const goesOn =
        last &&
        'list' in last &&
        (last.list[0]?.number === undefined) === (item.number === undefined);
      if (goesOn) last.list.push(item);
      else out.push({ list: [item] });
    } else if (/^(?:#+\s|\*\*[^*]+\*\*:?$)/.test(line.trim()) && headingText(line)) {
      out.push({ subheading: headingText(line) });
    } else out.push({ paragraph: line.trim() });
  }
  return out;
}

const WRAP = '[overflow-wrap:anywhere]';

function Lines({ lines, clamp }: { lines: string[]; clamp: boolean }) {
  return pieces(lines).map((piece, index) => {
    // The posting's lines never change order; two can read the same.
    const key = index;
    if ('subheading' in piece) {
      return (
        <h6 key={key} className={cn('m-0 text-sm font-[650] text-ink', WRAP)}>
          {piece.subheading}
        </h6>
      );
    }
    if ('paragraph' in piece) {
      return (
        <p key={key} className={cn('m-0', WRAP, clamp && 'line-clamp-6')}>
          {piece.paragraph}
        </p>
      );
    }
    const numbered = piece.list[0]?.number !== undefined;
    const List = numbered ? 'ol' : 'ul';
    return (
      <List
        key={key}
        className={cn('m-0 grid gap-1.5', numbered ? 'list-decimal ps-6' : 'list-none p-0')}
      >
        {piece.list.map((item, at) => (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list, possibly with repeats.
            key={at}
            value={item.number}
            className={cn(
              WRAP,
              clamp && 'line-clamp-6',
              !numbered &&
                "relative ps-5 before:absolute before:start-1 before:top-[0.55em] before:size-1.5 before:rounded-full before:bg-green before:content-['']",
            )}
          >
            {item.text}
          </li>
        ))}
      </List>
    );
  });
}
