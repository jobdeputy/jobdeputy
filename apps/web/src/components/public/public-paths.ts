import { CRAWLER_PAGE_PATH, CRAWLER_PAGE_URL } from '@jobdeputy/shared/crawler';

/**
 * #304: the public pages, open to anyone, signed in or not: the privacy policy, the terms (#408) and help (the
 * store listings link to both), #384 the crawler's page (its user agent links to it), and #376 the
 * data credits, #561 the ATS checker, and #788 the guides. The site serves
 * each from the file the build renders for it (infra/lib/web-stack.ts).
 */
export const PRIVACY_PATH = '/privacy';
/** #408: the terms of service. */
export const TERMS_PATH = '/terms';
/**
 * #408: the terms' version, their effective date, saved with a person's agreement. Change it with
 * copy.termsPage.date when the terms change, so the next agreement is to the new ones.
 */
export const TERMS_VERSION = '2026-12-07';
export const HELP_PATH = '/help';
/** #384: what JobDeputyBot reads and how to ask it to stop (`/bot`). */
export const BOT_PATH = CRAWLER_PAGE_PATH;
/** #376: the credits the job-title lists and place names require, linked from the footer. */
export const CREDITS_PATH = '/credits';
/** #561: the free ATS checker. */
export const ATS_PATH = '/ats-checker';
/** #773: the free cover letter maker. */
export const COVER_LETTER_PATH = '/cover-letter';
/** #602: the free résumé templates. */
export const RESUME_TEMPLATES_PATH = '/resume-templates';
/** #788: the guide to using JobDeputy from Claude. */
export const GUIDE_CLAUDE_PATH = '/job-search-with-claude';
/** #788: the guide to using JobDeputy from Cursor, VS Code, Codex and other MCP apps. */
export const GUIDE_CODING_APPS_PATH = '/job-search-with-cursor-vscode-codex';
/** #788: the guide to tailoring a résumé with AI, and how JobDeputy keeps it true. */
export const GUIDE_TAILORING_PATH = '/tailor-resume-with-ai';
/** #788: every guide page, in the order the footer lists them. */
export const GUIDE_PATHS = [
  GUIDE_CLAUDE_PATH,
  GUIDE_CODING_APPS_PATH,
  GUIDE_TAILORING_PATH,
] as const;
export type GuidePath = (typeof GUIDE_PATHS)[number];

/** Prod's address, the only site search engines may list (an infra test ties it to prod's domain). */
export const SITE_ORIGIN = new URL(CRAWLER_PAGE_URL).origin;

/**
 * JobDeputy's pages on other sites, one address each. The footer links them, and the home page names
 * them to search engines as the same organisation (`sameAs`, page-head.ts). A new page goes here
 * and in every list docs/runbooks/search-engines.md names, so each page links the others.
 */
export const SOCIAL_PAGES = {
  linkedin: 'https://www.linkedin.com/company/jobdeputy',
  youtube: 'https://www.youtube.com/@jobdeputy',
  github: 'https://github.com/jobdeputy',
  instagram: 'https://www.instagram.com/jobdeputy',
} as const;

/** Every public page but the landing (`/`); the sitemap lists them too (#604, search-files.ts). */
export const PUBLIC_PATHS = [
  PRIVACY_PATH,
  TERMS_PATH,
  HELP_PATH,
  BOT_PATH,
  CREDITS_PATH,
  ATS_PATH,
  COVER_LETTER_PATH,
  RESUME_TEMPLATES_PATH,
  ...GUIDE_PATHS,
] as const;
export type PublicPath = (typeof PUBLIC_PATHS)[number];

/** Whether `path` is a public page (a trailing slash too: a pasted link may carry one). */
export function isPublicPage(path: string): boolean {
  const bare = path.length > 1 ? path.replace(/\/+$/, '') : path;
  return (PUBLIC_PATHS as readonly string[]).includes(bare);
}

/** The public page at `path` (see isPublicPage); help for any other. */
export function publicPageAt(path: string): PublicPath {
  const bare = path.replace(/\/+$/, '');
  return PUBLIC_PATHS.find((page) => page === bare) ?? HELP_PATH;
}
