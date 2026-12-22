/**
 * The scrubber's contact data (`scrub.ts`): emails, phone numbers, links to a person, handles.
 */

/** Top-level domains a spelled-out address ends in ("dot com"). */
const TLDS =
  '(?:com|org|net|io|co|ai|dev|edu|gov|uk|in|de|fr|es|it|nl|ca|au|us|eu|app|tech|jobs|info|biz|me|careers|ie|ch|se|dk|fi|no|pl|cz|jp|cn|kr|sg|br|pt|mx|ar|at|be|nz|za|ae|il|tr|gr|london|cloud|online|xyz|agency|digital|software|consulting|studio)';
/**
 * The last label is letters (or `xn--…`), so `react@18.2` (a package at a version) is no address.
 * A dot may be bracketed (`jane@example[.]com`, `(dot)`), or a word or spaced before a known
 * ending (`jane@example dot com`, `jane@example. com`). It starts where a word starts, so a long
 * run of letters is not tried from each of its characters.
 */
const LOCAL = "(?<![\\p{L}\\p{N}._%+'’-])[\\p{L}\\p{N}._%+'’-]";
const DOT_WORD = '(?:dot|punkt|punto|point|ponto)';
/** The same but in English: "at any point in" is no address. */
const ENGLISH_DOT = '(?: ?[[({<«*_|~] ?(?:dot|\\.) ?[\\])}>»*_|~] ?| dot )';
const DOT = `(?:\\.|[[({<](?:\\.|${DOT_WORD})[\\])}>])`;
export const EMAIL = new RegExp(
  `${LOCAL}{1,200}(?:@|%40|&#0{0,3}64;|&#[xX]0{0,3}40;|&commat;)(?:[\\p{L}\\p{N}-]{1,63}(?:${DOT}[\\p{L}\\p{N}-]{1,63}){0,7}(?:${DOT}(?:xn--[a-z0-9-]{2,59}|\\p{L}{2,63})|(?: ${DOT_WORD} | \\. ?|\\. |,)${TLDS})(?![\\p{L}\\p{N}-])|\\[\\d{1,3}(?:\\.\\d{1,3}){3}\\])`,
  'giu',
);
/** An at sign in brackets or other marks: `[at]`, `(ät)`, `{arobase}`, `*at*`, `_at_`, `|at|`, `[a]`. */
const AT_WORD = '(?:at|ät|@|arobase|arroba|chiocciola|zavin[aá][cč]|małpa|malpa|kukac)';
const MARKED_AT = `(?:[[({<«*_|~] ?(?:${AT_WORD}|(?<=[[(])a) ?[\\])}>»*_|~]|AT_SIGN)`;
const MARKED_DOT = `(?: ?[[({<«*_|~] ?(?:${DOT_WORD}|\\.) ?[\\])}>»*_|~] ?| ${DOT_WORD} )`;
/**
 * `jane [at] example [dot] com`, `jane{at}example.com`: the marks make it an address. Spaced out,
 * with plain dots, only a domain all in small letters does ("experience (at) Amazon.com" is a
 * sentence).
 */
