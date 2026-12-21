import {
  CLAUDE_CLIENT_DOCUMENT,
  CLAUDE_CODE_CLIENT_DOCUMENT,
  PROD_MCP_URL,
} from '@jobdeputy/shared/mcp';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { Landing, PublicPage } from './App.tsx';
import { atsFaqData, type PageHead, pageHead } from './components/public/page-head.ts';
import { ATS_PATH, PUBLIC_PATHS } from './components/public/public-paths.ts';
import { copy } from './copy/index.ts';
import type { McpConnect } from './lib/config.ts';

/**
 * Prod's connection values, which the Help page otherwise reads from the site's config once it is
 * open: the address, as Claude and Claude Code take it alone (#582).
 */
const CONNECT: McpConnect = {
  url: PROD_MCP_URL,
  clientId: '',
  clientDocuments: [CLAUDE_CLIENT_DOCUMENT, CLAUDE_CODE_CLIENT_DOCUMENT],
};

function render(page: ReactNode): string {
  const queries = new QueryClient();
  queries.setQueryData(['mcp-connect'], CONNECT);
  return plainMarkup(
    renderToString(<QueryClientProvider client={queries}>{page}</QueryClientProvider>),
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
    ...(path === ATS_PATH ? { jsonLd: atsFaqData() } : {}),
  }));
}

/**
 * React's markup with its drawings, images and comments left out, and of its attributes only a
 * link's address: the CSP refuses inline styles, and no image is fetched for text nobody sees.
 * Without the classes, what stood on lines of its own would run together, so a space goes before
 * each such element and between two side by side (but not inside the name, JobDeputy).
 * React escapes `<` and `>` in text and attributes, so each one here is a tag's own.
 */
export function plainMarkup(html: string): string {
  const [job, deputy] = copy.shell.wordmark;
  let plain = html
    .replace(/<!--.*?-->/gs, '')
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
