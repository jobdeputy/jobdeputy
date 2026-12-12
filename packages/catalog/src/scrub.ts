/**
 * #381 (docs/flows/catalog.md, "Descriptions"): recruiters' personal data is removed from a
 * description before the catalog stores it. Nobody needs it from us: the apply link goes to the
 * employer.
 *
 * The level (#517, pending maintainer confirmation): a name goes when the text gives it a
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
 * Known gaps (#517, tests pin them; their scope is the maintainer's call): a name in capitals
 * (`JANE DOE`) or with initials (`J. Doe`), names and labels in other scripts (Cyrillic,
 * Japanese), digits of other scripts (`٠١٢…`), and `&commat;` or `&shy;` left by `htmlToText`. A
 * company named like a person ("Reach out to Morgan Stanley") and one word after "you will
 * report to" ("Boston") are taken as people.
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
const EMAIL = new RegExp(
  `(?<![\\p{L}\\p{N}._%+-])[\\p{L}\\p{N}._%+-]{1,200}(?:@|%40|&#0{0,3}64;|&#[xX]0{0,3}40;)[\\p{L}\\p{N}-]{1,63}(?:${DOT}[\\p{L}\\p{N}-]{1,63}){0,7}${DOT}\\p{L}{2,63}(?![\\p{L}\\p{N}-])`,
  'giu',
);
/** `jane [at] example [dot] com`, `jane{at}example.com`: the brackets make it an address. */
// Spaced out, the dots must be spelled too ("experience (at) Amazon.com" is a sentence).
// `[@]`, `(ät)` (German) and `[arobase]` (French) are at signs too.
const SPELLED_EMAIL =
  /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]{1,200}(?: ?[[({<] ?(?:at|ät|@|arobase) ?[\])}>] ?[\p{L}\p{N}-]{1,63}(?: ?[[({<] ?dot ?[\])}>] ?[\p{L}\p{N}-]{1,63}){1,8}|[[({<](?:at|ät|@|arobase)[\])}>][\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63}){1,8})/giu;
/** `jane dot doe at example dot com`: words only, ending in a domain's own ending. */
const WORDS_EMAIL = new RegExp(
  `(?<![\\p{L}\\p{N}._%+-])[\\p{L}\\p{N}_%+-]{1,64}(?: dot [\\p{L}\\p{N}_%+-]{1,64}){0,3} at [\\p{L}\\p{N}-]{1,63}(?: dot [\\p{L}\\p{N}-]{1,63}){0,3} dot ${TLDS}(?![\\p{L}\\p{N}])`,
  'giu',
);
/** `jane @ example . com`: an at sign with spaces, and dots written tight or spaced both sides. */
const SPACED_EMAIL = new RegExp(
  `(?<![\\p{L}\\p{N}._%+-])[\\p{L}\\p{N}._%+-]{1,64}(?: @ ?| ?@ )[\\p{L}\\p{N}-]{1,63}(?:(?:\\.| \\. )[\\p{L}\\p{N}-]{1,63}){0,3}(?:\\.| \\. )${TLDS}(?![\\p{L}\\p{N}-])`,
  'giu',
);
/** "Write to jane at example.com": a bare "at" is an address's only after a word asking to write. */
const ASKED_AT_EMAIL = new RegExp(
  `(?<=\\b(?:write to|e-?mail(?: to)?|mail(?: to)?|courriel|contact|reach(?: out to)?|message|applications?|(?:cv|resume|résumé|application)s? to)[:\\s]{1,3})(?!(?:us|me|our|the|them|him|her|you|team|hr|jobs|careers)\\b)[\\p{L}\\p{N}._%+-]{1,64} (?:at|[[({<] ?(?:at|ät|@|arobase) ?[\\])}>]) [\\p{L}\\p{N}-]{1,63}(?:\\.[\\p{L}\\p{N}-]{1,63}){0,3}\\.${TLDS}(?![\\p{L}\\p{N}-])`,
  'giu',
);
const PROFILE =
  /(?:https?:\/\/)?(?:[a-z]{2,3}\.)?(?:linkedin\.com\/(?:in|pub)\/|lnkd\.in\/|calendly\.com\/|t\.me\/|wa\.me\/)[^\s)\]]{1,200}/giu;
