import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Landing, PublicPage } from './App.tsx';
import { COVER_LETTER_FAQ } from './components/public/cover-letter-text.ts';
import { guideFaqData, isGuide } from './components/public/guides.ts';
import { type PageHead, pageHead, siteData, toolFaqData } from './components/public/page-head.ts';
import { ATS_PATH, COVER_LETTER_PATH, PUBLIC_PATHS } from './components/public/public-paths.ts';
import { copy } from './copy/index.ts';
import { PROD_CONNECT } from './lib/config.ts';

function render(page: ReactNode): string {
  const queries = new QueryClient();
  queries.setQueryData(['mcp-connect'], PROD_CONNECT);
  return plainMarkup(
    renderToStaticMarkup(<QueryClientProvider client={queries}>{page}</QueryClientProvider>),
  );
}

/** A page as a search engine reads it before any script runs. */
export interface PrerenderedPage extends PageHead {
  /** Its file at the site's root (`/help` is `help.html`; the landing is `home.html`). */
  readonly file: string;
  /** Its headings, text and links, without the app's classes, drawings and images. */
  readonly body: string;
  readonly jsonLd?: string;
}

/**
 * #603: the landing and every public page, rendered by the build (apps/web/prerender.ts) with the
 * app's own components, signed out. It runs in Node, so nothing here may need a browser.
 */
export function prerenderedPages(): PrerenderedPage[] {
  return (['/', ...PUBLIC_PATHS] as const).map((path) => ({
    ...pageHead(path),
    file: path === '/' ? 'home.html' : `${path.slice(1)}.html`,
    body: render(path === '/' ? <Landing /> : <PublicPage path={path} who="unknown" />),
    ...(path === '/' ? { jsonLd: siteData() } : {}),
    ...(path === ATS_PATH ? { jsonLd: toolFaqData(copy.atsPage.faq) } : {}),
    ...(path === COVER_LETTER_PATH ? { jsonLd: toolFaqData(COVER_LETTER_FAQ) } : {}),
    ...(isGuide(path) ? { jsonLd: guideFaqData(path) } : {}),
  }));
}

/**
 * React's markup with its drawings and images left out, and of its attributes only a
 * link's address: the CSP refuses inline styles, and no image is fetched for text nobody sees.
 * Without the classes, what stood on lines of its own would run together, so a space goes before
 * each such element and between two side by side (but not inside the name, JobDeputy).
 * React escapes `<` and `>` in text and attributes, so each one here is a tag's own.
 */
export function plainMarkup(html: string): string {
  const [job, deputy] = copy.shell.wordmark;
  let plain = html
    .replace(/<svg\b.*?<\/svg>/gs, '')
    .replace(/<(?:img|link|source)\b[^>]*>/g, '')
    .replace(/<([a-z][a-z0-9]*)\b([^>]*)>/g, (_tag, name: string, attributes: string) => {
      const href = name === 'a' ? /\shref="[^"]*"/.exec(attributes)?.[0] : undefined;
      const ownLine = /\sclass="(?:[^"]*\s)?(?:block|flex|grid)[\s"]/.test(attributes);
      return `${ownLine ? ' ' : ''}<${name}${href ?? ''}>`;
    });
  // What the drawings leave behind: empty boxes, and the boxes that held only those.
  for (let before = ''; before !== plain; ) {
    before = plain;
    plain = plain.replace(/<(span|div|i)>\s*<\/\1>/g, '');
  }
  return plain
    .replaceAll(`<span>${job}</span><span>${deputy}</span>`, `${job}${deputy}`)
    .replace(/(<\/[a-z0-9]+>)(?=<[a-z])/g, '$1 ')
    .replace(/\s+/g, ' ')
    .trim();
}
