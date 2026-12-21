/**
 * The scrubber's contact data (`scrub.ts`): emails, phone numbers, links to a person, handles.
 */

/** Top-level domains a spelled-out address ends in ("dot com"). */
const TLDS =
  '(?:com|org|net|io|co|ai|dev|edu|gov|uk|in|de|fr|es|it|nl|ca|au|us|eu|app|tech|jobs|info|biz|me|careers|ie|ch|se|dk|fi|pl|jp|sg|br|mx|at|be|nz|za)';
/**
 * The last label is letters, so `react@18.2` (a package at a version) is no address. A dot may
 * be bracketed (`jane@example[.]com`, `(dot)`). It starts where a word starts, so a long run of
 * letters is not tried from each of its characters.
 */
const DOT = '(?:\\.|[[({<](?:\\.|dot)[\\])}>])';
export const EMAIL = new RegExp(
  `(?<![\\p{L}\\p{N}._%+-])[\\p{L}\\p{N}._%+-]{1,200}(?:@|%40|&#0{0,3}64;|&#[xX]0{0,3}40;)[\\p{L}\\p{N}-]{1,63}(?:${DOT}[\\p{L}\\p{N}-]{1,63}){0,7}${DOT}\\p{L}{2,63}(?![\\p{L}\\p{N}-])`,
  'giu',
);
/** `jane [at] example [dot] com`, `jane{at}example.com`: the brackets make it an address. */
// Spaced out, the dots must be spelled too ("experience (at) Amazon.com" is a sentence).
// `[@]`, `(ät)` (German) and `[arobase]` (French) are at signs too.
export const SPELLED_EMAIL =
  /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]{1,200}(?: ?[[({<] ?(?:at|ät|@|arobase) ?[\])}>] ?[\p{L}\p{N}-]{1,63}(?: ?[[({<] ?dot ?[\])}>] ?[\p{L}\p{N}-]{1,63}){1,8}|[[({<](?:at|ät|@|arobase)[\])}>][\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63}){1,8})/giu;
/** `jane dot doe at example dot com`: words only, ending in a domain's own ending. */
export const WORDS_EMAIL = new RegExp(
  `(?<![\\p{L}\\p{N}._%+-])[\\p{L}\\p{N}_%+-]{1,64}(?: dot [\\p{L}\\p{N}_%+-]{1,64}){0,3} at [\\p{L}\\p{N}-]{1,63}(?: dot [\\p{L}\\p{N}-]{1,63}){0,3} dot ${TLDS}(?![\\p{L}\\p{N}])`,
  'giu',
);
/** `jane @ example . com`: an at sign with spaces, and dots written tight or spaced both sides. */
export const SPACED_EMAIL = new RegExp(
  `(?<![\\p{L}\\p{N}._%+-])[\\p{L}\\p{N}._%+-]{1,64}(?: @ ?| ?@ )[\\p{L}\\p{N}-]{1,63}(?:(?:\\.| \\. )[\\p{L}\\p{N}-]{1,63}){0,3}(?:\\.| \\. )${TLDS}(?![\\p{L}\\p{N}-])`,
  'giu',
);
/** "Write to jane at example.com": a bare "at" is an address's only after a word asking to write. */
export const ASKED_AT_EMAIL = new RegExp(
  `(?<=\\b(?:write to|e-?mail(?: to)?|mail(?: to)?|courriel|contact|reach(?: out to)?|message|applications?|(?:cv|resume|résumé|application)s? to)[:\\s]{1,3})(?!(?:us|me|our|the|them|him|her|you|team|hr|jobs|careers)\\b)[\\p{L}\\p{N}._%+-]{1,64} (?:at|[[({<] ?(?:at|ät|@|arobase) ?[\\])}>]) [\\p{L}\\p{N}-]{1,63}(?:\\.[\\p{L}\\p{N}-]{1,63}){0,3}\\.${TLDS}(?![\\p{L}\\p{N}-])`,
  'giu',
);
export const PROFILE =
  /(?:https?:\/\/)?(?:[a-z]{2,3}\.)?(?:linkedin\.com\/(?:in|pub)\/|lnkd\.in\/|calendly\.com\/|t\.me\/|wa\.me\/)[^\s)\]]{1,200}/giu;
export const MAIL_OR_TEL = /\b(?:mailto|tel):[^\s)\]]{1,200}/giu;
/** A social `@handle` (not `@angular/core`, `react@18`): only after a social or contact word. */
export const HANDLE =
  /(?<![\p{L}\p{N}_.@/+&-])@[A-Za-z0-9_](?:[A-Za-z0-9_.]{0,28}[A-Za-z0-9_])?(?![\p{L}\p{N}_@/-])/gu;
export const SOCIAL_BEFORE =
  /(?:\b(?:twitter|instagram|insta|tiktok|threads|telegram|github|follow|dm|handle|ig|mastodon|bluesky|bsky|recruiter|reach|contact|ping|tweet|message)\b|\bx\s?:)[^\n]{0,40}$/iu;