const MAIL_OR_TEL = /\b(?:mailto|tel):[^\s)\]]{1,200}/giu;
/** A social `@handle` (not `@angular/core`, `react@18`): only after a social or contact word. */
const HANDLE =
  /(?<![\p{L}\p{N}_.@/+&-])@[A-Za-z0-9_](?:[A-Za-z0-9_.]{0,28}[A-Za-z0-9_])?(?![\p{L}\p{N}_@/-])/gu;
const SOCIAL_BEFORE =
  /(?:\b(?:twitter|instagram|insta|tiktok|threads|telegram|github|follow|dm|handle|ig|mastodon|bluesky|bsky|recruiter|reach|contact|ping|tweet|message)\b|\bx\s?:)[^\n]{0,40}$/iu;
/** After a handle: the network it is on ("@jane.doe on Instagram"). */
const SOCIAL_AFTER =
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
  /(?:(?:^|\b(?:please|can|may|free to|kindly|questions|details|information))[\s\p{P}]*|(?<![\s\p{P}])(?=[\s\p{P}]*$)[\s\p{P}]*?[.!?,;:][\s\p{P}]*)$/iu;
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
/** "This role reports directly to the CEO, Jane Doe": whom it reports to, by title then name. */
const REPORTS_TO_TITLED = new RegExp(
  `\\breport(?:s|ing)? (?:directly )?to (?:the|our|your) (?:[\\p{L}&-]{1,30} ){0,3}[\\p{L}&-]{1,30}, ${HONORIFIC}(${NAME})(?=[\\s,.;!?(]|$)`,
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
const SIGN_OFF =
  /^(?:(?:best|kind|warm|warmest|many) (?:regards|wishes|thanks)|best|warmly|greetings|regards|thanks|thank you|cheers|sincerely|yours (?:sincerely|truly)|all the best|talk soon|speak soon|mit freundlichen grüßen|mfg|viele grüße|saludos|un saludo|cordialement|bien à vous|cordiali saluti)[\s,.!]*$/iu;
/** "(she/her)": a person's pronouns, read past when looking for a name. */
const PRONOUNS = /\((?:she|he|they|ze|xe)\/[a-z]{2,5}\)/giu;
/**
 * After a name, a US state, a country code or a country ending the line (a ZIP may follow): a
 * place ("Contact: Boston, MA", "Buenos Aires, Argentina"), not a person ("Jane Doe, NY office"
 * is one).
 */
const PLACE_AFTER =
  /^\s?,\s?(?:A[KLRZ]|C[AOT]|D[CE]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY]|UK|USA?|Argentina|Australia|Austria|Belgium|Brazil|Canada|Chile|China|Colombia|Denmark|Egypt|England|Finland|France|Germany|Greece|India|Indonesia|Ireland|Israel|Italy|Japan|Kenya|Korea|Malaysia|Mexico|Netherlands|Nigeria|Norway|Pakistan|Peru|Philippines|Poland|Portugal|Romania|Scotland|Singapore|Spain|Sweden|Switzerland|Taiwan|Thailand|Turkey|Ukraine|Vietnam|Wales)(?![\p{L}\p{N}])(?=[\s\d.;)-]*$)/u;
