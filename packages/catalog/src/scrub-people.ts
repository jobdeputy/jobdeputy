/**
 * The scrubber's people (`scrub.ts`): where a text names a person in a contact or reporting role.
 */

import { isLabelLine, isPersonName, onlyPeople, roleSpans } from './scrub-roles.js';
import { ACRONYMS, NOT_LOWERCASE_NAMES, NOT_NAMES } from './scrub-words.js';

/** Before a name: a title of address, in English, German, Spanish, French or Italian. */
const HONORIFIC =
  '(?:(?:Dr|Mr|Mrs|Ms|Mx|Prof|Frau|Herr|Sra|Srta|Sr|Mme|Mlle|M|Sig(?:\\.ra)?|Dott(?:\\.ssa)?)\\.? )?';
/** Lowercase words inside a name ("Jane van der Berg", "Jan de Vries"). */
const PARTICLES = '(?: (?:van|von|der|den|de|da|del|della|di|du|la|le|bin|ibn|al|el|ter|ten)){0,3}';
/** A capitalised name of one to four words (the first with a lowercase letter: not "CTO"). */
const NAME = `\\p{Lu}\\p{Ll}[\\p{L}'’-]{0,30}(?:${PARTICLES} \\p{Lu}[\\p{L}'’-]{1,30}){0,3}`;
/** Contact labels in German, Spanish, French, Italian, Portuguese and Dutch (#517). */
const FOREIGN_LABELS =
  'ansprechpartner(?:in)?|ansprechperson|kontaktperson|kontakt|contacto|contato|persona de contacto|reclutador(?:a)?|recrutador(?:a)?|personne à contacter|interlocut(?:eur|rice)|recrut(?:eur|euse)|contatto|referente|persona di riferimento|selezionat(?:ore|rice)|contactpersoon';
/** The words of a contact label (no name): a heading, or a label whose name is on the next line. */
const ROLE_WORDS = `contact(?: person)?|recruiter|recruiting contact|talent partner|hiring manager|line manager|manager|supervisor|point of contact|spoc|attn|attention|reporting line|${FOREIGN_LABELS}`;

/**
 * Words that introduce whom to contact or report to; the name, if any, comes right after.
 * Asking words (`ASKS`, `IMPERATIVE`, `REPORTS`) need no colon before the name; the rest are
 * labels, and do.
 */
const CONTACT = new RegExp(
  `\\b(?:${ROLE_WORDS}|reach out to|questions to|send (?:your )?(?:cv|resume|résumé|application) to|e-?mail|message|ask|write to|dm|call|text|ping|get in touch with|(?:speak|talk) (?:to|with)|direct (?:all |any |your )?(?:inquiries|enquiries|questions|queries|applications|resumes|cvs) to|(?:be|are|is) (?:sent|addressed) to|report(?:s|ing)? (?:directly |in)?to|posted by)(?![\\p{L}\\p{N}])`,
  'giu',
);
/**
 * Right after such words: a capitalised name of one to four words, maybe after a colon or a
 * dash ("Recruiter – Jane Doe"), and before punctuation or a separator ("Jane Doe | jane@…").
 */
const NAME_AFTER = new RegExp(
  `^ ?((?: ?:| [|\\u2013\\u2014-]) ?)?${HONORIFIC}(\\p{Lu}(?=[\\p{L}'’-]*\\p{Ll})[\\p{L}'’-]{1,30}(?:${PARTICLES} \\p{Lu}[\\p{L}'’.-]{0,30}){0,3})(?=$|[\\s,.;!?()<]*$|\\s?[,.;!?(<]| [|/\\u2013\\u2014-](?: |$)| (?:for|about|regarding|with|at|on|via|if|or|in)\\b| (?=\\p{Ll}))`,
  'u',
);
/**
 * Before a contact keyword, what makes it a request: a sentence's start, "please", "you can".
 * A sentence mark is looked for only from the start of the last run of marks, so a long run is
 * read once.
 */