export const SPELLED_EMAIL = new RegExp(
  `${LOCAL}{1,200}(?:[[({<]dot[\\])}>][\\p{L}\\p{N}_%+-]{1,64}){0,3}(?: ?${MARKED_AT} ?[\\p{L}\\p{N}-]{1,63}(?:${MARKED_DOT}[\\p{L}\\p{N}-]{1,63}){1,8}|${MARKED_AT}[\\p{L}\\p{N}-]{1,63}(?:\\.[\\p{L}\\p{N}-]{1,63}){1,8})`,
  'giu',
);
export const SPACED_AT_EMAIL = new RegExp(
  `${LOCAL}{1,200} ?(?:[[({<«*_|~] ?(?:at|AT|ät|@|arobase|arroba) ?[\\])}>»*_|~]|AT|AT_SIGN) ?[\\p{Ll}\\p{N}-]{1,63}(?:\\.[\\p{Ll}\\p{N}-]{1,63}){0,3}\\.${TLDS}(?![\\p{L}\\p{N}-])`,
  'gu',
);
/** `jane dot doe at example dot com`: words only, ending in a domain's own ending. */
export const WORDS_EMAIL = new RegExp(
  `(?<![\\p{L}\\p{N}._%+-])[\\p{L}\\p{N}_%+.-]{1,64}(?: ${DOT_WORD} [\\p{L}\\p{N}_%+-]{1,64}){0,3} (?:at [\\p{L}\\p{N}-]{1,63}(?:${ENGLISH_DOT}[\\p{L}\\p{N}-]{1,63}){0,3}${ENGLISH_DOT}|(?:arroba|arobase|chiocciola) [\\p{L}\\p{N}-]{1,63}(?:${MARKED_DOT}[\\p{L}\\p{N}-]{1,63}){0,3}${MARKED_DOT})${TLDS}(?![\\p{L}\\p{N}])`,
  'giu',
);
/** `jane.doe at example.com`: a dot or a digit in the first part makes a bare "at" an address's. */
export const DOTTED_AT_EMAIL = new RegExp(
  `(?<![\\p{L}\\p{N}._%+-])(?=\\p{Ll}[\\p{Ll}\\d-]{0,40}[._]\\p{Ll})[\\p{Ll}\\d._-]{3,64} at [\\p{Ll}\\d-]{1,63}(?:\\.[\\p{Ll}\\d-]{1,63}){0,3}\\.${TLDS}(?![\\p{L}\\p{N}-])`,
  'gu',
);
/** `jane-at-example-dot-com`. */
export const DASHED_EMAIL = new RegExp(
  `(?<![\\p{L}\\p{N}-])[\\p{L}\\p{N}._]{1,64}[-_]at[-_][\\p{L}\\p{N}]{1,63}[-_]dot[-_]${TLDS}(?![\\p{L}\\p{N}])`,
  'giu',
);
/** `j a n e @ e x a m p l e . c o m`. */
export const LETTERS_EMAIL =
  /(?<![\p{L}\p{N}])[\p{L}\p{N}](?: [\p{L}\p{N}._-]){1,40} @(?: [\p{L}\p{N}-]){1,40}(?: \.(?: [\p{L}\p{N}-]){2,20}){1,3}(?![\p{L}\p{N}])/gu;
/** `jane @ example . com`: an at sign with spaces, and dots written tight, spaced or as a word. */
export const SPACED_EMAIL = new RegExp(
  `(?<![\\p{L}\\p{N}._%+-])[\\p{L}\\p{N}._%+-]{1,64}(?: @ ?| ?@ )[\\p{L}\\p{N}-]{1,63}(?:(?:\\.| \\. | ${DOT_WORD} )[\\p{L}\\p{N}-]{1,63}){0,3}(?:\\.| \\. | ${DOT_WORD} )${TLDS}(?![\\p{L}\\p{N}-])`,
  'giu',
);
/** "Write to jane at example.com": a bare "at" is an address's only after a word asking to write. */
export const ASKED_AT_EMAIL = new RegExp(
  `(?<=\\b(?:write to|e-?mail(?: to)?|mail(?: to)?|courriel|contact|reach(?: out to)?|message|applications?|(?:cv|resume|résumé|application)s? to)[:\\s]{1,3})(?!(?:us|me|our|the|them|him|her|you|team|hr|jobs|careers)\\b)[\\p{L}\\p{N}._%+-]{1,64} (?:at|[[({<] ?(?:at|ät|@|arobase) ?[\\])}>]) [\\p{L}\\p{N}-]{1,63}(?:\\.[\\p{L}\\p{N}-]{1,63}){0,3}\\.${TLDS}(?![\\p{L}\\p{N}-])`,
  'giu',
);
/**
 * "Email her at jane.doe (example.com)": the domain in brackets, right after a request to write.
 * A first part that is an address of its own ("jobs.example.com (example.com)") stays.
 */
