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
  ShadingType,
  TabStopType,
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

/** US Letter, the template's margins; Edge's bar as a page border down the left. */
function page(design: DesignId) {
  const d = designFor(design);
  const margin = twips(d.margin);
  return {
    page: {
      size: { width: 12_240, height: 15_840 },
      margin: { top: margin, bottom: margin, left: margin, right: margin },
      ...(d.edge
        ? {
            borders: {
              pageBorderLeft: {
                style: BorderStyle.SINGLE,
                size: 48,
                color: hex(d.accent),
                space: 24,
              },
            },
          }
        : {}),
    },
  };
}

/** The text width, twips: where a right tab stop puts a role's dates. */
const textWidth = (design: DesignId) => 12_240 - 2 * twips(designFor(design).margin);

/** Banner's band: the header's paragraphs shaded in the accent. */
const band = (design: DesignId) =>
  designFor(design).band
    ? { shading: { type: ShadingType.CLEAR, color: 'auto', fill: hex(designFor(design).accent) } }
    : {};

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
    color: d.band ? 'FFFFFF' : hex(d.accent),
    ...(d.nameCase === 'upper' ? { characterSpacing: 30 } : {}),
  });
}

export function resumeDocx(blocks: readonly ResumeBlock[], design: DesignId): Document {
  const d = designFor(design);
  const run = runs(design);
  const align = d.headerAlign === 'center' ? AlignmentType.CENTER : AlignmentType.LEFT;
  const gap = twips(d.paragraphGap);
  const lastHeader = blocks.findIndex((b) => b.kind === 'heading') - 1;
  const onBand = d.band ? { colour: '#ffffff' } : {};
  const children: Paragraph[] = [];
  blocks.forEach((b, i) => {
    const next = blocks[i + 1];
    switch (b.kind) {
      case 'name':
        children.push(
          new Paragraph({
            children: [nameRun(design, b.text)],
            alignment: align,
            spacing: { after: 40 },
            ...band(design),
          }),
        );
        return;
      case 'line':
        children.push(
          new Paragraph({
            children: [run(b.text, onBand)],
            alignment: align,
            spacing: { after: i === lastHeader ? 160 : 20 },
            ...band(design),
            ...(d.headerRule && i === lastHeader ? { border: rule(d.accent) } : {}),
          }),
        );
        return;
      case 'heading': {
        const label = d.id === 'proven' ? b.text : b.text.toUpperCase();
        children.push(
          new Paragraph({
            children: [
              new TextRun({
                text: d.id === 'fresh' ? ` ${label} ` : label,
                font: d.font,
                size: half(d.size.heading + (d.id === 'proven' ? 1.5 : 0)),
                bold: d.id !== 'proven',
                smallCaps: d.id === 'proven',
                color: d.id === 'fresh' ? 'FFFFFF' : hex(d.id === 'proven' ? '#1b1a18' : d.accent),
                ...(d.id === 'fresh'
                  ? { shading: { type: ShadingType.CLEAR, color: 'auto', fill: hex(d.accent) } }
                  : {}),
              }),
            ],
            alignment: d.id === 'executive' ? AlignmentType.CENTER : AlignmentType.LEFT,
            spacing: { before: twips(12), after: twips(4) },
            ...(d.headingRule ? { border: rule(d.id === 'proven' ? '#1b1a18' : d.accent) } : {}),
          }),
        );
        return;
      }
      case 'entry': {
        // A role and its place and dates on one line, the dates at the right margin.
        const meta = next?.kind === 'meta' ? next.text : null;
        children.push(
          new Paragraph({
            children: [
              run(b.text, { bold: true }),
              ...(meta ? [new TextRun({ text: '\t' }), run(meta, { colour: '#55524b' })] : []),
            ],
            tabStops: [{ type: TabStopType.RIGHT, position: textWidth(design) }],
            spacing: { before: 120 },
          }),
        );
        return;
      }
      case 'meta':
        // Already on its role's line, unless it stands alone.
        if (blocks[i - 1]?.kind !== 'entry') {
          children.push(new Paragraph({ children: [run(b.text, { colour: '#55524b' })] }));
        }
        return;
      case 'bullet':
        children.push(
          new Paragraph({ children: [run(b.text)], numbering: { reference: BULLETS, level: 0 } }),
        );
        return;
      case 'skills':
        children.push(
          new Paragraph({
            children: [run(`${b.group}: `, { bold: true }), run(b.items)],
            spacing: { after: 20 },
          }),
        );
        return;
      case 'paragraph':
        children.push(
          new Paragraph({ children: [run(b.text)], spacing: { after: Math.min(gap, 80) } }),
        );
        return;
    }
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

export function letterDocx(
  blocks: readonly LetterBlock[],
  design: DesignId,
  addressee: readonly string[] = [],
): Document {
  const d = designFor(design);
  const run = runs(design);
  const align = d.headerAlign === 'center' ? AlignmentType.CENTER : AlignmentType.LEFT;
  const gap = twips(d.paragraphGap);
  const lastLine = blocks.findLastIndex((b) => b.kind === 'line');
  const letterRun = (text: string, options: { bold?: boolean; colour?: string } = {}) =>
    run(text, { ...options, size: d.size.body + 1.5 });
  const children = blocks.flatMap((b, i): Paragraph[] => {
    const before =
      b.kind === 'greeting'
        ? addressee.map(
            (line, n) =>
              new Paragraph({
                children: [letterRun(line)],
                spacing: { after: n === 0 || n === addressee.length - 1 ? gap : 0 },
              }),
          )
        : [];
    return [...before, ...one(b, i)];
  });
  function one(b: LetterBlock, i: number): Paragraph[] {
    switch (b.kind) {
      case 'name':
        return [
          new Paragraph({
            children: [nameRun(design, b.text)],
            alignment: align,
            spacing: { after: 40 },
            ...band(design),
          }),
        ];
      case 'line':
        return [
          new Paragraph({
            children: [run(b.text, d.band ? { colour: '#ffffff' } : {})],
            alignment: align,
            ...band(design),
            ...(i === lastLine
              ? {
                  spacing: { after: twips(22) },
                  ...(d.headerRule ? { border: rule(d.accent) } : {}),
                }
              : {}),
          }),
        ];
      case 'greeting':
      case 'paragraph':
        return [new Paragraph({ children: [letterRun(b.text)], spacing: { after: gap } })];
      case 'signoff':
        return [
          new Paragraph({ children: [letterRun(b.text)], spacing: { before: gap, after: 40 } }),
        ];
      case 'signature':
        return [new Paragraph({ children: [letterRun(b.text, { bold: true })] })];
    }
    return [];
  }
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
