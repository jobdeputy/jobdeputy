import type { ReactNode } from 'react';
import { PageIntro } from '@/components/page-intro.tsx';
import { PRIVACY_PATH } from '@/components/public/public-paths.ts';
import { QuestionList, TEXT_LINK_CLASS } from '@/components/public/question-list.tsx';
import { SECTION_TITLE_CLASS } from '@/components/section.tsx';
import { copy, fill } from '@/copy/index.ts';

/** A legal page's words: the privacy policy's, or the terms of service's (the same shape). */
type PolicyText = typeof copy.privacyPage | typeof copy.termsPage;

/**
 * A block's text with its links: `{email}` becomes a mailto link to the support address,
 * `{maintainers}` a link to the project's contributors, and `{privacy}` a link to the privacy
 * policy; `{operator}` is plain text.
 */
function withLinks(block: string): ReactNode[] {
  const text = copy.privacyPage;
  const filled = fill(block, { operator: text.operator });
  return filled.split(/(\{email\}|\{maintainers\}|\{privacy\})/).map((part, index) => {
    const key = `${index}-${part}`;
    if (part === '{email}') {
      return (
        <a key={key} href={`mailto:${copy.support.email}`} className={TEXT_LINK_CLASS}>
          {copy.support.email}
        </a>
      );
    }
    if (part === '{privacy}') {
      return (
        <a key={key} href={PRIVACY_PATH} className={TEXT_LINK_CLASS}>
          {copy.termsPage.privacyLabel}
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

type Block = PolicyText['sections'][number]['details'][number];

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
  return <PolicyPage text={copy.privacyPage} id="privacy" />;
}

/** #408: the terms of service (`/terms`), laid out as the privacy policy is. */
export function TermsPage() {
  return <PolicyPage text={copy.termsPage} id="terms" />;
}

/** A legal page: its date, what it covers, "In short", then its sections as a QuestionList. */
function PolicyPage({ text, id }: { text: PolicyText; id: string }) {
  return (
    <>
      <PageIntro id={`${id}-title`} eyebrow={text.eyebrow} title={text.title} intro={text.intro} />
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
        aria-labelledby={`${id}-summary-title`}
        className="grid max-w-[68ch] gap-3 rounded-2xl border border-line bg-surface-strong p-5 text-[0.9375rem] leading-relaxed sm:p-6"
      >
        <h2 id={`${id}-summary-title`} className={SECTION_TITLE_CLASS}>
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
          id: `${id}-${section.id}`,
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
