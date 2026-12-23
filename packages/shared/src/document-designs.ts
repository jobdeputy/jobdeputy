/**
 * #773, #602: the three designs a cover letter and a résumé can be made in, as plain data, so the
 * cover letter page, the résumé templates page and the worker's PDF and Word files all read the
 * same definitions: a letter and a résumé in one design always look like a set. Every design is
 * ATS-safe (decision 0015's rules): one column, real text in a standard font, no tables, text
 * boxes or images; only the type, the spacing and one accent differ.
 */

export type DesignId = 'classic' | 'modern' | 'compact';
export const DESIGN_IDS: readonly DesignId[] = ['classic', 'modern', 'compact'];
export const DEFAULT_DESIGN: DesignId = 'classic';

export interface DocumentDesign {
  id: DesignId;
  /** A font every system and ATS reads: the page's, the PDF's and the DOCX's. */
  font: 'Arial' | 'Georgia' | 'Calibri';
  /** CSS fallbacks for the font, for the page and its print. */
  fontStack: string;
  /** Points. */
  size: { body: number; name: number; heading: number };
  /** The body's line height, as a multiple of its size. */
  lineHeight: number;
  /** Points between paragraphs. */
  paragraphGap: number;
  /** The name and the rule under the header: a hex colour (ink for Classic). */
  accent: string;
  /** How the header sets the name: as is, or in capitals with letter spacing. */
  nameCase: 'as-is' | 'upper';
  /** A thin rule under the header (Modern, Compact) or none (Classic). */
  headerRule: boolean;
  /** Page margin, points (US Letter). */
  margin: number;
}

export const DESIGNS: Record<DesignId, DocumentDesign> = {
  classic: {
    id: 'classic',
    font: 'Arial',
    fontStack: 'Arial, Helvetica, sans-serif',
    size: { body: 11, name: 18, heading: 11 },
    lineHeight: 1.3,
    paragraphGap: 10,
    accent: '#1b1a18',
    nameCase: 'as-is',
    headerRule: false,
    margin: 54,
  },
  modern: {
    id: 'modern',
    font: 'Calibri',
    fontStack: 'Calibri, Carlito, "Segoe UI", Arial, sans-serif',
    size: { body: 11, name: 22, heading: 11.5 },
    lineHeight: 1.35,
    paragraphGap: 10,
    accent: '#23795b',
    nameCase: 'as-is',
    headerRule: true,
    margin: 54,
  },
  compact: {
    id: 'compact',
    font: 'Georgia',
    fontStack: 'Georgia, "Times New Roman", serif',
    size: { body: 10.5, name: 16, heading: 10.5 },
    lineHeight: 1.25,
    paragraphGap: 7,
    accent: '#2d2b27',
    nameCase: 'upper',
    headerRule: true,
    margin: 46,
  },
};

/** The design for an id, or the default for anything else (a stored or typed value). */
export function designFor(id: unknown): DocumentDesign {
  return typeof id === 'string' && id in DESIGNS
    ? DESIGNS[id as DesignId]
    : DESIGNS[DEFAULT_DESIGN];
}
