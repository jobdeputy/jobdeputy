/**
 * #1111: whether each template's samples were drawn in the font its design names. A machine without
 * the font draws them in another one without a word, and the stored files would look different.
 * No browser and no files here: `make-templates.ts` gives both, a test gives fakes.
 */

/** A font the browser drew text with, and how many glyphs (letters, spaces and signs) it drew. */
export interface DrawnFont {
  family: string;
  glyphs: number;
}

/** One sheet (a design's résumé or letter): the font its design names, and what drew it. */
export interface DrawnSheet {
  /** The design's name, as the pages show it. */
  design: string;
  font: string;
  drawn: readonly DrawnFont[];
}

/**
 * The share of a sheet's glyphs its named font must draw. Not all of them: a font may lack a sign
 * (an arrow, a tick), which the browser takes from another font even where the named one is
 * installed. A missing font draws none, so the line is far from both cases.
 */
export const NAMED_FONT_SHARE = 0.95;

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const list = new Intl.ListFormat('en', { type: 'conjunction' });

/** What to tell the person when a design was drawn in another font, or null when none was. */
export function fontProblem(sheets: readonly DrawnSheet[]): string | null {
  const lines = new Set<string>();
  const missing = new Set<string>();
  for (const { design, font, drawn } of sheets) {
    const total = drawn.reduce((sum, f) => sum + f.glyphs, 0);
    const named = drawn.filter((f) => same(f.family, font)).reduce((sum, f) => sum + f.glyphs, 0);
    // No glyphs at all is a fault too: nothing shows the font was used.
    if (total > 0 && named / total >= NAMED_FONT_SHARE) continue;
    const [other] = drawn.filter((f) => !same(f.family, font)).sort((a, b) => b.glyphs - a.glyphs);
    lines.add(
      other
        ? `${design} names ${font}, but this machine drew ${named > 0 ? 'part of it' : 'it'} in ${other.family}.`
        : `${design} names ${font}, but the browser did not say which font it used.`,
    );
    missing.add(font);
  }
  if (lines.size === 0) return null;
  return [
    ...lines,
    `Install ${list.format(missing)}, then run pnpm --filter @jobdeputy/web templates again. No file was written.`,
  ].join('\n');
}

/** Checks the fonts, then writes the files; with a font missing, writes nothing and says why. */
export async function checkFontsThenWrite(
  readSheets: () => Promise<readonly DrawnSheet[]>,
  write: () => Promise<unknown>,
): Promise<string | null> {
  const problem = fontProblem(await readSheets());
  if (problem === null) await write();
  return problem;
}