/** After a handle: the network it is on ("@jane.doe on Instagram"). */
export const SOCIAL_AFTER =
  /^\s?(?:on|via|at)?\s?(?:instagram|twitter|tiktok|threads|telegram|github|mastodon|bluesky|x)\b/iu;
/** Every hyphen and dash a number may be written with, as a character class's inside. */
const DASHES = '\\u2010-\\u2015\\u2212\\uFE58\\uFE63-';
/**
 * A run of digits and separators that may be a phone number. Each part is bounded, so the match
 * cannot backtrack for long.
 */
const PHONE = new RegExp(
  `(?:\\+ ?)?(?:\\(\\d{1,5}\\) ?)?\\d{1,12}(?:[ .${DASHES}]{1,3}\\(?\\d{1,12}\\)?|(?<=\\))\\d{1,12}){0,6}`,
  'g',
);
/** A US number written with slashes (`415/555/0100`); a date has a part of one or two digits. */
const SLASHED_PHONE = /(?<![\d/])\d{3}\/\d{3}\/\d{4}(?![\d/])/g;
/** A toll-free number in letters (`1-800-FLOWERS`), taken only after a phone's label. */
const VANITY_PHONE =
  /(?<![\p{L}\p{N}])(?:\+?1[-. ])?8(?:00|33|44|55|66|77|88)[-. ](?=[A-Z0-9-]{0,8}[A-Z]{2})[A-Z0-9]{2,4}[-. ]?[A-Z0-9]{2,5}(?![\p{L}\p{N}])/gu;
