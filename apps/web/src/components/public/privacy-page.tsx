import type { ReactNode } from 'react';
import { PageIntro } from '@/components/page-intro.tsx';
import { CARD_CLASS, SECTION_TITLE_CLASS } from '@/components/section.tsx';
import { copy, fill } from '@/copy/index.ts';

const LINK_CLASS =
  'text-ink underline decoration-line-strong underline-offset-3 hover:decoration-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid';

/**
 * A block's text with its links: `{email}` becomes a mailto link to the support address and
 * `{maintainers}` a link to the project's contributors; `{operator}` is plain text.
 */
function withLinks(block: string): ReactNode[] {
  const text = copy.privacyPage;
  const filled = fill(block, { operator: text.operator });
  return filled.split(/(\{email\}|\{maintainers\})/).map((part, index) => {
    const key = `${index}-${part}`;
    if (part === '{email}') {
      return (
        <a key={key} href={`mailto:${copy.support.email}`} className={LINK_CLASS}>
          {copy.support.email}
        </a>
      );
    }
    if (part === '{maintainers}') {
      return (
        <a
          key={key}
          href={text.maintainersUrl}
          target="_blank"
          rel="noreferrer"
          className={LINK_CLASS}
        >
          {text.maintainersLabel}
        </a>
      );
    }
    return part;
  });
}

/**
 * #304: the privacy policy (`/privacy`), what every store listing links to. Its words are a legal
 * text the maintainer approves (copy.privacyPage); this page only lays them out: the date it took
 * effect, a numbered contents list, then each numbered section's paragraphs and lists, in one card.
 */
export function PrivacyPage() {
  const text = copy.privacyPage;
  return (
    <>
      <PageIntro id="privacy-title" eyebrow={text.eyebrow} title={text.title} intro={text.intro} />
      <p className="m-0 text-sm text-muted-foreground">{fill(text.updated, { date: text.date })}</p>
      <nav aria-label={text.sectionsLabel} className="grid gap-3">
        <h2 className="m-0 text-xs font-[700] tracking-[0.14em] text-muted-foreground uppercase">
          {text.contentsTitle}
        </h2>
        <ol className="m-0 list-none columns-1 gap-8 p-0 text-sm sm:columns-2 lg:columns-3">
          {text.sections.map((section, index) => (
            <li key={section.id} className="mb-2 break-inside-avoid">
              <a href={`#privacy-${section.id}`} className="group inline-flex gap-2 text-ink">
                <span className="w-6 shrink-0 text-right whitespace-nowrap text-muted-foreground tabular-nums">
                  {index + 1}.
                </span>
                <span className="underline decoration-transparent underline-offset-3 group-hover:decoration-ink">
                  {section.title}
                </span>
              </a>
            </li>
          ))}
        </ol>
      </nav>
      <article aria-labelledby="privacy-title" className={`${CARD_CLASS} grid gap-8`}>
        {text.sections.map((section, index) => (
          <section
            key={section.id}
            id={`privacy-${section.id}`}
            aria-labelledby={`privacy-${section.id}-title`}
            className="grid scroll-mt-6 gap-3 text-[0.9375rem] leading-relaxed"
          >
            <h2 id={`privacy-${section.id}-title`} className={SECTION_TITLE_CLASS}>
              <span className="text-muted-foreground tabular-nums">{index + 1}.</span>{' '}
              {section.title}
            </h2>
            {section.blocks.map((block) =>
              typeof block === 'string' ? (
                <p key={block} className="m-0">
                  {withLinks(block)}
                </p>
              ) : (
                <ul key={block.items[0]} className="m-0 grid list-disc gap-2 ps-5">
                  {block.items.map((item) => (
                    <li key={item}>{withLinks(item)}</li>
                  ))}
                </ul>
              ),
            )}
          </section>
        ))}
      </article>
    </>
  );
}
