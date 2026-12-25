import { GUIDES, isGuide } from '@/components/public/guides.ts';
import {
  ATS_PATH,
  BOT_PATH,
  COVER_LETTER_PATH,
  CREDITS_PATH,
  PRIVACY_PATH,
  type PublicPath,
  RESUME_TEMPLATES_PATH,
  SITE_ORIGIN,
  SOCIAL_PAGES,
  TERMS_PATH,
} from '@/components/public/public-paths.ts';
import { copy, fill } from '@/copy/index.ts';
import { withTemplates } from '@/lib/template-words.ts';

/** What a search engine or a browser tab says about a page. */
export interface PageHead {
  readonly title: string;
  readonly description: string;
  /** #605: its one address, on prod, whatever address it was opened at. */
  readonly url: string;
  /** The picture a shared link shows (in public/social/). */
  readonly image: { readonly url: string; readonly alt: string };
}

const SITE_CARD = {
  url: `${SITE_ORIGIN}/social/jobdeputy.png`,
  alt: copy.landing.socialImageAlt,
};

/** The landing's, which index.html carries too (its `{{copy.landing.*}}` slots). */
export const HOME_HEAD: PageHead = {
  title: copy.landing.tabTitle,
  description: copy.landing.metaDescription,
  url: `${SITE_ORIGIN}/`,
  image: SITE_CARD,
};

/** #603: what is said of the landing (`/`) or a public page. */
export function pageHead(path: '/' | PublicPath): PageHead {
  if (path === '/') return HOME_HEAD;
  const [title, description] =
    path === PRIVACY_PATH
      ? [copy.privacyPage.tabTitle, copy.privacyPage.intro]
      : path === TERMS_PATH
        ? [copy.termsPage.tabTitle, copy.termsPage.intro]
        : path === BOT_PATH
          ? [copy.botPage.tabTitle, copy.botPage.intro]
          : path === ATS_PATH
            ? [copy.atsPage.tabTitle, copy.atsPage.metaDescription]
            : path === COVER_LETTER_PATH
              ? [copy.coverLetterPage.tabTitle, copy.coverLetterPage.metaDescription]
              : path === RESUME_TEMPLATES_PATH
                ? [
                    copy.resumeTemplatesPage.tabTitle,
                    withTemplates(copy.resumeTemplatesPage.metaDescription),
                  ]
                : path === CREDITS_PATH
                  ? [copy.creditsPage.tabTitle, copy.creditsPage.intro]
                  : isGuide(path)
                    ? [GUIDES[path].tabTitle, GUIDES[path].metaDescription]
                    : [copy.helpPage.tabTitle, copy.helpPage.intro];
  return {
    title: fill(copy.nav.pageTitle, { page: title }),
    description,
    url: `${SITE_ORIGIN}${path}`,
    image:
      path === ATS_PATH
        ? { url: `${SITE_ORIGIN}/social/ats-checker.png`, alt: copy.atsPage.socialImageAlt }
        : SITE_CARD,
  };
}

/**
 * Puts `head` in the open page's tab title, description and, where the page came with one (a page
 * the build rendered, #605), canonical link.
 */
export function showHead({ title, description, url }: PageHead): void {
  document.title = title;
  document.querySelector('meta[name="description"]')?.setAttribute('content', description);
  document.querySelector('link[rel="canonical"]')?.setAttribute('href', url);
}

/**
 * The site's name and logo as schema.org data (JSON-LD), for the home page only: where Google reads
 * what to call a site. The bare domain goes last, in lower case, as the backup Google asks for.
 * `sameAs` names our pages on other sites, so a search engine ties them to this one.
 */
export function siteData(): string {
  const name = copy.shell.wordmark.join('');
  return JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name,
    alternateName: [new URL(SITE_ORIGIN).hostname],
    url: HOME_HEAD.url,
    publisher: {
      '@type': 'Organization',
      name,
      url: HOME_HEAD.url,
      logo: `${SITE_ORIGIN}/icons/jobdeputy-512.png`,
      sameAs: Object.values(SOCIAL_PAGES),
    },
  });
}

/** A tool page's questions as schema.org data (JSON-LD): the ATS checker's, the cover letter's (#943). */
export function toolFaqData(faq: readonly (readonly [string, string])[]): string {
  return JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faq.map(([name, answer]) => ({
      '@type': 'Question',
      name,
      acceptedAnswer: { '@type': 'Answer', text: answer },
    })),
  });
}
