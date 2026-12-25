import { describe, expect, test, vi } from 'vitest';
import { checkFontsThenWrite, type DrawnSheet, fontProblem } from '../scripts/template-fonts.ts';

const sheet = (design: string, font: string, drawn: Record<string, number>): DrawnSheet => ({
  design,
  font,
  drawn: Object.entries(drawn).map(([family, glyphs]) => ({ family, glyphs })),
});
const good = sheet('Edge', 'Arial', { Arial: 1000 });
const fallback = sheet('Fresh', 'Calibri', { Carlito: 1000 });

describe('the templates script’s font check (#1111)', () => {
  test('every design drawn in the font it names passes', () => {
    expect(fontProblem([good, sheet('Proven', 'Georgia', { Georgia: 900 })])).toBeNull();
  });

  test('a design drawn in another font is named, with both fonts and what to do', () => {
    expect(fontProblem([good, fallback])).toBe(
      'Fresh names Calibri, but this machine drew it in Carlito.\n' +
        'Install Calibri, then run pnpm --filter @jobdeputy/web templates again. No file was written.',
    );
  });

  test('every design at fault is listed once, though its résumé and letter both are', () => {
    const problem = fontProblem([
      fallback,
      fallback,
      good,
      sheet('Executive', 'Cambria', { Georgia: 1000 }),
      sheet('Banner', 'Calibri', { Carlito: 1000 }),
    ]);
    expect(problem?.split('\n')).toEqual([
      'Fresh names Calibri, but this machine drew it in Carlito.',
      'Executive names Cambria, but this machine drew it in Georgia.',
      'Banner names Calibri, but this machine drew it in Carlito.',
      expect.stringMatching(/^Install Calibri and Cambria, then run /),
    ]);
  });

  test('a name in another case is the same font; a longer name is not', () => {
    expect(fontProblem([sheet('Edge', 'Arial', { ARIAL: 1000 })])).toBeNull();
    expect(fontProblem([sheet('Edge', 'Arial', { 'Arial Unicode MS': 1000 })])).toContain(
      'drew it in Arial Unicode MS.',
    );
  });

  test('a few signs from another font pass; more than one glyph in twenty does not', () => {
    expect(fontProblem([sheet('Edge', 'Arial', { 'Zapf Dingbats': 50, Arial: 950 })])).toBeNull();
    expect(
      fontProblem([sheet('Edge', 'Arial', { 'Zapf Dingbats': 1, Helvetica: 50, Arial: 949 })]),
    ).toContain('Edge names Arial, but this machine drew part of it in Helvetica.');
  });

  test('no font reported is a fault, not a pass', () => {
    expect(fontProblem([sheet('Edge', 'Arial', {})])).toContain(
      'Edge names Arial, but the browser did not say which font it used.',
    );
  });

  test('with a font missing nothing is written, and the message is given back', async () => {
    const write = vi.fn(async () => {});
    const problem = await checkFontsThenWrite(async () => [good, fallback], write);
    expect(problem).toContain('Fresh names Calibri');
    expect(write).not.toHaveBeenCalled();
  });

  test('with every font there, the files are written once, after the check', async () => {
    const order: string[] = [];
    const problem = await checkFontsThenWrite(
      async () => {
        order.push('check');
        return [good];
      },
      async () => order.push('write'),
    );
    expect(problem).toBeNull();
    expect(order).toEqual(['check', 'write']);
  });
});
