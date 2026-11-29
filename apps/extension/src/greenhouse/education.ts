import type { Education } from '../fill/data.ts';
import { choose, hasChoice, typeSearch } from './dom.ts';

/**
 * #159: Greenhouse's own education rows (School, Degree, Discipline; "Add another"), filled from
 * the default résumé's education. School is searched as the person types (Greenhouse's own list,
 * worded its own way: "University of Texas - Dallas"), Degree and Discipline are fixed lists. A
 * row the person filled is never changed; a school with no clear match is "Other"; a degree that
 * can't be read is left.
 */

/** Words that say nothing about which school (or field) it is. */
const FILLER = new Set(['of', 'the', 'at', 'and', 'in', 'for', '&', 'a', 'an']);

/** A name's meaningful words, lower case, without punctuation. */
export function wordsOf(name: string): string[] {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\([^)]*\)/g, ' ')
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== '' && !FILLER.has(word));
}

/**
 * The searches to type for a school, best first: its name as written, then shorter and shorter
 * word prefixes ("University of Texas at Dallas" → "University of Texas at" → "University of
 * Texas"), since Greenhouse matches one unbroken piece of the name. Never fewer than two words
 * (one word, "University", finds anything).
 */
export function schoolSearches(school: string): string[] {
  const words = school.replace(/[,()]/g, ' ').split(/\s+/).filter(Boolean);
  const searches = [words.join(' ')];
  for (let n = words.length - 1; n >= 2; n--) {
    const prefix = words.slice(0, n);
    // A prefix ending on a filler word searches the same as one word fewer.
    if (FILLER.has(prefix.at(-1)?.toLowerCase() ?? '')) continue;
    searches.push(prefix.join(' '));
  }
  return [...new Set(searches)];
}

/**
 * The option that is this school: every meaningful word of the résumé's name in it, and nothing
 * more than one extra word (a campus or an abbreviation in brackets is read past). Null when no
 * option fits, or two fit as well.
 */
export function pickSchool(school: string, options: string[]): number | null {
  const want = wordsOf(school);
  if (want.length === 0) return null;
  const scored = options.map((option, index) => {
    const have = wordsOf(option);
    const missing = want.filter((word) => !have.includes(word)).length;
    const extra = have.filter((word) => !want.includes(word)).length;
    return { index, ok: missing === 0 && extra <= 1, extra };
  });
  const fits = scored.filter((s) => s.ok).sort((a, b) => a.extra - b.extra);
  if (fits.length === 0) return null;
  if (fits.length > 1 && fits[0]?.extra === fits[1]?.extra) return null;
  return fits[0]?.index ?? null;
}

