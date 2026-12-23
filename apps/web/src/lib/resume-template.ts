import type { ResumeBlock } from '@jobdeputy/shared/resume';

/**
 * #602: a résumé's plain text (read from its file on the device, or typed) laid out as a
 * template's blocks, the same blocks the app's tailored PDF and Word files use (`ResumeBlock`).
 * No AI: fixed rules. The first line is the name; the lines before the first section are the
 * headline and the contact line; a known heading (or a short line in capitals) starts a section;
 * a line starting with a bullet mark is a bullet; a line with dates is an entry's place and dates;
 * in Skills, "Group: items" is a skills line. Nothing is added that the text does not say.
 */

/** Section words an ATS knows, as a heading may write them; shown as written, in title case. */
const HEADINGS =
  /^(summary|professional summary|profile|about( me)?|objective|experience|work experience|professional experience|employment( history)?|work history|education|skills|technical skills|core skills|key skills|expertise|projects|personal projects|certifications?|licen[cs]es( (and|&) certifications)?|awards|honou?rs|achievements|publications|languages|volunteering|volunteer experience|interests|currently learning)$/i;
const BULLET = /^\s*[•●▪◦‣∙·*\-–—]\s+/;
const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';
const DATE = `(?:${MONTH}\\s+)?(?:19|20)\\d{2}|present|current|now`;
const DATES = new RegExp(`(?:${DATE})\\s*(?:–|—|-|to)\\s*(?:${DATE})|\\b(?:19|20)\\d{2}\\b`, 'i');
const CONTACT = /@|https?:\/\/|www\.|linkedin\.com|github\.com|\+?\d[\d\s().-]{7,}\d/i;
/** Sections whose lines are entries (a role, a school, a project) with bullets under them. */
const ENTRY_SECTIONS = /experience|employment|work|education|projects|volunteer/i;
const SKILL_SECTIONS = /skills|expertise|languages|learning/i;

/** "WORK EXPERIENCE:" → "Work experience". */
function headingText(line: string): string {
  const bare = line.replace(/[:\s]+$/, '').trim();
  if (bare !== bare.toUpperCase()) return bare;
  const lower = bare.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

function isHeading(line: string): boolean {
  const bare = line.replace(/[:\s]+$/, '').trim();
  if (HEADINGS.test(bare)) return true;
  // A short line all in capitals, without digits or contact details, is a heading too.
  return (
    bare.length >= 3 &&
    bare.length <= 32 &&
    /[A-Z]/.test(bare) &&
    bare === bare.toUpperCase() &&
    !/\d|@|\|/.test(bare)
  );
}

export function templateBlocks(text: string): ResumeBlock[] {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const blocks: ResumeBlock[] = [];
  if (lines.length === 0) return blocks;
  const [name = '', ...rest] = lines;
  blocks.push({ kind: 'name', text: name });

  let i = 0;
  const contact: string[] = [];
  // The headline and the contact details: everything before the first section.
  for (; i < rest.length; i++) {
    const line = rest[i] ?? '';
    if (isHeading(line)) break;
    if (CONTACT.test(line)) contact.push(...line.split(/\s*[|•·]\s*/).filter(Boolean));
    else blocks.push({ kind: 'line', text: line });
  }
  if (contact.length > 0) blocks.push({ kind: 'line', text: contact.join(' | ') });

  let section = '';
  for (; i < rest.length; i++) {
    const line = rest[i] ?? '';
    if (isHeading(line)) {
      section = headingText(line);
      blocks.push({ kind: 'heading', text: section });
      continue;
    }
    if (BULLET.test(line)) {
      blocks.push({ kind: 'bullet', text: line.replace(BULLET, '') });
      continue;
    }
    const group = SKILL_SECTIONS.test(section) ? /^([^:]{1,40}):\s*(.+)$/.exec(line) : null;
    if (group?.[1] && group[2]) {
      blocks.push({ kind: 'skills', group: group[1].trim(), items: group[2].trim() });
      continue;
    }
    if (ENTRY_SECTIONS.test(section)) {
      const previous = blocks.at(-1)?.kind;
      // Dates under an entry are its meta line; a line before any bullet is the entry itself.
      if (DATES.test(line) && previous === 'entry') {
        blocks.push({ kind: 'meta', text: line });
        continue;
      }
      if (previous !== 'bullet' || line.length <= 90) {
        blocks.push({ kind: 'entry', text: line });
        continue;
      }
    }
    blocks.push({ kind: 'paragraph', text: line });
  }
  return blocks;
}

/** The blocks back as plain text, headings in capitals and bullets marked: for the editor. */
export function templateText(blocks: readonly ResumeBlock[]): string {
  const out: string[] = [];
  for (const block of blocks) {
    // A heading an ATS knows stays as written (it is found again); any other goes in capitals.
    if (block.kind === 'heading')
      out.push('', HEADINGS.test(block.text) ? block.text : block.text.toUpperCase());
    else if (block.kind === 'bullet') out.push(`• ${block.text}`);
    else if (block.kind === 'skills') out.push(`${block.group}: ${block.items}`);
    else out.push(block.text);
  }
  return out.join('\n').trim();
}

const FIRST: Record<'education-first' | 'skills-first', RegExp> = {
  'education-first': /education/i,
  'skills-first': /skills|expertise/i,
};

/**
 * The template's order of sections (#602): as written, or one kind moved up to follow the
 * header and the summary (Education for Student, Skills for Technical). Only moved, never dropped.
 */
export function orderSections(
  blocks: readonly ResumeBlock[],
  order: 'as-written' | 'education-first' | 'skills-first',
): ResumeBlock[] {
  if (order === 'as-written') return [...blocks];
  const start = blocks.findIndex((b) => b.kind === 'heading');
  if (start < 0) return [...blocks];
  const header = blocks.slice(0, start);
  const sections: ResumeBlock[][] = [];
  for (const block of blocks.slice(start)) {
    if (block.kind === 'heading') sections.push([block]);
    else sections.at(-1)?.push(block);
  }
  const heading = (s: ResumeBlock[]) => (s[0]?.kind === 'heading' ? s[0].text : '');
  const moved = sections.filter((s) => FIRST[order].test(heading(s)));
  const summary = sections.filter((s) => /summary|profile|about|objective/i.test(heading(s)));
  const rest = sections.filter((s) => !moved.includes(s) && !summary.includes(s));
  return [...header, ...summary.flat(), ...moved.flat(), ...rest.flat()];
}
