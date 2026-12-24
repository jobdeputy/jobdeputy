/** What a spreadsheet reads as the start of a formula, in its full-width forms too. */
const FORMULA = '[=+\\-@＝＋－＠]';
const STARTS_FORMULA = new RegExp(`^(?:[\\t\\r\\n]|\\s*${FORMULA})`);
const FORMULA_AFTER_BREAK = new RegExp(`([;\\t\\r\\n]\\s*)(?=${FORMULA})`, 'g');

/**
 * #1038: a cell's text, never run as a formula by a spreadsheet: a single quote goes before what
 * would start one. After a semicolon, tab or line break too: where a spreadsheet splits cells
 * there (Excel does at semicolons in much of Europe), the rest would be a cell of its own.
 */
function plain(text: string): string {
  const inside = text.replace(FORMULA_AFTER_BREAK, "$1'");
  return STARTS_FORMULA.test(inside) ? `'${inside}` : inside;
}

/** RFC 4180: quoted when it holds a comma, a quote or a line break (also `;` and tab, as above). */
function cell(text: string): string {
  const safe = plain(text);
  return /[",;\t\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** #1038: rows as a CSV file's text, starting with a BOM so Excel reads it as UTF-8. */
export function toCsv(rows: readonly (readonly string[])[]): string {
  return `\uFEFF${rows.map((row) => `${row.map(cell).join(',')}\r\n`).join('')}`;
}
