import { config } from 'zod';

/**
 * Imported first by the web app (`apps/web/src/main.tsx`) and each part of the extension
 * (`apps/extension/entrypoints/`), for its effect. As a schema is made, Zod tries `Function('')`
 * to see whether it may write faster parsers. The site's CSP (`web-csp.ts`) and Chrome's for
 * extensions refuse it: Zod goes on without, but each page load logged a violation, which would
 * hide a real one. Told not to, it never tries. Before any module that makes a schema: the answer
 * is asked once.
 */
config({ jitless: true });
