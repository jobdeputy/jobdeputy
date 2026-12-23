/**
 * #773, #602: makes every template's stored sample files, from the same definitions the pages
 * use, so a download and the page's preview never differ:
 *
 * - `src/styles/document-designs.css`: the part between the markers (each template's values);
 * - `public/templates/<resume|letter>-<id>.docx` and `.pdf`: the made-up sample person in each
 *   template (synthetic data only), served with the site's files from its S3 bucket behind
 *   CloudFront: billed per download, nothing while idle (decision 0005);
 * - `public/templates/manifest.json`: a hash of everything the files are made from, and each
 *   résumé PDF's score when read back by the ATS checker's own reader (lib/ats-file.ts), the
 *   proof the gallery shows. A test (test/templates.test.ts) fails when the definitions, the
 *   samples or the renderers change and the files were not made again, or a score is below 100.
 *
 * Run: `pnpm --filter @jobdeputy/web templates` (needs Playwright's Chromium, as the browser
 * tests do, for the PDFs).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type CoverLetter, letterBlocks } from '@jobdeputy/shared/cover-letter';
import {
  DESIGN_IDS,
  type DesignId,
  designCss,
  designFor,
} from '@jobdeputy/shared/document-designs';
import { chromium } from '@playwright/test';
import { Packer } from 'docx';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LetterSheet, ResumeSheet } from '../src/components/public/document-sheets.tsx';
import { copy } from '../src/copy/index.ts';
import { formatChecks, healthScore } from '../src/lib/ats-check.ts';
import { readResumeFile } from '../src/lib/ats-file.ts';
import { sectionsOf } from '../src/lib/ats-view.ts';
import { letterDocx, resumeDocx } from '../src/lib/document-docx.ts';
import { orderSections, templateBlocks } from '../src/lib/resume-template.ts';
import { templatesHash } from '../src/lib/templates-hash.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'templates');
const styles = join(root, 'src', 'styles');

// 1. The templates' values, between the stylesheet's markers.
const cssFile = join(styles, 'document-designs.css');
const css = readFileSync(cssFile, 'utf8');
writeFileSync(
  cssFile,
  css.replace(
    /(\/\* generated:start \*\/\n)[\s\S]*?(\n\/\* generated:end \*\/)/,
    `$1${designCss()}$2`,
  ),
);

// 2. The samples: each template's own made-up person, in a different role, and their letter.
const resumeFor = (id: DesignId) =>
  orderSections(
    templateBlocks(copy.resumeTemplatesPage.roleSamples[id].join('\n')),
    designFor(id).sections,
  );
const letterFor = (id: DesignId) => {
  const s = copy.coverLetterPage.sampleLetters[id];
  return {
    contact: { name: s.name, email: s.email, phone: s.phone, links: [s.link] },
    company: s.company,
    jobTitle: s.role,
    paragraphs: [...s.paragraphs],
  } as CoverLetter;
};
/** A PDF's page count (each page object, not the page tree). */
const pages = (pdf: Uint8Array) => {
  const t = Buffer.from(pdf).toString('latin1');
  return (t.match(/\/Type\s*\/Page\b/g) ?? []).length;
};

// 3. The Word files.
mkdirSync(out, { recursive: true });
const files: string[] = [];
for (const id of DESIGN_IDS) {
  writeFileSync(
    join(out, `resume-${id}.docx`),
    await Packer.toBuffer(resumeDocx(resumeFor(id), id)),
  );
  writeFileSync(
    join(out, `letter-${id}.docx`),
    await Packer.toBuffer(
      letterDocx(letterBlocks(letterFor(id)), id, copy.coverLetterPage.sampleLetters[id].addressee),
    ),
  );
  files.push(`resume-${id}.docx`, `letter-${id}.docx`);
}

// 4. The PDFs: the page's own sheets (document-sheets.tsx) and stylesheets, printed by Chromium
// as the browser's Download PDF would.
const sheetCss = ['document-designs.css', 'cover-letter.css', 'resume-template.css']
  .map((f) => readFileSync(join(styles, f), 'utf8'))
  .join('\n');
