import type { PDFDocumentProxy } from 'unpdf/pdfjs';
import { hasPhone } from '@/lib/ats-contact.ts';
import { type PdfPiece, pageLayout, pageText } from '@/lib/pdf-reading.ts';

/**
 * #561: reads a résumé file in the browser for the ATS checker: PDF or Word (DOCX), with the
 * libraries and limits the worker uses (apps/worker/src/extract.ts). Nothing is uploaded or
 * stored; the libraries load only when a file is chosen.
 */
export const ATS_FILE_MAX_BYTES = 5 * 1024 * 1024;
const MAX_PAGES = 20;
const MAX_UNZIPPED = 50 * 1024 * 1024;

/** `scanned`: a PDF with pages but no text (a scan or a picture). */
export type AtsFileProblem = 'type' | 'size' | 'empty' | 'scanned' | 'unreadable';
/** Layouts many ATS readers get wrong (Jobscan's "parsing" warnings), found in the file itself. */
export type LayoutIssue = 'tables' | 'textBoxes' | 'images' | 'headerContact' | 'columns';

export interface ReadResume {
  text: string;
  layout: LayoutIssue[];
  /**
   * #1290: the text as a person reads it, for the checks on the writing and the dates: a PDF's
   * lines in order (a browser's PDF stores its bullets last), a Word file's bullets marked.
   */
  inOrder?: string;
}

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04]; // PK: a DOCX
const startsWith = (bytes: Uint8Array, magic: number[]) => magic.every((b, i) => bytes[i] === b);

/** A DOCX's layout, from its XML parts (bounded: a ZIP bomb is refused). */
export async function docxLayout(bytes: Uint8Array): Promise<LayoutIssue[]> {
  const { unzipSync, strFromU8 } = await import('fflate');
  let total = 0;
  const parts = unzipSync(bytes, {
    filter: (f) => {
      total += f.originalSize;
      return total <= MAX_UNZIPPED && /^word\/(document|header\d*|footer\d*)\.xml$/.test(f.name);
    },
  });
  const xml = (name: string) => (parts[name] ? strFromU8(parts[name]) : '');
  const body = xml('word/document.xml');
  const edges = Object.keys(parts)
    .filter((n) => /header|footer/.test(n))
    .map(xml)
    .join(' ');
  const issues: LayoutIssue[] = [];
  if (body.includes('<w:tbl>') || body.includes('<w:tbl ')) issues.push('tables');
  if (body.includes('<w:txbxContent')) issues.push('textBoxes');
  if (body.includes('<w:drawing') || body.includes('<w:pict')) issues.push('images');
  if (/<w:cols [^>]*w:num="[2-9]"/.test(body)) issues.push('columns');
  const edgeText = edges.replace(/<[^>]+>/g, ' ');
  if (edgeText.includes('@') || hasPhone(edgeText)) issues.push('headerContact');
  return issues;
}

/**
 * #912: a DOCX with two things written out that raw text loses: a bullet mark on each list item,
 * and a line break within a paragraph (an email and a phone number would run together). Only its
 * XML parts are kept, bounded like `docxLayout`.
 */
export async function docxWithMarks(bytes: Uint8Array): Promise<Uint8Array> {
  const { unzipSync, strFromU8, strToU8, zipSync } = await import('fflate');
  let total = 0;
  const parts = unzipSync(bytes, {
    filter: (f) => {
      if (!/\.(xml|rels)$/.test(f.name)) return false;
      total += f.originalSize;
      return total <= MAX_UNZIPPED;
    },
  });
  const body = parts['word/document.xml'];
  if (!body) return bytes;
  const marked = strFromU8(body)
    // A paragraph's own settings: a list item, unless its numbering is off (0) or it is a heading.
    .replace(/<w:pPr>(?:(?!<\/w:pPr>).)*<\/w:pPr>/gs, (settings) => {
      const style = /<w:pStyle w:val="([^"]*)"/.exec(settings)?.[1] ?? '';
      const list = /<w:numId w:val="[1-9]/.test(settings) || /^List(Bullet|Number)/.test(style);
      const item = list && !/^(Heading|Title)/i.test(style);
      return item ? `${settings}<w:r><w:t xml:space="preserve">• </w:t></w:r>` : settings;
    })
    .replace(/<w:br(?: [^>]*)?\/>/g, '<w:t xml:space="preserve">\n</w:t>');
  return zipSync({ ...parts, 'word/document.xml': strToU8(marked) });
}

