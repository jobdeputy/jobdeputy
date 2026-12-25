import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * #773, #602: a hash of everything the stored template files are made from: the definitions, the
 * samples' words (given), the Word renderer, the sheets' stylesheets and the script that writes
 * them (not its font check, #1111, which changes nothing in them). That script stores it in
 * public/templates/manifest.json, and a test compares, so files made from an older version fail
 * the build. Node only (the script and the tests), never in the page.
 */
export function templatesHash(webRoot: string, samples: unknown): string {
  const sources = [
    '../../packages/shared/src/document-designs.ts',
    'src/lib/document-docx.ts',
    'src/lib/resume-template.ts',
    'src/lib/resume-headings.ts',
    'src/components/public/document-sheets.tsx',
    'src/styles/cover-letter.css',
    'src/styles/resume-template.css',
    'scripts/write-templates.ts',
  ];
  const hash = createHash('sha256');
  // The samples' words only, not all the site's copy: other words change without touching them.
  hash.update(JSON.stringify(samples));
  for (const source of sources) {
    // Line endings as stored by git on any system.
    hash.update(readFileSync(join(webRoot, source), 'utf8').replace(/\r\n/g, '\n'));
  }
  return hash.digest('hex').slice(0, 16);
}
