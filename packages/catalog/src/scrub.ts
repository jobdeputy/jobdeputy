/**
 * #381 (docs/flows/catalog.md, "Descriptions"): recruiters' personal data is removed from a
 * description before the catalog stores it. Nobody needs it from us: the apply link goes to the
 * employer. Removed:
 *
 * - email addresses, also written as `name [at] host [dot] com`;
 * - phone numbers: 10 to 15 digits with the usual separators, 8 and more after a `+`, a `00`
 *   prefix or a bracketed area code, and 7 and more after a phone's label ("Tel:", "Call Jane
 *   on"). Fewer digits, a currency sign, an ID's label or a figure's word before (`Req ID
 *   2026-104233`, "revenue grew to"), a date, or digits joined to a word or a link's path are
 *   not phone numbers: pay, years, codes and requisition numbers stay;
 * - links to a person's profile (LinkedIn's `/in/`) and `mailto:` or `tel:` links;
 * - a sentence that names a person in a contact or reporting role ("contact Jane Doe",
 *   "Recruiter: Jane Doe", "reach out to Priya", "your recruiter is Jane Doe"), and a
 *   signature's name and recruiter's title under a contact line. A name anywhere else stays,
 *   as does a team's name ("contact Human Resources").
 *
 * Office addresses are kept: they are the employer's business data, not a person's. A line
 * left with nothing but a label ("Email:") goes too. Plain text in, plain text out, never
 * longer than what came in. No AI and no network.
 */

/** The last label is letters, so `react@18.2` (a package at a version) is no address. */
const EMAIL =
  /[\p{L}\p{N}._%+-]{1,200}@[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63}){0,7}\.\p{L}{2,63}(?![\p{L}\p{N}-])/gu;
/** `jane [at] example [dot] com`, `jane(at)example.com`: the brackets make it an address. */
// Spaced out, the dots must be spelled too ("experience (at) Amazon.com" is a sentence).
const SPELLED_EMAIL =
  /[\p{L}\p{N}._%+-]{1,200}(?: ?[[(] ?at ?[\])] ?[\p{L}\p{N}-]{1,63}(?: ?[[(] ?dot ?[\])] ?[\p{L}\p{N}-]{1,63}){1,8}|[[(]at[\])][\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63}){1,8})/giu;
const PROFILE = /(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[^\s)\]]{1,200}/giu;
const MAIL_OR_TEL = /\b(?:mailto|tel):[^\s)\]]{1,200}/giu;
/**
 * A run of digits and separators that may be a phone number. Each part is bounded, so the match
 * cannot backtrack for long.
 */
const PHONE =
  /(?:\+ ?)?(?:\(\d{1,5}\) ?)?\d{1,12}(?:[ .\u2010\u2011\u2012\u2013\u2014-]{1,3}\(?\d{1,12}\)?|(?<=\))\d{1,12}){0,6}/g;