export const BRACKETED_DOMAIN_EMAIL = new RegExp(
  `(?<=\\b(?:[Ee]-?mail|[Mm]ail|[Ww]rite)(?: (?:me|her|him|them|us))? (?:at|to) )(?=[\\p{L}\\d-]{1,40}[._])(?![\\p{Ll}\\d.-]{1,64}\\.${TLDS} ?\\()[\\p{Ll}\\d._-]{3,64} ?\\(@?[\\p{Ll}\\d-]{1,63}(?:\\.[\\p{Ll}\\d-]{1,63}){0,3}\\.${TLDS}\\)`,
  'gu',
);
/** A page said to be a recruiter's or a hiring manager's ("github.com/janedoe (our hiring manager)"). */
export const RECRUITERS_PAGE =
  /(?<![\p{L}\p{N}./-])(?:https?:\/\/)?[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63}){1,3}\/[^\s()]{1,100} ?\((?:(?:our|the|your) )?(?:hiring manager|recruiter)\)/giu;
const DIGIT_WORD = '(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)';
/**
 * A phone number in words: grouped as one ("four one five, five five five, zero one zero zero"),
 * or of seven words or more right after a phone's label or "call". Counting ("grades one, two,
 * three, four, five, six, seven") is neither.
 */
const PHONE_IN_WORDS = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${DIGIT_WORD}(?: ${DIGIT_WORD}){2}[,.–-]{0,2} ${DIGIT_WORD}(?: ${DIGIT_WORD}){2}[,.–-]{0,2} ${DIGIT_WORD}(?: ${DIGIT_WORD}){3}|(?<=(?:[Pp]hone|[Tt]el|[Mm]obile|[Cc]ell|[Cc]all|[Tt]ext)(?: (?:me|us))?(?: (?:at|on))?:? )(?:(?:double |triple )?${DIGIT_WORD}[ ,.–-]{1,3}){6,14}(?:double |triple )?${DIGIT_WORD})(?![\\p{L}\\p{N}])`,
  'giu',
);
export const PROFILE =
  /(?:https?:\/\/)?(?:[a-z]{2,3}\.)?(?:linkedin\.com\/(?:in|pub|recruiter)\/|lnkd\.in\/|calendly\.com\/|cal\.com\/|zcal\.co\/|savvycal\.com\/|meetings\.hubspot\.com\/|t\.me\/|wa\.me\/|(?:api\.|web\.)?whatsapp\.com\/send|whatsapp:\/\/send)[^\s)\]]{0,200}/giu;
/**
 * A page on a personal network (`twitter.com/janedoe`). Whose it is cannot be told, so a
 * company's goes too: a job's text loses little by it.
 */
export const SOCIAL_PROFILE =
  /(?<![\p{L}\p{N}.-])(?:https?:\/\/)?(?:(?:www|m|mobile)\.)?(?:(?:twitter|x|instagram|facebook|fb|tiktok|threads|snapchat)\.(?:com|net|me)\/(?!(?:search|hashtag|groups|events|share|intent)\b)|bsky\.app\/profile\/)[@\p{L}\p{N}_][^\s)\]]{0,200}/giu;
/** An account's own label, then its name, which a dot, digit, `_`, `#` or `-` tells from a word. */
export const ACCOUNT =
  /(?<![\p{L}\p{N}])(?:skype|wechat|weixin|微信|discord|telegram|signal|line|linkedin|viber|kakao(?:talk)?)(?: ?(?:id|name|user(?:name)?))? ?: ?(?:live:)?(?=[\p{L}\p{N}]{0,40}[._#\d-][\p{L}\p{N}])[\p{L}\p{N}][\p{L}\p{N}._#-]{2,60}/giu;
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
/**
 * A US number written with other separators (`415/555/0100`, `415*555*0100`, `[415] 555-0100`,
 * `415 - 555 - 0100`); a date has a part of one or two digits.
 */
const MARKED_PHONE =
  /(?<![\p{L}\p{N}/$£€])(?:\d{3} ?([/*_~·•]|-(?= )) ?\d{3} ?\1 ?\d{4}|\+\d{1,3} ?\(\d{2,4}\) ?\d{3}[ .-]?\d{4}|\[\d{3}\] ?\d{3}[ .-]?\d{4}|\d{3}\/\d{3}[ .-]\d{4})(?![\p{L}\p{N}/])/gu;
/** After a phone's own label and a colon, digits however they are set apart (`030/12345678`), `O` for 0. */
const LABELLED_PHONE =
  /((?<![\p{L}\p{N}])(?:phone|tel|telephone|telefon|teléfono|telefono|téléphone|tél|mobile|mobil|handy|mob|cell|fax|whatsapp|телефон|тел|电话|電話|电话号码|電話番号|手机|전화|फोन|मोबाइल|هاتف|טלפון)(?: ?(?:no|number))?\.? ?: ?)[+([]{0,2}\d(?:[\s./*_~·•()[\]‐-―-]{0,3}(?:\d|O(?=[\dO.-]|\b))){6,14}(?![\p{L}\p{N}])/giu;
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
  /(?<![\p{L}\p{N}])(?:[Cc]all|[Rr]ing|[Tt]ext|[Rr]each|[Pp]hone)(?: \p{Lu}\p{Ll}+){1,2}(?: (?:on|at))? ?$/u;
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
  /^(?:[02-9]\d{9}|0\d{10}|\d{3}[-. ]\d{3}[-. ]\d{4}|1[-. ]\d{3}[-. ]\d{3}[-. ]\d{4}|[06-9]\d{4}[-. ]\d{5,6}|0\d{3} \d{3} \d{3,4}|0\d \d{4} \d{4}|0\d{2} \d{4} \d{4}|0\d{4} \d{3} \d{3}|0\d{2,4}[- ]\d{6,8}|0[1-9](?: \d{2}){4}|0\d{1,3}-\d{2,4}-\d{4})$/u;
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

export function removePhones(line: string, mark = ''): { text: string; found: boolean } {
  // An IBAN's digits are no phone's: it is left alone, and the text on either side of it is read
  // apart ("IBAN DE89 3704 0044 0532 0130 00, phone 415-555-0100" loses the phone).
  let found = false;
  let text = '';
  let from = 0;
  for (const iban of line.matchAll(IBAN)) {
    const part = phonesIn(line.slice(from, iban.index), mark);
    found ||= part.found;
    text += part.text + iban[0];
    from = iban.index + iban[0].length;
  }
  const last = phonesIn(line.slice(from), mark);
  return { text: text + last.text, found: found || last.found };
}

function phonesIn(line: string, mark: string): { text: string; found: boolean } {
  let found = false;
  let text = line.replace(PHONE, (match: string, offset: number) => {
    // Keep a space the match took at either end: only the number goes.
    let head = match.trim();
    // A bracket around the whole number is not its own ("Jane Doe (415-555-0100)").
    if (head.endsWith(')') && !head.includes('(')) head = head.slice(0, -1);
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
        return match.slice(0, at) + mark + match.slice(at + core.length);
      }
      const rest = head.replace(FIRST_GROUP, '');
      if (rest === head || rest === '') return match;
      start += head.length - rest.length;
      head = rest;
    }
  });
  text = text.replace(MARKED_PHONE, () => {
    found = true;
    return mark;
  });
  text = text.replace(LABELLED_PHONE, (match: string, label: string) => {
    if (digitsIn(match) < 7) return match;
    found = true;
    return label + mark;
  });
  text = text.replace(VANITY_PHONE, (match: string, offset: number, whole: string) => {
    if (!PHONE_LABEL_BEFORE.test(whole.slice(Math.max(0, offset - 24), offset))) return match;
    found = true;
    return mark;
  });
  text = text.replace(PHONE_IN_WORDS, () => {
    found = true;
    return mark;
  });
  return { text, found };
}
