/**
 * #561: reads a résumé file in the browser for the ATS checker: PDF or Word (DOCX), with the
 * libraries and limits the worker uses (apps/worker/src/extract.ts). Nothing is uploaded or
 * stored; the libraries load only when a file is chosen.
 */
export const ATS_FILE_MAX_BYTES = 5 * 1024 * 1024;
const MAX_PAGES = 20;
const MAX_UNZIPPED = 50 * 1024 * 1024;

export type AtsFileProblem = 'type' | 'size' | 'empty' | 'unreadable';
/** Layouts many ATS readers get wrong (Jobscan's "parsing" warnings), found in the file itself. */
export type LayoutIssue = 'tables' | 'textBoxes' | 'images' | 'headerContact' | 'columns';

export interface ReadResume {
  text: string;
  layout: LayoutIssue[];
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
  if (/@|\+?\d[\d\s().-]{7,}\d/.test(edges.replace(/<[^>]+>/g, ' '))) issues.push('headerContact');
  return issues;
}

/** The file's text and layout, or why it can't be read. The real type comes from its bytes. */
export async function readResumeFile(file: File): Promise<ReadResume | AtsFileProblem> {
  if (file.size > ATS_FILE_MAX_BYTES) return 'size';
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    let text: string;
    let layout: LayoutIssue[] = [];
    if (startsWith(bytes, PDF_MAGIC)) {
      const { extractText, getDocumentProxy } = await import('unpdf');
      const pdf = await getDocumentProxy(bytes.slice());
      if (pdf.numPages > MAX_PAGES) return 'size';
      text = (await extractText(pdf, { mergePages: true })).text;
    } else if (startsWith(bytes, ZIP_MAGIC)) {
      layout = await docxLayout(bytes);
      const mammoth = (await import('mammoth')).default;
      // Raw text only: never mammoth's HTML, so nothing from the file is rendered as markup.
      text = (await mammoth.extractRawText({ arrayBuffer: bytes.slice().buffer })).value;
    } else {
      return 'type';
    }
    return text.trim() ? { text, layout } : 'empty';
  } catch {
    return 'unreadable';
  }
}
