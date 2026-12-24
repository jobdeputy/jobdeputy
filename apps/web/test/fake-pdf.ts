/**
 * #912: a small, real PDF of a made-up résumé (never a real one), so a test reads it with the
 * page's own reader. Each piece of text is placed on the page, and written in the order given:
 * that order, not where it sits, is the order a PDF reader gives the text back in.
 */
export interface Placed {
  text: string;
  x: number;
  /** From the top of the page, in points. */
  y: number;
  size?: number;
}

/** What Windows' text encoding has where Latin-1 has nothing. */
const WINDOWS: Record<string, number> = { '’': 0x92, '•': 0x95, '–': 0x96, '—': 0x97 };

const literal = (text: string) =>
  [...text]
    .map((c) => {
      if (/[()\\]/.test(c)) return `\\${c}`;
      const code = WINDOWS[c] ?? c.charCodeAt(0);
      return code < 128 ? c : `\\${code.toString(8)}`;
    })
    .join('');

export function fakePdf(pieces: readonly Placed[]): Uint8Array<ArrayBuffer> {
  const drawn = pieces
    .map(
      ({ text, x, y, size = 10 }) =>
        `BT /F1 ${size} Tf 1 0 0 1 ${x} ${792 - y} Tm (${literal(text)}) Tj ET`,
    )
    .join('\n');
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>',
    `<</Length ${drawn.length}>>\nstream\n${drawn}\nendstream`,
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>',
  ];
  let file = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const at = file.length;
    file += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return String(at).padStart(10, '0');
  });
  const table = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  file += offsets.map((at) => `${at} 00000 n \n`).join('');
  file += `trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${table}\n%%EOF`;
  return new TextEncoder().encode(file);
}

/** Lines down one column, 14 points apart, from `y`. */
export const column = (x: number, y: number, lines: readonly string[]): Placed[] =>
  lines.map((text, i) => ({ text, x, y: y + i * 14 }));