/** Capitalised words that name a team, a title, a page, an organisation or a place, never a person. */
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
  // A heading made of a title's words ("Recruiter Responsibilities", "About Acme").
  'responsibilities',
  'requirements',
  'qualifications',
  'overview',
  'summary',
  'description',
  'duties',
  'skills',
  'benefits',
  'job',
  'role',
  'position',
  'program',
  'programs',
  'training',
  'about',
  'join',
  'why',
  'how',
  'what',
  'who',
  'where',
  'when',
  'meet',
  'life',
  'working',
  'perks',
  'culture',
  'values',
  'mission',
  'vision',
  'location',
  'locations',
  'remote',
  'hybrid',
  'onsite',
  'today',
  // A heading over a contact line ("Get In Touch", "Privacy Notice", "Next Steps").
  'get',
  'touch',
  'next',
  'steps',
  'note',
  'notice',
  'process',
  'request',
  'requests',
  'application',
  'applications',
  'privacy',
  'accessibility',
  'important',
  'policy',
  'statement',
  'inquiries',
  'enquiries',
  'media',
  'press',
  'contact',
  'contacts',
  'in',
  'at',
  'on',
  'by',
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
  // A role the job reports to ("report to Principal Engineer").
  'principal',
  'engineer',
  'engineers',
  'architect',
  'scientist',
  'analyst',
  'specialist',
  'coordinator',
  'administrator',
  'president',
  'founder',
  'cofounder',
  'ceo',
  'cto',
  'cfo',
  'coo',
  'owner',
  'supervisor',
  'staff',
  'junior',
  'associate',
  'technical',
  'developer',
  'consultant',
  'advisor',
  'designer',
  'researcher',
  'general',
  'controller',
  'superintendent',
  'chef',
  'nurse',
  'nursing',
  'pastor',
  'treasurer',
  'foreman',
  'executive',
  'plant',
  'charge',
  'store',
  'regional',
  'area',
  'practice',
  'managing',
  'board',
  'directors',
  // A tool one reports to, or a skill ("report to Power BI", "Email Automation").
  'bi',
  'tableau',
  'looker',
  'power',
  'automation',
  'deliverability',
  'outreach',
  'controls',
  'assurance',
  'control',
  'service',
  'analytics',
  'routing',
  'graduates',
  'veterans',
  'reception',
  'nature',
  // Whom a label addresses that is no one ("Attention: All Applicants", "Supervisor: Night Shift").
  'all',
  'applicants',
  'applicant',
  'night',
  'day',
  'shift',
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
  'queue',
  'queues',
  'bus',
  'broker',
  'brokers',
  'templates',
  'campaigns',
  // Whom a role deals with ("reach out to Key Accounts", "contact Enterprise Customers").
  'key',
  'enterprise',
  'accounts',
  'account',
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
  // An organisation or a place (#517: "Reach out to Jordan Valley Medical", "Contact: New York,
  // NY", "Contact: Tel Aviv office").
  'new',
  'san',
  'santa',
  'los',
  'las',
  'saint',
  'fort',
  'port',
  'north',
  'south',
  'east',
  'west',
  'city',
  'county',
  'valley',
  'springs',
  'heights',
  'tel',
  'hong',
  'kong',
  'buenos',
  'aires',
  'aviv',
  'abu',
  'dhabi',
  'kuala',
  'lumpur',
  'medical',
  'health',
  'healthcare',
  'hospital',
  'clinic',
  'university',
  'college',
  'school',
  'institute',
  'foundation',
  'bank',
  'group',
  'inc',
  'llc',
  'ltd',
  'corp',
  'corporation',
  'company',
  'labs',
  'technologies',
  'holdings',
  'international',
  'global',
  'national',
  'district',
  'campus',
  'hq',
  'headquarters',
  'branch',
]);
/** Lowercase words a label may be followed by that name no one ("Contact: see below"). */
const NOT_LOWERCASE_NAMES = new Set([
  'see',
  'below',
  'above',
  'not',
  'applicable',
  'none',
  'later',
  'soon',
  'online',
  'there',
  'via',
  'your',
  'all',
  'provided',
  'available',
  'upon',
  'request',
  'unknown',
  'same',
  'as',
  'top',
  'yes',
  'no',
  'is',
  'are',
  'will',
  'be',
  'by',
  'in',
  'on',
  'at',
  'from',
  'this',
  'that',
]);
/** A contact line longer than this is a paragraph, not a line about one person. */
const CONTACT_LINE_CHARS = 300;
/** Text after a keyword in which its name is looked for: the longest name with room to spare. */
const NAME_WINDOW = 300;

const digitsIn = (text: string) => text.replace(/\D/g, '').length;