const ASKING_BEFORE =
  /(?:(?:^|\b(?:please|can|may|should|free to|kindly|questions|details|information))[\s\p{P}]*|(?<![\s\p{P}])(?=[\s\p{P}]*$)[\s\p{P}]*?[.!?,;:][\s\p{P}]*)$/iu;
/** Words that ask the reader to write to someone (a title before a name needs a colon). */
const ASKS = /^(?:contact|reach out to|questions to|send|(?:be|are|is) (?:sent|addressed) to)/i;
/** Verbs that ask only as a sentence's request ("Questions? Email Jane Doe."), never inside one. */
const IMPERATIVE =
  /^(?:e-?mail|message|ask|write to|dm|call|text|ping|get in touch with|(?:speak|talk) (?:to|with)|direct .+ to)$/i;
/** Of those, verbs that are often a noun's first word ("Call Routing", "Text Mining"). */
const NOUNLIKE = /^(?:call|text|ping)$/i;
/** Whom the role reports to, or who posted it: a name after these needs no request. */
const REPORTS = /^(?:report|posted by)/i;
/** Before "report to" and one name word: a subject ("you will", "this role") makes it a person. */
const REPORT_SUBJECT = /\b(?:you|you'll|will|role|position|who|which)\b[^.!?]{0,40}$/iu;
/** After a name, a street's word: the name is a street's ("Martin Luther King Jr. Blvd"). */
const STREET_AFTER =
  /^\.? ?(?:Blvd|Boulevard|Street|St|Ave|Avenue|Road|Rd|Drive|Way|Lane|Ln|Parkway|Pkwy)\b/u;
/** "Your recruiter for this role is Jane Doe": a contact named as who it is. */
const CONTACT_IS = new RegExp(
  `\\b(?:[Rr]ecruiter|[Hh]iring [Mm]anager|[Mm]anager|[Pp]oint of [Cc]ontact|[Cc]ontact(?: person)?)(?: for this (?:role|position|job|opening))? (?:is|will be) ${HONORIFIC}(\\p{Lu}\\p{Ll}[\\p{L}'’]{0,30}(?:${PARTICLES} \\p{Lu}[\\p{L}'’-]{1,30}){1,3})(?=\\s*(?:$|[,.;!?(<]))`,
  'gu',
);
/** "Your recruiter, Jane Doe, will…": a contact named after a comma. */
const CONTACT_COMMA = new RegExp(
  `\\b(?:[Yy]our|[Oo]ur|[Tt]he) (?:recruiter|hiring manager|talent partner|point of contact|contact person)(?: for this (?:role|position|job|opening))?,? ${HONORIFIC}(${NAME})(?=\\s?[,(.;!?]|$| (?:will|is|can|at|who)\\b)`,
  'gu',
);
/**
 * "Jane Doe is the recruiter", "Jane Doe, our recruiter,", "Jane Doe (Recruiter)": a name, then
 * its contact role.
 */
const IS_CONTACT = new RegExp(
  `(?<![\\p{L}'’-])${HONORIFIC}(${NAME})(?: (?:is|will be) (?:your|the|our) |, (?:our|your|the) | \\()(?:main |primary )?([Rr]ecruiter|[Hh]iring [Mm]anager|[Tt]alent [Pp]artner|[Pp]oint of [Cc]ontact|[Cc]ontact(?: [Pp]erson)?)(?![\\p{L}])`,
  'gu',
);
/**
 * "This role reports directly to the CEO, Jane Doe": a title one person holds, then the name.
 * After another title a name needs a common first name (`scrub-roles.ts`): "the Vice President,
 * Total Rewards" and "the Senior Director, Procurement" name a team.
 */
const REPORTS_TO_TITLED = new RegExp(
  `\\b[Rr]eport(?:s|ing)? (?:directly )?to (?:the|our|your) (?:[\\p{L}&-]{1,30} ){0,2}(?:C[A-Z]O|[Ff]ounder|[Oo]wner|(?<!Vice |vice )[Pp]resident), ${HONORIFIC}(${NAME})(?=[\\s,.;!?(]|$)`,
  'gu',
);
/** "Contact the hiring team: Jane Doe (Talent)": a contact label, then two or more name words. */
const CONTACT_LABEL = new RegExp(
  `^[\\s\\p{P}]*(?:(?:[Pp]lease|[Ff]or questions,?|[Yy]our|[Oo]ur|[Ii]hr|[Ii]hre) )?(?:[Cc]ontact|[Rr]ecruiter|[Hh]iring [Mm]anager|[Tt]alent [Pp]artner|[Pp]oint of [Cc]ontact|[Aa]nsprechpartner(?:in)?|[Kk]ontakt(?:person)?|[Cc]ontacto|[Cc]ontato|[Pp]ersona de contacto|[Pp]ersonne à contacter|[Cc]ontatto|[Rr]eferente|[Cc]ontactpersoon)(?: (?:the|our|your|hiring|recruiting|talent|team|person|for|this|role|position|job|us))* ?: ?${HONORIFIC}(\\p{Lu}\\p{Ll}[\\p{L}'’-]{0,30}(?:${PARTICLES} \\p{Lu}[\\p{L}'’-]{1,30}){1,3})(?=$|[\\s,.;!?()<|/])`,
  'u',
);
/** "Recruiter: jane doe": a lowercase name of two or three words, alone after a label (#517). */
const LOWERCASE_LABELLED =
  /^[\s\p{P}]*(?:[Cc]ontact(?: [Pp]erson)?|[Rr]ecruiter|[Hh]iring [Mm]anager|[Tt]alent [Pp]artner|[Pp]oint of [Cc]ontact|SPOC|spoc) ?[:\u2013\u2014-] ?(\p{Ll}[\p{Ll}'’-]{1,30}(?: \p{Ll}[\p{Ll}'’-]{1,30}){1,2})[\s.]*$/u;
