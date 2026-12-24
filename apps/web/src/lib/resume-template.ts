import type { ResumeBlock } from '@jobdeputy/shared/resume';
import { ACTION_VERBS } from '@/lib/ats-check.ts';
import {
  bareHeading,
  hasHeadingBeside,
  headingText,
  isCapitals,
  isJobTitle,
  isKnownHeading,
  isTwoHeadings,
  kindOf,
  type SectionKind,
} from '@/lib/resume-headings.ts';

/**
 * #602: a résumé's plain text (read from its file on the device, or typed) laid out as a
 * template's blocks, the same blocks the app's tailored PDF and Word files use (`ResumeBlock`).
 * No AI: fixed rules. The first line is the name; the lines before the first section are the
 * headline and the contact line; a known heading (or a short line in capitals) starts a section;
 * a line starting with a bullet mark is a bullet; a line with dates is an entry's place and dates;
 * in Skills, "Group: items" is a skills line. Nothing is added that the text does not say.
 *
 * #912: real files vary, so a line is also read by what is around it: a wrapped line joins the one
 * before, dates may come before or beside a role, a name may come after a side column, and a
 * company in capitals is not a section. What was read badly is told apart by `readingProblem`.
 * Reading the text of the blocks again (`templateText`) gives the same blocks.
 */

/** Marks that only ever start a list item, even with no space after them; Word's symbols too. */
const GLYPH = '•●▪◦‣∙⁃○■□◆◇❖➢➤►▸✓✔➔→»\\uE000-\\uF8FF';
const BULLET = new RegExp(`^\\s*(?:[${GLYPH}]\\s*|[·*\\-–—]\\s+|o\\s+(?=\\p{Lu}))`, 'u');
const BULLET_ALONE = new RegExp(`^(?:[${GLYPH}·*\\-–—]|o)$`, 'u');

const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?,?';
const SEASON = '(?:spring|summer|autumn|fall|winter)';
const POINT = `(?:(?:(?:${MONTH}|${SEASON})\\s*|\\d{1,2}[/.]\\s?)?(?:\\b(?:19|20)\\d{2}\\b|(?<=[/.])(?:19|20)\\d{2}\\b|['’]\\d{2}\\b)|\\b\\d{1,2}/\\d{2}\\b)`;
const RANGE = `(?:${POINT}\\s*(?:–|—|-|to|until)\\s*(?:${POINT}|(?:present|current|now|today|ongoing)\\b)|since\\s+${POINT})`;
const DATES = new RegExp(`${RANGE}|${POINT}`, 'iu');
const ALL_DATES = new RegExp(`${RANGE}|${POINT}`, 'giu');
const HAS_RANGE = new RegExp(RANGE, 'iu');
const DATES_LAST = new RegExp(`^(.*?[\\p{L})].*?)[\\s,|·•(–—-]+(${RANGE})\\)?$`, 'iu');
const DATES_FIRST = new RegExp(`^\\(?(${RANGE})\\)?[\\s:|,·•–—-]+(\\p{L}.*)$`, 'iu');

