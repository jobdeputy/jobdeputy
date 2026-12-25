/**
 * #773, #602, #1111: makes every template's stored sample files, once this machine is known to
 * have the fonts the designs name. Run: `pnpm --filter @jobdeputy/web templates` (needs
 * Playwright's Chromium, and Arial, Georgia, Verdana, Calibri and Cambria installed).
 *
 * 1. Draws each design's résumé and letter sample in Chromium and asks it, over the DevTools
 *    Protocol, which fonts it really used (`document.fonts.check()` does not tell for a system
 *    font). With a font missing it stops with a message, before any file is written
 *    (template-fonts.ts).
 * 2. Runs write-templates.ts, which writes the files as it is loaded, so it is imported only then.
 *
 * The check is kept out of write-templates.ts because that file is part of the stored files' hash
 * (lib/templates-hash.ts), and the check changes nothing in them.
 */
import { readFileSync } from 'node:fs';
import type { CoverLetter } from '@jobdeputy/shared/cover-letter';
import {
  DESIGN_IDS,
  type DesignId,
  designCss,
  designFor,
} from '@jobdeputy/shared/document-designs';
import { type CDPSession, chromium } from '@playwright/test';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LetterSheet, ResumeSheet } from '../src/components/public/document-sheets.tsx';
import { copy } from '../src/copy/index.ts';
import { orderSections, templateBlocks } from '../src/lib/resume-template.ts';
import { checkFontsThenWrite, type DrawnFont, type DrawnSheet } from './template-fonts.ts';

/** The two samples of a design, as write-templates.ts draws them. */
function samplesOf(design: DesignId, label: string): ReactElement[] {
  const s = copy.coverLetterPage.sampleLetters[design];
  const letter = {
    contact: { name: s.name, email: s.email, phone: s.phone, links: [s.link] },
    company: s.company,
    jobTitle: s.role,
    paragraphs: [...s.paragraphs],
  } as CoverLetter;
  const blocks = orderSections(
    templateBlocks(copy.resumeTemplatesPage.roleSamples[design].join('\n')),
    designFor(design).sections,
  );
  return [
    createElement(ResumeSheet, { blocks, design, label }),
    createElement(LetterSheet, { letter, design, label, addressee: s.addressee }),
  ];
}

/** The part of the protocol's DOM node read here. */
interface Node {
  nodeId: number;
  nodeName: string;
  children?: Node[];
  pseudoElements?: Node[];
}

/**
 * The fonts that drew the page's text. Asked of each text node and pseudo-element (a bullet), not
 * of the elements: an element's answer also counts some of its children's text.
 */
async function drawnFonts(cdp: CDPSession): Promise<DrawnFont[]> {
  const { root } = await cdp.send('DOM.getDocument', { depth: -1 });
  const glyphs = new Map<string, number>();
  const visit = async (node: Node): Promise<void> => {
    if (node.nodeName === '#text' || node.nodeName.startsWith('::')) {
      const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId: node.nodeId });
      for (const f of fonts)
        glyphs.set(f.familyName, (glyphs.get(f.familyName) ?? 0) + f.glyphCount);
    }
    for (const child of [...(node.children ?? []), ...(node.pseudoElements ?? [])])
      await visit(child);
  };
  await visit(root);
  return [...glyphs].map(([family, count]) => ({ family, glyphs: count }));
}

async function readSheets(): Promise<DrawnSheet[]> {
  const style = (file: string) =>
    readFileSync(new URL(`../src/styles/${file}`, import.meta.url), 'utf8');
  // The designs' values from their definitions: the stylesheet's copy is not written yet.
  const css = [designCss(), style('cover-letter.css'), style('resume-template.css')].join('\n');
  const browser = await chromium.launch();
  try {
    const tab = await browser.newPage();
    const cdp = await tab.context().newCDPSession(tab);
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const sheets: DrawnSheet[] = [];
    for (const id of DESIGN_IDS) {
      const design = copy.resumeTemplatesPage.designs[id].name;
      for (const sample of samplesOf(id, design)) {
        await tab.setContent(
          `<!doctype html><meta charset="utf-8"><style>${css}</style>${renderToStaticMarkup(sample)}`,
        );
        sheets.push({ design, font: designFor(id).font, drawn: await drawnFonts(cdp) });
      }
    }
    return sheets;
  } finally {
    await browser.close();
  }
}

const problem = await checkFontsThenWrite(readSheets, () => import('./write-templates.ts'));
if (problem !== null) {
  console.error(problem);
  process.exitCode = 1;
}