/** An IBAN (`DE89 3704 0044 0532 0130 00`): its digits are no phone's. */
const IBAN = /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/g;
/** Before a number that is not a phone's: a currency sign, an ID's or a place's label. */
const NOT_A_PHONE_BEFORE =
  /(?:[$£€₹¥#]\s*|\b(?:inr|usd|eur|gbp|rs|revenue|funding|raised|valuation|volume|ticket|invoice|sku|part|version|id|req|ref|requisition|job|no|number|code|salary|pay|range|compensation|base|ctc|budget|stipend|isbn|room|suite|floor|unit|building|apt|iban|account|acct|swift|bic|routing|order|tracking|model|serial)\b[\s.:#-]*)$/iu;
/** A phone's own label just before the number ("Phone number:", "Mobile No."): a phone's. */
const PHONE_LABEL_BEFORE =
  /(?<![\p{L}\p{N}])(?:phone|tel|tél|telephone|téléphone|teléfono|telefon|telefono|telefone|celular|mobile|mobil|handy|mob|cell|ph|call|ring|whatsapp|fax|contact|ruf(?:e|en)?(?: (?:uns|mich|sie))?(?: an)?|appelez(?:-nous)?(?: le)?|ll[áa]m(?:a|e)nos(?: al)?|llamar al|電話|携帯)(?![\p{L}\p{N}])[\s.:#-]*(?:(?:no|number)\b[\s.:#-]*)?(?:(?:on|at|me|us)[\s.:#-]+){0,2}$/iu;
/** "Call Jane on", "Reach Priya at": a verb, a name, then the number. */
const PHONE_NAMED_BEFORE =
  /(?<![\p{L}\p{N}])(?:[Cc]all|[Rr]ing|[Tt]ext|[Rr]each|[Pp]hone) \p{Lu}\p{Ll}+ (?:on|at) ?$/u;
/** Near a number, words that say it is a figure or a code, not a phone. */
const AMOUNT_NEAR =
  /(?<![\p{L}\p{N}])(?:revenue|funding|raised|valuation|volume|arr|grew|growth|employees|ticket|invoice|sku|budget|salary|worth)(?:\s+(?:stood|reached|hit|totals?|grew|is|was))?(?:\s+(?:to|of|at|by|over|about|nearly|around))?[\s.:#-]*$/iu;
/**
 * A phone written with no "+", area code or label: ten or eleven digits in one run, or the
 * national groupings (US 555-010-0199, India 98765 43210, UK 07700 900123 or 020 7946 0958,
 * France 01 23 45 67 89, Japan 03-1234-5678).
 * Its dashes are read as `-` first (`415‑555‑0100` with non-breaking hyphens is one).
 */
const UNMARKED_PHONE =
  /^(?:[02-9]\d{9}|0\d{10}|\d{3}[-. ]\d{3}[-. ]\d{4}|1[-. ]\d{3}[-. ]\d{3}[-. ]\d{4}|[06-9]\d{4}[-. ]\d{5,6}|0\d{3} \d{3} \d{3,4}|0\d{2} \d{4} \d{4}|0[1-9](?: \d{2}){4}|0\d{1,3}-\d{2,4}-\d{4})$/u;
const ANY_DASH = /[‐-―−﹘﹣]/gu;
/** After a number that is not a phone's: a currency, an amount's unit, or what it counts. */
const NOT_A_PHONE_AFTER =
  /^\s?(?:usd|inr|gbp|eur|cad|aud|lpa|lakhs?|k|per|a year|annually|units?|users|items|requests|events|orders|people|employees|customers|records|rows)\b/iu;
/** Two numbers joined by a dash between spaces: a range (of pay, of years), not one number. */
const RANGE = new RegExp(`^\\d+ [${DASHES}] \\d+$`, 'u');

const digitsIn = (text: string) => text.replace(/\D/g, '').length;

function isPhone(match: string, before: string, after: string): boolean {
  const digits = digitsIn(match);
  if (digits > 15) return false;
  const plain = match.replace(ANY_DASH, '-');
  // "+44", "0049" (an international prefix written with 00) or an area code in brackets.
  const marked =
    plain.startsWith('+') || /^00[1-9]\d{0,3}[ .-]/.test(plain) || /\(\d{1,5}\)/.test(plain);
  const labelled = PHONE_LABEL_BEFORE.test(before) || PHONE_NAMED_BEFORE.test(before);
  if (digits < (labelled ? 7 : marked ? 8 : 10)) return false;
  // Joined to a word, a code or a link's path: part of something else.
  // (An extension right after is still the phone's: "4155550100x22".)
  if (/[\p{L}\p{N}_/=&?]$/u.test(before)) return false;
  if (/^[\p{L}\p{N}_/]/u.test(after) && !/^(?:x|ext\.?) ?\d/iu.test(after)) return false;
  if (RANGE.test(plain) || NOT_A_PHONE_AFTER.test(after)) return false;
  // A date, even after a label ("call on 2026-12-31"): not a phone.
  if (/^(?:\d{4}[-./]\d{1,2}[-./]\d{1,2}|\d{1,2}[-./]\d{1,2}[-./]\d{4})$/.test(plain)) return false;
  if (labelled) return true;
  if (NOT_A_PHONE_BEFORE.test(before)) return false;
  // A figure's words just before ("Revenue grew to 2000000000", "Ticket 4155550100"): unless a
  // label said otherwise (above), not a phone.
  if (!marked && /^\d+$/.test(plain) && AMOUNT_NEAR.test(before)) return false;
  // With no "+", area code or label, only the usual national shapes are phones: dates, times,
  // years, addresses and amounts written apart ("2026-12-31 23", "2019 2020 2021",
  // "1 000 000 000", "192.168.100.200") are not. A run of ten digits is one unless it starts
  // with 1 (no area code or mobile does: "ARR of 1500000000"); eleven, and groups split by
  // spaces, only with a trunk 0 or as an Indian mobile ("0207 946 0958"): "1000 500 2000
  // users" is not.
  return marked || UNMARKED_PHONE.test(plain);
}

/** A phone match's last group and the separator before it. */
const LAST_GROUP = new RegExp(`[ .${DASHES}]{1,3}\\(?\\d{1,12}\\)?$`, 'u');
/** A phone match's first group and the separator after it. */
const FIRST_GROUP = new RegExp(`^\\(?\\d{1,12}\\)?[ .${DASHES}]{1,3}`, 'u');

export function removePhones(line: string): { text: string; found: boolean } {
  // An IBAN's digits are no phone's: it is left alone, and the text on either side of it is read
  // apart ("IBAN DE89 3704 0044 0532 0130 00, phone 415-555-0100" loses the phone).
  let found = false;
  let text = '';
  let from = 0;
  for (const iban of line.matchAll(IBAN)) {
    const part = phonesIn(line.slice(from, iban.index));
    found ||= part.found;
    text += part.text + iban[0];
    from = iban.index + iban[0].length;
  }
  const last = phonesIn(line.slice(from));
  return { text: text + last.text, found: found || last.found };
}

function phonesIn(line: string): { text: string; found: boolean } {
  let found = false;
  let text = line.replace(PHONE, (match: string, offset: number) => {
    // Keep a space the match took at either end: only the number goes.
    let head = match.trim();
    let start = offset + match.indexOf(head);
    // The match may have taken in a number that follows the phone ("98765 43210 9am",
    // "(415) 555-0100 24/7"): its shorter forms are tried, last group off each time. Or one
    // before it ("Suite 200 415-555-0100"): then the same from its next group.
    for (;;) {
      const before = line.slice(Math.max(0, start - 24), start);
      let core: string | undefined = head;
      while (!isPhone(core, before, line.slice(start + core.length, start + core.length + 12))) {
        const shorter: string = core.replace(LAST_GROUP, '');
        if (shorter === core) {
          core = undefined;
          break;
        }
        core = shorter;
      }
      if (core !== undefined) {
        found = true;
        const at = start - offset;
        return match.slice(0, at) + match.slice(at + core.length);
      }
      const rest = head.replace(FIRST_GROUP, '');
      if (rest === head || rest === '') return match;
      start += head.length - rest.length;
      head = rest;
    }
  });
  text = text.replace(SLASHED_PHONE, () => {
    found = true;
    return '';
  });
  text = text.replace(VANITY_PHONE, (match: string, offset: number, whole: string) => {
    if (!PHONE_LABEL_BEFORE.test(whole.slice(Math.max(0, offset - 24), offset))) return match;
    found = true;
    return '';
  });
  return { text, found };
}
