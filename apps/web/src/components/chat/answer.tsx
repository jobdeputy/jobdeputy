import { webAddress } from '@jobdeputy/shared/chat';
import { type MouseEvent, memo, type ReactNode } from 'react';
import { CONSENT_PAGE_PATH, isAppPage, pageAt } from '@/components/app-shell.tsx';
import { withoutJob } from '@/components/jobs/tabs.ts';
import { TEXT_LINK_CLASS } from '@/components/public/question-list.tsx';
import { copy } from '@/copy/index.ts';

const NONE: readonly string[] = [];

/**
 * #857 (0036, Safety): an answer as React elements, never as HTML. A model writes it, and what it
 * read (a job posting) can carry someone else's instructions. So only a small part of Markdown is
 * drawn: paragraphs, line breaks, lists, bold and code. There are no pictures, HTML stays the
 * characters it is, and the one thing to press is a link: to a page of this app, or to a job's address
 * that a lookup gave (`links`, from the endpoint, never from the text). Any other address is plain
 * text, shown in full, whatever words it was given.
 */
export const Answer = memo(function Answer({
  text,
  links = NONE,
  onOpen,
}: {
  text: string;
  /** The addresses it may link to, as `webAddress` writes them. */
  links?: readonly string[];
  /** A press on a link to one of the app's pages. */
  onOpen: (event: MouseEvent<HTMLAnchorElement>, path: string) => void;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      {blocksOf(text).map((block, index) => {
        // By place: an answer only grows at its end.
        const key = `${index}-${block.kind}`;
        const inline = (part: string) => <Inline text={part} links={links} onOpen={onOpen} />;
        if (block.kind === 'code') {
          return (
            <pre
              key={key}
              className="m-0 rounded-[14px] bg-paper-deep px-3 py-2 font-mono text-[0.8125rem] whitespace-pre-wrap"
            >
              {block.lines.join('\n')}
            </pre>
          );
        }
        if (block.kind === 'text') {
          return (
            <p key={key} className="m-0 whitespace-pre-line">
              {inline(block.lines.join('\n'))}
            </p>
          );
        }
        const items = block.lines.map((item, at) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: by place, as the blocks are.
          <li key={at} className="whitespace-pre-line">
            {inline(item)}
          </li>
        ));
        return block.kind === 'numbers' ? (
          <ol key={key} start={block.start} className="m-0 grid list-decimal gap-1.5 ps-6">
            {items}
          </ol>
        ) : (
          <ul key={key} className="m-0 grid list-disc gap-1.5 ps-5">
            {items}
          </ul>
        );
      })}
    </div>
  );
});

interface Block {
  kind: 'text' | 'bullets' | 'numbers' | 'code';
  /** Lines of text, or a list's items. */
  lines: string[];
  /** A numbered list's first number. */
  start?: number;
}

