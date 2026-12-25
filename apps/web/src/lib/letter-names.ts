/**
 * #943: a letter's text and where it names the company and the role, so changing either in its box
 * changes just those words and keeps every other edit. The places are followed by position, never
 * found by searching: a search would also rewrite the person's own words, such as the title they
 * hold now when it contains the role's ("Senior Data Analyst" for "Data Analyst").
 */

export type NameKind = 'company' | 'role';
/** Where the text names one: `text.slice(start, end)`. */
export interface NameMark {
  kind: NameKind;
  start: number;
  end: number;
}
export interface LetterBody {
  text: string;
  /** In the order they stand in the text. */
  names: readonly NameMark[];
}

/** Private-use characters around a name while a letter is put together; never in its text. */
const OPEN: Record<NameKind, string> = { company: '\uE000', role: '\uE001' };
const CLOSE = '\uE002';
const MARKS = /[\uE000-\uE002]/g;

export const withoutMarks = (text: string) => text.replace(MARKS, '');
/** A name, marked for `readNames`. */
export const markName = (kind: NameKind, name: string) => `${OPEN[kind]}${name}${CLOSE}`;

/** A text whose names are marked, as plain text and the places. */
export function readNames(marked: string): LetterBody {
  const names: NameMark[] = [];
  let text = '';
  let open: { kind: NameKind; start: number } | null = null;
  for (const char of marked) {
    if (char === OPEN.company) open = { kind: 'company', start: text.length };
    else if (char === OPEN.role) open = { kind: 'role', start: text.length };
    else if (char === CLOSE) {
      if (open) names.push({ ...open, end: text.length });
      open = null;
    } else text += char;
  }
  return { text, names };
}

/** A blank line starts a new paragraph. */
export const paragraphsOf = (text: string): string[] => text.split(/\n[ \t]*\n/);

const WORD = /[\p{L}\p{N}]/u;

/**
 * The letter after the person typed in it. A name they changed, or wrote up against, is theirs
 * from then on, and no longer follows its box.
 */
export function typed(body: LetterBody, text: string): LetterBody {
  const old = body.text;
  const most = Math.min(old.length, text.length);
  let from = 0;
  while (from < most && old[from] === text[from]) from += 1;
  let same = 0;
  while (same < most - from && old[old.length - 1 - same] === text[text.length - 1 - same])
    same += 1;
  const to = old.length - same;
  const moved = text.length - old.length;
  const names = body.names.flatMap((mark) => {
    const by = to <= mark.start ? moved : from >= mark.end ? 0 : null;
    if (by === null) return [];
    const next = { ...mark, start: mark.start + by, end: mark.end + by };
    const joined = WORD.test(text[next.start - 1] ?? '') || WORD.test(text[next.end] ?? '');
    return joined ? [] : [next];
  });
  return { text, names };
}

/** The letter with a new company or role where it names it, and not a word else changed. */
export function renamed(body: LetterBody, kind: NameKind, name: string): LetterBody {
  let text = '';
  let read = 0;
  const names: NameMark[] = [];
  for (const mark of body.names) {
    text += body.text.slice(read, mark.start);
    const start = text.length;
    text += mark.kind === kind ? name : body.text.slice(mark.start, mark.end);
    names.push({ kind: mark.kind, start, end: text.length });
    read = mark.end;
  }
  return { text: text + body.text.slice(read), names };
}
