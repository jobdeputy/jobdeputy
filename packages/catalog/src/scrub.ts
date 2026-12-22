/**
 * #381 (docs/flows/catalog.md, "Descriptions"): recruiters' personal data is removed from a
 * description before the catalog stores it. Nobody needs it from us: the apply link goes to the
 * employer.
 *
 * The level (#517, confirmed by the maintainer on 2026-12-12): a name goes when the text gives it a
 * contact or reporting role (whom to write to, the recruiter, the hiring manager, the person
 * the role reports to, whoever posted the job, a sign-off's or a signature's name), never every
 * name. Company, product and place names stay (`Contact: New York, NY`, "Reach out to Jordan
 * Valley Medical"), and so do office and business addresses: they are the employer's data, not
 * a person's.
 *
 * Removed:
 *
 * - email addresses, also spelled out or bracketed (`jane [at] example [dot] com`, `jane at
 *   example dot com`, `jane{at}example.com`, `jane[@]example.com`, `jane@example[.]com`, `(ät)`,
 *   `[arobase]`, `jane @ example . com`, `jane%40example.com`, `jane&#64;…`), and `jane at
 *   example.com` after a word that asks the reader to write ("Write to", "Email:");
 * - phone numbers: 10 to 15 digits with the usual separators (any Unicode hyphen), 8 and more
 *   after a `+`, a `00` prefix or a bracketed area code, and 7 and more after a phone's label
 *   ("Tel:", "Ruf an:", "Mobil:", "Appelez le", "Llámanos al", "電話:", "Call Jane on");
 *   `415/555/0100`, and a toll-free number in letters after a label (`1-800-FLOWERS`). Fewer
 *   digits, a currency sign, an ID's or a place's label or a figure's word before (`Req ID
 *   2026-104233`, "Room", "revenue grew to"), a unit after ("units"), a date, an IBAN, or digits
 *   joined to a word or a link's path are not phone numbers: pay, years, codes and requisition
 *   numbers stay;
 * - links to a person's profile or chat (LinkedIn's `/in/` and `/pub/`, `lnkd.in`, Calendly,
 *   `t.me`, `wa.me`), `mailto:` or `tel:` links, and a social `@handle` next to a social or
 *   contact word ("Twitter: @jane", "follow our recruiter", "@jane.doe on Instagram");
 * - a sentence that names a person in a contact or reporting role: "contact Jane Doe",
 *   "Recruiter: Jane Doe" (also lowercase, `recruiter: jane doe`; with particles, "Jane van der
 *   Berg"; and in German, Spanish, French, Italian, Portuguese and Dutch: "Ansprechpartner:",
 *   "Contacto:", "Personne à contacter :", "Referente:", "Contato:", "Contactpersoon:"), "Attn:",
 *   "Supervisor:", "Manager:", "reach out to Priya", "email / message / ask / write to / get in
 *   touch with / speak to Jane Doe", "Questions? Call Jane Doe.", "can be sent / addressed to
 *   Jane Doe", "your recruiter is Jane Doe", "your manager will be Jane Doe", "your recruiter,
 *   Jane Doe,", "Jane Doe, our recruiter,", "Jane Doe (Recruiter)", "you will report (directly)
 *   to Jane Doe", "reports to the CEO, Jane Doe", "Posted by Jane Doe". In a sentence of more
 *   than 300 characters only the words and the name go;
 * - a label on its own line and the name on the next ("Recruiter:" then "Jane Doe"), a
 *   sign-off's name and title ("Best," then "Jane Doe"), a signature with no contact data ("Jane
 *   Doe" over "Senior Recruiter", `Jane Doe | Senior Recruiter`), up to two title or sign-off
 *   lines above a line that lost an email or phone (and a name there when a title stood between
 *   or the line held a person's own email, link or handle: over a bare phone it may be the
 *   company's), a name or title under one, and what is left of such a line when it holds only
 *   names and titles (`Jane Doe | Recruiter |`).
 *
 * A team's or a role's name ("contact Human Resources", "report to the VP of Engineering",
 * "Reports to: Controller") stays. A line left with nothing but a label ("Email:") goes too.
 * Fullwidth forms (U+FF01 to U+FF5E) are read as their ASCII letters, digits and signs, `﹫` as
 * `@`, no-break spaces as spaces, and soft hyphens and zero-width characters are dropped; the
 * text is stored so. Plain text in, plain text out, never longer than what came in. No AI and no
 * network. Every pattern is bounded, so a hostile text cannot make it slow.
 *
 * A name is read in any form: in capitals (`JANE DOE`), with initials (`J. Doe`), in quotes,
 * surname first (`Doe, Jane`), in another script (`担当者: 山田太郎`), and digits of any script are
 * read, and stored, as 0 to 9. Beside a removed email or phone a name of two words goes even if it
 * may be a company's. Links to a page on a personal network (`twitter.com/…`) go, a company's too:
 * whose it is cannot be told.
 *
 * The parts: `scrub-data.ts` (emails, phones, links), `scrub-people.ts` and `scrub-roles.ts` (the
 * two readers of names), `scrub-words.ts` (the word lists). Scrubbing a scrubbed text changes
 * nothing, so a text stored by an earlier version may be scrubbed again when it is read.
 *
 * Known gaps (`KNOWN_GAPS` in `scrub-517-names.test.ts`): where the words may as well name a
 * company or a product ("Follow …", "Connect with …"), a name whose first name is not in
 * `FIRST_NAMES`; an address written backwards.
 * A company named like a person that is not in `NOT_PEOPLE`, and "Austin" and other cities that
 * are also first names after "report to", are taken as people.
 */

