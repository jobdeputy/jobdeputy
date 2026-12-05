import type { ReactNode } from 'react';
import { PageIntro } from '@/components/page-intro.tsx';
import { SECTION_TITLE_CLASS } from '@/components/section.tsx';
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

type Block = (typeof copy.privacyPage.sections)[number]['details'][number];

/** One paragraph, or one bulleted list. */
function PolicyBlock({ block }: { block: Block }) {
  if (typeof block === 'string') {
    return <p className="m-0">{withLinks(block)}</p>;
  }
  return (
    <ul className="m-0 grid list-disc gap-2 ps-5">
      {block.items.map((item) => (
        <li key={item}>{withLinks(item)}</li>
      ))}
    </ul>
  );
}

const blockKey = (block: Block) => (typeof block === 'string' ? block : block.items[0]);

/**
 * #304: the privacy policy (`/privacy`), what every store listing links to. Its words are a legal
 * text the maintainer approves (copy.privacyPage); this page only lays them out, as Starlink's
 * global policy does: the date it took effect, what the policy covers, an "In short" summary, then
 * the sections as a numbered list of questions, the number in the margin. Each answers in a line
 * or two, and folds its details under "Read more".
 */
export function PrivacyPage() {
  const text = copy.privacyPage;
  return (
    <>
      <PageIntro id="privacy-title" eyebrow={text.eyebrow} title={text.title} intro={text.intro} />
      <p className="m-0 text-sm text-muted-foreground italic">
        {fill(text.updated, { date: text.date })}
      </p>
      <div className="grid max-w-[68ch] gap-3 text-[0.9375rem] leading-relaxed">
        {text.lead.map((paragraph) => (
          <p key={paragraph} className="m-0">
            {withLinks(paragraph)}
          </p>
        ))}
      </div>
      <section
        aria-labelledby="privacy-summary-title"
        className="grid max-w-[68ch] gap-3 rounded-2xl border border-line bg-surface-strong p-5 text-[0.9375rem] leading-relaxed sm:p-6"
      >
        <h2 id="privacy-summary-title" className={SECTION_TITLE_CLASS}>
          {text.summaryTitle}
        </h2>
        <ul className="m-0 grid list-disc gap-2 ps-5">
          {text.summary.map((point) => (
            <li key={point}>{withLinks(point)}</li>
          ))}
        </ul>
      </section>
      <ol aria-label={text.sectionsLabel} className="m-0 grid max-w-[72ch] list-none gap-8 p-0">
        {text.sections.map((section, index) => (
          <li
            key={section.id}
            id={`privacy-${section.id}`}
            aria-labelledby={`privacy-${section.id}-title`}
            className="grid scroll-mt-6 grid-cols-[2rem_1fr] gap-x-2 text-[0.9375rem] leading-relaxed sm:grid-cols-[2.5rem_1fr]"
          >
            <span
              aria-hidden="true"
              className={`${SECTION_TITLE_CLASS} text-muted-foreground tabular-nums`}
            >
              {index + 1}.
            </span>
            <div className="grid gap-3">
              <h2 id={`privacy-${section.id}-title`} className={SECTION_TITLE_CLASS}>
                {section.title}
              </h2>
              <p className="m-0">{withLinks(section.summary)}</p>
              {section.details.length > 0 && (
                <details>
                  <summary className="w-fit cursor-pointer font-[650] text-ink underline decoration-line-strong underline-offset-3 hover:decoration-ink">
                    {text.readMore}
                  </summary>
                  <div className="mt-3 grid gap-3">
                    {section.details.map((block) => (
                      <PolicyBlock key={blockKey(block)} block={block} />
                    ))}
                  </div>
                </details>
              )}
            </div>
          </li>
        ))}
      </ol>
    </>
  );
}
