import { type CoverLetter, letterBlocks } from '@jobdeputy/shared/cover-letter';
import type { DesignId } from '@jobdeputy/shared/document-designs';
import type { ResumeBlock } from '@jobdeputy/shared/resume';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils.ts';

/**
 * #773, #602: a résumé and a cover letter on a page, in one of the six templates. The same
 * components draw the page's preview and the stored sample PDFs (scripts/make-templates.ts renders
 * them to HTML), so a download never differs from what the page shows. Each layout's look is in
 * styles/resume-template.css and cover-letter.css, keyed by `data-design`; the markup keeps one
 * reading order (header, then each section top to bottom), so an ATS reads every layout alike.
 */

type Section = { heading: string | null; blocks: ResumeBlock[] };
type Item = { role: ResumeBlock[]; rest: ResumeBlock[] };

/** The header's blocks, then each section's. */
function sectionsOf(blocks: readonly ResumeBlock[]): {
  header: ResumeBlock[];
  sections: Section[];
} {
  const header: ResumeBlock[] = [];
  const sections: Section[] = [];
  for (const block of blocks) {
    if (block.kind === 'heading') sections.push({ heading: block.text, blocks: [] });
    else if (sections.length === 0) header.push(block);
    else sections.at(-1)?.blocks.push(block);
  }
  return { header, sections };
}

/** A section's blocks as items: a role (its line and its place and dates) and what follows it. */
function itemsOf(blocks: readonly ResumeBlock[]): Item[] {
  const items: Item[] = [];
  for (const block of blocks) {
    const last = items.at(-1);
    if (block.kind === 'entry') items.push({ role: [block], rest: [] });
    else if (block.kind === 'meta' && last && last.rest.length === 0) last.role.push(block);
    else if (last) last.rest.push(block);
    else items.push({ role: [], rest: [block] });
  }
  return items;
}

function Block({ block }: { block: ResumeBlock }): ReactNode {
  switch (block.kind) {
    case 'entry':
      return <p className="resume-entry m-0 font-bold">{block.text}</p>;
    case 'meta':
      return <p className="resume-meta m-0">{block.text}</p>;
    case 'bullet':
      return <p className="resume-bullet m-0">{block.text}</p>;
    case 'skills': {
      const items = block.items.split(/\s*,\s*/).filter(Boolean);
      return (
        <p className="resume-skills m-0">
          <span className="resume-group font-bold">{block.group}:</span>{' '}
          <span className="resume-chips">
            {items.map((item, i) => (
              <span key={item}>
                <span className="resume-chip">{item}</span>
                {i < items.length - 1 && <span className="resume-sep">, </span>}
              </span>
            ))}
          </span>
        </p>
      );
    }
    case 'paragraph':
      return <p className="resume-para m-0">{block.text}</p>;
    default:
      return <p className="resume-para m-0">{block.text}</p>;
  }
}

export function ResumeSheet({
  blocks,
  design,
  label,
  className,
}: {
  blocks: readonly ResumeBlock[];
  design: DesignId;
  label: string;
  className?: string;
}) {
  const { header, sections } = sectionsOf(blocks);
  const name = header.find((b) => b.kind === 'name');
  const lines = header.filter((b) => b.kind !== 'name');
  return (
    <article
      aria-label={label}
      data-design={design}
      className={cn('resume-sheet w-full max-w-[8.5in] rounded-md shadow-panel', className)}
    >
      <header className="resume-header">
        {name && <p className="resume-name m-0 font-bold">{name.text}</p>}
        {lines.map((line, i) => (
          <p
            // biome-ignore lint/suspicious/noArrayIndexKey: the header's lines, in a fixed order.
            key={i}
            className={cn('resume-line m-0', i === 0 && lines.length > 1 && 'resume-headline')}
          >
            {line.kind === 'skills' ? `${line.group}: ${line.items}` : line.text}
          </p>
        ))}
      </header>
      {sections.map((section, s) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the sections, in a fixed order.
        <section key={s} className="resume-section">
          {section.heading && <h3 className="resume-heading m-0 font-bold">{section.heading}</h3>}
          {itemsOf(section.blocks).map((item, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the items, in a fixed order.
            <div key={i} className={cn('resume-item', item.role.length > 0 && 'has-role')}>
              {item.role.length > 0 && (
                <div className="resume-role">
                  {item.role.map((block, j) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: an entry's line and dates.
                    <Block key={j} block={block} />
                  ))}
                </div>
              )}
              {item.rest.map((block, j) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: an item's lines, in order.
                <Block key={j} block={block} />
              ))}
            </div>
          ))}
        </section>
      ))}
    </article>
  );
}

/** The letter as text, its gaps marked, so a gap never looks finished (words, not colour alone). */
export function Marked({ paragraph }: { paragraph: string }) {
  const parts = paragraph.split(/(\[[^\]\n]{1,80}\])/g);
  return (
    <>
      {parts.map((part, i) =>
        /^\[.*\]$/.test(part) ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed string.
          <mark key={i} className="rounded-sm bg-sun-soft px-0.5 text-ink">
            {part}
          </mark>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed string.
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

/** A cover letter on a page in a template: what Download PDF prints. */
export function LetterSheet({
  letter,
  design,
  label,
  className = 'print-sheet mx-auto',
  addressee,
}: {
  letter: CoverLetter;
  /** The date and who the letter is to, above the greeting (the samples show them). */
  addressee?: readonly string[];
  design: DesignId;
  label: string;
  /** The page's own letter prints (`print-sheet`); a gallery's small copy doesn't. */
  className?: string;
}) {
  const blocks = letterBlocks(letter);
  const head = blocks.filter((b) => b.kind === 'name' || b.kind === 'line');
  const body = blocks.filter((b) => b.kind !== 'name' && b.kind !== 'line');
  return (
    <article
      aria-label={label}
      data-design={design}
      className={cn('cover-letter-sheet w-full max-w-[8.5in] rounded-md shadow-panel', className)}
    >
      <header className="letter-header">
        {head.map((block, i) =>
          block.kind === 'name' ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: the header's lines, in order.
            <p key={i} className="letter-name m-0 font-bold">
              {block.text}
            </p>
          ) : (
            // biome-ignore lint/suspicious/noArrayIndexKey: the header's lines, in order.
            <p key={i} className="letter-contact m-0">
              {block.text}
            </p>
          ),
        )}
      </header>
      <div className="letter-body">
        {addressee && addressee.length > 0 && (
          <div className="letter-addressee">
            {addressee.map((line) => (
              <p key={line} className="m-0">
                {line}
              </p>
            ))}
          </div>
        )}
        {body.map((block, i) => {
          const key = `${block.kind}-${i}`;
          if (block.kind === 'paragraph') {
            return (
              <p key={key} className="letter-para m-0">
                <Marked paragraph={block.text} />
              </p>
            );
          }
          if (block.kind === 'signoff') {
            return (
              <p key={key} className="letter-signoff m-0">
                {block.text}
              </p>
            );
          }
          if (block.kind === 'signature') {
            return (
              <p key={key} className="letter-signature m-0 font-bold">
                {block.text}
              </p>
            );
          }
          return (
            <p key={key} className="letter-para m-0">
              {block.text}
            </p>
          );
        })}
      </div>
    </article>
  );
}