/**
 * The text as the scrubber reads it, and stores it: fullwidth ASCII (U+FF01 to U+FF5E) as ASCII
 * (`ｊａｎｅ＠…`, `４１５`), the small at sign `﹫` as `@`, an ideographic full stop between Latin
 * letters as `.` (`acme。com`), and no-break and narrow spaces as spaces (`415 555 0100`). Soft
 * hyphens and zero-width characters, which only hide what they split (`jane​@…`), go. Never
 * longer.
 */
function normalise(text: string): string {
  return (
    text
      .replace(
        /\u034F|[\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/gu,
        '',
      )
      .replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/gu, ' ')
      // An address broken over two lines at its @ is one address: a line that is only its local
      // part over `@example.com` (`jane.doe<br>@example.com`), or a line ending in its `@`. A line
      // of words over an `@handle.co` keeps its words ("Follow us on Instagram").
      .replace(
        /(?<=(?:^|\n)[\p{L}\p{N}._%+-]{1,64})\n@(?=[\p{L}\p{N}-]{1,63}\.\p{L})|(?<=[\p{L}\p{N}._%+-])@\n(?=[\p{L}\p{N}-]{1,63}\.\p{L})/gu,
        '@',
      )
      .replace(/\uFE6B/gu, '@')
      .replace(/(?<=[A-Za-z0-9])\u3002(?=[A-Za-z]{2})/gu, '.')
      .replace(/[\uFF01-\uFF5E]/gu, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
  );
}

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
const NAME_LINE = new RegExp(
  `^\\p{Lu}\\p{Ll}[\\p{L}'’.-]{0,30}(?:${PARTICLES} \\p{Lu}[\\p{L}'’.-]{0,30}){1,3}$`,
  'u',
);
const ONE_NAME = /^\p{Lu}\p{Ll}[\p{L}'’-]{1,30}$/u;
const TITLE_LINE =
  /^(?:(?:Senior|Lead|Principal|Technical|Tech|Executive|Global|Campus|University|IT|HR|Talent|Acquisition|Recruiting|People|Hiring|Corporate)[ ,&/-]+){0,4}(?:Recruiter|Recruiting Partner|Talent Partner|Acquisition Partner|Acquisition Specialist|Acquisition Manager|Acquisition|Sourcer|HR Business Partner|People Partner|Recruiting Coordinator|Hiring Manager)(?:(?:,| at| [|–—-]) [\p{L}\p{N}&.' -]{1,40})?$/u;

/** A line that is only a person's name (and maybe pronouns): two to four capitalised words. */
function isNameLine(line: string | undefined, oneWord = false): boolean {
  const text = (line ?? '').replace(PRONOUNS, '').trim().replace(/[,.]$/u, '');
  return (
    ((NAME_LINE.test(text) || (oneWord && ONE_NAME.test(text))) && isPersonName(text)) ||
    namesAndTitlesOnly(text)
  );
}

/**
 * What is left of a contact line once its data went, when it holds only a person's name and
 * titles (`Jane Doe | Recruiter |`, `Jane Doe,`): the name goes with it.
 */
function namesAndTitlesOnly(text: string, titled = false): boolean {
  const parts = text
    .replace(/^[\s\p{P}]+/u, '')
    .split(/[|·•,;/]|\s[–—-]\s/u)
    .map((part) => part.trim())
    .filter((part) => part !== '' && !LABEL_ONLY.test(part));
  if (parts.length === 0) return false;
  let name = false;
  let title = false;
  for (const part of parts) {
    if (TITLE_LINE.test(part)) {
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

function removePhones(line: string): { text: string; found: boolean } {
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
function* contactSpans(original: string): Generator<[number, number]> {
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
      !/^ (?:for|about|regarding|with|at|on|via|if|or|in)\b/u.test(rest)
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
    if (!reports && /^ (?:on|via|at|with|for)\b/u.test(rest) && ASKING_BEFORE.test(before)) {
      yield span;
    }
  }
}

const namesContact = (line: string) => !contactSpans(line).next().done;

/**
 * A sentence too long to drop whole, with only its contact keywords and names cut out ("…and
 * for questions contact Jane Doe or call…" keeps the rest), every one in one pass.
 */
function cutContacts(sentence: string): string {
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

/**
 * What is left of a line once its data went: nothing but a label ("Email:", "Call or").
 * Each word must end the word, so "andm" can't split as and+m or an+dm (no backtracking blowup).
 */
const LABEL_ONLY =
  /^[\s\p{P}]*(?:(?:e-?mail|phone|tel|telephone|mobile|mob|cell|ph|fax|call|whatsapp|contact|number|direct|line|reach|write|text|connect|follow|twitter|instagram|dm|x|p|t|m|ruf|an|at|or|and|on|us|me|to)(?![\p{L}\p{N}])[\s\p{P}]*)*$/iu;

/** Where a sentence ends: not after a title ("Dr. Priya Sharma", "St. Clair"). */
const SENTENCE_END = /(?<=(?<!\b(?:Dr|Mr|Mrs|Ms|Mx|Prof|St|Jr|Sr))[.!?])\s+/u;

/**
 * Lines that go because of the lines around them: a contact label alone on its line and the
 * name on the next non-blank line ("Recruiter:" / "Jane Doe", a table's cells), or a sign-off
 * and its writer's name ("Regards," / "Jane Doe"). The label line goes too; the sign-off stays.
 */
function namedAcrossLines(lines: readonly string[]): Set<number> {
  const drop = new Set<number>();
  const nextFilled = (index: number) => {
    let next = index + 1;
    while (next < lines.length && next <= index + 2 && lines[next]?.trim() === '') next += 1;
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
    const titleBelow = TITLE_LINE.test(lines[nextFilled(index)]?.trim() ?? '');
    if (titleBelow && isNameLine(trimmed)) {
      drop.add(index);
      continue;
    }
    const labelled = LABEL_LINE.test(trimmed);
    if (!labelled && !SIGN_OFF.test(trimmed)) continue;
    const next = nextFilled(index);
    if (next >= lines.length || !isNameLine(lines[next], !labelled)) continue;
    drop.add(next);
    if (labelled) drop.add(index);
  }
  return drop;
}

/** A line above a contact line that is its writer's: a title or a sign-off, or a name. */
const titleAbove = (line: string | undefined) => {
  const trimmed = line?.trim() ?? '';
  return trimmed !== '' && (TITLE_LINE.test(trimmed) || SIGN_OFF.test(trimmed));
};
const nameAbove = (line: string | undefined) => {
  const trimmed = line?.trim() ?? '';
  return trimmed !== '' && isNameLine(trimmed);
};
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
   * title stood between: over a bare phone it may be the company's ("Acme Robotics").
   */
  const dropAbove = (person: boolean) => {
    let titled = false;
    for (let count = 0; count < 2; count += 1) {
      if (titleAbove(out.at(-1))) titled = true;
      else if (!((person || titled) && nameAbove(out.at(-1)))) break;
      out.pop();
    }
  };
  for (const [index, original] of all.entries()) {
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
      const titled = (line: string | undefined) => TITLE_LINE.test(line?.trim() ?? '');
      if (named && titled(trimmed)) {
        signature -= 1;
        named = false;
        continue;
      }
      if (NAME_LINE.test(trimmed) && isPersonName(trimmed) && titled(all[index + 1])) {
        signature -= 1;
        named = true;
        continue;
      }
      signature = 0;
    }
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
        return '';
      });
      if (next !== line) personal = true;
      line = next;
    };
    strip(MAIL_OR_TEL);
    strip(PROFILE);
    strip(EMAIL);
    strip(SPELLED_EMAIL);
    strip(WORDS_EMAIL);
    strip(SPACED_EMAIL);
    strip(ASKED_AT_EMAIL);
    const handles = line.replace(HANDLE, (handle: string, offset: number, whole: string) =>
      SOCIAL_BEFORE.test(whole.slice(Math.max(0, offset - 60), offset)) ||
      SOCIAL_AFTER.test(whole.slice(offset + handle.length, offset + handle.length + 30))
        ? ''
        : handle,
    );
    if (handles !== line) {
      personal = true;
      person = true;
      line = handles;
    }
    const phones = removePhones(line);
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
    const left = line
      .replace(/\(\s*\)|\[\s*\]/g, '')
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
