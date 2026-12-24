import { DESIGN_IDS } from '@jobdeputy/shared/document-designs';
import { describe, expect, test } from 'vitest';
import { COVER_LETTER_FAQ, coverLetterCopy } from '@/components/public/cover-letter-text.ts';
import { pageHead } from '@/components/public/page-head.ts';
import { copy } from '@/copy/index.ts';
import { withTemplates } from '@/lib/template-words.ts';

const strings = (node: unknown): string[] =>
  typeof node === 'string'
    ? [node]
    : node && typeof node === 'object'
      ? Object.values(node).flatMap(strings)
      : [];

const NUMBERS = 'one two three four five six seven eight nine ten eleven twelve'.split(' ');
const COUNT = new RegExp(
  `\\b(\\d+|${NUMBERS.join('|')})(?= (?:\\S+ )?(?:designs|templates|layouts)\\b| below\\b|, and your résumé)`,
  'gi',
);
/** The numbers of templates a text says there are. */
const countsIn = (text: string) =>
  (text.match(COUNT) ?? []).map((n) => Number(n) || NUMBERS.indexOf(n.toLowerCase()) + 1);

// The samples are people's own words (six years, five launches), never about the templates.
const { roleSamples: _people, ...templates } = copy.resumeTemplatesPage;
const { sampleLetters: _letters, ...letter } = copy.coverLetterPage;
const raw = { templates, letter, links: copy.toolLinks };

describe('what the pages say of the templates is what there is (#943)', () => {
  test('every count said is the number of templates', () => {
    const said = strings(withTemplates(raw)).flatMap(countsIn);
    // The two steps, the two links, the chip, the description, the letter's line, the tools' line.
    expect(said.length).toBeGreaterThanOrEqual(8);
    expect(new Set(said)).toEqual(new Set([DESIGN_IDS.length]));
    expect(countsIn(pageHead('/resume-templates').description)).toEqual([DESIGN_IDS.length]);
  });

  test('no count is typed in the words: each comes from the templates', () => {
    expect(strings(raw).filter((words) => countsIn(words).length > 0)).toEqual([]);
    // The words that went stale: this check sees them.
    expect(countsIn('3 designs')).toEqual([3]);
    expect(countsIn('one of six ATS-safe designs')).toEqual([6]);
  });

  test('the names said are the templates’ own, all of them, and none that is gone', () => {
    const page = withTemplates(copy.resumeTemplatesPage);
    const which = page.faq.find(([question]) => question === 'Which design should I pick?')?.[1];
    for (const id of DESIGN_IDS) {
      const { name } = copy.resumeTemplatesPage.designs[id];
      expect(page.how3[1]?.line).toContain(name);
      expect(which).toContain(name);
    }
    expect(strings(withTemplates(raw)).join('\n')).not.toMatch(/\bModern\b|\bCompact\b|Classic,/);
  });

  test('leaves no slot of its own open, and other slots alone', () => {
    const own = new RegExp(`\\{(templates|templateNames|${DESIGN_IDS.join('|')})\\}`);
    expect(strings(withTemplates(raw)).filter((words) => own.test(words))).toEqual([]);
    expect(coverLetterCopy.templateNow).toContain('{design}');
    expect(COVER_LETTER_FAQ.flat().join(' ')).not.toMatch(/\{\w+\}/);
  });
});
