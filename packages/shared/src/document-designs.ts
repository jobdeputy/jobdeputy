/**
 * #773, #602: the six templates a cover letter and a résumé can be made in, as plain data. The
 * cover letter and résumé template pages, their downloads (Word and PDF, in the browser and the
 * stored sample files) and later the worker's files all read these definitions, so a letter and
 * a résumé in one template always look like a set. Every template is ATS-safe (decision 0015's
 * rules): one column, real text in a common font, no tables, text boxes or images; only the type,
 * the spacing, one accent and the order of the résumé's sections differ.
 */

export type DesignId = 'proven' | 'banner' | 'edge' | 'timeline' | 'executive' | 'fresh';
export const DESIGN_IDS: readonly DesignId[] = [
  'proven',
  'banner',
  'edge',
  'timeline',
  'executive',
  'fresh',
];
export const DEFAULT_DESIGN: DesignId = 'proven';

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
  /** The name, the headings and the rules: a hex colour. */
  accent: string;
  /** A light tint of the accent: chips, labels and the timeline's rail. */
  accentSoft: string;
  /** How the header sets the name: as is, or in capitals with letter spacing. */
  nameCase: 'as-is' | 'upper';
  /** The header (name and contact line) on the left or centred. */
  headerAlign: 'left' | 'center';
  /** The header on a full-width band of the accent, the name in white (Banner). */
  band: boolean;
  /** A bar of the accent down the page's left edge (Edge). */
  edge: boolean;
  /** A thin rule under the header. */
  headerRule: boolean;
  /** A thin rule under each résumé heading. */
  headingRule: boolean;
  /** Skills shown as chips (still one line of real text each). */
  chips: boolean;
  /**
   * The résumé's sections as written, or one kind first: Education for a graduate, Skills for a
   * technical role. Only moved, never dropped.
   */
  sections: 'as-written' | 'education-first' | 'skills-first';
  /** Page margin, points (US Letter). */
  margin: number;
}

const plain = {
  headerAlign: 'left',
  band: false,
  edge: false,
  headerRule: false,
  headingRule: true,
  chips: false,
  nameCase: 'as-is',
  sections: 'as-written',
} as const;

/**
 * The six layouts. Proven is adapted from Jake's Resume (MIT, © 2020 Jake Gutierrez; credited on
 * the Credits page): small-capital headings over a full rule, the role's dates on its right. The
 * other five are JobDeputy's own. The look of each layout is in apps/web/src/styles/
 * resume-template.css and cover-letter.css, keyed by its id.
 */
export const DESIGNS: Record<DesignId, DocumentDesign> = {
  proven: {
    ...plain,
    id: 'proven',
    font: 'Georgia',
    fontStack: 'Georgia, "Times New Roman", serif',
    size: { body: 10.5, name: 22, heading: 11.5 },
    lineHeight: 1.25,
    paragraphGap: 8,
    accent: '#1b1a18',
    accentSoft: '#ecebe8',
    headerAlign: 'center',
    margin: 40,
  },
  banner: {
    ...plain,
    id: 'banner',
    font: 'Calibri',
    fontStack: 'Calibri, Carlito, "Segoe UI", Arial, sans-serif',
    size: { body: 10.5, name: 24, heading: 11.5 },
    lineHeight: 1.3,
    paragraphGap: 9,
    accent: '#1f5f4a',
    accentSoft: '#e3f0ea',
    band: true,
    headingRule: false,
    margin: 44,
  },
  edge: {
    ...plain,
    id: 'edge',
    font: 'Arial',
    fontStack: 'Arial, Helvetica, sans-serif',
    size: { body: 10, name: 22, heading: 10.5 },
    lineHeight: 1.35,
    paragraphGap: 8,
    accent: '#2f5ea8',
    accentSoft: '#e6edf8',
    edge: true,
    headingRule: false,
    chips: true,
    sections: 'skills-first',
    margin: 44,
  },
  timeline: {
    ...plain,
    id: 'timeline',
    font: 'Verdana',
    fontStack: 'Verdana, Geneva, "DejaVu Sans", sans-serif',
    size: { body: 9.5, name: 20, heading: 10.5 },
    lineHeight: 1.4,
    paragraphGap: 8,
    accent: '#1e6f7a',
    accentSoft: '#e2f1f2',
    headerRule: true,
    margin: 44,
  },
  executive: {
    ...plain,
    id: 'executive',
    font: 'Cambria',
    fontStack: 'Cambria, Caladea, Georgia, serif',
    size: { body: 11, name: 22, heading: 11.5 },
    lineHeight: 1.3,
    paragraphGap: 9,
    accent: '#1f3a5f',
    accentSoft: '#e7ecf3',
    nameCase: 'upper',
    headerAlign: 'center',
    headerRule: true,
    headingRule: false,
    margin: 54,
  },
  fresh: {
    ...plain,
    id: 'fresh',
    font: 'Calibri',
    fontStack: 'Calibri, Carlito, "Segoe UI", Arial, sans-serif',
    size: { body: 10.5, name: 24, heading: 10.5 },
    lineHeight: 1.35,
    paragraphGap: 9,
    accent: '#c2410c',
    accentSoft: '#fdeee6',
    headingRule: false,
    chips: true,
    sections: 'education-first',
    margin: 46,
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
      `--doc-accent-soft: ${d.accentSoft}`,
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