const page = (sheet: string) => `<!doctype html>
<html><head><meta charset="utf-8"><style>
@page { size: letter; margin: 0 }
html, body { margin: 0 }
*, ::before, ::after { box-sizing: border-box }
.m-0 { margin: 0 } .font-bold { font-weight: 700 } .w-full { width: 100% }
${sheetCss}
.resume-sheet, .cover-letter-sheet { width: 8.5in; min-height: 11in; print-color-adjust: exact }
</style></head><body>${sheet}</body></html>`;

const browser = await chromium.launch();
const tab = await browser.newPage();
const scores: Record<string, number> = {};
const fills: Record<string, number> = {};
for (const id of DESIGN_IDS) {
  const label = copy.resumeTemplatesPage.designs[id].name;
  await tab.setContent(
    page(
      renderToStaticMarkup(
        createElement(ResumeSheet, { blocks: resumeFor(id), design: id, label }),
      ),
    ),
  );
  // How much of the page the sample fills: a real résumé fills its page, so 94–100%.
  const fill = await tab.evaluate(() => {
    const sheet = document.querySelector('.resume-sheet') as HTMLElement;
    const last = sheet.lastElementChild as HTMLElement;
    const pad = Number.parseFloat(getComputedStyle(sheet).paddingBottom);
    return (
      (last.getBoundingClientRect().bottom + pad - sheet.getBoundingClientRect().top) / (11 * 96)
    );
  });
  fills[id] = Math.round(fill * 100);
  const resumePdf = await tab.pdf({ format: 'Letter', printBackground: true });
  writeFileSync(join(out, `resume-${id}.pdf`), resumePdf);
  if (pages(resumePdf) !== 1)
    throw new Error(`resume-${id}.pdf is ${pages(resumePdf)} pages: keep each sample to one page`);
  await tab.setContent(
    page(
      renderToStaticMarkup(
        createElement(LetterSheet, {
          letter: letterFor(id),
          design: id,
          label,
          addressee: copy.coverLetterPage.sampleLetters[id].addressee,
        }),
      ),
    ),
  );
  writeFileSync(
    join(out, `letter-${id}.pdf`),
    await tab.pdf({ format: 'Letter', printBackground: true }),
  );
  files.push(`resume-${id}.pdf`, `letter-${id}.pdf`);

  // 5. The proof: the PDF read back as the ATS checker reads a person's file.
  const read = await readResumeFile(
    new File([new Uint8Array(resumePdf)], `resume-${id}.pdf`, { type: 'application/pdf' }),
  );
  if (typeof read === 'string')
    throw new Error(`The ATS checker could not read resume-${id}.pdf: ${read}`);
  const sections = sectionsOf(read.text);
  scores[id] = healthScore([
    ...formatChecks(read.text).map((c) => c.ok),
    read.layout.length === 0,
    sections.contact === 'found',
    sections.experience === 'found',
    sections.education === 'found',
    sections.skills === 'found',
  ]);
}
await browser.close();

// 6. What the files were made from, and their scores.
writeFileSync(
  join(out, 'manifest.json'),
  `${JSON.stringify(
    {
      hash: templatesHash(root, [
        copy.resumeTemplatesPage.samples,
        copy.resumeTemplatesPage.roleSamples,
        copy.coverLetterPage.sampleLetters,
      ]),
      scores,
      files: files.sort(),
    },
    null,
    2,
  )}\n`,
);
writeFileSync(
  join(root, 'src', 'lib', 'template-scores.ts'),
  `import type { DesignId } from '@jobdeputy/shared/document-designs';

/**
 * #602: each résumé template's score when its stored sample PDF is read back by the ATS checker's
 * own reader (lib/ats-file.ts). Written by scripts/make-templates.ts; do not edit by hand.
 */
export const TEMPLATE_SCORES: Record<DesignId, number> = ${JSON.stringify(scores, null, 2).replace(/"(\w+)":/g, '$1:')};
`,
);
console.log(
  `Made ${files.length} template files in public/templates. ATS scores:`,
  scores,
  'page filled %:',
  fills,
);
const thin = Object.entries(fills).filter(([, f]) => f < 94 || f > 100);
if (thin.length)
  throw new Error(`Each sample should fill 94–100% of its page: ${JSON.stringify(thin)}`);
