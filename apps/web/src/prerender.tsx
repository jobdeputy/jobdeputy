import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { Landing, PublicPage } from './App.tsx';
import { atsFaqData, type PageHead, pageHead } from './components/public/page-head.ts';
import { ATS_PATH, PUBLIC_PATHS } from './components/public/public-paths.ts';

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
    body: plainMarkup(
      renderToString(
        <QueryClientProvider client={new QueryClient()}>
          {path === '/' ? <Landing /> : <PublicPage path={path} who="unknown" />}
        </QueryClientProvider>,
      ),
    ),
    ...(path === ATS_PATH ? { jsonLd: atsFaqData() } : {}),
  }));
}

/**
 * React's markup with its drawings, images and comments left out, and of its attributes only a
 * link's address: the CSP refuses inline styles, and no image is fetched for text nobody sees.
 * React escapes `<` and `>` in text and attributes, so each one here is a tag's own.
 */
export function plainMarkup(html: string): string {
  let plain = html
    .replace(/<!--.*?-->/gs, '')
    .replace(/<svg\b.*?<\/svg>/gs, '')
    .replace(/<(?:img|link|source)\b[^>]*>/g, '')
    .replace(/<([a-z][a-z0-9]*)\b([^>]*)>/g, (_tag, name: string, attributes: string) => {
      const href = name === 'a' ? /\shref="[^"]*"/.exec(attributes)?.[0] : undefined;
      return `<${name}${href ?? ''}>`;
    });
  // What the drawings leave behind: empty boxes, and the boxes that held only those.
  for (let before = ''; before !== plain; ) {
    before = plain;
    plain = plain.replace(/<(span|div|i)><\/\1>/g, '');
  }
  return plain;
}
