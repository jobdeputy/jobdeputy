/**
 * #773, #602: makes every template's stored sample files, from the same definitions the pages
 * use, so a download and the page's preview never differ:
 *
 * - `src/styles/document-designs.css`: the part between the markers (each template's values);
 * - `public/templates/<resume|letter>-<id>.docx` and `.pdf`: the made-up sample person in each
 *   template (synthetic data only), served with the site's files from its S3 bucket behind
 *   CloudFront: billed per download, nothing while idle (decision 0005);
 * - `public/templates/manifest.json`: a hash of everything the files are made from. A test
 *   (test/templates.test.ts) fails when the definitions, the sample or the renderers change and
 *   the files were not made again.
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
import type { ResumeBlock } from '@jobdeputy/shared/resume';
import { chromium } from '@playwright/test';
import { Packer } from 'docx';
import { copy } from '../src/copy/index.ts';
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

// 2. The samples.
const sampleResume = templateBlocks(copy.resumeTemplatesPage.sample.join('\n'));
const s = copy.coverLetterPage.sampleLetter;
const sampleLetter = {
  contact: { name: s.name, email: s.email, phone: s.phone, links: [s.link] },
  company: s.company,
  jobTitle: s.role,
  paragraphs: [...s.paragraphs],
} as CoverLetter;
const resumeFor = (id: DesignId) => orderSections(sampleResume, designFor(id).sections);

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
    await Packer.toBuffer(letterDocx(letterBlocks(sampleLetter), id)),
  );
  files.push(`resume-${id}.docx`, `letter-${id}.docx`);
}

// 4. The PDFs: the page's own sheet and stylesheets, printed by Chromium as the browser would.
const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const sheetCss = ['document-designs.css', 'cover-letter.css', 'resume-template.css']
  .map((f) => readFileSync(join(styles, f), 'utf8'))
  .join('\n');
const page = (design: DesignId, sheet: string, body: string) => `<!doctype html>
<html><head><meta charset="utf-8"><style>
@page { size: letter; margin: 0 }
html, body { margin: 0 }
p, h3 { margin: 0 }
.font-bold { font-weight: 700 }
${sheetCss}
.${sheet} { width: 8.5in; box-sizing: border-box; print-color-adjust: exact }
</style></head><body><article class="${sheet}" data-design="${design}">${body}</article></body></html>`;
const resumeHtml = (blocks: readonly ResumeBlock[]) =>
  blocks
    .map((b) => {
      if (b.kind === 'skills')
        return `<p class="resume-para"><span class="font-bold">${esc(b.group)}:</span> ${esc(b.items)}</p>`;
      const tag = b.kind === 'heading' ? 'h3' : 'p';
      const bold = ['name', 'heading', 'entry'].includes(b.kind) ? ' font-bold' : '';
      const cls = {
        name: 'resume-name',
        line: 'resume-line',
        heading: 'resume-heading',
        entry: 'resume-entry',
        meta: 'resume-meta',
        bullet: 'resume-bullet',
        paragraph: 'resume-para',
      }[b.kind];
      return `<${tag} class="${cls}${bold}">${esc(b.text)}</${tag}>`;
    })
    .join('');
const letterHtml = () =>
  letterBlocks(sampleLetter)
    .map((b) => {
      const cls = {
        name: 'letter-name font-bold',
        line: 'letter-contact',
        greeting: 'letter-para',
        paragraph: 'letter-para',
        signoff: 'letter-signoff',
        signature: 'font-bold',
      }[b.kind];
      return `<p class="${cls}">${esc(b.text)}</p>`;
    })
    .join('');

const browser = await chromium.launch();
const tab = await browser.newPage();
for (const id of DESIGN_IDS) {
  await tab.setContent(page(id, 'resume-sheet', resumeHtml(resumeFor(id))));
  writeFileSync(
    join(out, `resume-${id}.pdf`),
    await tab.pdf({ format: 'Letter', printBackground: true }),
  );
  await tab.setContent(page(id, 'cover-letter-sheet', letterHtml()));
  writeFileSync(
    join(out, `letter-${id}.pdf`),
    await tab.pdf({ format: 'Letter', printBackground: true }),
  );
  files.push(`resume-${id}.pdf`, `letter-${id}.pdf`);
}
await browser.close();

// 5. What the files were made from.
writeFileSync(
  join(out, 'manifest.json'),
  `${JSON.stringify({ hash: templatesHash(root, [copy.resumeTemplatesPage.sample, copy.coverLetterPage.sampleLetter]), files: files.sort() }, null, 2)}\n`,
);
console.log(`Made ${files.length} template files in public/templates.`);
