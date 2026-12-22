/**
 * The scrubber's second reader of people (`scrub.ts`, #517): labels, requests and introductions
 * that give a name a contact or reporting role, for names written in any way: in capitals, with
 * initials, in quotes, "Doe, Jane", or in another script. `scrub-people.ts` holds the first.
 *
 * Two strengths. After a label that is only a person's ("Recruiter:", "HR contact:") or an
 * application sent to someone, any name of two words goes. Where the words may as well name a
 * company or a product ("Follow …", "Apply to …", "HR: …"), only one that starts with a common
 * first name, a title of address or an initial does (`known`).
 */

import {
  FIRST_NAMES,
  NOT_CJK_NAMES,
  NOT_LOWERCASE_NAMES,
  NOT_NAMES,
  NOT_PEOPLE,
  PLACES,
  SURNAMES_TOO,
  WORDS_TOO,
} from './scrub-words.js';

/** A name found in a line: where it ends, and whether it is a person's by itself. */
interface Person {
  end: number;
  words: number;
  known: boolean;
}

const bare = (word: string) => word.replace(/[.'’"“”()]/g, '').toLowerCase();
const isInitials = (word: string) => /^(?:\p{Lu}\.){1,3}$/u.test(word);
/** A common first name, with or without its accents, or a double one's first half. */
export const isFirstName = (word: string) => {
  const first = bare(word).split('-')[0] ?? '';
  return FIRST_NAMES.has(first) || FIRST_NAMES.has(first.normalize('NFD').replace(/\p{M}/gu, ''));
};

/**
 * Whether every word of a capitalised name is a name's ("Engineering Leadership" is not, nor is
 * "Morgan Stanley" or "Boston"). Initials are, beside a full word ("J. Doe", "Jane D.").
 */
export function isPersonName(name: string): boolean {
  const words = name.split(' ');
  // "Morgan Stanley's" is no more a person's than "Morgan Stanley".
  const whole = name.toLowerCase().replace(/['’]s$/u, '');
  if (NOT_PEOPLE.has(whole) || NOT_PEOPLE.has(whole.replace(/\./g, ''))) return false;
  const first = words[0] ?? '';
  if (words.length === 1 && PLACES.has(bare(first))) return false;
  let full = false;
  for (const [index, word] of words.entries()) {
    const plain = bare(word).replace(/-/g, '');
    if (plain.length < 2 || isInitials(word)) {
      if (!isInitials(word) && index === 0) return false;
      continue;
    }
    full = true;
    const other =
      NOT_NAMES.has(plain) || (plain.endsWith('s') && NOT_NAMES.has(plain.slice(0, -1)));
    if (other && !(index > 0 && SURNAMES_TOO.has(plain) && isFirstName(first))) {
      return false;
    }
  }
  return full;
}

/** A name's word: a capital, then letters, one of them small. */
const WORD = "\\p{Lu}(?=[\\p{L}\\p{M}'’-]{0,30}\\p{Ll})[\\p{L}\\p{M}'’-]{1,30}";
/**
 * Two capitals that name a field of work, not a person's initials: "the Manager, IT
 * Infrastructure" beside "the Manager, JD Doe".
 */
const FIELDS = '(?:AI|AV|BI|CI|EV|GL|HR|HV|IP|IT|ML|OT|QA|RF|RL|UI|UX|VR) ';
/** "J.", "J. R.", "J.R." */
const INITIALS = '\\p{Lu}\\.(?: ?\\p{Lu}\\.){0,2}';
const PARTICLE = '(?:van|von|der|den|de|da|do|dos|del|della|di|du|la|le|bin|ibn|al|el|ter|ten)';
/** A nickname inside a name (`Jane "JD" Doe`, `Jane (JD) Doe`), read only before another word. */
const NICKNAME = '(?: ["“\'(]\\p{L}[\\p{L}.]{0,15}["”\')](?= \\p{Lu}))?';
const HONORIFIC =
  '(?:Dr|Mr|Mrs|Ms|Miss|Mx|Prof|Frau|Herrn?|Hr|Sra|Srta|Señora?|Sr|Mme|Mlle|Madame|Monsieur|Sig(?:\\.ra|na)?|Signora?|Dott(?:\\.ssa)?|Dhr|Mevr|Shri|Smt)\\.? (?=\\p{Lu})';
/**
 * One person's name, read from a place in the text: quotes, bold marks or a bracket before it, a
 * title of address, then up to four words or initials.
 */
const PERSON = new RegExp(
  `[\\s"“”'‘’*_[(<@]{0,4}((?:${HONORIFIC}){0,2})((?:${INITIALS} ?|(?!${FIELDS})\\p{Lu}{2} (?=${WORD}))?${WORD}${NICKNAME}(?:(?: ${PARTICLE}){0,3} (?:${WORD}|${INITIALS}|\\p{Lu}(?= \\p{Lu}\\p{Ll}))){0,3})`,
  'uy',
);
/** "Doe, Jane": the surname first, when what follows the comma is a common first name. */
const TURNED = new RegExp(`\\s{0,2}(${WORD}), ?(${WORD})(?![\\p{L}\\p{N}])`, 'uy');
/** What may follow a person's name that was cut short: a job title's word. */
const TITLE_WORD =
  /^(?:senior|lead|principal|recruiter|talent|hr|people|human|head|vp|director|manager|hiring|recruitment|recruiting|chief|partner|coordinator|specialist|phr|sphr)$/;

/** The person's name at `at`, if one stands there. */
function personAt(line: string, at: number): Person | undefined {
  PERSON.lastIndex = at;
  const found = PERSON.exec(line);
  const name = found?.[2];
  if (found === null || name === undefined) return undefined;
  const turned = turnedAt(line, at);
  if (turned !== undefined) return turned;
  const words = name.split(' ');
  // "Jane Doe Senior Recruiter": the name ends where a title starts.
  const kept = [...words];
  while (kept.length > 0 && !isPersonName(kept.join(' '))) kept.pop();
  if (kept.length === 0) return undefined;
  const cut = words[kept.length];
  if (cut !== undefined && !(kept.length > 1 && TITLE_WORD.test(bare(cut)))) return undefined;
  const text = kept.join(' ');
  const first = kept.find((word) => !isInitials(word)) ?? '';
  return {
    end: found.index + found[0].length - (name.length - text.length),
    words: kept.length,
    known:
      found[1] !== '' ||
      isFirstName(first) ||
      kept.some(isInitials) ||
      /^\p{Lu}{2}$/u.test(kept[0] ?? ''),
  };
}

function turnedAt(line: string, at: number): Person | undefined {
  TURNED.lastIndex = at;
  const found = TURNED.exec(line);
  if (found === null || !isFirstName(found[2] ?? '') || isFirstName(found[1] ?? ''))
    return undefined;
  if (!isPersonName(`${found[2]} ${found[1]}`)) return undefined;
  return { end: found.index + found[0].length, words: 2, known: true };
}

const AND_MORE = /["”*_\])]{0,3}\s?(?:,|\/|&|\+|\b(?:and|or|und|oder|et|ou|y|o|e)\b)\s?/uy;

/** The people at `at`: one, and those joined to it ("Jane Doe and John Roe", "Jane / John"). */
function peopleAt(line: string, at: number): Person | undefined {
  const first = personAt(line, at);
  if (first === undefined) return undefined;
  let { end } = first;
  for (let more = 0; more < 5; more += 1) {
    AND_MORE.lastIndex = end;
    const joined = AND_MORE.exec(line);
    if (joined === null) break;
    const next = personAt(line, joined.index + joined[0].length);
    if (next === undefined || !(next.known || (next.words > 1 && (first.known || first.words > 1))))
      break;
    end = next.end;
  }
  return { ...first, end };
}

/** A name in a script without capitals (Chinese, Japanese, Korean, Hindi, Arabic, Hebrew, Thai). */
const UNCASED =
  /[\s"“「*_]{0,3}([\p{Lo}\p{Lm}\p{M}]{1,20}(?:[ ・·][\p{Lo}\p{Lm}\p{M}]{1,20}(?![\p{L}\p{M}]|\s?:)){0,3})/uy;
/** A name's end where only a separator or a note may follow. */
const ENDS = /^["”」*_\]\s]{0,4}(?:$|[.;!?|,()<•·]|[–—-](?=\s))/u;

function uncasedAt(line: string, at: number): number | undefined {
  UNCASED.lastIndex = at;
  const found = UNCASED.exec(line);
  const name = found?.[1];
  if (found === null || name === undefined || name.length < 2 || NOT_CJK_NAMES.test(name)) {
    return undefined;
  }
  const end = found.index + found[0].length;
  // The next label may follow on the line ("联系人: 李华 电话: …").
  const rest = line.slice(end, end + 14);
  return ENDS.test(rest) || /^\s\p{L}{1,10}\s?:/u.test(rest) ? end : undefined;
}

const LEAD =
  '(?:(?:senior|sr\\.?|lead|principal|technical|tech|it|main|primary|your|our|the|assigned|internal|external|agency|job|direct|first|key|meet|ihre?|votre|su|tu) ){0,3}';
/** Whoever recruits: a role only a person has. */
const RECRUITER =
  '(?:recruiters?|sourcer|hrbp|(?:talent|recruit(?:ing|ment)|ta|hr|human resources|people|hr business|hiring) (?:acquisition )?(?:partner|specialist|manager|lead|coordinator|consultant|contact|representative|rep|director|generalist|officer|advisor|administrator|scout|executive|associate|leader)|talent acquisition (?:business )?(?:partner|specialist|manager|lead)|head of (?:talent(?: acquisition)?|people|hr|human resources|recruit(?:ing|ment)))';
/** The words of a label whose value is a person. */
const LABEL = [
  `${RECRUITER}(?:(?:['’]s)? (?:name|contact|details))?`,
  'contacts?(?: (?:person|name|details?|info(?:rmation)?|us))?|point of contact|poc|spoc',
  'line manager|reporting (?:manager|line)|supervisor|(?:job )?post(?:ed by|er)|fao|attn\\.?|c/o',
  'name of (?:the )?(?:recruiter|contact(?: person)?|hiring manager)|contact for this (?:role|job|position)',
  'ansprechpartner(?:in)?|ansprechperson|kontakt(?:person)?|persona de contacto|contacto|contato|reclutadora?|recrutadora?|personne à contacter|bewerbung(?:en)? an|recrut(?:eur|euse)|contatto|referente|contactpersoon|rekryterare|rekrutterer|rekruterka|rekruter|osoba kontaktowa|kontaktná osoba|yhteyshenkilö',
  'контакт(?:ное лицо|ы)?|контактна особа|рекрутер|рекрутёр|менеджер по персоналу|υπεύθυνος επικοινωνίας|επικοινωνία',
  '採用担当者?|担当者?|連絡先|联系人|联络人|聯絡人|联系方式|招聘负责人|招聘人员|담당자|채용 ?담당자?|संपर्क(?: व्यक्ति| करें)?|भर्तीकर्ता|جهة الاتصال|مسؤول التوظيف|للتواصل(?: مع)?|איש קשר|אשת קשר|ผู้ติดต่อ',
].join('|');
const SEPARATOR = '["”*_]{0,3}\\s?(?::|=|\\t|\\||–|—|-(?=\\s)|(?<=\\s)-)["”*_]{0,3}';
/** A label and its separator, anywhere a word starts. */
const LABELLED = new RegExp(`(?<![\\p{L}\\p{N}\\p{M}])${LEAD}(?:${LABEL})${SEPARATOR}`, 'giu');
/** Labels that head a list or a team as often: only a name that is a person's by itself. */
const WEAK_LABELLED = new RegExp(
  `(?<![\\p{L}\\p{N}\\p{M}])(?:hr|human resources|talent acquisition|manager|attention|questions|name|interviewer|(?:role|job|vacancy|requisition|req) owner|reports? to|reporting to)${SEPARATOR}`,
  'giu',
);
const ENQUIRIES = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:(?:enquir|inquir|quer)(?:y|ies)|consultant|mentor|(?:hr|hiring|talent|recruiting) team)${SEPARATOR}`,
  'giu',
);
/**
 * Whether a label at the end of `before` starts its line or a part of it (after a full stop, a
 * bar, a dash), so its value is the label's, not a sentence's going on.
 */
function startsPart(before: string): boolean {
  // The marks, digits and spaces just before the label, read once from where they start.
  const marks = /(?<![\s\p{P}\p{S}\d])[\s\p{P}\p{S}\d]*$/u.exec(before)?.[0] ?? '';
  return marks.length === before.length || /[.!?;|•·\t(\n]|\s[–—-]/u.test(marks);
}

/** A role, then its holder's name with no separator ("our Talent Partner Jane Doe"). */
const ROLE_THEN_NAME = new RegExp(`(?<![\\p{L}\\p{N}])${LEAD}(?:${RECRUITER}),?(?= )`, 'giu');
/** "The hiring manager for this role is Jane", "Ihre Ansprechpartnerin ist Anna Müller". */
const ROLE_IS = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${RECRUITER}|consultant|contact(?: person)?|point of contact|ansprechpartner(?:in)?|ansprechperson)(?: (?:for|of|on|handling|responsible)(?![\\p{L}])[^.!?,;:\\n]{1,40})? (?:is|will be|ist|est|es|è)(?= )`,
  'giu',
);

/** A request that may name a product or a company too: only a name that is a person's by itself. */
const REQUEST = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${[
    '(?:reach(?: out to)?|contact|call|e-?mail|message|text|ping|dm|phone|ring|write to|ask(?: for)?|follow(?: up with)?)',
    '(?:(?:speak|talk|chat|connect|meet) (?:to|with)|get in (?:touch|contact) with)',
    '(?:(?:schedule|book|arrange|set up)(?: [\\p{L}\\d-]+){0,4} with)',
    '(?:drop (?:a|an) \\p{L}+ to|drop|give|apply (?:to|with|through|via)|c/o|fao|attn\\.?|posted by)',
    '(?:work(?:ing)? under|(?:line )?managed by|line management by|supervised by|referred by|interviewed by|under the (?:supervision|direction|leadership|guidance) of)',
    '(?:wenden sie sich(?: \\p{L}+){0,3} an|kontaktieren sie(?: bitte)?|contactez|contacter|écrivez à|contacte(?: con| a)?|contacta(?: con| a)?|contatta(?:re|te)?|scrivi a|neem contact op met|kontakta|skontaktuj się z|entre em contato com|fale com|steht ihnen|beantwortet(?: ihnen)?)',
    '(?:пишите|обращайтесь к|свяжитесь с)',
  ].join('|')})(?= )`,
  'giu',
);
/** After a requested name, the sentence goes on about how, when or why, never with a noun. */
const REQUEST_GOES_ON =
  /^["”*_)\]]{0,3}(?:\s*$|\s?[\p{P}\p{S}\uE000]| (?:on|at|for|about|regarding|via|with|by|if|or|and|to|from|in|directly|here|today|now|who|when|before|a|an|voor|für|för|pour|para|per|al|au|gerne|unter|zur)(?![\p{L}\p{N}]))/u;
/** An application, a CV or a question sent to someone: any name of two words. */
const SENT_TO = [
  /(?<![\p{L}\p{N}])(?:cvs?|r[eé]sum[eé]s?|curriculum(?: vitae)?|applications?|cover letters?|portfolios?|enquir(?:y|ies)|inquir(?:y|ies)|queries|questions)(?:(?! to )[ ,/&\p{L}]){0,60} (?:to|for the attention of)(?= )/giu,
  /(?<![\p{L}\p{N}])share(?:(?! with )[ ,/&\p{L}]){0,60} with(?= )/giu,
  /(?<![\p{L}\p{N}])(?:cv|curr[ií]culum|currículo|lebenslauf|bewerbung(?:en)?|candidatures?|candidatura)(?: \p{L}+){0,3} (?:à|a|an|para)(?= )/giu,
];
/** "Your application will be reviewed by Birgit Lindqvist." */
const READ_BY =
  /(?<![\p{L}\p{N}])(?:applications?|cvs?|r[eé]sum[eé]s?)(?: \p{Ll}+){0,3} (?:reviewed|screened|assessed|handled|read) by(?= )/giu;
/** "You would join Emeka Obi's team": whom one would work for. */
const JOINS = /(?<![\p{L}\p{N}])join(?:ing)?(?= )/giu;
/** The name is read with its "’s" (`WORD`). */
const OWN_TEAM = /^['’]?s (?:\p{Ll}+ ){0,2}team(?!\p{L})/u;
/** Whom the role reports to, a title before the name ("Reports to: CTO (Jane Doe)"). */
const REPORTS_TO = /(?<![\p{L}\p{N}])report(?:s|ing)?(?: directly)? (?:in)?to\b[^.!?\n]{0,80}/giu;

/** "Jane Doe, HR Manager", "Jane from our talent team": a name, then a recruiting role. */
const THEN_ROLE = new RegExp(
  `^["”)\\]]{0,2}(?:\\s?[,|(]|\\s[–—-]|\\s(?:from|in|with|of|is|at|leads|runs|heads|handles|manages))\\s?(?:(?:a|the|our|your) )?${LEAD}(?:${RECRUITER}|recruit\\p{L}*|talent (?:acquisition|team)|hr|human resources|people (?:team|operations|ops)|hiring(?: team)?)(?![\\p{L}\\p{N}])`,
  'iu',
);
/** "Jane Doe can help", "Jane Doe is your contact", "Anna Müller hilft gerne". */
const THEN_HELPS =
  /^ (?:(?:can|will|would|is) (?:be )?(?:happy |glad |able |available )?(?:to )?(?:help|assist|answer|reach out|contact you|guide you|be in touch|take your|your (?:main |primary )?(?:contact|point of contact))|hilft|steht ihnen|beantwortet)(?![\p{L}\p{N}])/iu;
/** Some word of the two patterns above: most lines hold none. */
const MAY_FOLLOW_A_NAME =
  /recruit|sourcer|hr|talent|human res|people|hiring|ta |help|assist|answer|reach|contact|guide|touch|take your|hilft|steht|beantwortet/iu;
/** Whoever writes the text says who they are; a contact only where the line is about hiring. */
const INTRODUCES = /(?<![\p{L}\p{N}])(?:my name is|i['’]m|i am|this is)(?= )/giu;
const HIRING_LINE =
  /(?<![\p{L}])(?:recruit|talent|hiring|hr(?![\p{L}])|people team|contact|reach|your (?:cv|application))/iu;
const QUESTIONS_THEN = /(?<![\p{L}\p{N}])(?:questions|interested|fragen)\s?[?!:–-]{1,2}(?= )/giu;

/** Lowercase names: only a common first name that is no word ("contact jane doe for details"). */
const LOWER_NAME =
  /\s?(\p{Ll}[\p{Ll}'’-]{1,30})((?: \p{Ll}[\p{Ll}'’-]{1,30}){0,2})(?=$|["”)\s]{0,4}[,.;!?|<](?![\p{L}\p{N}@])| \(| (?:for|at|on|about|via|with|if|or|and|to)\b|\s*$)/uy;
const LOWER_ASK = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${LEAD}(?:${LABEL})${SEPARATOR}|(?:contact|e-?mail|message|call|text|ask|reach out to|write to|speak to|speak with|talk to))`,
  'giu',
);

function lowerAt(line: string, at: number): number | undefined {
  LOWER_NAME.lastIndex = at;
  const found = LOWER_NAME.exec(line);
  const first = found?.[1];
  if (found === null || first === undefined) return undefined;
  if (!FIRST_NAMES.has(first) || WORDS_TOO.has(first)) return undefined;
  const rest = (found[2] ?? '').trim().split(' ');
  const stop = rest.findIndex((word) => NOT_LOWERCASE_NAMES.has(word) || NOT_NAMES.has(word));
  const surname = stop === -1 ? rest : rest.slice(0, stop);
  const start = found.index + found[0].indexOf(first);
  return start + [first, ...surname.filter((word) => word !== '')].join(' ').length;
}

/** The trailing "Jane Doe" of a run of capitalised words, read from each of its words. */
const NAME_STARTS = /(?<![\p{L}\p{N}\p{M}'’.-])(?=\p{Lu})/gu;

/** Where a line gives a person a contact or reporting role, by these rules: `[start, end]`. */
export function* roleSpans(line: string): Generator<[number, number]> {
  const from = (found: RegExpMatchArray) => (found.index ?? 0) + found[0].length;
  for (const found of line.matchAll(LABELLED)) {
    const at = from(found);
    const start = found.index;
    const uncased = uncasedAt(line, at);
    if (uncased !== undefined) yield [start, uncased];
    const people = peopleAt(line, at);
    if (people === undefined) continue;
    const begins = startsPart(line.slice(Math.max(0, start - 40), start));
    const ends = ENDS.test(line.slice(people.end, people.end + 6));
    // "Contact: Austin, Texas" and "Recruiter: Greenhouse, Lever" name nobody.
    if (people.known ? people.words > 1 || ends || begins : begins && ends && people.words > 1) {
      if (!placeEnds(line, people.end)) yield [start, people.end];
    }
  }
  for (const found of line.matchAll(WEAK_LABELLED)) {
    const people = peopleAt(line, from(found));
    if (people?.known && !placeEnds(line, people.end)) yield [found.index, people.end];
  }
  for (const found of line.matchAll(ENQUIRIES)) {
    const people = peopleAt(line, from(found));
    if (people === undefined || placeEnds(line, people.end)) continue;
    const ends = ENDS.test(line.slice(people.end, people.end + 6));
    if (people.known || (people.words > 1 && ends)) yield [found.index, people.end];
  }
  for (const pattern of [ROLE_THEN_NAME, ROLE_IS]) {
    for (const found of line.matchAll(pattern)) {
      const people = peopleAt(line, from(found));
      if (people === undefined) continue;
      // "Your recruiter will be Emeka.": one word is a name only as who recruits; "Your point of
      // contact will be Slack." names nobody.
      const who =
        pattern === ROLE_IS &&
        (people.words > 1 ||
          (!/contact|consultant/i.test(found[0]) &&
            /^\s*(?:$|[.!?,;(])/.test(line.slice(people.end, people.end + 6))));
      if (who || (people.known && (people.words > 1 || pattern === ROLE_IS))) {
        yield [found.index, people.end];
      }
    }
  }
  for (const pattern of [REQUEST, QUESTIONS_THEN]) {
    for (const found of line.matchAll(pattern)) {
      const at = from(found);
      const people = peopleAt(line, at);
      if (!people?.known || !REQUEST_GOES_ON.test(line.slice(people.end, people.end + 24)))
        continue;
      if (!placeEnds(line, people.end)) yield [found.index, people.end];
    }
  }
  for (const pattern of SENT_TO) {
    for (const found of line.matchAll(pattern)) {
      const people = peopleAt(line, from(found));
      // "Share … with" is said of teams and customers too.
      const sent = !/^share/i.test(found[0]);
      if (people?.known || (sent && people !== undefined && people.words > 1)) {
        yield [found.index, people.end];
      }
    }
  }
  for (const found of line.matchAll(READ_BY)) {
    const people = peopleAt(line, from(found));
    if (people?.known) yield [found.index, people.end];
  }
  for (const found of line.matchAll(JOINS)) {
    const people = peopleAt(line, from(found));
    if (people?.known && OWN_TEAM.test(line.slice(people.end - 2, people.end + 40))) {
      yield [found.index, people.end];
    }
  }
  for (const found of line.matchAll(INTRODUCES)) {
    const people = peopleAt(line, from(found));
    if (people === undefined || !HIRING_LINE.test(line)) continue;
    if (people.known || /^my name/i.test(found[0])) yield [found.index, people.end];
  }
  for (const found of line.matchAll(REPORTS_TO)) {
    for (const word of found[0].matchAll(NAME_STARTS)) {
      const at = found.index + word.index;
      const person = personAt(line, at);
      if (!person?.known || streetEnds(line, person.end)) continue;
      // One name alone only right after "to" ("Reporting to Sarah (VP Sales)").
      const alone = /to:? $/i.test(found[0].slice(0, word.index));
      if (
        person.words > 1 ||
        (alone && ENDS.test(line.slice(person.end, person.end + 8).trimStart()))
      ) {
        yield [found.index, person.end];
      }
    }
  }
  const introduced = MAY_FOLLOW_A_NAME.test(line) ? line.matchAll(NAME_STARTS) : [];
  for (const word of introduced) {
    const person = personAt(line, word.index);
    if (person === undefined) continue;
    const rest = line.slice(person.end, person.end + 80);
    // Another name of two words only as "Jane Doe from HR": "Example Corp, Talent Partner" may be
    // a company and a title.
    if (!person.known && !(person.words > 1 && /^ (?:from |\()/.test(rest))) continue;
    if (THEN_ROLE.test(rest) || THEN_HELPS.test(rest)) yield [word.index, person.end];
  }
  for (const found of line.matchAll(LOWER_ASK)) {
    const end = lowerAt(line, from(found));
    if (end !== undefined) yield [found.index, end];
  }
}

const streetEnds = (line: string, at: number) =>
  /^\.? ?(?:Blvd|Boulevard|Street|St|Ave|Avenue|Road|Rd|Drive|Way|Lane|Ln|Parkway|Pkwy)\b/u.test(
    line.slice(at, at + 12),
  );
/** After a name, a state's or a country's name or code: the name is a place's. */
const placeEnds = (line: string, at: number) => {
  const after = /^,\s?([\p{L}.]{2,20})(?: [\d-]{5,10})?[\s.;)]*$/u.exec(
    line.slice(at, at + 40),
  )?.[1];
  if (after === undefined) return false;
  return PLACES.has(bare(after)) || /^(?:[A-Z]{2}|USA|UAE)$/.test(after);
};

/** Whether a line names one or more people and nothing else ("Jane & John", "Name: JANE DOE"). */
export function onlyPeople(line: string, needKnown = false): boolean {
  const at = /^(?:[\s\p{P}\p{S}]*name\s?:)?[\s\p{P}\p{S}]*/iu.exec(line)?.[0].length ?? 0;
  const people = peopleAt(line, at);
  if (people !== undefined && (people.known || !needKnown)) {
    if ((people.words > 1 || people.known) && /^[\s\p{P}\p{S}]*$/u.test(line.slice(people.end)))
      return true;
  }
  if (needKnown) return false;
  const uncased = uncasedAt(line, at);
  return uncased !== undefined && uncased - at <= 20 && line.slice(uncased).trim() === '';
}

/** A line that is only a contact label ("Recruiter name:", "Contact information", "担当者:"). */
export const isLabelLine = (line: string) => LABEL_ALONE.test(line);
const LABEL_ALONE = new RegExp(
  `^[\\s\\p{P}\\p{S}]*${LEAD}(?:${LABEL}|hiring team|recruiting team)(?:${SEPARATOR})?[\\s\\p{P}]*$`,
  'iu',
);

/** Characters of a line read for a name beside removed contact data. */
const BESIDE = 90;
/** Between a name and the data after it: a separator, or how to reach them. */
const BEFORE_DATA =
  /^(?: \([^)\n]{1,20}\))?[\s\p{P}\p{S}]{0,4}(?:(?:on|at|via|by|or|e-?mail|phone|tel|mobile|mob|cell|direct|m|t|p|e|ph)(?![\p{L}])[\s\p{P}]{0,4}){0,3}$/iu;
/** Before a name of one word, what says it is a person's ("call Jane on …"). */
const CALLED =
  /(?<!\p{L})(?:call(?:ing)?|text(?:ing)?|contacting|e-?mailing|ring|phone|tel|mobile|cell|reach|contact|whatsapp|e-?mail|ask for|hr)[ :-]{1,3}$/iu;
/** Between data and a name after it ("415-555-0100 (Jane)", "… - Jane Doe", "… ask for Jane"). */
const AFTER_DATA = /^\s?(?:[(–—,/|:-]|ask for|and ask for|c\/o)\s?/iu;

/**
 * The line with the names that stand right beside its removed contact data taken out (each place
 * marked `mark`): "Jane Doe <…>", "call Jane …", "… (Jane)". A name of two words goes even if it
 * may be a company's: beside a contact detail, a little too much is better than a person's name.
 */
export function cutBeside(line: string, read: string, mark: string): string {
  const cuts: [number, number][] = [];
  for (let at = read.indexOf(mark); at !== -1; at = read.indexOf(mark, at + 1)) {
    const begin = Math.max(read.lastIndexOf(mark, at - 1) + 1, at - BESIDE, 0);
    for (const word of read.slice(begin, at).matchAll(NAME_STARTS)) {
      const start = begin + word.index;
      const person = personAt(read, start);
      if (person === undefined || person.end > at) continue;
      const asked = CALLED.test(read.slice(Math.max(begin, start - 20), start));
      if (!person.known && !asked && person.words < 2) continue;
      if (!BEFORE_DATA.test(read.slice(person.end, at))) continue;
      cuts.push([start, person.end]);
      break;
    }
    const joined = AFTER_DATA.exec(read.slice(at + 1, at + 20));
    if (joined === null) continue;
    const start = at + 1 + joined[0].length;
    const person = personAt(read, start);
    const sure = person?.known || /ask for|\(/i.test(joined[0]);
    if (person !== undefined && sure && ENDS.test(read.slice(person.end, person.end + 6))) {
      cuts.push([start, person.end]);
    }
  }
  let out = '';
  let from = 0;
  for (const [start, end] of cuts.sort((a, b) => a[0] - b[0])) {
    if (start < from) continue;
    out += line.slice(from, start);
    from = end;
  }
  return out + line.slice(from);
}