/** A line that is only a contact label, its name on the next line ("Recruiter:", "Contact"). */
const LABEL_LINE = new RegExp(
  `^[\\s\\p{P}]*(?:(?:your|our|ihr|ihre) )?(?:${ROLE_WORDS}|posted by|reports? to) ?[:\\u2013\\u2014-]?\\s*$`,
  'iu',
);
/** A letter's sign-off, its writer's name on the next line. */
export const SIGN_OFF =
  /^(?:(?:with )?(?:(?:best|kind|kindest|warm|warmest|many) )?(?:regards|wishes|thanks)|thanks (?:and|&) (?:(?:best|kind|warm) )?regards|(?:we )?look forward to your application|looking forward to (?:hearing from|meeting|speaking (?:to|with)|talking (?:to|with)) you(?: soon)?|(?:hope to )?(?:see|hear from) you soon|best|warmly|greetings|regards|thanks|thank you|cheers|sincerely|yours (?:sincerely|truly)|all the best|talk soon|speak soon|mit freundlichen grüßen|mfg|viele grüße|saludos|un saludo|cordialement|bien à vous|cordiali saluti)[\s,.!]*$/iu;
/** "(she/her)": a person's pronouns, read past when looking for a name. */
export const PRONOUNS = /\((?:she|he|they|ze|xe)\/[a-z]{2,5}\)/giu;
/**
 * After a name, a US state, a country code or a country ending the line (a ZIP may follow): a
 * place ("Contact: Boston, MA", "Buenos Aires, Argentina"), not a person ("Jane Doe, NY office"
 * is one).
 */