const CONTACT = /@|https?:\/\/|www\.|linkedin\.com|github\.com|\+?\d[\d\s().-]{7,}\d/i;
/** Where the contact details start in a line that begins with a name. */
const CONTACT_START =
  /\s(?=\S+@|\+?\(?\d[\d\s().-]{7,}|https?:\/\/|www\.|linkedin\.com|github\.com)/i;
const CONTACT_LABEL =
  /^(e-?mail|phone|mobile|cell|tel|telephone|address|location|linkedin|github|website|portfolio)\s*:?$/i;
const BETWEEN_DETAILS = /\s*[|•·∙⋅◦▪◆♦❖\t]\s*/;
/** Small pictures before a detail (an envelope, a phone): icon fonts and emoji. */
const ICONS = /[\uE000-\uF8FF\u2600-\u27BF\u{1F300}-\u{1FAFF}]\uFE0F?/gu;

/** A label under one role ("Key achievements:"), not a section of its own. */
const ROLE_LABEL =
  /^(key |main |selected )?(achievements|accomplishments|responsibilities|technologies|projects)$/i;
const LABELLED = /^\p{L}[^:.,\d]{2,30}:(\s|$)/u;
const DEGREE = /\b(b|m)\.?\s?(a|s|sc|eng|tech)\b\.?|\bph\.?d\b|bachelor|master|diploma/i;
const PAGE_NUMBER = /^(page\s+)?\d{1,2}(\s*(of|\/)\s*\d{1,2})?$/i;
const FILE_TITLE = /^(r[ée]sum[ée]|curriculum vitae|cv)$/i;
/** A line that ends mid-phrase: the next one goes on with it. */
const UNFINISHED =
  /([,&/(–-]|\b(a|an|and|as|at|by|for|from|in|into|of|on|or|per|the|to|via|with))$/i;

const wordsOf = (text: string) => text.split(/\s+/).filter(Boolean);
const isContact = (line: string) => CONTACT.test(line.replace(ALL_DATES, ' '));
const isDatesOnly = (line: string) =>
  DATES.test(line) && !/[\p{L}\p{N}]/u.test(line.replace(ALL_DATES, ''));
const startsWithVerb = (line: string) =>
  /^\p{Lu}/u.test(line) && ACTION_VERBS.has(line.split(/[\s,]/)[0]?.toLowerCase() ?? '');

function isHeading(line: string): boolean {
  const bare = bareHeading(line);
  // "• Languages" is an item of a list; "■ EDUCATION" is a heading.
  if (BULLET.test(line) && bare !== bare.toUpperCase()) return false;
  if (isKnownHeading(bare)) return true;
  // One short word in capitals is a skill or a company (SQL, NASA), not a heading.
  return isCapitals(bare) && !/^\p{Lu}{3,5}$/u.test(bare) && !BULLET.test(line);
}

/** What a person did, with its bullet mark lost: a sentence, not a role or a company. */
function isSentence(line: string): boolean {
  const words = wordsOf(line).length;
  if (words < 5 || HAS_RANGE.test(line)) return false;
  if (startsWithVerb(line) || /[.;]$/.test(line)) return true;
  return words >= 10 && !isJobTitle(line);
}

/** Whether `line` goes on with `before`, a line the page's width broke. */
function goesOn(before: string, line: string): boolean {
  if (/[.!?:;]$/.test(before) || isDatesOnly(line) || HAS_RANGE.test(line)) return false;
  if (UNFINISHED.test(before)) return true;
  if (/^\p{Ll}+(?!\p{Lu})\b/u.test(line) || /^[(&$€£%\d]/.test(line)) return true;
  return before.length >= 60 && /\.$/.test(line);
}
const joinLines = (before: string, line: string) =>
  /\p{L}[-/]$/u.test(before) ? `${before}${line}` : `${before} ${line}`;

const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const isNameLike = (line: string) =>
  /^\p{Lu}[\p{L}.'’-]*( \p{Lu}[\p{L}.'’-]*){1,3}$/u.test(line) &&
  !isJobTitle(line) &&
  !isKnownHeading(bareHeading(line));

/**
 * Where the name is, when a side column comes first (contact details or skills): the line that
 * matches the email address, or one just above a job title before any role. -1: not found.
 */
function nameAt(lines: readonly string[]): number {
  const first = lines[0] ?? '';
  if (!isHeading(first) && !isContact(first)) return 0;
  // A name in capitals with its details below ("ANA DÍAZ") is a name.
  if (!isKnownHeading(bareHeading(first)) && !isContact(first)) return 0;
  const inline = first.split(CONTACT_START)[0] ?? '';
  if (inline !== first && /^\p{Lu}/u.test(inline)) return 0;
  const local = fold(/([^\s@|]+)@/.exec(lines.join('\n'))?.[1] ?? '');
  const matches = (line: string) =>
    fold(line)
      .split(/[^\p{L}]+/u)
      .some((part) => part.length >= 3 && local.includes(part));
  const byEmail = lines.findIndex((line) => isNameLike(line) && matches(line));
  if (byEmail >= 0) return byEmail;
  const work = lines.findIndex((l) => isHeading(l) && kindOf(bareHeading(l)) === 'entries');
  return lines.slice(0, work < 0 ? lines.length : work).findIndex((line, i) => {
    const next = lines[i + 1] ?? '';
    return isNameLike(line) && isJobTitle(next) && !isSentence(next) && !DATES.test(next);
  });
}

/** "SKILLS: Java, SQL" as a heading and its line; anything else as it is. */
function splitInline(line: string, kind: SectionKind): string[] {
  const [, label = '', content = ''] = /^([^:]{4,40}):\s+(.+)$/.exec(line) ?? [];
  if (!content || kind === 'skills' || !isKnownHeading(label)) return [line];
  if (ROLE_LABEL.test(label) && kind === 'entries') return [line];
  const capitals = label === label.toUpperCase();
  const plain =
    kind !== 'entries' && /^((technical|key|core) )?(skills|languages|interests)$/i.test(label);
  return capitals || plain ? [label, content] : [line];
}

/** The text's lines, tidied: no page numbers, a bullet mark on a line of its own joined to its text. */
function linesOf(text: string): string[] {
  const lines: string[] = [];
  let mark = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw
      .replace(/[^\S\t]+/g, ' ')
      .replace(/ ?\t[\t ]*/g, '\t')
      .trim();
    if (!line || (!mark && PAGE_NUMBER.test(line))) continue;
    if (BULLET_ALONE.test(line)) {
      mark = true;
      continue;
    }
    // A ruled line ("=======") says nothing.
    if (!/[\p{L}\p{N}]/u.test(line)) continue;
    lines.push(mark && !BULLET.test(line) ? `• ${line}` : line);
    mark = false;
  }
  if (lines.length > 1 && FILE_TITLE.test(bareHeading(lines[0] ?? ''))) lines.shift();
  return lines;
}

/** The name's line: the name, and what a one-line header has after it. */
function splitName(line: string): string[] {
  const [name = '', ...details] = line.split(BETWEEN_DETAILS).filter(Boolean);
  const [bare = '', contact] = name.split(CONTACT_START);
  const rest = contact ? [name.slice(bare.length).trim(), ...details] : details;
  const titled = /^(.+?)(?:\s+[–—-]\s+|,\s+)(.+)$/.exec(bare);
  return titled?.[1] && titled[2] && isJobTitle(titled[2]) && !isJobTitle(titled[1])
    ? [titled[1], titled[2], ...rest]
    : [bare.trim(), ...rest];
}

interface Parts {
  name: string;
  /** Before the first section, and any contact section, in order. */
  header: string[];
  /** From the first section on. */
  body: string[];
}

function partsOf(lines: readonly string[]): Parts {
  const at = nameAt(lines);
  const [name = '', ...beside] = at < 0 ? [''] : splitName(lines[at] ?? '');
  const isStart = (line: string, i: number, all: readonly string[]) => {
    if (!isHeading(line)) return false;
    const bare = bareHeading(line);
    if (isKnownHeading(bare)) return true;
    // In capitals above the contact details, or a job title: the headline, not a section.
    const known = all.findIndex((l) => isHeading(l) && isKnownHeading(bareHeading(l)));
    const details = all.slice(i + 1, known < 0 ? undefined : known).some(isContact);
    return !details && !isJobTitle(bare);
  };
  const after = lines.slice(at + 1).flatMap((line) => splitInline(line, 'other').slice(0, 1));
  const found = after.findIndex(isStart);
  const start = found < 0 ? lines.length : at + 1 + found;
  const header = [...beside, ...lines.slice(at + 1, start)];
  const body: string[] = [];
  let kind: SectionKind = 'other';
  // What came before the name (a side column), then the rest; a contact section joins the header.
  const from = Math.max(at, 0);
  for (const [i, whole] of [...lines.slice(0, from), ...lines.slice(start)].entries()) {
    for (const line of splitInline(whole, kind)) {
      if (isHeading(line) && isKnownHeading(bareHeading(line))) {
        kind = kindOf(bareHeading(line));
        if (kind === 'contact') continue;
      } else if (kind === 'contact' && isHeading(line)) kind = 'other';
      const loose = body.length === 0 && i < from && !isHeading(line);
      (kind === 'contact' || loose ? header : body).push(line);
    }
  }
  return { name, header, body };
}

function headerBlocks(name: string, lines: readonly string[]): ResumeBlock[] {
  const headline: string[] = [];
  const contact: string[] = [];
  const summary: string[] = [];
  let label = '';
  for (const line of lines) {
    const plain = line.replace(BULLET, '').replace(ICONS, '|');
    const bare = plain.replace(/^[|\s]+|[|\s]+$/g, '');
    if (!bare) continue;
    const last = summary.at(-1);
    if (last !== undefined && !isContact(bare) && goesOn(last, bare)) {
      summary[summary.length - 1] = joinLines(last, bare);
    } else if (CONTACT_LABEL.test(bare)) {
      label = bare.replace(/\s*:?$/, ': ');
    } else if (label || (isContact(bare) && !/[.!]$/.test(bare))) {
      for (const part of `${label}${bare}`.split(BETWEEN_DETAILS).filter(Boolean)) {
        const title = headline.length === 0 && isJobTitle(part) && !isContact(part);
        (title ? headline : contact).push(part);
      }
      label = '';
    } else if (
      wordsOf(bare).length >= 8 &&
      (/[.!]$/.test(bare) || (bare.length >= 60 && !bare.includes('|')))
    ) {
      // A summary with no heading of its own.
      summary.push(bare);
    } else if (
      !isJobTitle(bare) &&
      (/^[\p{L} .'’-]+, \p{Lu}{2}( \d{5})?$/u.test(bare) ||
        ((headline.length > 0 || contact.length > 0) &&
          wordsOf(bare).length <= 6 &&
          /^[\p{L}\d .'’-]+(, [\p{L}\d .'’-]+)+$/u.test(bare)))
    ) {
      contact.push(bare);
    } else headline.push(bare);
  }
  if (label) contact.push(label.trim());
  const line = (text: string): ResumeBlock => ({ kind: 'line', text });
  const details = contact.length > 0 ? [line(contact.join(' | '))] : [];
  const titles = headline.map(line);
  return [
    ...(name ? [{ kind: 'name', text: name } as const, ...titles, ...details] : details),
    ...(name ? [] : titles),
    ...summary.map((text): ResumeBlock => ({ kind: 'paragraph', text })),
  ];
}

export function templateBlocks(text: string): ResumeBlock[] {
  const lines = linesOf(text);
  if (lines.length === 0) return [];
  const { name, header, body } = partsOf(lines);
  const blocks = headerBlocks(name, header);

  let kind: SectionKind = 'other';
  /** Whether Skills was written in capitals: then "Languages" in it is a group, not a section. */
  let capitals = false;
  /** Dates written above their role, until it comes. */
  let dates = '';
  const last = () => blocks.at(-1);
  /** An entry's place and dates: on one line, however many the file had. */
  const meta = (value: string) => {
    const previous = last();
    if (previous?.kind === 'meta') previous.text += ` | ${value}`;
    else blocks.push({ kind: 'meta', text: value });
  };
  const entry = (value: string) => {
    blocks.push({ kind: 'entry', text: value });
    if (dates) meta(dates);
    dates = '';
  };

  for (let i = 0; i < body.length; i++) {
    const raw = body[i] ?? '';
    const line = raw.replaceAll('\t', ' ');
    const next = body[i + 1]?.replaceAll('\t', ' ') ?? '';
    const previous = last();
    const entries = kind === 'entries' || kind === 'education';
    const bare = bareHeading(line);

    if (isHeading(line)) {
      const known = isKnownHeading(bare);
      const underRole = previous?.kind === 'entry' || previous?.kind === 'meta';
      // A company, a school or a role in capitals, with its dates or its role below.
      const role =
        !known &&
        entries &&
        (isJobTitle(bare) ||
          bare.includes(',') ||
          isDatesOnly(next) ||
          (DATES.test(next) && !isSentence(next)) ||
          (isJobTitle(next) && !isSentence(next) && !BULLET.test(next)));
      const group =
        kind === 'skills' && capitals && bare !== bare.toUpperCase() && next.includes(',');
      const listed = !known && kind === 'skills' && /[,/]/.test(bare);
      if (group) {
        blocks.push({ kind: 'skills', group: bare, items: next });
        i++;
        continue;
      }
      if (kind === 'entries' && underRole && ROLE_LABEL.test(bare) && bare !== bare.toUpperCase()) {
        blocks.push({ kind: 'paragraph', text: line });
        continue;
      }
      if (!role && !listed) {
        if (dates) blocks.push({ kind: 'paragraph', text: dates });
        dates = '';
        blocks.push({ kind: 'heading', text: headingText(line) });
        kind = kindOf(bare);
        capitals = bare === bare.toUpperCase();
        continue;
      }
    }
    if (BULLET.test(line)) {
      blocks.push({ kind: 'bullet', text: line.replace(BULLET, '') });
      continue;
    }
    if (
      (previous?.kind === 'bullet' || (previous?.kind === 'paragraph' && kind !== 'skills')) &&
      goesOn(previous.text, line)
    ) {
      previous.text = joinLines(previous.text, line);
      continue;
    }
    if (kind === 'skills') {
      if (previous?.kind === 'skills' && /,$/.test(previous.items)) {
        previous.items += ` ${line}`;
        continue;
      }
      const [, group, items] =
        /^([^:\t]{1,40})\t(.+)$/.exec(raw) ?? /^([^:]{1,40}):\s*(.+)$/.exec(line) ?? [];
      // In a table, a group's cell comes before its items' cell.
      const cell = !items && !line.includes(',') && wordsOf(line).length <= 3 && next.includes(',');
      if (cell && !next.includes(':') && !isHeading(next)) {
        blocks.push({ kind: 'skills', group: line.replace(/:$/, ''), items: next });
        i++;
        continue;
      }
      if (group && items) {
        blocks.push({
          kind: 'skills',
          group: group.trim(),
          items: items.replaceAll('\t', ' ').trim(),
        });
        continue;
      }
    }
    if (entries) {
      // "Duties:" or "Tools: React, Go": about the role above, not a role.
      if (kind === 'entries' && previous?.kind !== 'heading' && LABELLED.test(line)) {
        blocks.push({ kind: 'paragraph', text: line });
        continue;
      }
      const underEntry = previous?.kind === 'entry';
      if (kind === 'entries' && !dates && isSentence(line)) {
        blocks.push({ kind: 'bullet', text: line });
        continue;
      }
      // Dates under an entry are its meta line, unless it has its own.
      if (
        DATES.test(line) &&
        (underEntry || previous?.kind === 'meta') &&
        !DATES.test(previous.text)
      ) {
        meta(line);
        continue;
      }
      if (isDatesOnly(line)) {
        dates = line;
        continue;
      }
      const short = !DATES.test(line) && wordsOf(line).length <= 8 && !DEGREE.test(line);
      // The company, the school or the place, on a line between the role and its dates or bullets.
      const nextDates = DATES.test(next) && !isSentence(next) && !BULLET.test(next);
      if (
        short &&
        ((underEntry && nextDates && !isJobTitle(next)) ||
          (previous?.kind === 'meta' && BULLET.test(next)))
      ) {
        meta(line);
        continue;
      }
      // The place and dates set at the right of the role.
      const [, role, beside] = /^([^\t]*\p{L}[^\t]*)\t(.+)$/u.exec(raw) ?? [];
      if (role && beside && DATES.test(beside) && !DATES.test(role)) {
        entry(role);
        meta(beside.replaceAll('\t', ' | '));
        continue;
      }
      const [, before, trailing] = DATES_LAST.exec(line) ?? [];
      const [, leading, after] = DATES_FIRST.exec(line) ?? [];
      if (before && trailing) {
        entry(before.trim());
        meta(trailing);
      } else if (leading && after) {
        entry(after);
        meta(leading);
      } else entry(line);
      continue;
    }
    blocks.push({ kind: 'paragraph', text: line });
  }
  if (dates) blocks.push({ kind: 'paragraph', text: dates });
  return blocks;
}

/** Dates in a rail beside their role, read across: "2022 – Present • Built the …" on one line. */
const hasBulletBeside = (text: string) =>
  [...text.matchAll(/\S\s*[•●▪]\s*(\p{Lu}.*)/gu)].some((found) => startsWithVerb(found[1] ?? ''));

/** A résumé of fewer words than this may well have most of them in one section. */
const ENOUGH_WORDS = 120;
/** One part holding more than this share of the words: the others' headings were not found. */
const MOST = 0.9;

/**
 * #912: what the reader could not do with this résumé, so the page can say so: split it into
 * `sections` (fewer than two headings, almost everything in one part, or two columns read across),
 * or find the `name`. Null when it reads well. Worked out from the blocks, so it goes away as the
 * person corrects the text.
 */
export function readingProblem(blocks: readonly ResumeBlock[]): 'sections' | 'name' | null {
  if (blocks.length === 0) return null;
  const words: number[] = [0];
  let across = 0;
  let headings = 0;
  for (const block of blocks) {
    const text = block.kind === 'skills' ? `${block.group}: ${block.items}` : block.text;
    if (block.kind === 'heading') {
      headings++;
      words.push(0);
      if (isTwoHeadings(text)) across += 2;
    } else {
      if (hasHeadingBeside(text) || hasBulletBeside(text)) across++;
      words[words.length - 1] = (words.at(-1) ?? 0) + wordsOf(text).length;
    }
  }
  const all = words.reduce((sum, n) => sum + n, 0);
  if (headings < 2 || across >= 2) return 'sections';
  if (all >= ENOUGH_WORDS && Math.max(...words) > all * MOST) return 'sections';
  const name = blocks[0]?.kind === 'name' ? blocks[0].text : '';
  return /\p{L}/u.test(name) && wordsOf(name).length <= 6 && !isContact(name) ? null : 'name';
}

/** The blocks back as plain text, headings in capitals and bullets marked: for the editor. */
export function templateText(blocks: readonly ResumeBlock[]): string {
  const out: string[] = [];
  for (const block of blocks) {
    // A heading an ATS knows stays as written (it is found again); any other goes in capitals.
    if (block.kind === 'heading')
      out.push('', isKnownHeading(block.text) ? block.text : block.text.toUpperCase());
    else if (block.kind === 'bullet') out.push(`• ${block.text}`);
    else if (block.kind === 'skills') out.push(`${block.group}: ${block.items}`);
    else out.push(block.text);
  }
  return out.join('\n').trim();
}

const FIRST = { 'education-first': 'education', 'skills-first': 'skills' } as const;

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
  const kind = (s: ResumeBlock[]) => (s[0]?.kind === 'heading' ? kindOf(s[0].text) : 'other');
  const moved = sections.filter((s) => kind(s) === FIRST[order]);
  const summary = sections.filter((s) => kind(s) === 'summary');
  const rest = sections.filter((s) => !moved.includes(s) && !summary.includes(s));
  return [...header, ...summary.flat(), ...moved.flat(), ...rest.flat()];
}
