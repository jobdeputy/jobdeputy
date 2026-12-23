/**
 * #773, #602: the six templates a cover letter and a résumé can be made in, as plain data. The
 * cover letter and résumé template pages, their downloads (Word and PDF, in the browser and the
 * stored sample files) and later the worker's files all read these definitions, so a letter and
 * a résumé in one template always look like a set. Every template is ATS-safe (decision 0015's
 * rules): one column, real text in a common font, no tables, text boxes or images; only the type,
 * the spacing, one accent and the order of the résumé's sections differ.
 */

export type DesignId = 'classic' | 'modern' | 'compact' | 'executive' | 'student' | 'technical';
export const DESIGN_IDS: readonly DesignId[] = [
  'classic',
  'modern',
  'compact',
  'executive',
  'student',
  'technical',
];
export const DEFAULT_DESIGN: DesignId = 'classic';

export interface DocumentDesign {
  id: DesignId;
  /** A font every system and ATS reads: the page's, the PDF's and the DOCX's. */
  font: 'Arial' | 'Georgia' | 'Calibri' | 'Cambria' | 'Verdana';
  /** CSS fallbacks for the font, for the page and its print. */
  fontStack: string;
  /** Points. */
  size: { body: number; name: number; heading: number };
  /** The body's line height, as a multiple of its size. */
  lineHeight: number;
  /** Points between paragraphs. */
  paragraphGap: number;
  /** The name, the headings and the rules: a hex colour (ink for Classic). */
  accent: string;
  /** How the header sets the name: as is, or in capitals with letter spacing. */
  nameCase: 'as-is' | 'upper';
  /** The header (name and contact line) on the left or centred. */
  headerAlign: 'left' | 'center';
  /** A thin rule under the header. */
  headerRule: boolean;
  /** A thin rule under each résumé heading. */
  headingRule: boolean;
  /**
   * The résumé's sections as written, or one kind first: Education for a student, Skills for a
   * technical role. Only moved, never dropped.
   */
  sections: 'as-written' | 'education-first' | 'skills-first';
  /** Page margin, points (US Letter). */
  margin: number;
}

const base = { headerAlign: 'left', sections: 'as-written' } as const;

export const DESIGNS: Record<DesignId, DocumentDesign> = {
  classic: {
    ...base,
    id: 'classic',
    font: 'Arial',
    fontStack: 'Arial, Helvetica, sans-serif',
    size: { body: 11, name: 18, heading: 11 },
    lineHeight: 1.3,
    paragraphGap: 10,
    accent: '#1b1a18',
    nameCase: 'as-is',
    headerRule: false,
    headingRule: false,
    margin: 54,
  },
  modern: {
    ...base,
    id: 'modern',
    font: 'Calibri',
    fontStack: 'Calibri, Carlito, "Segoe UI", Arial, sans-serif',
    size: { body: 11, name: 22, heading: 11.5 },
    lineHeight: 1.35,
    paragraphGap: 10,
    accent: '#23795b',
    nameCase: 'as-is',
    headerRule: true,
    headingRule: true,
    margin: 54,
  },
  compact: {
    ...base,
    id: 'compact',
    font: 'Georgia',
    fontStack: 'Georgia, "Times New Roman", serif',
    size: { body: 10.5, name: 16, heading: 10.5 },
    lineHeight: 1.25,
    paragraphGap: 7,
    accent: '#2d2b27',
    nameCase: 'upper',
    headerRule: true,
    headingRule: true,
    margin: 46,
  },
  executive: {
    ...base,
    id: 'executive',
    font: 'Cambria',
    fontStack: 'Cambria, Caladea, Georgia, serif',
    size: { body: 11, name: 20, heading: 11.5 },
    lineHeight: 1.3,
    paragraphGap: 9,
    accent: '#1f3a5f',
    nameCase: 'upper',
    headerAlign: 'center',
    headerRule: true,
    headingRule: true,
    margin: 58,
  },
  student: {
    ...base,
    id: 'student',
    font: 'Calibri',
    fontStack: 'Calibri, Carlito, "Segoe UI", Arial, sans-serif',
    size: { body: 11, name: 20, heading: 11.5 },
    lineHeight: 1.35,
    paragraphGap: 9,
    accent: '#2f5ea8',
    nameCase: 'as-is',
    headerRule: false,
    headingRule: true,
    sections: 'education-first',
    margin: 54,
  },
  technical: {
    ...base,
    id: 'technical',
    font: 'Verdana',
    fontStack: 'Verdana, Geneva, "DejaVu Sans", sans-serif',
    size: { body: 10, name: 18, heading: 10.5 },
    lineHeight: 1.35,
    paragraphGap: 8,
    accent: '#1e6f7a',
    nameCase: 'as-is',
    headerRule: true,
    headingRule: true,
    sections: 'skills-first',
    margin: 48,
  },
};

/** The design for an id, or the default for anything else (a stored or typed value). */
export function designFor(id: unknown): DocumentDesign {
  return typeof id === 'string' && id in DESIGNS
    ? DESIGNS[id as DesignId]
    : DESIGNS[DEFAULT_DESIGN];
}

/**
 * Each design as CSS custom properties on `[data-design]`, for the page's sheets and their print
 * (apps/web/src/styles/document-designs.css holds this text; a test keeps it the same). The site's
 * CSP refuses inline styles, so the values live in a stylesheet.
 */
export function designCss(): string {
  return DESIGN_IDS.map((id) => {
    const d = DESIGNS[id];
    const vars = [
      `--doc-font: ${d.fontStack}`,
      `--doc-size: ${d.size.body}pt`,
      `--doc-name-size: ${d.size.name}pt`,
      `--doc-heading-size: ${d.size.heading}pt`,
      `--doc-line: ${d.lineHeight}`,
      `--doc-gap: ${d.paragraphGap}pt`,
      `--doc-accent: ${d.accent}`,
      `--doc-name-case: ${d.nameCase === 'upper' ? 'uppercase' : 'none'}`,
      `--doc-name-spacing: ${d.nameCase === 'upper' ? '0.08em' : 'normal'}`,
      `--doc-align: ${d.headerAlign}`,
      `--doc-header-rule: ${d.headerRule ? '1px' : '0'}`,
      `--doc-heading-rule: ${d.headingRule ? '1px' : '0'}`,
      `--doc-margin: ${d.margin}pt`,
    ];
    return `[data-design="${id}"] {\n${vars.map((v) => `  ${v};`).join('\n')}\n}`;
  }).join('\n');
}