import {
  ACCOUNT,
  ASKED_AT_EMAIL,
  BRACKETED_DOMAIN_EMAIL,
  DASHED_EMAIL,
  DOTTED_AT_EMAIL,
  EMAIL,
  HANDLE,
  LETTERS_EMAIL,
  MAIL_OR_TEL,
  PROFILE,
  RECRUITERS_PAGE,
  removePhones,
  SOCIAL_AFTER,
  SOCIAL_BEFORE,
  SOCIAL_PROFILE,
  SPACED_AT_EMAIL,
  SPACED_EMAIL,
  SPELLED_EMAIL,
  WORDS_EMAIL,
} from './scrub-data.js';
import {
  cutContacts,
  isHiringTitle,
  isNameLine,
  LABEL_ONLY,
  labelsNextLine,
  NAME_LINE,
  namesAndTitlesOnly,
  namesContact,
  SIGN_OFF,
  TITLE_LINE,
  unshout,
} from './scrub-people.js';
import { cutBeside, isPersonName, onlyPeople } from './scrub-roles.js';

/** A contact line longer than this is a paragraph, not a line about one person. */
const CONTACT_LINE_CHARS = 300;

/** An at sign, in any of the ways the email patterns read one: most lines hold none. */
const MAY_HOLD_AN_EMAIL =
  /@|%40|&#|&commat|(?<!\p{L})(?:at|ät|arobase|arroba|chiocciola|zavin[aá][cč]|małpa|malpa|kukac)(?!\p{L})|[[(]a[\])]/iu;

/** Stands where contact data was, until the names beside it are gone too. A private-use character. */
const MARK = '\uE000';

/** A digit of any script as 0 to 9: Unicode gives each script its ten in a row, from its zero. */
function asciiDigit(char: string): string {
  const code = char.codePointAt(0) ?? 0;
  let zero = code;
  while (code - zero < 9 && /\p{Nd}/u.test(String.fromCodePoint(zero - 1))) zero -= 1;
  return String(code - zero);
}

/**
 * The text as the scrubber reads it, and stores it: fullwidth ASCII (U+FF01 to U+FF5E) as ASCII
 * (`ｊａｎｅ＠…`, `４１５`), the small at sign `﹫` as `@`, an ideographic full stop between Latin
 * letters as `.` (`acme。com`), and no-break and narrow spaces as spaces (`415 555 0100`). Soft
 * hyphens and zero-width characters, which only hide what they split (`jane​@…`), go. Never
 * longer.
 */