/** A page's text, piece by piece, each with where it sits. */
async function piecesOf(pdf: PDFDocumentProxy, n: number): Promise<PdfPiece[]> {
  const { items } = await (await pdf.getPage(n)).getTextContent();
  return items.flatMap((item) =>
    'str' in item
      ? [
          {
            str: item.str,
            hasEOL: item.hasEOL,
            x: item.transform[4],
            y: item.transform[5],
            width: item.width,
            height: item.height,
          },
        ]
      : [],
  );
}

/** #912: a PDF's text, each page's lines in the order a person reads them. */
async function textInReadingOrder(pdf: PDFDocumentProxy): Promise<string> {
  const pages: string[] = [];
  for (let n = 1; n <= pdf.numPages; n++) pages.push(pageText(await piecesOf(pdf, n)));
  return pages.join('\n');
}

/** #1290: a PDF's columns, tables and pictures, page by page. */
async function pdfLayout(pdf: PDFDocumentProxy): Promise<LayoutIssue[]> {
  const { OPS } = await import('unpdf/pdfjs');
  const found = new Set<LayoutIssue>();
  for (let n = 1; n <= pdf.numPages; n++) {
    for (const issue of pageLayout(await piecesOf(pdf, n))) found.add(issue);
    const { fnArray } = await (await pdf.getPage(n)).getOperatorList();
    if (fnArray.some((op) => op === OPS.paintImageXObject || op === OPS.paintInlineImageXObject))
      found.add('images');
  }
  return [...found];
}

/** The file's text and layout, or why it can't be read. The real type comes from its bytes. */
export async function readResumeFile(
  file: File,
  /**
   * #912: read it as a person does, for the templates: a PDF's lines in the order they sit on the
   * page, a Word file's bullets and line breaks kept. The checker reads as an ATS would.
   */
  { readingOrder = false }: { readingOrder?: boolean } = {},
): Promise<ReadResume | AtsFileProblem> {
  if (file.size > ATS_FILE_MAX_BYTES) return 'size';
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    let text: string;
    let layout: LayoutIssue[] = [];
    let isPdf = false;
    let inOrder: string | undefined;
    if (startsWith(bytes, PDF_MAGIC)) {
      const { extractText, getDocumentProxy } = await import('unpdf');
      const pdf = await getDocumentProxy(bytes.slice());
      if (pdf.numPages > MAX_PAGES) return 'size';
      text = readingOrder
        ? await textInReadingOrder(pdf)
        : (await extractText(pdf, { mergePages: true })).text;
      isPdf = true;
      if (!readingOrder) {
        layout = await pdfLayout(pdf);
        inOrder = await textInReadingOrder(pdf);
      }
    } else if (startsWith(bytes, ZIP_MAGIC)) {
      layout = await docxLayout(bytes);
      const mammoth = (await import('mammoth')).default;
      const marked = await docxWithMarks(bytes);
      const rawText = async (docx: Uint8Array) =>
        (await mammoth.extractRawText({ arrayBuffer: docx.slice().buffer as ArrayBuffer })).value;
      // Raw text only: never mammoth's HTML, so nothing from the file is rendered as markup.
      text = await rawText(readingOrder ? marked : bytes);
      if (!readingOrder) inOrder = await rawText(marked);
    } else {
      return 'type';
    }
    if (!text.trim()) return isPdf ? 'scanned' : 'empty';
    return { text, layout, ...(inOrder ? { inOrder } : {}) };
  } catch {
    return 'unreadable';
  }
}

/**
 * Draws a PDF's first page into `canvas`, `width` px wide, for the checker's preview. In the
 * browser only; false if it can't (the preview is then left out).
 */
export async function drawFirstPage(
  bytes: Uint8Array,
  canvas: HTMLCanvasElement,
  width: number,
): Promise<boolean> {
  try {
    const { getDocumentProxy } = await import('unpdf');
    const pdf = await getDocumentProxy(bytes.slice());
    const page = await pdf.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: width / base.width });
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const context = canvas.getContext('2d');
    if (!context) return false;
    await page.render({ canvasContext: context, viewport, canvas }).promise;
    return true;
  } catch {
    return false;
  }
}
