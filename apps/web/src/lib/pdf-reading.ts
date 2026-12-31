import { bareHeading, isKnownHeading } from '@/lib/resume-headings.ts';

/**
 * #912: a PDF page's text in the order a person reads it. A PDF keeps its text in the order it was
 * drawn, which is mostly the reading order, but not always: a browser's "Save as PDF" draws every
 * list after the rest of the page, and some files draw two columns row by row. Where the order is
 * wrong, the text is put in order by where it sits. Fixed rules, on the device.
 */
export interface PdfPiece {
  str: string;
  hasEOL?: boolean;
  x: number;
  /** From the foot of the page, as PDFs measure. */
  y: number;
  width: number;
  height: number;
}

/** The pieces as rows down the page, each row's pieces from left to right. */
function rowsOf(pieces: readonly PdfPiece[]): PdfPiece[][] {
  const rows: PdfPiece[][] = [];
  for (const piece of [...pieces].sort((a, b) => b.y - a.y)) {
    const row = rows.at(-1);
    const top = row?.[0];
    if (row && top && top.y - piece.y < Math.max(top.height, piece.height) * 0.4) row.push(piece);
    else rows.push([piece]);
  }
  return rows.map((row) => row.sort((a, b) => a.x - b.x));
}

/** A row as text: a space where the pieces leave one, a tab where they are set well apart. */
function rowText(row: readonly PdfPiece[]): string {
  let text = '';
  let end = 0;
  for (const piece of row) {
    const gap = (piece.x - end) / (piece.height || 10);
    if (text) text += gap > 1.5 && !/^[•●▪◦]$/.test(text) ? '\t' : gap > 0.15 ? ' ' : '';
    text += piece.str;
    end = piece.x + piece.width;
  }
  return text;
}

const hasHeading = (rows: PdfPiece[][]) =>
  rows.some((row) => isKnownHeading(bareHeading(rowText(row).trim())));

/**
 * Where two columns part: a gap from top to bottom, below a header that may cross it, with a
 * section's heading on each side (dates set to the right of their roles have none). Null: one column.
 */
function gutterOf(pieces: readonly PdfPiece[]): { x: number; below: number } | null {
  const starts = [...new Set(pieces.map((p) => Math.round(p.x)))].sort((a, b) => a - b);
  for (const start of starts.slice(1)) {
    const x = start - 1;
    const crossing = pieces.filter((p) => p.x < x && p.x + p.width > x);
    // Only a header, at the top, may cross.
    const below = Math.min(Number.POSITIVE_INFINITY, ...crossing.map((p) => p.y));
    const under = pieces.filter((p) => p.y < below);
    if (under.length < pieces.length * 0.6) continue;
    const left = rowsOf(under.filter((p) => p.x < x));
    const right = rowsOf(under.filter((p) => p.x >= x));
    if (left.length >= 4 && right.length >= 4 && hasHeading(left) && hasHeading(right))
      return { x, below };
  }
  return null;
}

const DATE_CELL = /\b(19|20)\d{2}\b|\bpresent\b/i;
/**
 * #1290: what an ATS may read wrong on a PDF's page, from where its text sits. `columns`: two
 * columns, each with a section's heading. `tables`: four rows or more, one after another, whose
 * cells start at the same places (a role with its dates on the right is not one).
 */
export function pageLayout(all: readonly PdfPiece[]): ('columns' | 'tables')[] {
  const pieces = all.filter((p) => p.str.trim());
  if (gutterOf(pieces)) return ['columns'];
  let run = 0;
  let last = '';
  for (const row of rowsOf(pieces)) {
    const cells: { x: number; text: string }[] = [];
    let end = Number.NEGATIVE_INFINITY;
    for (const piece of row) {
      const cell = cells.at(-1);
      if (cell && piece.x - end < (piece.height || 10) * 1.5) cell.text += piece.str;
      else cells.push({ x: Math.round(piece.x / 4), text: piece.str });
      end = piece.x + piece.width;
    }
    const isBullet = /^[•●▪◦*–-]$/.test(cells[0]?.text.trim() ?? '');
    const cellsApart = cells.length >= 2 && !isBullet && !cells.some((c) => DATE_CELL.test(c.text));
    const at = cellsApart ? cells.map((c) => c.x).join() : '';
    run = at && at === last ? run + 1 : at ? 1 : 0;
    last = at;
    if (run >= 4) return ['tables'];
  }
  return [];
}

/** The page's text, one line per row. */
export function pageText(all: readonly PdfPiece[]): string {
  const pieces = all.filter((p) => p.str.trim());
  const text = (some: PdfPiece[]) => rowsOf(some).map(rowText).join('\n');
  const gutter = gutterOf(pieces);
  if (gutter) {
    const { x, below } = gutter;
    const under = pieces.filter((p) => p.y < below);
    return [
      text(pieces.filter((p) => p.y >= below)),
      text(under.filter((p) => p.x < x)),
      text(under.filter((p) => p.x >= x)),
    ].join('\n');
  }
  const goesBackUp = pieces.some((p, i) => i > 0 && p.y - (pieces[i - 1]?.y ?? p.y) > p.height * 2);
  if (goesBackUp) return text(pieces);
  return all.map((p) => p.str + (p.hasEOL ? '\n' : '')).join('');
}