const PLACE_AFTER =
  /^\s?,\s?(?:A[KLRZ]|C[AOT]|D[CE]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY]|UK|USA?|Argentina|Australia|Austria|Belgium|Brazil|Canada|Chile|China|Colombia|Denmark|Egypt|England|Finland|France|Germany|Greece|India|Indonesia|Ireland|Israel|Italy|Japan|Kenya|Korea|Malaysia|Mexico|Netherlands|Nigeria|Norway|Pakistan|Peru|Philippines|Poland|Portugal|Romania|Scotland|Singapore|Spain|Sweden|Switzerland|Taiwan|Thailand|Turkey|Ukraine|Vietnam|Wales)(?![\p{L}\p{N}])(?=[\s\d.;)-]*$)/u;
/** Text after a keyword in which its name is looked for: the longest name with room to spare. */
const NAME_WINDOW = 300;

/**
 * What is left of a line once its data went: nothing but a label ("Email:", "Call or").
 * Each word must end the word, so "andm" can't split as and+m or an+dm (no backtracking blowup).
 */
export const LABEL_ONLY =
  /^[\s\p{P}]*(?:(?:e-?mail|phone|tel|telephone|mobile|mob|cell|ph|fax|call|whatsapp|contact|number|direct|line|reach|write|text|connect|follow|twitter|instagram|dm|x|p|t|m|ruf|an|at|or|and|on|us|me|to)(?![\p{L}\p{N}])[\s\p{P}]*)*$/iu;

/** Small words of a line written in capitals. */
const SMALL =
  /^(?:for|or|and|to|at|on|with|via|in|the|of|a|an|is|be|will|by|if|your|our|as|from|about|please|von|van|der|den|de|da|del|la|le)$/i;
