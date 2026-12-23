import type { ReactNode } from 'react';
import { PageIntro } from '@/components/page-intro.tsx';
import { QuestionList, TEXT_LINK_CLASS } from '@/components/public/question-list.tsx';
import { copy } from '@/copy/index.ts';

type Link = { label: string; href: string };

/** An outside page, in a new tab (as the crawler page's link to the code). */
function OutLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={TEXT_LINK_CLASS}>
      {children}
    </a>
  );
}

/** A credit, word for word: each `{slot}` becomes the link of that name; anything else is text. */
function Credit({ text, links = {} }: { text: string; links?: Readonly<Record<string, Link>> }) {
  return (
    <blockquote className="m-0 border-s-[3px] border-green ps-4">
      <p className="m-0">
        {text.split(/(\{\w+\})/).map((part, index) => {
          const link = /^\{\w+\}$/.test(part) ? links[part.slice(1, -1)] : undefined;
          const key = `${index}-${part}`;
          return link ? (
            <OutLink key={key} href={link.href}>
              {link.label}
            </OutLink>
          ) : (
            part
          );
        })}
      </p>
    </blockquote>
  );
}

/**
 * #376: the credits page (`/credits`), linked from the footer. The job-title lists (O*NET, the UK
 * SOC 2020 coding index, ESCO) and the place names (GeoNames) may be used and changed when their
 * source is credited wherever classified jobs are shown or given out
 * (packages/catalog/data/titles/README.md). Each credit is the publisher's wording, unchanged,
 * with its links; the ONS's names its source beside it, and "What we changed" links the READMEs'
 * lists of changes, as O*NET recommends (ESCO's credit itself says its part is modified).
 */
export function CreditsPage() {
  const text = copy.creditsPage;
  const titlesChanged = (
    <p className="m-0">
      <OutLink href={text.titlesChangedUrl}>{text.titlesChanged}</OutLink>
    </p>
  );
  return (
    <>
      <PageIntro id="credits-title" eyebrow={text.eyebrow} title={text.title} intro={text.intro} />
      <QuestionList
        label={text.sectionsLabel}
        readMore=""
        questions={[
          {
            id: 'credits-onet',
            title: text.onet.title,
            summary: (
              <>
                <Credit text={text.onet.credit} links={text.onet.links} />
                {titlesChanged}
              </>
            ),
          },
          {
            id: 'credits-uk-soc',
            title: text.ukSoc.title,
            summary: (
              <>
                <Credit text={text.ukSoc.credit} />
                <p className="m-0">
                  {text.ukSoc.sourceLabel} {text.ukSoc.source}
                </p>
                {titlesChanged}
              </>
            ),
          },
          {
            id: 'credits-esco',
            title: text.esco.title,
            summary: (
              <>
                <Credit text={text.esco.credit} />
                {titlesChanged}
              </>
            ),
          },
          {
            id: 'credits-jakes-resume',
            title: text.jakesResume.title,
            summary: (
              <>
                <Credit text={text.jakesResume.credit} links={text.jakesResume.links} />
                <div className="grid gap-2 text-sm text-ink/70">
                  <p className="m-0 font-semibold">{text.jakesResume.notice}</p>
                  {text.jakesResume.permission.map((paragraph) => (
                    <p key={paragraph.slice(0, 24)} className="m-0">
                      {paragraph}
                    </p>
                  ))}
                </div>
              </>
            ),
          },
          {
            id: 'credits-geonames',
            title: text.geonames.title,
            summary: (
              <>
                <Credit text={text.geonames.credit} links={text.geonames.links} />
                <p className="m-0">
                  <OutLink href={text.placesChangedUrl}>{text.placesChanged}</OutLink>
                </p>
              </>
            ),
          },
        ]}
      />
    </>
  );
}
