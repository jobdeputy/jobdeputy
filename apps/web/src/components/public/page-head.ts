import {
  ATS_PATH,
  BOT_PATH,
  CREDITS_PATH,
  PRIVACY_PATH,
  type PublicPath,
  TERMS_PATH,
} from '@/components/public/public-paths.ts';
import { copy, fill } from '@/copy/index.ts';

/** What a search engine or a browser tab says about a page. */
export interface PageHead {
  readonly title: string;
  readonly description: string;
}

/** The landing's, which index.html carries too (its `{{copy.landing.*}}` slots). */
export const HOME_HEAD: PageHead = {
  title: copy.landing.tabTitle,
  description: copy.landing.metaDescription,
};

/** #603: the title and description of the landing (`/`) or a public page. */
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
            : path === CREDITS_PATH
              ? [copy.creditsPage.tabTitle, copy.creditsPage.intro]
              : [copy.helpPage.tabTitle, copy.helpPage.intro];
  return { title: fill(copy.nav.pageTitle, { page: title }), description };
}

/** Puts `head` in the open page's tab title and description. */
export function showHead({ title, description }: PageHead): void {
  document.title = title;
  document.querySelector('meta[name="description"]')?.setAttribute('content', description);
}

/** The ATS checker's questions as schema.org data (JSON-LD). */
export function atsFaqData(): string {
  return JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: copy.atsPage.faq.map(([name, answer]) => ({
      '@type': 'Question',
      name,
      acceptedAnswer: { '@type': 'Answer', text: answer },
    })),
  });
}
