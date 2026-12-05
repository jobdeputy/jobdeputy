import type { ReactNode } from 'react';
import { PageIntro } from '@/components/page-intro.tsx';
import { QuestionList, TEXT_LINK_CLASS } from '@/components/public/question-list.tsx';
import { SECTION_TITLE_CLASS } from '@/components/section.tsx';
import { copy, fill } from '@/copy/index.ts';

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
        <a key={key} href={`mailto:${copy.support.email}`} className={TEXT_LINK_CLASS}>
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
          className={TEXT_LINK_CLASS}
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
 * the sections as a QuestionList: numbered questions, each answering in a line or two, with its
 * details folded under "Read more".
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
      <QuestionList
        label={text.sectionsLabel}
        readMore={text.readMore}
        questions={text.sections.map((section) => ({
          id: `privacy-${section.id}`,
          title: section.title,
          summary: <p className="m-0">{withLinks(section.summary)}</p>,
          details:
            section.details.length > 0
              ? section.details.map((block) => <PolicyBlock key={blockKey(block)} block={block} />)
              : undefined,
        }))}
      />
    </>
  );
}