/** Degrees as résumés write them, and how Greenhouse's options name each. */
const DEGREES: { written: RegExp; option: RegExp }[] = [
  {
    written: /\b(ph\.? ?d|doctor of philosophy|doctorate|d\.?phil)\b/,
    option: /ph\.?d|philosophy/,
  },
  { written: /\b(m\.?d\.?|doctor of medicine)\b(?!\w)/, option: /\(m\.d\.\)|medicine/ },
  { written: /\b(j\.?d\.?|juris doctor)\b(?!\w)/, option: /juris|\(j\.d\.\)/ },
  {
    written: /\b(m\.?b\.?a\.?|master of business administration)\b/,
    option: /business administration|m\.b\.a/,
  },
  { written: /\bengineer'?s degree\b/, option: /^engineer'?s/ },
  {
    written:
      /\b(master'?s?|m\.?s\.?c?|m\.?eng|m\.?tech|m\.?a\.?|m\.?phil|mca|m\.?s\.?e\.?)\b(?!\w)/,
    option: /^master'?s degree$/,
  },
  {
    written:
      /\b(bachelor'?s?|b\.?s\.?c?|b\.?a\.?|b\.?eng|b\.?tech|b\.?e\.?|bca|bba|b\.?s\.?e\.?|a\.?b\.?)\b(?!\w)/,
    option: /^bachelor'?s/,
  },
  { written: /\bassociate'?s?\b|\ba\.?a\.?s?\.?\b(?!\w)/, option: /^associate'?s/ },
  { written: /\bhigh school\b|\bsecondary school\b|\bged\b/, option: /^high school$/ },
];

/** The Degree option for a résumé's degree, or null when it can't be read for sure. */
export function pickDegree(degree: string | undefined, options: string[]): number | null {
  if (!degree) return null;
  const written = degree.toLowerCase();
  const kind = DEGREES.find((d) => d.written.test(written));
  if (!kind) return null;
  const index = options.findIndex((o) => kind.option.test(o.toLowerCase().trim()));
  return index === -1 ? null : index;
}

/**
 * The Discipline option for a résumé's field: the same words; else the longest option inside it
 * ("Computer Science and Engineering" → "Computer Science"); else "Other" for a field the list
 * doesn't have. Null when no field is saved.
 */
export function pickDiscipline(field: string | undefined, options: string[]): number | null {
  if (!field) return null;
  const want = wordsOf(field).join(' ');
  if (want === '') return null;
  const named = options.map((o) => wordsOf(o).join(' '));
  const same = named.indexOf(want);
  if (same !== -1) return same;
  const inside = named
    .map((name, index) => ({ name, index }))
    .filter(({ name }) => name !== '' && name !== 'other' && ` ${want} `.includes(` ${name} `))
    .sort((a, b) => b.name.length - a.name.length);
  if (inside[0]) return inside[0].index;
  const other = named.indexOf('other');
  return other === -1 ? null : other;
}

const rowField = (form: ParentNode, name: 'school' | 'degree' | 'discipline', row: number) =>
  form.querySelector<HTMLInputElement>(`#${name}--${row}`);

/** The "Add another" button of the education section, beside its first school. */
function addAnother(form: ParentNode): HTMLButtonElement | null {
  const first = rowField(form, 'school', 0);
  let scope: Element | null = first?.parentElement ?? null;
  for (let up = 0; scope && up < 8; up++, scope = scope.parentElement) {
    const button = [...scope.querySelectorAll('button')].find((b) =>
      /^\s*add another\s*$/i.test(b.textContent ?? ''),
    );
    if (button) return button;
  }
  return null;
}

async function waitFor<T>(view: Window, find: () => T | null, ms: number): Promise<T | null> {
  const until = Date.now() + ms;
  for (;;) {
    const found = find();
    if (found !== null || Date.now() >= until) return found;
    await new Promise((resolve) => view.setTimeout(resolve, 50));
  }
}

/** Types a search into a search-as-you-type combobox and chooses what `pick` names. */
async function search(
  combobox: HTMLInputElement,
  term: string,
  pick: (options: string[]) => number | null,
  ms: number,
): Promise<boolean> {
  if (!typeSearch(combobox, term)) return false;
  return choose(combobox, pick, ms);
}

/**
 * Fills the education rows, one per entry (adding rows with "Add another" as needed), and gives
 * the labels it filled. Rows the person filled are kept.
 */
export async function fillEducation(
  form: ParentNode,
  education: Education[],
  waitMs: number,
): Promise<string[]> {
  const filled: string[] = [];
  const first = rowField(form, 'school', 0);
  const view = first?.ownerDocument.defaultView;
  if (!first || !view) return filled;
  for (const [row, entry] of education.entries()) {
    let school = rowField(form, 'school', row);
    if (!school) {
      const add = addAnother(form);
      if (!add) break;
      add.click();
      school = await waitFor(view, () => rowField(form, 'school', row), waitMs);
      if (!school) break;
    }
    // The person's own row stays.
    if (hasChoice(school)) continue;
    let chosen = false;
    for (const term of schoolSearches(entry.school)) {
      if (await search(school, term, (options) => pickSchool(entry.school, options), waitMs)) {
        chosen = true;
        break;
      }
    }
    if (!chosen) {
      chosen = await search(
        school,
        'Other',
        (options) => {
          const index = options.findIndex((o) => o.trim().toLowerCase() === 'other');
          return index === -1 ? null : index;
        },
        waitMs,
      );
    }
    if (chosen) filled.push('School');
    const degree = rowField(form, 'degree', row);
    if (degree && !hasChoice(degree)) {
      if (await choose(degree, (options) => pickDegree(entry.degree, options), waitMs)) {
        filled.push('Degree');
      }
    }
    const discipline = rowField(form, 'discipline', row);
    if (discipline && !hasChoice(discipline)) {
      if (await choose(discipline, (options) => pickDiscipline(entry.field, options), waitMs)) {
        filled.push('Discipline');
      }
    }
  }
  return filled;
}
