import { PageIntro } from '@/components/page-intro.tsx';
import { SectionLinks } from '@/components/public/public-layout.tsx';
import { CARD_CLASS, SECTION_TITLE_CLASS } from '@/components/section.tsx';
import { copy, fill } from '@/copy/index.ts';

/**
 * #304: the privacy policy (`/privacy`), what every store listing links to. Its words are a legal
 * text the maintainer approves (copy.privacyPage); this page only lays them out: the date it took
 * effect, the section links, then each section's paragraphs and lists, in one card.
 */
export function PrivacyPage() {
  const text = copy.privacyPage;
  return (
    <>
      <PageIntro id="privacy-title" eyebrow={text.eyebrow} title={text.title} intro={text.intro} />
      <p className="m-0 text-sm text-muted-foreground">{fill(text.updated, { date: text.date })}</p>
      <SectionLinks
        label={text.sectionsLabel}
        links={text.sections.map((section) => ({
          href: `#privacy-${section.id}`,
          label: section.title,
        }))}
      />
      <article aria-labelledby="privacy-title" className={`${CARD_CLASS} grid gap-8`}>
        {text.sections.map((section) => (
          <section
            key={section.id}
            id={`privacy-${section.id}`}
            aria-labelledby={`privacy-${section.id}-title`}
            className="grid gap-3 text-[0.9375rem] leading-relaxed"
          >
            <h2 id={`privacy-${section.id}-title`} className={SECTION_TITLE_CLASS}>
              {section.title}
            </h2>
            {section.blocks.map((block) =>
              typeof block === 'string' ? (
                <p key={block} className="m-0">
                  {fill(block, { email: copy.support.email, operator: text.operator })}
                </p>
              ) : (
                <ul key={block.items[0]} className="m-0 grid list-disc gap-2 ps-5">
                  {block.items.map((item) => (
                    <li key={item}>{item}</li>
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
