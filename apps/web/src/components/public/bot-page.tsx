import { CRAWLER_USER_AGENT } from '@jobdeputy/shared/crawler';
import type { ReactNode } from 'react';
import { PageIntro } from '@/components/page-intro.tsx';
import { QuestionList, TEXT_LINK_CLASS } from '@/components/public/question-list.tsx';
import { copy } from '@/copy/index.ts';

type Block = (typeof copy.botPage.sections)[number]['blocks'][number];

/** As the connect page's values: a code field on the surface, wrapping anywhere on a phone. */
const CODE_CLASS =
  'm-0 rounded-[14px] border border-line bg-surface-strong px-[15px] py-2.5 font-mono text-[0.8125rem] leading-relaxed whitespace-pre-wrap text-ink wrap-anywhere';

/** A block's text with its links: `{email}` the support address, `{source}` the code. */
function withLinks(text: string): ReactNode[] {
  const page = copy.botPage;
  return text.split(/(\{email\}|\{source\})/).map((part, index) => {
    const key = `${index}-${part}`;
    if (part === '{email}') {
      return (
        <a key={key} href={`mailto:${copy.support.email}`} className={TEXT_LINK_CLASS}>
          {copy.support.email}
        </a>
      );
    }
    if (part === '{source}') {
      return (
        <a
          key={key}
          href={page.sourceUrl}
          target="_blank"
          rel="noreferrer"
          className={TEXT_LINK_CLASS}
        >
          {page.sourceLabel}
        </a>
      );
    }
    return part;
  });
}

/** One paragraph, or lines of code (the robots.txt lines that stop every read). */
function BotBlock({ block }: { block: Block }) {
  if (typeof block === 'string') return <p className="m-0">{withLinks(block)}</p>;
  return <pre className={CODE_CLASS}>{block.code}</pre>;
}

/**
 * #384: JobDeputyBot's public page (`/bot`), which the crawler's user agent links to: what it
 * reads, how often, robots.txt, and how an employer asks us to stop. Laid out as the help page is,
 * but every answer shown in full (no "Read more"): a site owner who follows the user agent here
 * should not have to open anything. The user agent shown is the one the crawler sends.
 */
export function BotPage() {
  const text = copy.botPage;
  return (
    <>
      <PageIntro id="bot-title" eyebrow={text.eyebrow} title={text.title} intro={text.intro} />
      <div className="grid max-w-[72ch] gap-2 text-[0.9375rem] leading-relaxed">
        <p className="m-0">{text.userAgentLine}</p>
        <pre className={CODE_CLASS}>{CRAWLER_USER_AGENT}</pre>
      </div>
      <QuestionList
        label={text.sectionsLabel}
        readMore=""
        questions={text.sections.map((section) => ({
          id: `bot-${section.id}`,
          title: section.title,
          summary: section.blocks.map((block) => (
            <BotBlock key={typeof block === 'string' ? block : block.code} block={block} />
          )),
        }))}
      />
    </>
  );
}
