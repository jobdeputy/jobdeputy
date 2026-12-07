/**
 * #304: the public pages, open to anyone, signed in or not: the privacy policy, the terms (#408) and help (the
 * store listings link to both). The site serves the app at any path (infra/lib/web-stack.ts).
 */
export const PRIVACY_PATH = '/privacy';
/** #408: the terms of service. */
export const TERMS_PATH = '/terms';
export const HELP_PATH = '/help';

/** Whether `path` is a public page (a trailing slash too: a pasted link may carry one). */
export function isPublicPage(path: string): boolean {
  const bare = path.length > 1 ? path.replace(/\/+$/, '') : path;
  return bare === PRIVACY_PATH || bare === TERMS_PATH || bare === HELP_PATH;
}

/** The public page at `path` (see isPublicPage). */
export function publicPageAt(
  path: string,
): typeof PRIVACY_PATH | typeof TERMS_PATH | typeof HELP_PATH {
  const bare = path.replace(/\/+$/, '');
  return bare === PRIVACY_PATH ? PRIVACY_PATH : bare === TERMS_PATH ? TERMS_PATH : HELP_PATH;
}
