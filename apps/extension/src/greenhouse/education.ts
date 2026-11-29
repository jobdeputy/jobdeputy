import type { Education } from '../fill/data.ts';
import { choose, chosenText, controlOf, hasChoice, optionsOf, setText, typeSearch } from './dom.ts';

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
  // "Wisconsin-Madison", "Texas–Dallas": Greenhouse writes "Wisconsin - Madison".
  const words = school
    .replace(/[,()\-–—]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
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
  const match = schoolMatch(school, options);
  return typeof match === 'number' ? match : null;
}

/**
 * #159: the option that is this school (its index), `tie` when two fit as well (never guessed),
 * or `none` when no option is it.
 */
export function schoolMatch(school: string, options: string[]): number | 'tie' | 'none' {
  const want = wordsOf(school);
  if (want.length === 0) return 'none';
  const scored = options.map((option, index) => {
    const have = wordsOf(option);
    const missing = want.filter((word) => !have.includes(word)).length;
    const extra = have.filter((word) => !want.includes(word)).length;
    return { index, ok: missing === 0 && extra <= 1, extra };
  });
  const fits = scored.filter((s) => s.ok).sort((a, b) => a.extra - b.extra);
  if (fits.length === 0) return 'none';
  if (fits.length > 1 && fits[0]?.extra === fits[1]?.extra) {
    // A campus in brackets ("University of California (Berkeley)") breaks the tie.
    const campus = wordsOf(
      (school.match(/\(([^)]*)\)/g) ?? []).map((m) => m.slice(1, -1)).join(' '),
    );
    const best = fits.filter((f) => f.extra === fits[0]?.extra);
    const named =
      campus.length > 0
        ? best.filter((f) => campus.every((word) => wordsOf(options[f.index] ?? '').includes(word)))
        : [];
    return named.length === 1 && named[0] ? named[0].index : 'tie';
  }
  return fits[0]?.index ?? 'none';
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
  { written: /\bengineer'?s degree\b/, option: /^engineer['’]?s/ },
  {
    written:
      /\b(master'?s?|m\.?s\.?c?|m\.?eng|m\.?tech|m\.?a\.?|m\.?phil|mca|m\.?s\.?e\.?)\b(?!\w)/,
    option: /^master['’]?s degree$/,
  },
  {
    written:
      /\b(bachelor'?s?|b\.?s\.?c?|b\.?a\.?|b\.?eng|b\.?tech|b\.?e\.?|bca|bba|b\.?s\.?e\.?|a\.?b\.?)\b(?!\w)/,
    option: /^bachelor['’]?s/,
  },
  { written: /\bassociate'?s?\b|\ba\.?a\.?s?\.?\b(?!\w)/, option: /^associate['’]?s/ },
  { written: /\bhigh school\b|\bsecondary school\b|\bged\b/, option: /^high school$/ },
];

/** The generic degrees (master's, bachelor's, associate's): a specific one's name may say them. */
const GENERIC = new Set(DEGREES.filter((d) => /master|bachelor|associate/.test(d.option.source)));

/** The Degree option for a résumé's degree, or null when it can't be read for sure. */
export function pickDegree(degree: string | undefined, options: string[]): number | null {
  if (!degree) return null;
  const written = degree.toLowerCase().replace(/’/g, "'");
  const kinds = DEGREES.filter((d) => d.written.test(written));
  // A specific degree (PhD, MD, JD, MBA, Engineer's) over the generic master's or bachelor's its
  // name also says ("Master of Business Administration"); two of a kind ("BS/MS") are left.
  const specific = kinds.filter((d) => !GENERIC.has(d));
  const kind =
    specific.length === 1
      ? specific[0]
      : specific.length === 0 && kinds.length === 1
        ? kinds[0]
        : undefined;
  if (!kind) return null;
  const index = options.findIndex((o) => kind.option.test(o.toLowerCase().trim()));
  return index === -1 ? null : index;
}

/**
 * The Discipline option for a résumé's field: the same words; else the longest option inside it
 * ("Computer Science and Engineering" → "Computer Science"); else a known abbreviation ("CS"). Null
 * otherwise (left for the person), and when no field is saved.
 */
export function pickDiscipline(field: string | undefined, options: string[]): number | null {
  if (!field) return null;
  const want = wordsOf(field).join(' ');
  if (want === '') return null;
  const named = options.map((o) => wordsOf(o).join(' '));
  const same = named.indexOf(want);
  if (same !== -1) return same;
  // "Computer Science and Engineering": one of its joined parts, when that is an option exactly
  // (never "Biomedical Engineering" → "Engineering": a part of a name is a different field).
  const parts = field.split(/\s+(?:and|&)\s+|\s*,\s*/i).map((part) => wordsOf(part).join(' '));
  // Only when every part is a field of its own ("Computer Science and Engineering"); never
  // "Electrical and Computer Engineering" → "Computer Engineering" (a different field).
  if (
    parts.length > 1 &&
    parts.every((part) => part !== '' && part !== 'other' && named.includes(part))
  ) {
    return named.indexOf(parts[0] ?? '');
  }
  // Abbreviations résumés use, to the list's own name when it has it.
  const spelled = ABBREVIATIONS[want];
  if (spelled) {
    const index = named.indexOf(spelled);
    if (index !== -1) return index;
  }
  // No clear match: the person's to choose, never "Other" for a field the list may have.
  return null;
}

const ABBREVIATIONS: Record<string, string> = {
  cs: 'computer science',
  cse: 'computer science',
  ee: 'electrical engineering',
  ece: 'electrical engineering',
  me: 'mechanical engineering',
  ce: 'civil engineering',
  it: 'information technology',
  econ: 'economics',
  math: 'mathematics',
  maths: 'mathematics',
};

type RowFieldName =
  | 'school'
  | 'degree'
  | 'discipline'
  | 'start-month'
  | 'start-year'
  | 'end-month'
  | 'end-year';
const rowField = (form: ParentNode, name: RowFieldName, row: number) =>
  form.querySelector<HTMLInputElement>(`#${name}--${row}`);

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

/**
 * A résumé's date as a month (1–12) and a year: "Aug 2018", "August, 2018", "08/2018", "2018-08",
 * "Expected May 2025" (a graduation to come), or a year alone ("2019"). Nothing for "Present" or
 * anything else it can't read for sure.
 */
export function monthYear(text: string | undefined): { month?: number; year?: number } {
  if (!text) return {};
  const value = text
    .toLowerCase()
    .trim()
    .replace(/^(expected|anticipated|exp\.?)\s+/, '');
  const yearOf = (digits: string | undefined) => {
    const n = Number(digits);
    return n >= 1950 && n <= 2100 ? n : undefined;
  };
  const both = (month: number, year: number | undefined) =>
    month >= 1 && month <= 12 && year ? { month, year } : {};
  const named = /^([a-z]{3,9})\.?,?\s+(\d{4})$/.exec(value);
  if (named) {
    const word = named[1] ?? '';
    // "Aug", "Sept", "August": the start of one month's name.
    const index = MONTHS.findIndex((name) => name.startsWith(word));
    return both(index + 1, yearOf(named[2]));
  }
  const monthFirst = /^(\d{1,2})[/.-](\d{4})$/.exec(value);
  if (monthFirst) return both(Number(monthFirst[1]), yearOf(monthFirst[2]));
  const yearFirst = /^(\d{4})[/.-](\d{1,2})$/.exec(value);
  if (yearFirst) return both(Number(yearFirst[2]), yearOf(yearFirst[1]));
  const alone = yearOf(/^(\d{4})$/.exec(value)?.[1]);
  return alone ? { year: alone } : {};
}

/** A row's start or end: its month chosen and its year typed, each only when empty. */
async function fillDate(
  form: ParentNode,
  which: 'start' | 'end',
  row: number,
  text: string | undefined,
  waitMs: number,
): Promise<string[]> {
  const { month, year } = monthYear(text);
  const done: string[] = [];
  const monthField = rowField(form, `${which}-month`, row);
  const name = MONTHS[(month ?? 0) - 1];
  if (month && name && monthField && !hasChoice(monthField)) {
    const pick = (options: string[]) => {
      const found = options.flatMap((option, index) => {
        const o = option.trim().toLowerCase();
        return o === name || o === name.slice(0, 3) || Number(o) === month ? [index] : [];
      });
      return found.length === 1 ? (found[0] ?? null) : null;
    };
    if (await choose(monthField, pick, waitMs)) done.push(`${which}-month`);
  }
  const yearField = rowField(form, `${which}-year`, row);
  if (year && yearField && yearField.value.trim() === '' && setText(yearField, String(year))) {
    done.push(`${which}-year`);
  }
  return done;
}

/** The "Add another" button of the education section, beside its first school. */
function addAnother(form: ParentNode): HTMLButtonElement | null {
  const first = rowField(form, 'school', 0);
  let scope: Element | null = first?.parentElement ?? null;
  for (let up = 0; scope && up < 8; up++, scope = scope.parentElement) {
    const here = scope;
    const button = [...here.querySelectorAll('button')].find(
      (b) => /^\s*add another\s*$/i.test(b.textContent ?? '') && !inEmployment(b, here),
    );
    if (button) return button;
  }
  return null;
}

/** Employment's own fields, whose section has its own "Add another". */
const EMPLOYMENT = '[id^="company-name--"], [id^="title--"], [id^="employment-"]';

/** Whether a button belongs to the employment section: a section around it (inside `scope`) holds employment's fields. */
function inEmployment(button: Element, scope: Element): boolean {
  for (let node = button.parentElement; node && node !== scope; node = node.parentElement) {
    if (node.querySelector(EMPLOYMENT)) return true;
  }
  return false;
}

async function waitFor<T>(view: Window, find: () => T | null, ms: number): Promise<T | null> {
  const until = Date.now() + ms;
  for (;;) {
    const found = find();
    if (found !== null || Date.now() >= until) return found;
    await new Promise((resolve) => view.setTimeout(resolve, 50));
  }
}

/** What a search answered: its options' texts, or `timeout` when no answer came in time. */
export async function searchFor(
  combobox: HTMLInputElement,
  term: string,
  ms: number,
): Promise<string[] | 'timeout'> {
  const view = combobox.ownerDocument.defaultView;
  if (!view || !typeSearch(combobox, term)) return 'timeout';
  // Its own answer, never the last search's: a moment for the page to take the term (and show
  // its loading notice), then no loading notice, the term still in the box, and options or
  // react-select's "No options", in this combobox's own menu.
  const started = Date.now();
  const answer = await waitFor(
    view,
    () => {
      if (Date.now() - started < SETTLE_MS || combobox.value !== term) return null;
      const listbox = combobox.getAttribute('aria-controls');
      const menu =
        (listbox ? combobox.ownerDocument.getElementById(listbox) : null)?.closest(
          '[class*="menu"]',
        ) ?? combobox.ownerDocument;
      // react-select draws its loading indicator in the control, and keeps the last options
      // showing while it loads.
      const loading = '[class*="loading-indicator"], [class*="menu-notice--loading"]';
      if (menu.querySelector(loading) || controlOf(combobox)?.querySelector(loading)) return null;
      const options = optionsOf(combobox).map((o) => o.textContent?.trim() ?? '');
      if (options.length > 0) return options;
      return menu.querySelector('[class*="menu-notice--no-options"]') ? ([] as string[]) : null;
    },
    ms,
  );
  return answer ?? 'timeout';
}

/** Words in many schools' names: never what tells one school from another. */
const COMMON = new Set([
  'university',
  'college',
  'institute',
  'school',
  'technology',
  'state',
  'national',
  'international',
]);

/** How long a search is given to show its own answer before it's read. */
const SETTLE_MS = 150;

/**
 * The school: each search in turn until one has it. "Other" only when every search answered
 * with nothing at all (the list doesn't have the school); options that didn't fit (an
 * abbreviation, a department's name), a tie, or a slow search leave the row for the person.
 */
async function chooseSchool(
  combobox: HTMLInputElement,
  school: string,
  ms: number,
  deadline: number,
): Promise<boolean> {
  let unsure = false;
  for (const term of schoolSearches(school)) {
    if (Date.now() > deadline) {
      unsure = true;
      break;
    }
    const options = await searchFor(combobox, term, ms);
    // Slow: the rest would be too; the person chooses.
    if (options === 'timeout') {
      unsure = true;
      break;
    }
    const match = schoolMatch(school, options);
    if (typeof match === 'number') return choose(combobox, (now) => pickSchool(school, now), ms);
    if (options.length > 0) unsure = true;
  }
  // A nickname or abbreviation ("UT Dallas", "Georgia Tech", "MIT"): the list may have the school
  // spelled out. Its most distinctive word finding anything leaves the row for the person.
  if (!unsure) {
    const distinctive = wordsOf(school)
      .filter((word) => word.length >= 5 && !COMMON.has(word))
      .sort((a, b) => b.length - a.length)[0];
    const abbreviated = /\b[A-Z]{2,}\b/.test(school) || wordsOf(school).length <= 2;
    if (distinctive && Date.now() <= deadline) {
      const found = await searchFor(combobox, distinctive, ms);
      if (found === 'timeout' || found.length > 0) unsure = true;
    } else if (abbreviated) {
      unsure = true;
    }
  }
  if (!unsure) {
    const other = await searchFor(combobox, 'Other', ms);
    if (other !== 'timeout' && other.some((o) => o.toLowerCase() === 'other')) {
      return choose(
        combobox,
        (now) => {
          const index = now.findIndex((o) => o.trim().toLowerCase() === 'other');
          return index === -1 ? null : index;
        },
        ms,
      );
    }
  }
  // Left for the person: the search box emptied.
  typeSearch(combobox, '');
  combobox.blur();
  return false;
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
  // Rows the person started (any of school, degree, discipline chosen) are theirs, and the schools
  // they chose anywhere are never placed again.
  const theirs: string[] = [];
  const started = new Set<number>();
  for (let row = 0; rowField(form, 'school', row); row++) {
    const fields = (['school', 'degree', 'discipline'] as const).map((name) =>
      rowField(form, name, row),
    );
    if (fields.some((field) => field && hasChoice(field))) started.add(row);
    const chosen = fields[0] ? chosenText(fields[0]) : '';
    if (chosen) theirs.push(chosen);
  }
  const deadline = Date.now() + EDUCATION_BUDGET_MS;
  let row = 0;
  for (const entry of education) {
    if (Date.now() > deadline) break;
    if (theirs.some((chosen) => schoolMatch(entry.school, [chosen]) === 0)) continue;
    // The next row nobody started, added when there is none.
    while (started.has(row)) row += 1;
    let school = rowField(form, 'school', row);
    if (!school) {
      const add = addAnother(form);
      if (!add) break;
      add.click();
      const next = row;
      school = await waitFor(view, () => rowField(form, 'school', next), waitMs);
      if (!school) break;
    }
    const here = row;
    row += 1;
    // "School", or "School 2" for a later row: the panel's list says which.
    const label = (name: string) => (here === 0 ? name : `${name} ${here + 1}`);
    if (await chooseSchool(school, entry.school, waitMs, deadline)) filled.push(label('School'));
    const degree = rowField(form, 'degree', here);
    if (degree && !hasChoice(degree)) {
      if (await choose(degree, (options) => pickDegree(entry.degree, options), waitMs)) {
        filled.push(label('Degree'));
      }
    }
    const discipline = rowField(form, 'discipline', here);
    if (discipline && !hasChoice(discipline)) {
      if (await choose(discipline, (options) => pickDiscipline(entry.field, options), waitMs)) {
        filled.push(label('Discipline'));
      }
    }
    // The row's dates, where the form asks for them.
    const DATE_LABELS: Record<string, string> = {
      'start-month': 'Start date month',
      'start-year': 'Start date year',
      'end-month': 'End date month',
      'end-year': 'End date year',
    };
    for (const [which, text] of [
      ['start', entry.start],
      ['end', entry.end],
    ] as const) {
      for (const done of await fillDate(form, which, here, text, waitMs)) {
        filled.push(label(DATE_LABELS[done] ?? done));
      }
    }
  }
  return filled;
}

/** The most the education rows may take before the rest of the form is filled. */
const EDUCATION_BUDGET_MS = 20_000;