const SHOUTED = /(?<![\p{L}\p{N}.'’-])\p{Lu}[\p{Lu}'’-]{1,40}(?![\p{L}\p{N}])/gu;
/** Two words in capitals side by side. */
const SHOUTED_PAIR =
  /(?<![\p{L}\p{N}'’-])\p{Lu}[\p{Lu}'’-]{1,40} \p{Lu}[\p{Lu}'’-]{1,40}(?![\p{L}\p{N}])/u;

/**
 * The line as it would be written without capitals, of the same length ("RECRUITER: JANE DOE" →
 * "Recruiter: Jane Doe"), to look for names in. Abbreviations ("CTO") and a state's code after a
 * comma stay, and so does a word in capitals alone in a line of small letters, unless `everyWord`.
 */
export function unshout(line: string, everyWord = false): string {
  if (!everyWord && /\p{Ll}/u.test(line) && !SHOUTED_PAIR.test(line)) return line;
  return line.replace(SHOUTED, (word: string, offset: number) => {
    if (ACRONYMS.has(word.toLowerCase())) return word;
    if (word.length === 2 && /,\s?$/.test(line.slice(Math.max(0, offset - 2), offset))) return word;
    const lower = word.toLowerCase();
    if (lower.length !== word.length) return word;
    if (SMALL.test(lower)) return lower;
    return lower.replace(/(?<=^|['’-])\p{Ll}/gu, (letter) =>
      letter.toUpperCase().length === 1 ? letter.toUpperCase() : letter,
    );
  });
}

/** A line that is only a name, or a recruiter's title, as under a signature's contact line. */
export const NAME_LINE = new RegExp(
  `^\\p{Lu}\\p{Ll}[\\p{L}'’.-]{0,30}(?:${PARTICLES} \\p{Lu}[\\p{L}'’.-]{0,30}){1,3}$`,
  'u',
);
const ONE_NAME = /^\p{Lu}\p{Ll}[\p{L}'’-]{1,30}$/u;
export const TITLE_LINE =
  /^(?:(?:Senior|Lead|Principal|Technical|Tech|Executive|Global|Campus|University|IT|HR|Talent|Acquisition|Recruiting|People|Hiring|Corporate)[ ,&/-]+){0,4}(?:Recruiter|Recruiting Partner|Talent Partner|Acquisition Partner|Acquisition Specialist|Acquisition Manager|Acquisition|Sourcer|HR Business Partner|People Partner|Recruiting Coordinator|Hiring Manager)(?:(?:,| at| [|–—-]) [\p{L}\p{N}&.' -]{1,40})?$/u;

/** A title of people who hire, that may as well head a job of its own: only under a common name. */
const HIRING_TITLE =
  /^(?:(?:Senior|Lead|Global|Regional|Corporate|Chief) ){0,2}(?:(?:HR|Human Resources|Talent|People|Recruitment|Recruiting|Hiring)(?: (?:&|and) \p{Lu}\p{Ll}+| Operations| Acquisition)? (?:Manager|Director|Lead|Partner|Specialist|Consultant|Coordinator|Generalist|Officer|Representative|Executive)|(?:Head|Director|VP) of (?:Talent(?: Acquisition)?|People|HR|Human Resources|Recruiting|Recruitment))(?:(?:,| at| [|–—-]) [\p{L}\p{N}&.' -]{1,40})?$/u;
export const isHiringTitle = (line: string) => TITLE_LINE.test(line) || HIRING_TITLE.test(line);

/** A line that is only a person's name (and maybe pronouns): two to four capitalised words. */
export function isNameLine(line: string | undefined, oneWord = false): boolean {
  const text = unshout((line ?? '').replace(PRONOUNS, '').trim()).replace(/[,.]$/u, '');
  return (
    onlyPeople(text) ||
    ((NAME_LINE.test(text) || (oneWord && ONE_NAME.test(text))) && isPersonName(text)) ||
    namesAndTitlesOnly(text)
  );
}

/**
 * What is left of a contact line once its data went, when it holds only a person's name and
 * titles (`Jane Doe | Recruiter |`, `Jane Doe,`): the name goes with it.
 */
export function namesAndTitlesOnly(text: string, titled = false): boolean {
  const parts = unshout(text)
    .replace(/^[\s\p{P}]+|(?<=\s)[–—-]\s*$/gu, '')
    .split(/[|·•,;/]|\s[–—-]\s/u)
    .map((part) => part.trim())
    .filter((part) => part !== '' && !LABEL_ONLY.test(part));
  if (parts.length === 0) return false;
  let name = false;
  let title = false;
  for (const part of parts) {
    if (titled ? isHiringTitle(part) : TITLE_LINE.test(part)) {
      title = true;
      continue;
    }
    // One word alone is no one's name ("Remote,"); beside a title it is ("Jane | Recruiter").
    if (!(NAME_LINE.test(part) || (ONE_NAME.test(part) && parts.length > 1))) return false;
    if (!isPersonName(part)) return false;
    name = true;
  }
  // With no contact data on the line (`titled`), a signature puts its full name first ("Jane
  // Doe | Senior Recruiter"); a job's own title puts its place after ("Senior Recruiter,
  // Austin").
  if (titled) {
    const first = parts[0] ?? '';
    return title && NAME_LINE.test(first) && isPersonName(first);
  }
  return name;
}

/** Whether a name right after a keyword, or a label, is a place's ("New York, NY"). */
const placeFollows = (rest: string) => PLACE_AFTER.test(rest);

/** The trailing words of a name that are a person's ("Today Jane Doe" → "Jane Doe"). */
function personTail(name: string): string | undefined {
  const words = name.split(' ');
  while (words.length > 0 && !isPersonName(words[0] ?? '')) words.shift();
  const tail = words.join(' ');
  return tail !== '' && isPersonName(tail) ? tail : undefined;
}

/**
 * Where a line names a person in a contact or reporting role: "contact Jane Doe.", "Recruiter:
 * Jane Doe", "reach out to Priya", "you will report to Jane Doe". The span runs from the
 * keyword to the name's end. A name made only of a team's, a title's, an organisation's or a
 * place's words ("contact Human Resources", "Contact Us", "Contact: New York, NY") is no person.
 */
function* namedSpans(original: string): Generator<[number, number]> {
  // Pronouns are read as spaces, so the spans still match the line's own.
  const line = original.replace(PRONOUNS, (pronouns) => ' '.repeat(pronouns.length));
  // Named as who the contact is, after a label that names one ("Contact the hiring team:"), or
  // the other way round ("Jane Doe is the recruiter").
  for (const pattern of [CONTACT_IS, CONTACT_LABEL, CONTACT_COMMA, REPORTS_TO_TITLED]) {
    for (const found of pattern.global ? line.matchAll(pattern) : [pattern.exec(line)]) {
      const name = found?.[1];
      if (found == null || name === undefined || !isPersonName(name)) continue;
      if (placeFollows(line.slice(found.index + found[0].length))) continue;
      yield [found.index, found.index + found[0].length];
    }
  }
  for (const named of line.matchAll(IS_CONTACT)) {
    const tail = named[1] === undefined ? undefined : personTail(named[1]);
    // One word is a name only as a recruiter's or a hiring manager's ("Slack will be your
    // point of contact" names nobody).
    const role = named[2]?.toLowerCase() ?? '';
    if (
      tail !== undefined &&
      (tail.includes(' ') || /recruiter|hiring manager|talent partner/.test(role))
    ) {
      yield [named.index + named[0].indexOf(tail), named.index + named[0].length];
    }
  }
  const lowercase = LOWERCASE_LABELLED.exec(line)?.[1];
  if (
    lowercase?.split(' ').every((word) => !NOT_NAMES.has(word) && !NOT_LOWERCASE_NAMES.has(word))
  ) {
    yield [0, line.length];
  }
  for (const keyword of line.matchAll(CONTACT)) {
    const at = keyword.index ?? 0;
    const end = at + keyword[0].length;
    const after = line.slice(end, end + NAME_WINDOW);
    const found = NAME_AFTER.exec(after);
    const name = found?.[2];
    if (found === null || name === undefined) continue;
    const words = name.split(' ');
    const rest = after.slice(found[0].length);
    const span: [number, number] = [at, end + found[0].length];
    // Every word of a name is a name's: "Engineering Leadership" is a team's, "New York" a place,
    // "Martin Luther King Jr. Blvd" a street.
    if (!isPersonName(name) || placeFollows(rest) || STREET_AFTER.test(rest)) continue;
    const before = line.slice(Math.max(0, at - 80), at);
    // A name stands after a colon ("Recruiter: Jane Doe"), or after words that ask the reader
    // to write to someone, ending the sentence or the clause ("reach out to Priya.", "contact
    // Priya Sharma, Talent Partner"). "Reach out to Passive Candidates via LinkedIn", "Point of
    // Contact Between teams" and the heading "Recruiter Responsibilities" name nobody.
    // After a colon, only when the words before it are the line's label ("Recruiter: Jane
    // Doe"), never inside a sentence ("Experience as a Recruiter: Greenhouse, Lever").
    const label = at < 80 && /^[\s\p{P}]*$/u.test(line.slice(0, at));
    if (found[1] !== undefined) {
      // A bare "Attention:" or "Manager:" addresses a group or names a team as often as a person
      // ("Attention: Veterans", "Manager: Field Service"): only two name words make one.
      if (/^(?:attention|manager)$/i.test(keyword[0]) && words.length < 2) continue;
      // One word after the label is a name only ending the line ("Recruiter: Sean"): "Contact:
      // Austin, Texas" and "Recruiter: Greenhouse, Lever and Workday experience" name nobody.
      if (label && (words.length > 1 || /^[\s.;!?()<]*$/u.test(rest))) {
        yield span;
        continue;
      }
      continue;
    }
    const asks = ASKS.test(keyword[0]);
    const imperative = IMPERATIVE.test(keyword[0]);
    const reports = REPORTS.test(keyword[0]);
    // A table's row read as one line: a label, then only a name ("Recruiter Jane Doe").
    if (!asks && !imperative && !reports) {
      if (label && words.length > 1 && /^[\s.]*$/u.test(rest)) {
        yield span;
        continue;
      }
      continue;
    }
    // An imperative asks only as a sentence's request ("Questions? Email Jane Doe."): "Experience
    // with Message Bus Architecture" names nobody. "Call", "text" and "ping" start nouns too
    // ("Text Classification Models"), so they ask only after words ("Questions? Call Jane Doe.").
    if (imperative && !ASKING_BEFORE.test(before)) continue;
    // Nor after a label's colon ("Skills: Text Analytics.", "Experience: Call Routing.").
    if (NOUNLIKE.test(keyword[0]) && (before.trim() === '' || /:\s*$/u.test(before))) continue;
    // Whom one reports to: at a sentence's start, or after its subject ("You will report to",
    // "This role reports to"); "Automate weekly pulls and report to Power BI" names nobody.
    if (reports && !ASKING_BEFORE.test(before) && !REPORT_SUBJECT.test(before)) continue;
    // Posted by one word: a company's name as often as a person's ("Posted by Acme.").
    if (/^posted/i.test(keyword[0]) && words.length === 1) continue;
    // Inside a name of its own ("Salesforce Contact Management"): no one is asked to write.
    if (/^\p{Lu}/u.test(keyword[0]) && /(?<!\p{L})[^\P{L}\p{Lu}]*\p{Lu}\p{L}* $/u.test(before))
      continue;
    // Words of the sentence go on (" via LinkedIn"): only a labelled line's name runs into them
    // ("Hiring Manager: Jane Doe will review…").
    if (
      /^ \p{Ll}/u.test(rest) &&
      !/^ (?:for|about|regarding|with|at|on|via|if|or|in|directly|today|now|here)\b/u.test(rest)
    ) {
      continue;
    }
    if (words.length > 1) {
      yield span;
      continue;
    }
    // One word ends the sentence, and the words before ask the reader to write ("Please reach
    // out to Alex.", "For questions, contact Priya.") or say whom the role reports to ("You will
    // report to Sam."): "Experience with Contact Tracing.", "You will reach out to Prospects."
    // and the heading "Questions to Ask" name nobody. A request may go on with how ("DM Jane on
    // LinkedIn", "Please reach out to Alex for details").
    if (/^questions/i.test(keyword[0])) continue;
    const ends = /^\s*(?:[.!?]|$)/.test(rest);
    if (ends && (reports || ASKING_BEFORE.test(before))) {
      yield span;
      continue;
    }
    if (
      !reports &&
      /^ (?:on|via|at|with|for|if|directly|today|now|here)\b/u.test(rest) &&
      ASKING_BEFORE.test(before)
    ) {
      yield span;
    }
  }
}

/** Both readers' spans; the second also reads names written in capitals (`unshout`). */
function* contactSpans(original: string): Generator<[number, number]> {
  yield* namedSpans(original);
  const read = unshout(original).replace(PRONOUNS, (pronouns) => ' '.repeat(pronouns.length));
  yield* roleSpans(read);
}

export const namesContact = (line: string) => !contactSpans(line).next().done;

/**
 * A sentence too long to drop whole, with only its contact keywords and names cut out ("…and
 * for questions contact Jane Doe or call…" keeps the rest), every one in one pass.
 */
export function cutContacts(sentence: string): string {
  const spans = [...contactSpans(sentence)].sort((a, b) => a[0] - b[0]);
  if (spans.length === 0) return sentence;
  const kept: string[] = [];
  let from = 0;
  for (const [start, end] of spans) {
    if (end <= from) continue;
    if (start > from) kept.push(sentence.slice(from, start));
    from = Math.max(from, end);
  }
  kept.push(sentence.slice(from));
  return kept
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .join(' ');
}

/** A line that is only a contact label, its name on the next line. */
export const labelsNextLine = (line: string) => LABEL_LINE.test(line) || isLabelLine(line);
