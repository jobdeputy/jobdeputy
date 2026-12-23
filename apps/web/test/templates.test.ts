import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DESIGN_IDS, DESIGNS, designCss } from '@jobdeputy/shared/document-designs';
import { describe, expect, test } from 'vitest';
import { copy } from '@/copy/index.ts';
import { TEMPLATE_SCORES } from '@/lib/template-scores.ts';
import { templatesHash } from '@/lib/templates-hash.ts';

const root = join(import.meta.dirname, '..');
const remake = 'Run `pnpm --filter @jobdeputy/web templates` and commit what it makes.';

describe('the six templates (#773, #602)', () => {
  test('each has a name and a line on both pages', () => {
    expect(DESIGN_IDS).toHaveLength(6);
    for (const id of DESIGN_IDS) {
      expect(copy.resumeTemplatesPage.designs[id].name).toBeTruthy();
      expect(copy.coverLetterPage.designs[id]).toEqual(copy.resumeTemplatesPage.designs[id]);
      expect(DESIGNS[id].id).toBe(id);
    }
  });

  test('the page’s stylesheet holds the definitions’ values', () => {
    const css = readFileSync(join(root, 'src/styles/document-designs.css'), 'utf8').replace(
      /\r\n/g,
      '\n',
    );
    const generated = /\/\* generated:start \*\/\n([\s\S]*?)\n\/\* generated:end \*\//.exec(
      css,
    )?.[1];
    expect(generated, remake).toBe(designCss());
  });

  test('every template’s Word and PDF sample is stored, made from today’s definitions', () => {
    const manifest = JSON.parse(readFileSync(join(root, 'public/templates/manifest.json'), 'utf8'));
    const samples = [
      copy.resumeTemplatesPage.samples,
      copy.resumeTemplatesPage.roleSamples,
      copy.coverLetterPage.sampleLetters,
    ];
    expect(manifest.hash, remake).toBe(templatesHash(root, samples));
    for (const id of DESIGN_IDS) {
      for (const file of [
        `resume-${id}.docx`,
        `resume-${id}.pdf`,
        `letter-${id}.docx`,
        `letter-${id}.pdf`,
      ]) {
        expect(existsSync(join(root, 'public/templates', file)), file).toBe(true);
      }
    }
  });

  test('every résumé template scores 100 when the ATS checker reads its stored PDF', () => {
    const manifest = JSON.parse(readFileSync(join(root, 'public/templates/manifest.json'), 'utf8'));
    expect(manifest.scores, remake).toEqual(TEMPLATE_SCORES);
    for (const id of DESIGN_IDS) expect(TEMPLATE_SCORES[id], id).toBe(100);
  });
});
