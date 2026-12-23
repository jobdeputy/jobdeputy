import type { LetterBlock } from '@jobdeputy/shared/cover-letter';
import { type DesignId, designFor } from '@jobdeputy/shared/document-designs';
import type { ResumeBlock } from '@jobdeputy/shared/resume';
import {
  AlignmentType,
  BorderStyle,
  Document,
  LevelFormat,
  Paragraph,
  type ParagraphChild,
  TextRun,
} from 'docx';

/**
 * #773, #602: a résumé or a cover letter as a Word file, in one of the six templates
 * (packages/shared document-designs.ts). The same ATS-safe pattern as the worker's tailored files
 * (render-docx.ts, decision 0015): one column, real paragraphs, Word's own bullet list, a common
 * font, no tables, text boxes, headers or images. Made in the browser for "Make mine" (nothing
 * sent), and by `scripts/make-templates.ts` for each template's stored sample file. Loaded only
 * when a download is asked for, so the pages stay light.
 */

const BULLETS = 'resume-bullets';
/** Points to Word's half-points and twips. */
const half = (pt: number) => Math.round(pt * 2);
const twips = (pt: number) => Math.round(pt * 20);
const hex = (colour: string) => colour.replace('#', '').toUpperCase();

function page(design: DesignId) {
  const margin = twips(designFor(design).margin);
  return {
    page: {
      size: { width: 12_240, height: 15_840 },
      margin: { top: margin, bottom: margin, left: margin, right: margin },
    },
  };
}

function runs(design: DesignId) {
  const d = designFor(design);
  return (text: string, options: { bold?: boolean; size?: number; colour?: string } = {}) =>
    new TextRun({
      text,
      font: d.font,
      size: half(options.size ?? d.size.body),
      bold: options.bold ?? false,
      ...(options.colour ? { color: hex(options.colour) } : {}),
    });
}

const rule = (colour: string) => ({
  bottom: { style: BorderStyle.SINGLE, size: 6, color: hex(colour), space: 2 },
});

/** The name as the template sets it. */
function nameRun(design: DesignId, text: string): ParagraphChild {
  const d = designFor(design);
  return new TextRun({
    text: d.nameCase === 'upper' ? text.toUpperCase() : text,
    font: d.font,
    size: half(d.size.name),
    bold: true,
    color: hex(d.accent),
    ...(d.nameCase === 'upper' ? { characterSpacing: 30 } : {}),
  });
}

export function resumeDocx(blocks: readonly ResumeBlock[], design: DesignId): Document {
  const d = designFor(design);
  const run = runs(design);
  const align = d.headerAlign === 'center' ? AlignmentType.CENTER : AlignmentType.LEFT;
  const gap = twips(d.paragraphGap);
  const lastHeader = blocks.findIndex((b) => b.kind === 'heading') - 1;
  const children = blocks.map((b, i) => {
    switch (b.kind) {
      case 'name':
        return new Paragraph({
          children: [nameRun(design, b.text)],
          alignment: align,
          spacing: { after: 40 },
        });
      case 'line':
        return new Paragraph({
          children: [run(b.text)],
          alignment: align,
          spacing: { after: 20 },
          ...(d.headerRule && i === lastHeader ? { border: rule(d.accent) } : {}),
        });
      case 'heading':
        return new Paragraph({
          children: [
            run(b.text.toUpperCase(), { bold: true, size: d.size.heading, colour: d.accent }),
          ],
          spacing: { before: twips(12), after: twips(4) },
          ...(d.headingRule ? { border: rule(d.accent) } : {}),
        });
      case 'entry':
        return new Paragraph({ children: [run(b.text, { bold: true })], spacing: { before: 120 } });
      case 'meta':
        return new Paragraph({ children: [run(b.text, { colour: '#4a4740' })] });
      case 'bullet':
        return new Paragraph({
          children: [run(b.text)],
          numbering: { reference: BULLETS, level: 0 },
        });
      case 'skills':
        return new Paragraph({
          children: [run(`${b.group}: `, { bold: true }), run(b.items)],
          spacing: { after: 20 },
        });
      case 'paragraph':
        return new Paragraph({ children: [run(b.text)], spacing: { after: Math.min(gap, 80) } });
    }
    return new Paragraph({});
  });
  const name = blocks.find((b) => b.kind === 'name')?.text ?? '';
  return new Document({
    title: name ? `${name} – Résumé` : 'Résumé',
    ...(name ? { creator: name } : {}),
    numbering: {
      config: [
        {
          reference: BULLETS,
          levels: [
            {
              level: 0,
              format: LevelFormat.BULLET,
              text: '•',
              style: { paragraph: { indent: { left: 360, hanging: 240 } } },
            },
          ],
        },
      ],
    },
    sections: [{ properties: page(design), children }],
  });
}

export function letterDocx(blocks: readonly LetterBlock[], design: DesignId): Document {
  const d = designFor(design);
  const run = runs(design);
  const align = d.headerAlign === 'center' ? AlignmentType.CENTER : AlignmentType.LEFT;
  const gap = twips(d.paragraphGap);
  const lastLine = blocks.findLastIndex((b) => b.kind === 'line');
  const children = blocks.map((b, i) => {
    switch (b.kind) {
      case 'name':
        return new Paragraph({
          children: [nameRun(design, b.text)],
          alignment: align,
          spacing: { after: 40 },
        });
      case 'line':
        return new Paragraph({
          children: [run(b.text)],
          alignment: align,
          ...(i === lastLine
            ? {
                spacing: { after: twips(14) },
                ...(d.headerRule ? { border: rule(d.accent) } : {}),
              }
            : {}),
        });
      case 'greeting':
      case 'paragraph':
        return new Paragraph({ children: [run(b.text)], spacing: { after: gap } });
      case 'signoff':
        return new Paragraph({ children: [run(b.text)], spacing: { before: gap, after: 40 } });
      case 'signature':
        return new Paragraph({ children: [run(b.text, { bold: true })] });
    }
    return new Paragraph({});
  });
  const name = blocks.find((b) => b.kind === 'name')?.text ?? '';
  return new Document({
    title: name ? `${name} – Cover letter` : 'Cover letter',
    ...(name ? { creator: name } : {}),
    sections: [{ properties: page(design), children }],
  });
}

/** Saves a Word document in the browser under `filename`, made here and never sent. */
export async function downloadDocx(doc: Document, filename: string): Promise<void> {
  const { Packer } = await import('docx');
  const blob = await Packer.toBlob(doc);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