/** Before a number that is not a phone's: a currency sign, or an ID's label. */
const NOT_A_PHONE_BEFORE =
  /(?:[$£€₹¥]|\b(?:inr|usd|eur|gbp|rs|revenue|funding|raised|valuation|volume|ticket|invoice|sku|part|version|id|req|ref|requisition|job|no|number|code|salary|pay|range|compensation|base|ctc|budget|stipend|isbn)\b[\s.:#-]*|#)\s*$/iu;
/** A phone's own label just before the number ("Phone number:", "Mobile No."): a phone's. */
const PHONE_LABEL_BEFORE =
  /(?<![\p{L}\p{N}])(?:phone|tel|tél|telephone|téléphone|telefon|telefono|mobile|mob|cell|ph|call|ring|whatsapp|fax|contact)(?![\p{L}\p{N}])[\s.:#-]*(?:(?:no|number)\b[\s.:#-]*)?(?:(?:on|at|me|us)[\s.:#-]+){0,2}$/iu;
/** "Call Jane on", "Reach Priya at": a verb, a name, then the number. */
const PHONE_NAMED_BEFORE =
  /(?<![\p{L}\p{N}])(?:[Cc]all|[Rr]ing|[Tt]ext|[Rr]each|[Pp]hone) \p{Lu}\p{Ll}+ (?:on|at) ?$/u;
/** Near a number, words that say it is a figure or a code, not a phone. */
const AMOUNT_NEAR =
  /(?<![\p{L}\p{N}])(?:revenue|funding|raised|valuation|volume|arr|grew|growth|employees|ticket|invoice|sku|budget|salary|worth)(?:\s+(?:stood|reached|hit|totals?|grew|is|was))?(?:\s+(?:to|of|at|by|over|about|nearly|around))?[\s.:#-]*$/iu;
/**
 * A phone written with no "+", area code or label: ten or eleven digits in one run, or the
 * national groupings (US 555-010-0199, India 98765 43210, UK 07700 900123 or 020 7946 0958).
 */
const UNMARKED_PHONE =
  /^(?:[02-9]\d{9}|0\d{10}|\d{3}[-. ]\d{3}[-. ]\d{4}|1[-. ]\d{3}[-. ]\d{3}[-. ]\d{4}|[06-9]\d{4}[-. ]\d{5,6}|0\d{3} \d{3} \d{3,4}|0\d{2} \d{4} \d{4})$/u;
/** After a number that is not a phone's: a currency or an amount's unit. */
const NOT_A_PHONE_AFTER = /^\s?(?:usd|inr|gbp|eur|cad|aud|lpa|lakhs?|k|per|a year|annually)\b/iu;
/** Two numbers joined by a dash between spaces: a range (of pay, of years), not one number. */
const RANGE = /^\d+ [\u2010\u2011\u2012\u2013\u2014-] \d+$/u;

/** Words that introduce whom to contact; the name, if any, comes right after. */
const CONTACT =
  /\b(?:contact(?: person)?|recruiter|recruiting contact|talent partner|hiring manager|point of contact|spoc|reach out to|questions to|send (?:your )?(?:cv|resume|résumé|application) to)\b/giu;
/**
 * Right after such words: a capitalised name of one to four words, maybe after a colon or a
 * dash ("Recruiter – Jane Doe"), and before punctuation or a separator ("Jane Doe | jane@…").
 */
const NAME_AFTER =
  /^ ?((?::| [\u2013\u2014-]) ?)?(?:(?:Dr|Mr|Mrs|Ms|Mx|Prof)\.? )?(\p{Lu}(?=[\p{L}'’-]*\p{Ll})[\p{L}'’-]{1,30}(?: \p{Lu}[\p{L}'’.-]{0,30}){0,3})(?=$|[\s,.;!?()<]*$|[,.;!?(<]| [|/\u2013\u2014-](?: |$)| (?:for|about|regarding|with|at|on|if|or)\b| (?=\p{Ll}))/u;
/** Before a contact keyword, what makes it a request: a sentence's start, "please", "you can". */
const ASKING_BEFORE =
  /(?:^|[.!?,;:]|\b(?:please|can|may|free to|kindly|questions|details|information))[\s\p{P}]*$/iu;
/** Words that ask the reader to write to someone (a title before a name needs a colon). */
const ASKS = /^(?:contact|reach out to|questions to|send)/i;
/** "Your recruiter for this role is Jane Doe": a contact named as who it is. */
const CONTACT_IS =
  /\b(?:[Rr]ecruiter|[Hh]iring [Mm]anager|[Pp]oint of [Cc]ontact|[Cc]ontact(?: person)?)(?: for this (?:role|position|job|opening))? (?:is|will be) (?:(?:Dr|Mr|Mrs|Ms|Mx|Prof)\.? )?(\p{Lu}\p{Ll}[\p{L}'’]{0,30}(?: \p{Lu}[\p{L}'’-]{1,30}){1,3})(?=\s*(?:$|[,.;!?(<]))/u;
/** "Contact the hiring team: Jane Doe (Talent)": a contact label, then two or more name words. */
const CONTACT_LABEL =
  /^[\s\p{P}]*(?:(?:[Pp]lease|[Ff]or questions,?|[Yy]our|[Oo]ur) )?(?:[Cc]ontact|[Rr]ecruiter|[Hh]iring [Mm]anager|[Tt]alent [Pp]artner|[Pp]oint of [Cc]ontact)(?: (?:the|our|your|hiring|recruiting|talent|team|person|for|this|role|position|job|us))*: ?(?:(?:Dr|Mr|Mrs|Ms|Mx|Prof)\.? )?(\p{Lu}\p{Ll}[\p{L}'’-]{0,30}(?: \p{Lu}[\p{L}'’-]{1,30}){1,3})(?=$|[\s,.;!?()<|/])/u;
/** Capitalised words that name a team, a title or a page, never a person. */
const NOT_NAMES = new Set([
  'us',
  'our',
  'the',
  'a',
  'an',
  'me',
  'please',
  'for',
  'if',
  'any',
  'questions',
  'human',
  'resources',
  'people',
  'team',
  'talent',
  'acquisition',
  'recruiting',
  'recruitment',
  'recruiter',
  'hiring',
  'manager',
  'partner',
  'department',
  'equal',
  'employment',
  'opportunity',
  'careers',
  'career',
  'page',
  'site',
  'support',
  'services',
  'office',
  'operations',
  'center',
  'centre',
  'experience',
  'apply',
  'now',
  'here',
  'accommodation',
  'accommodations',
  'disability',
  'hr',
  'information',
  'more',
  'email',
  'phone',
  'with',
  'and',
  'or',
  'to',
  // What follows a title in a process or a requirement, not a name ("Hiring Manager
  // Interview", "Recruiter Screen", "Contact Lens experience").
  'interview',
  'interviews',
  'screen',
  'screening',
  'round',
  'call',
  'chat',
  'conversation',
  'review',
  'stage',
  'step',
  'meeting',
  'panel',
  'assessment',
  'director',
  'lens',
  'lenses',
  'form',
  'details',
  // A team or a role named after a colon ("Hiring Manager: VP Engineering").
  'vp',
  'head',
  'engineering',
  'management',
  'sales',
  'marketing',
  'product',
  'design',
  'finance',
  'legal',
  'security',
  'success',
  'customer',
  'customers',
  'lead',
  'leads',
  'senior',
  'chief',
  'officer',
  'of',
  'tbd',
  // A product or a skill named after "Contact" ("Contact Center AI", "Contact Management").
  'ai',
  'system',
  'systems',
  'software',
  'platform',
  'solutions',
  'data',
  'tools',
  'crm',
  // Whom a role deals with ("reach out to Key Accounts", "contact Enterprise Customers").
  'key',
  'enterprise',
  'accounts',
  'account',
  'customers',
  'clients',
  'client',
  'partners',
  'stakeholders',
  'teams',
  'vendors',
  'candidates',
  'prospects',
  // A CRM's records ("Maintain accurate Contact Records.").
  'records',
  'record',
  'lists',
  'list',
  'leadership',
  'leaders',
  'executives',
  // A product or a company asked about, not a person ("Contact Salesforce.").
  'salesforce',
  'hubspot',
  'workday',
  'microsoft',
  'google',
  'amazon',
  'aws',
  'oracle',
  'sap',
  'linkedin',
  'zendesk',
]);
/** A contact line longer than this is a paragraph, not a line about one person. */
const CONTACT_LINE_CHARS = 300;

const digitsIn = (text: string) => text.replace(/\D/g, '').length;

/** Whether every word of a capitalised name is a name's ("Engineering Leadership" is not). */
function isPersonName(name: string): boolean {
  return name
    .split(' ')
    .map((word) => word.replace(/[.'’-]/g, '').toLowerCase())
    .every(
      (word) =>
        word.length >= 2 &&
        !NOT_NAMES.has(word) &&
        !(word.endsWith('s') && NOT_NAMES.has(word.slice(0, -1))),
    );
}

/** A line that is only a name, or a recruiter's title, as under a signature's contact line. */
const NAME_LINE = /^\p{Lu}\p{Ll}[\p{L}'’.-]{0,30}(?: \p{Lu}[\p{L}'’.-]{0,30}){1,3}$/u;
const TITLE_LINE =
  /^(?:(?:Senior|Lead|Principal|Technical|Tech|Executive|Global|Campus|University|IT|HR|Talent|Acquisition|Recruiting|People|Hiring|Corporate)[ ,&/-]+){0,4}(?:Recruiter|Recruiting Partner|Talent Partner|Acquisition Partner|Acquisition Specialist|Acquisition Manager|Sourcer|HR Business Partner|People Partner|Recruiting Coordinator|Hiring Manager)$/u;

function isPhone(match: string, before: string, after: string): boolean {
  const digits = digitsIn(match);
  if (digits > 15) return false;
  // "+44", "0049" (an international prefix written with 00) or an area code in brackets.
  const marked =
    match.startsWith('+') || /^00[1-9]\d{0,3}[ .-]/.test(match) || /\(\d{1,5}\)/.test(match);
  const labelled = PHONE_LABEL_BEFORE.test(before) || PHONE_NAMED_BEFORE.test(before);
  if (digits < (labelled ? 7 : marked ? 8 : 10)) return false;
  // Joined to a word, a code or a link's path: part of something else.
  // (An extension right after is still the phone's: "4155550100x22".)
  if (/[\p{L}\p{N}_/=&?]$/u.test(before)) return false;
  if (/^[\p{L}\p{N}_/]/u.test(after) && !/^(?:x|ext\.?) ?\d/iu.test(after)) return false;
  if (RANGE.test(match) || NOT_A_PHONE_AFTER.test(after)) return false;
  // A date, even after a label ("call on 2026-12-31"): not a phone.
  if (/^(?:\d{4}[-./]\d{1,2}[-./]\d{1,2}|\d{1,2}[-./]\d{1,2}[-./]\d{4})$/.test(match)) return false;
  if (labelled) return true;
  if (NOT_A_PHONE_BEFORE.test(before)) return false;
  // A figure's words just before ("Revenue grew to 2000000000", "Ticket 4155550100"): unless a
  // label said otherwise (above), not a phone.
  if (!marked && /^\d+$/.test(match) && AMOUNT_NEAR.test(before)) return false;
  // With no "+", area code or label, only the usual national shapes are phones: dates, times,
  // years, addresses and amounts written apart ("2026-12-31 23", "2019 2020 2021",
  // "1 000 000 000", "192.168.100.200") are not. A run of ten digits is one unless it starts
  // with 1 (no area code or mobile does: "ARR of 1500000000"); eleven, and groups split by
  // spaces, only with a trunk 0 or as an Indian mobile ("0207 946 0958"): "1000 500 2000
  // users" is not.
  return marked || UNMARKED_PHONE.test(match);
}

/** A phone match's last group and the separator before it. */
const LAST_GROUP = /[ .\u2010\u2011\u2012\u2013\u2014-]{1,3}\(?\d{1,12}\)?$/u;
/** A phone match's first group and the separator after it. */
const FIRST_GROUP = /^\(?\d{1,12}\)?[ .\u2010\u2011\u2012\u2013\u2014-]{1,3}/u;

function removePhones(line: string): { text: string; found: boolean } {
  let found = false;
  const text = line.replace(PHONE, (match: string, offset: number) => {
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
  return { text, found };
}

/**
 * Whether a line says whom to contact by name: "contact Jane Doe.", "Recruiter: Jane Doe",
 * "reach out to Priya". A name made only of a team's or a title's words ("contact Human
 * Resources", "Contact Us") is no person.
 */
function namesContact(line: string): boolean {
  // Named as who the contact is, or after a label that names one ("Contact the hiring team:").
  for (const pattern of [CONTACT_IS, CONTACT_LABEL]) {
    const name = pattern.exec(line)?.[1];
    if (name !== undefined && isPersonName(name)) return true;
  }
  for (const keyword of line.matchAll(CONTACT)) {
    const after = line.slice((keyword.index ?? 0) + keyword[0].length);
    const found = NAME_AFTER.exec(after);
    const name = found?.[2];
    if (name === undefined) continue;
    const words = name.split(' ');
    // Every word of a name is a name's: "Engineering Leadership" is a team's.
    if (!isPersonName(name)) continue;
    // A name stands after a colon ("Recruiter: Jane Doe"), or after words that ask the reader
    // to write to someone, ending the sentence or the clause ("reach out to Priya.", "contact
    // Priya Sharma, Talent Partner"). "Reach out to Passive Candidates via LinkedIn", "Point of
    // Contact Between teams" and the heading "Recruiter Responsibilities" name nobody.
    // After a colon, only when the words before it are the line's label ("Recruiter: Jane
    // Doe"), never inside a sentence ("Experience as a Recruiter: Greenhouse, Lever").
    const label = /^[\s\p{P}]*$/u.test(line.slice(0, keyword.index ?? 0));
    if (found?.[1] !== undefined) {
      // One word after the label is a name only ending the line ("Recruiter: Sean"): "Contact:
      // Austin, Texas" and "Recruiter: Greenhouse, Lever and Workday experience" name nobody.
      if (label && (words.length > 1 || /^[\s.;!?()<]*$/u.test(after.slice(found[0].length)))) {
        return true;
      }
      continue;
    }
    // With no colon, one capitalised word is a name only at a sentence's end ("reach out to
    // Alex.", "contact Priya"): "Contact Management, Lead Scoring" and "reach out to Microsoft
    // for escalations" name nobody.
    if (!ASKS.test(keyword[0])) continue;
    // Inside a name of its own ("Salesforce Contact Management"): no one is asked to write.
    if (/^\p{Lu}/u.test(keyword[0]) && /\p{Lu}\p{L}* $/u.test(line.slice(0, keyword.index ?? 0))) {
      continue;
    }
    const rest = after.slice(found?.[0].length ?? 0);
    // Words of the sentence go on (" via LinkedIn"): only a labelled line's name runs into them
    // ("Hiring Manager: Jane Doe will review…").
    if (/^ \p{Ll}/u.test(rest) && !/^ (?:for|about|regarding|with|at|on|if|or)\b/u.test(rest)) {
      continue;
    }
    if (words.length > 1) return true;
    // One word ends the sentence, and the words before ask the reader to write ("Please reach
    // out to Alex.", "For questions, contact Priya."): "Experience with Contact Tracing.", "You
    // will reach out to Prospects." and the heading "Questions to Ask" name nobody.
    const before = line.slice(0, keyword.index ?? 0);
    if (
      /^\s*(?:[.!?]|$)/.test(rest) &&
      !/^questions/i.test(keyword[0]) &&
      ASKING_BEFORE.test(before)
    ) {
      return true;
    }
  }
  return false;
}

/** What is left of a line once its data went: nothing but a label ("Email:", "Call or"). */
const LABEL_ONLY =
  /^[\s\p{P}]*(?:(?:e-?mail|phone|tel|telephone|mobile|cell|call|whatsapp|contact|reach|write|text|at|or|and|on|us|me|to)[\s\p{P}]*)*$/iu;

/** Where a sentence ends: not after a title ("Dr. Priya Sharma", "St. Clair"). */
const SENTENCE_END = /(?<=(?<!\b(?:Dr|Mr|Mrs|Ms|Mx|Prof|St|Jr|Sr))[.!?])\s+/u;

/** The description with recruiters' personal data removed. */
export function scrubPersonalData(text: string): string {
  /** Lines (by index) whose contact data went: a name or title right under them goes too. */
  let signature = 0;
  /** A name stood just above (a dropped contact line, or a name line): a title may follow. */
  let named = false;
  const all = text.split('\n');
  const lines = all.flatMap((original, index) => {
    // Under a line whose contact data went, a recruiter's title, or a name with one right under
    // it (a signature: "Email: …", "Jane Doe", "Talent Acquisition Partner"); a heading stays.
    if (signature > 0) {
      const trimmed = original.trim();
      const titled = (line: string | undefined) => TITLE_LINE.test(line?.trim() ?? '');
      if (named && titled(trimmed)) {
        signature -= 1;
        named = false;
        return [];
      }
      if (NAME_LINE.test(trimmed) && isPersonName(trimmed) && titled(all[index + 1])) {
        signature -= 1;
        named = true;
        return [];
      }
      signature = 0;
    }
    if (original.length <= CONTACT_LINE_CHARS && namesContact(original)) {
      // A line of one sentence goes, and a title right under it; of more, only the sentences
      // that name whom to contact.
      if (original.split(SENTENCE_END).length === 1) {
        signature = 2;
        named = true;
        return [];
      }
    }
    // Its sentences that name whom to contact go ("Must have 5+ years. Contact Austin." keeps
    // the first).
    const sentences = original.split(SENTENCE_END);
    const keptSentences = sentences.filter(
      (sentence) => sentence.length > CONTACT_LINE_CHARS || !namesContact(sentence),
    );
    // Untouched, a line keeps its own spacing.
    let line = keptSentences.length === sentences.length ? original : keptSentences.join(' ');
    // A contact sentence went: a title right under it goes too.
    if (keptSentences.length < sentences.length) {
      signature = 2;
      named = true;
    }
    // The whole line names one, though no sentence of it does alone ("Contact: Jane St. Clair"):
    // it goes.
    if (
      keptSentences.length === sentences.length &&
      original.length <= CONTACT_LINE_CHARS &&
      namesContact(original)
    ) {
      signature = 2;
      named = true;
      return [];
    }
    if (line.trim() === '' && original.trim() !== '') return [];
    let personal = false;
    const strip = (pattern: RegExp) => {
      const next = line.replace(pattern, '');
      if (next !== line) personal = true;
      line = next;
    };
    strip(MAIL_OR_TEL);
    strip(PROFILE);
    strip(EMAIL);
    strip(SPELLED_EMAIL);
    const phones = removePhones(line);
    if (phones.found) {
      personal = true;
      line = phones.text;
    }
    if (!personal) return [line];
    signature = 2;
    named = false;
    const left = line
      .replace(/\(\s*\)|\[\s*\]/g, '')
      .replace(/ {2,}/g, ' ')
      .replace(/ +([,.;:!?)])/g, '$1')
      .trim();
    // A name its contact data stood after ("Recruiter: Jane Doe (jane@example.com)") is seen
    // once the data is gone.
    if (left.length <= CONTACT_LINE_CHARS && namesContact(left)) return [];
    return LABEL_ONLY.test(left) ? [] : [left];
  });
  return lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