const BULLET = /^\s{0,12}[-*•]\s+(.*)$/;
const NUMBER = /^\s{0,12}(\d{1,3})[.)]\s+(.*)$/;
const HEADING = /^#{1,6}\s+(.*)$/;
const FENCE = /^\s{0,3}```/;

/** The answer's blocks, line by line; one still arriving reads as far as it goes. */
export function blocksOf(text: string): Block[] {
  const blocks: Block[] = [];
  let open: Block | null = null;
  const start = (block: Block) => {
    blocks.push(block);
    open = block;
  };
  for (const line of text.split(/\r?\n/)) {
    const now = open as Block | null;
    if (FENCE.test(line)) {
      if (now?.kind === 'code') open = null;
      else start({ kind: 'code', lines: [] });
    } else if (now?.kind === 'code') {
      now.lines.push(line);
    } else if (line.trim() === '') {
      open = null;
    } else {
      const bullet = BULLET.exec(line);
      const number = NUMBER.exec(line);
      const heading = HEADING.exec(line);
      if (bullet) {
        if (now?.kind === 'bullets') now.lines.push(bullet[1] ?? '');
        else start({ kind: 'bullets', lines: [bullet[1] ?? ''] });
      } else if (number) {
        if (now?.kind === 'numbers') now.lines.push(number[2] ?? '');
        else start({ kind: 'numbers', start: Number(number[1]), lines: [number[2] ?? ''] });
      } else if (heading) {
        // Its own heading would break the page's order of them: a bold line.
        start({ kind: 'text', lines: [`**${heading[1] ?? ''}**`] });
        open = null;
      } else if (now && now.kind !== 'text' && now.lines.length > 0) {
        // A line under an item goes on with it.
        now.lines.push(`${now.lines.pop()}\n${line.trim()}`);
      } else if (now) {
        now.lines.push(line);
      } else {
        start({ kind: 'text', lines: [line] });
      }
    }
  }
  return blocks;
}

/**
 * Code, bold, a Markdown link or picture, a bare address. Each part has a longest length, so a
 * hostile answer (thousands of `[`) takes no longer to read than any other.
 */
const PARTS =
  /`([^`\n]{1,1000})`|\*\*([^*\n]{1,1000})\*\*|!?\[([^\]\n]{0,200})\]\(([^)\s]{1,600})(?:\s[^)\n]{0,200})?\)|https?:\/\/[^\s<>()[\]"'`*]{1,600}/gi;

function Inline({
  text,
  links,
  onOpen,
}: {
  text: string;
  links: readonly string[];
  onOpen: (event: MouseEvent<HTMLAnchorElement>, path: string) => void;
}): ReactNode {
  const parts: ReactNode[] = [];
  let read = 0;
  for (const found of text.matchAll(PARTS)) {
    parts.push(text.slice(read, found.index));
    const key = found.index;
    const [whole, code, bold, label, target] = found;
    read = found.index + whole.length;
    if (code !== undefined) {
      parts.push(
        <code
          key={key}
          className="rounded-[6px] bg-paper-deep px-1 py-0.5 font-mono text-[0.875em]"
        >
          {code}
        </code>,
      );
    } else if (bold !== undefined) {
      parts.push(
        <strong key={key} className="font-[700]">
          <Inline text={bold} links={links} onOpen={onOpen} />
        </strong>,
      );
    } else {
      // A sentence's end isn't part of a bare address.
      const address = target ?? whole.replace(/[.,;:!?]+$/, '');
      if (target === undefined) read = found.index + address.length;
      const picture = whole.startsWith('!');
      const page = picture ? undefined : appPage(address);
      const job = picture || page ? undefined : jobAddress(address, links);
      if (job) {
        parts.push(
          <a
            key={key}
            href={job}
            target="_blank"
            rel="noopener noreferrer"
            className={TEXT_LINK_CLASS}
          >
            {label?.trim() || address}
            <span className="sr-only"> {copy.jobsPage.preview.newTab}</span>
          </a>,
        );
      } else if (page) {
        parts.push(
          <a
            key={key}
            href={page.path}
            onClick={(event) => onOpen(event, page.path)}
            className={TEXT_LINK_CLASS}
          >
            {label?.trim() || page.label}
          </a>,
        );
      } else {
        parts.push(label?.trim() ? `${label.trim()} (${address})` : address);
      }
    }
  }
  parts.push(text.slice(read));
  return parts;
}

/** The answer as a screen reader should say it: the words shown, without the marks around them. */
export function spokenAnswer(text: string, links: readonly string[] = NONE): string {
  return blocksOf(text)
    .map(({ kind, start = 1, lines }) =>
      lines
        .map((line, at) => {
          if (kind === 'code') return line;
          return `${kind === 'numbers' ? `${start + at}. ` : ''}${spokenLine(line, links)}`;
        })
        .join('\n'),
    )
    .join('\n');
}

function spokenLine(line: string, links: readonly string[]): string {
  return line.replace(PARTS, (whole, code, bold, label, target) => {
    if (code !== undefined) return code;
    if (bold !== undefined) return spokenLine(bold, links);
    const bare = target ?? whole.replace(/[.,;:!?]+$/, '');
    const page = whole.startsWith('!') ? undefined : appPage(bare);
    const words = label?.trim();
    if (page)
      return `${words || page.label}${target === undefined ? whole.slice(bare.length) : ''}`;
    if (words && !whole.startsWith('!') && jobAddress(bare, links)) return words;
    // An address that is no link is said too, as it is shown: the words alone could pretend.
    return target === undefined ? whole : words ? `${words} (${bare})` : bare;
  });
}

/**
 * The job's address a lookup gave that `address` is, by where the browser would really go: the whole
 * of it. One more letter, a longer path or anything after a `?` could carry the person's details
 * somewhere, so it is another address.
 */
export function jobAddress(address: string, links: readonly string[]): string | undefined {
  const real = webAddress(address);
  return real !== undefined && links.includes(real) ? real : undefined;
}

/**
 * The page of this app at `address`, by where the browser would really go: `jobdeputy.com@…`,
 * `//…` and `javascript:` are other places. Not the page that lets an assistant in (`/connect`),
 * nor anything after the path: an answer shouldn't fill in a yes.
 */
export function appPage(
  address: string,
  origin = window.location.origin,
): { path: string; label: string } | undefined {
  if (!URL.canParse(address, origin)) return undefined;
  const { origin: at, pathname, username, password } = new URL(address, origin);
  if (at !== origin || username || password) return undefined;
  if (pathname === CONSENT_PAGE_PATH || !isAppPage(pathname)) return undefined;
  const job = withoutJob(pathname) !== pathname;
  return { path: pathname, label: job ? copy.chat.openJob : pageAt(pathname).label };
}