function normalise(text: string): string {
  const read = text
    .replace(
      /\uE000|\u034F|[\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/gu,
      '',
    )
    .replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/gu, ' ')
    .replace(/\uFE6B/gu, '@')
    .replace(/(?<=[A-Za-z0-9])\u3002(?=[A-Za-z]{2})/gu, '.')
    .replace(/[\uFF01-\uFF5E]/gu, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    // Letters and digits in circles or a mathematical face, and the digits of other scripts,
    // read as plain ones (`𝟒𝟏𝟓`, `ⓙane@…`, `٤١٥`).
    .replace(/[\u24B6-\u24E9\u{1D400}-\u{1D7FF}]/gu, (char) => char.normalize('NFKC'))
    .replace(/(?![0-9])\p{Nd}/gu, asciiDigit)
    // A recruiter's initials in LinkedIn's own tag (`#LI-JD1`; `#LI-Remote` says something).
    .replace(/(?<![\p{L}\p{N}])#LI-[A-Z]{2,3}\d{0,3}(?![\p{L}\p{N}])/gu, '')
    // A labelled phone broken over two lines after its area code ("Phone: 415" / "555-0100").
    .replace(
      /(?<=(?<![\p{L}\p{N}])(?:phone|tel|telephone|mobile|cell|call)[^\n\p{L}\d]{0,4}(?:\+?1[ .-]?)?\(?\d{3}\)?)\n(?=\d{3}[ .-]\d{4}(?!\d))/giu,
      '-',
    );
  if (!read.includes('@')) return read;
  // An address broken over two lines at its @ is one address: a line that is only its local
  // part over `@example.com` (`jane.doe<br>@example.com`), or a line ending in its `@`. A line
  // of words over an `@handle.co` keeps its words ("Follow us on Instagram").
  return read.replace(
    /(?<=(?:^|\n)[\p{L}\p{N}._%+-]{1,64})\n@(?=[\p{L}\p{N}-]{1,63}\.\p{L})|(?<=[\p{L}\p{N}._%+-])@\n(?=[\p{L}\p{N}-]{1,63}\.\p{L})/gu,
    '@',
  );
}

/** Where a sentence ends: not after a title ("Dr. Priya Sharma", "St. Clair"). */
const SENTENCE_END =
  /(?<=(?<!\b(?:Dr|Mr|Mrs|Ms|Mx|Prof|St|Jr|Sr|Asst|Assoc|Mt|Ft|Hr|Fr|Mme|Dott|Sig|Tel|Tél|Ph|Mob|Ext|Nr|No)|(?<![\p{L}\p{N}'’])\p{Lu})[.!?])\s+/u;

/**
 * Lines that go because of the lines around them: a contact label alone on its line and the
 * name on the next non-blank line ("Recruiter:" / "Jane Doe", a table's cells), or a sign-off
 * and its writer's name ("Regards," / "Jane Doe"). The label line goes too; the sign-off stays.
 */
function namedAcrossLines(lines: readonly string[]): Set<number> {
  const drop = new Set<number>();
  const nextFilled = (index: number) => {
    let next = index + 1;
    while (
      next < lines.length &&
      next <= index + 2 &&
      /^\s*$|^\s*\((?:she|he|they)\/\p{L}+\)\s*$/iu.test(lines[next] ?? '')
    )
      next += 1;
    return next;
  };
  for (const [index, line] of lines.entries()) {
    const trimmed = line.trim();
    if (trimmed.length > 60) continue;
    // A signature with no contact data: a name over a recruiter's title ("Jane Doe" / "Senior
    // Recruiter"), or a name and a title on one line ("Jane Doe | Senior Recruiter").
    if (namesAndTitlesOnly(trimmed, true)) {
      drop.add(index);
      continue;
    }
    const below = unshout(lines[nextFilled(index)]?.trim() ?? '');
    if (isHiringTitle(below) && isNameLine(trimmed)) {
      drop.add(index);
      continue;
    }
    if (signedInLine(trimmed)) {
      drop.add(index);
      continue;
    }
    const labelled = labelsNextLine(trimmed);
    if (!labelled && !SIGN_OFF.test(trimmed)) continue;
    const next = nextFilled(index);
    if (next >= lines.length || !isNameLine(lines[next], !labelled)) continue;
    drop.add(next);
    if (labelled) drop.add(index);
  }
  return drop;
}

/** "Kind regards, Jane Doe": a sign-off and its writer on one line. */
function signedInLine(line: string): boolean {
  const comma = /^([^,!.]{3,40})[,!.]\s*(?=\p{Lu})/u.exec(line);
  // "We look forward to your application! Rosa": here only, where a first name must follow. On a
  // line of its own it stands over headings and the company's name.
  const signs = (words: string) =>
    SIGN_OFF.test(words) || /^(?:we |i )?look forward to your application$/iu.test(words);
  if (comma === null || !signs(comma[1] ?? '')) return false;
  // "Best, Brightest": only a sign-off that is nothing else takes any name of two words.
  const surely = /regards|sincerely|yours|grüß|saludo|cordial|saluti/iu.test(comma[1] ?? '');
  const rest = line.slice(comma[0].length);
  return onlyPeople(unshout(rest), !surely) || (surely && namesAndTitlesOnly(rest, true));
}

/**
 * A line of labelled parts ("Location: Austin | Recruiter: Jane Doe | Type: Full-time") without
 * the parts that name whom to contact; `undefined` when what is left is not all labelled parts.
 */
function withoutNamedParts(line: string): string | undefined {
  const parts = line.split(/\s?[|;•\t]\s?/u);
  if (parts.length < 2) return undefined;
  const kept = parts.filter((part) => !namesContact(part));
  if (kept.length === 0 || kept.length === parts.length) return undefined;
  if (!kept.every((part) => /^\s*\p{L}[\p{L} -]{1,30}: ?\S/u.test(part))) return undefined;
  const left = kept.join(' | ').trim();
  return namesContact(left) ? undefined : left;
}

/** A line above a contact line that is its writer's: a title or a sign-off, or a name. */
const titleAbove = (line: string | undefined) => {
  const trimmed = line?.trim() ?? '';
  return trimmed !== '' && (TITLE_LINE.test(unshout(trimmed)) || SIGN_OFF.test(trimmed));
};
const nameAbove = (line: string | undefined) => {
  const trimmed = line?.trim() ?? '';
  return trimmed !== '' && isNameLine(trimmed);
};
/** A line that is only a person's name, by its first name alone. */
const knownName = (line: string | undefined) =>
  line?.includes(' ') === true && onlyPeople(unshout(line.trim()), true);
/** An email whose local part is a team's, not a person's (`jobs@`, `careers@`). */
const TEAM_MAILBOX =
  /^(?:jobs?|careers?|hr|hiring|recruit(?:ing|ment)?|talent|info|hello|contact|apply|applications?|people|team|support|admin|office|work|join(?:us)?)$/iu;

/** The description with recruiters' personal data removed. */
export function scrubPersonalData(text: string): string {
  /** Lines (by index) whose contact data went: a name or title right under them goes too. */
  let signature = 0;
  /** A name stood just above (a dropped contact line, or a name line): a title may follow. */
  let named = false;
  const all = normalise(text).split('\n');
  const across = namedAcrossLines(all);
  const out: string[] = [];
  /**
   * A line lost an email or phone: up to two name, title or sign-off lines above it go. A name
   * goes only when the line held a person's data (a person's email, a profile, a handle) or a
   * title stood between, or when it starts with a common first name: over a bare phone another
   * name may be the company's ("Acme Robotics").
   */
  const dropAbove = (person: boolean) => {
    let titled = false;
    for (let count = 0; count < 2; count += 1) {
      if (titleAbove(out.at(-1))) titled = true;
      else if (!((person || titled) && nameAbove(out.at(-1))) && !knownName(out.at(-1))) break;
      out.pop();
    }
  };
  for (const [index, whole] of all.entries()) {
    let original = whole;
    if (across.has(index)) {
      signature = 2;
      named = true;
      continue;
    }
    // A blank line holds nothing, and ends a signature.
    if (original.trim() === '') {
      signature = 0;
      out.push(original);
      continue;
    }
    // Under a line whose contact data went, a recruiter's title, or a name with one right under
    // it (a signature: "Email: …", "Jane Doe", "Talent Acquisition Partner"); a heading stays.
    if (signature > 0) {
      const trimmed = original.trim();
      const titled = (line: string | undefined) => isHiringTitle(unshout(line?.trim() ?? ''));
      if (named && titled(trimmed)) {
        signature -= 1;
        named = false;
        continue;
      }
      if (
        knownName(trimmed) ||
        (NAME_LINE.test(trimmed) && isPersonName(trimmed) && titled(all[index + 1]))
      ) {
        signature -= 1;
        named = true;
        continue;
      }
      signature = 0;
    }
    const parts = original.length <= CONTACT_LINE_CHARS && withoutNamedParts(original);
    if (parts) original = parts;
    if (original.length <= CONTACT_LINE_CHARS && namesContact(original)) {
      // A line of one sentence goes, and a title right under it; of more, only the sentences
      // that name whom to contact.
      if (original.split(SENTENCE_END).length === 1) {
        signature = 2;
        named = true;
        continue;
      }
    }
    // Its sentences that name whom to contact go ("Must have 5+ years. Contact Austin." keeps
    // the first); in one too long to be about one person, only the keyword and the name.
    const sentences = original.split(SENTENCE_END);
    let cut = false;
    const keptSentences: string[] = [];
    for (const sentence of sentences) {
      if (sentence.length > CONTACT_LINE_CHARS) {
        const shorter = cutContacts(sentence);
        if (shorter !== sentence) cut = true;
        keptSentences.push(shorter);
      } else if (!namesContact(sentence)) keptSentences.push(sentence);
    }
    // Untouched, a line keeps its own spacing.
    let line =
      keptSentences.length === sentences.length && !cut ? original : keptSentences.join(' ');
    // A contact sentence went: a title right under it goes too.
    if (keptSentences.length < sentences.length || cut) {
      signature = 2;
      named = true;
    }
    // The whole line names one, though no sentence of it does alone ("Contact: Jane St. Clair"):
    // it goes.
    if (
      keptSentences.length === sentences.length &&
      !cut &&
      original.length <= CONTACT_LINE_CHARS &&
      namesContact(original)
    ) {
      signature = 2;
      named = true;
      continue;
    }
    if (line.trim() === '' && original.trim() !== '') continue;
    let personal = false;
    /** The line held a person's own data: a person's email, a profile link, a handle. */
    let person = false;
    const strip = (pattern: RegExp) => {
      const next = line.replace(pattern, (data: string) => {
        const local = /^(?:mailto:)?([^@\s]+)@/iu.exec(data)?.[1];
        if (local === undefined || !TEAM_MAILBOX.test(local)) person = true;
        return MARK;
      });
      if (next !== line) personal = true;
      line = next;
    };
    strip(MAIL_OR_TEL);
    strip(PROFILE);
    strip(SOCIAL_PROFILE);
    strip(RECRUITERS_PAGE);
    strip(BRACKETED_DOMAIN_EMAIL);
    if (MAY_HOLD_AN_EMAIL.test(line)) {
      strip(EMAIL);
      strip(SPELLED_EMAIL);
      strip(SPACED_AT_EMAIL);
      strip(DOTTED_AT_EMAIL);
      strip(WORDS_EMAIL);
      strip(SPACED_EMAIL);
      strip(DASHED_EMAIL);
      strip(LETTERS_EMAIL);
    }
    strip(ACCOUNT);
    strip(ASKED_AT_EMAIL);
    const handles = line.replace(HANDLE, (handle: string, offset: number, whole: string) =>
      SOCIAL_BEFORE.test(whole.slice(Math.max(0, offset - 60), offset)) ||
      SOCIAL_AFTER.test(whole.slice(offset + handle.length, offset + handle.length + 30))
        ? MARK
        : handle,
    );
    if (handles !== line) {
      personal = true;
      person = true;
      line = handles;
    }
    const phones = removePhones(line, MARK);
    if (phones.found) {
      personal = true;
      line = phones.text;
    }
    if (!personal) {
      out.push(line);
      continue;
    }
    signature = 2;
    named = false;
    // The names right beside what went, then the marks themselves.
    const left = cutBeside(line, unshout(line, true), MARK)
      .replaceAll(MARK, '')
      .replace(/\(\s*\)|\[\s*\]|<\s*>/g, '')
      .replace(/ {2,}/g, ' ')
      .replace(/ ([,.;:!?)])/g, '$1')
      .trim();
    dropAbove(person);
    // A name its contact data stood after ("Recruiter: Jane Doe (jane@example.com)"), or only
    // names and titles ("Jane Doe | Recruiter |"), are seen once the data is gone.
    if (left.length <= CONTACT_LINE_CHARS && namesContact(left)) continue;
    if (LABEL_ONLY.test(left) || namesAndTitlesOnly(left)) continue;
    out.push(left);
  }
  return out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
