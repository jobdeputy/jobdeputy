import type { VoluntaryAnswers } from '@jobdeputy/shared/applicant';
import { type FillInField, fillInFits } from '@jobdeputy/shared/fill-ins';
import { questionKey } from '@jobdeputy/shared/questions';
import type { FillData } from '../fill/data.ts';
import type { FileData } from '../fill/files.ts';
import { ASKS_WHERE, cityPick, isIn, knownPlace, placeQuestion } from './place.ts';

/**
 * #54 PR C: which saved answer a Greenhouse question gets, from its field ID (the form's own
 * fields and the US self-ID questions) or its label (each company's own questions). Never a
 * guess (decision 0019): a question no rule names, or a choice whose options don't hold exactly
 * one match for the answer, is left for the person.
 */
export type Want =
  | { kind: 'text'; value: string }
  /** The option to choose: its index, or null when no option (or more than one) fits. */
  | { kind: 'choice'; pick: (options: string[]) => number | null }
  /** A search-as-you-type choice: `term` typed, then the option `pick` names among the results. */
  | {
      kind: 'search';
      term: string;
      pick: (options: string[]) => number | null;
      /**
       * A second search when the first lists nothing at all: a place search of countries only
       * (an Ashby company may ask for one), searched by the person's country.
       */
      instead?: { term: string; pick: (options: string[]) => number | null };
    }
  | { kind: 'file'; file: FileData };

export interface Question {
  /** The field's element ID: `first_name`, `gender`, `question_39226987002`, … */
  id: string;
  label: string;
  kind: 'text' | 'choice' | 'file';
}

const norm = (value: string) =>
  value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[’`]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

/** The one option that matches, else null (none, or several: never a guess). */
function only(options: string[], matches: (option: string) => boolean): number | null {
  const found = options.flatMap((option, index) => (matches(norm(option)) ? [index] : []));
  return found.length === 1 ? (found[0] ?? null) : null;
}

const DECLINE =
  /decline|don'?t wish|do not wish|prefer not|not to (say|answer|disclose|self-identify)|choose not|rather not|(do not|don'?t) want to (answer|say|disclose|share|self-identify)/;

/** Plain "Yes" or "No" (a trailing full stop allowed): never "Yes, with a Blue Card". */
const yesNo = (answer: boolean) => (options: string[]) =>
  only(options, (option) => option.replace(/\.$/, '') === (answer ? 'yes' : 'no'));

function choice(pick: (options: string[]) => number | null): Want {
  return { kind: 'choice', pick };
}

/** A yes/no answer as the question asks it: a choice, or the word in a text box. */
/** A label that is a yes/no question, as a text box can be: "Are you…", "Will you…". */
const ASKS_YES_NO = /^(are|will|do|does|did|have|has|can|could|would|is)\b/;

/**
 * A yes/no answer as the question asks it: a choice, or the word in a text box when the label
 * is itself a yes/no question (never into a box that only mentions the topic in passing).
 */
function yesNoWant(question: Question, answer: boolean | undefined): Want | null {
  if (answer === undefined) return null;
  if (question.kind === 'choice') return choice(yesNo(answer));
  return ASKS_YES_NO.test(norm(question.label))
    ? { kind: 'text', value: answer ? 'Yes' : 'No' }
    : null;
}

function textWant(question: Question, value: string | undefined): Want | null {
  return question.kind === 'text' && value ? { kind: 'text', value } : null;
}

const countryName = (code: string) =>
  new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code;

/**
 * Other names forms use for a place: short forms and unions. Only dotted or multi-letter forms:
 * a bare "us" is also the word "us" ("tell us"), so it never names a country.
 */
const ALIASES: Record<string, string[]> = {
  US: ['united states of america', 'usa', 'u.s.', 'u.s.a.'],
  GB: [
    'united kingdom of great britain and northern ireland',
    'uk',
    'u.k.',
    'great britain',
    'britain',
    'england',
    'scotland',
    'wales',
    'northern ireland',
  ],
  AE: ['uae', 'u.a.e.', 'emirates'],
  /** Not a country, but a question about it is never about the US. */
  EU: ['eu', 'e.u.', 'european union', 'europe', 'eea', 'schengen'],
};

/** Names forms use for a country, the official one first. */
function countryNames(code: string): string[] {
  return [...(code === 'EU' ? [] : [norm(countryName(code))]), ...(ALIASES[code] ?? [])];
}

/** Every place a question might name, by code: Intl's countries and the aliases above. */
let places: Map<string, string[]> | undefined;
function everyPlace(): Map<string, string[]> {
  if (!places) {
    places = new Map([['EU', countryNames('EU')]]);
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    for (const a of letters) {
      for (const b of letters) {
        if (countryName(a + b) !== a + b) places.set(a + b, countryNames(a + b));
      }
    }
  }
  return places;
}

/**
 * Whether a label names a place. Not right after "new": New England, New South Wales, New
 * Jersey and New Mexico are US and Australian places, not Britain, Wales, Jersey or Mexico.
 */
const mentions = (label: string, name: string) =>
  new RegExp(`(^|[^a-z])(?<!\\bnew )${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z])`).test(
    label,
  );

/**
 * The work authorization a question is about: the one saved country it names; the US when it
 * names no place at all (the US-only launch, decision 0017); none otherwise (only places with
 * no saved answer, like the UK or the EU, or several saved ones).
 */
function authorizationFor(data: FillData, label: string, raw: string) {
  const list = data.applicant?.workAuthorization ?? [];
  const named = [...everyPlace()]
    .filter(([, names]) => names.some((name) => mentions(label, name)))
    .map(([code]) => code);
  // "US" in capitals names the country; lowercase "us" is the word ("tell us").
  if (/(^|[^A-Za-z])US($|[^A-Za-z])/.test(raw) && !named.includes('US')) named.push('US');
  // A saved country the question names wins, even when another name matches too (a US state
  // called like a country: New Jersey, Georgia); two saved ones named is the person's call.
  const saved = list.filter((entry) => named.includes(entry.country));
  if (saved.length === 1) return saved[0];
  if (saved.length > 1 || named.length > 0) return undefined;
  return list.find((entry) => entry.country === 'US');
}

function money(amount: number, currency: string) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    maximumFractionDigits: 0,
  }).format(amount);
}

function salaryText(data: FillData): string | undefined {
  const range = data.applicant?.expectedSalary;
  if (!range) return undefined;
  const per = range.period === 'year' ? 'per year' : 'per hour';
  const top = range.max !== undefined && range.max !== range.min;
  return `${money(range.min, range.currency)}${top ? `–${money(range.max ?? 0, range.currency)}` : ''} ${per}`;
}

function noticeText(days: number | undefined): string | undefined {
  if (days === undefined) return undefined;
  if (days === 0) return 'Immediately';
  if (days % 7 === 0) return `${days / 7} week${days === 7 ? '' : 's'}`;
  return `${days} day${days === 1 ? '' : 's'}`;
}

function dateText(iso: string | undefined): string | undefined {
  if (!iso) return undefined;
  const date = new Date(`${iso}T00:00:00Z`);
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' }).format(date);
}

/** How each "how did you hear" answer is worded in forms. */
const HEARD: Record<string, RegExp> = {
  company_website: /company('s)? (web)?site|careers? (page|site)|our website/,
  job_board: /job board|indeed|glassdoor|ziprecruiter/,
  linkedin: /linkedin/,
  referral: /referr(al|ed)|employee/,
  recruiter: /recruiter/,
  social_media: /social media|twitter|facebook|instagram/,
  other: /^other\b/,
};

/** #159: a question about help with a move, not willingness to make one. */
const NEEDS_HELP =
  /(?<!\b(is|are) (available|provided|offered)[^?]*)(?:^|[^a-z])(assistance|\bpackage\b|stipend|reimburs)(?![^?.]*\b(is|are) (available|provided|offered)\b)|\b(requir\w*|need\w*|expect\w*|request\w*|want\w*|seek\w*|looking for|like|interested in|anticipat\w*)\b[^?]{0,40}(assistance|\bpackage|stipend|reimburs|\bsupport\b|\bhelp\b)|(assistance|\bpackage|stipend|\bsupport)\b[^?]{0,20}\b(required|needed|requested)\b|\b(will|would|do) (you|the company) (cover|pay)\b/;

/**
 * #159: the rule that answers a label: the first that names it, the place rule only for a place
 * it can ever place someone in (else the next rule, or the person's own saved answer).
 */
function ruleFor(label: string) {
  // A location question that mentions sponsorship only in passing ("Are you located in the US?
  // (We can't sponsor visas)") is about the location.
  const aboutWhere =
    ASKS_WHERE.test(label) && !ASKS_AUTHORIZED.test(label) && !ASKS_NEED.test(label);
  return RULES.find(({ asks, want }) => {
    if (!asks.test(label)) return false;
    if (want === authorizationWant && aboutWhere) return false;
    return want !== placeWant || placeAnswers(label);
  });
}

/** #159: whether the place rule can answer a label: a place it knows, read as one. */
function placeAnswers(label: string): boolean {
  const asked = placeQuestion(label);
  return asked !== null && knownPlace(asked.place);
}

/** #159: each "how did you hear" answer as typed into a text box (none for a referral). */
const HEARD_TEXT: Record<string, string | undefined> = {
  company_website: 'Company website',
  job_board: 'Job board',
  linkedin: 'LinkedIn',
  recruiter: 'Recruiter',
  social_media: 'Social media',
};

/**
 * #159: whether the person is in the place a question names, from the profile's location; with
 * relocation ("If not, would you relocate?"): yes when they're there or willing to move, no only
 * when they're known to be elsewhere and not willing. Anything the profile can't show is left.
 * No profile detail (#118): willingness to move to one place is not the general preference.
 */
function placeWant(q: Question, d: FillData, label: string): Want | null {
  const asked = placeQuestion(label);
  const willing = d.applicant?.willingToRelocate;
  // Never reached without a place it knows (`ruleFor`), nor for relocation help.
  if (!asked || NEEDS_HELP.test(label)) return null;
  const there = isIn(d.person, asked.place);
  if (!asked.relocate) return yesNoWant(q, there);
  // "Move to <something>" that isn't a known place (night shifts, a team): not relocation.
  if (there === undefined && !/relocat/.test(label)) return null;
  if (there === true || willing === true) return yesNoWant(q, true);
  // Only "would you move there?": not willing is a no.
  if (!asked.where) return yesNoWant(q, willing);
  // "Are you there? If not, would you move?": no only when known to be elsewhere and unwilling.
  if (there === false && willing === false) return yesNoWant(q, false);
  return null;
}

/** The self-ID answers as US forms word their options (EEO-1, VEVRAA, Section 503). */
const VOLUNTARY: {
  [K in keyof VoluntaryAnswers]: Record<VoluntaryAnswers[K], (option: string) => boolean>;
} = {
  gender: {
    female: (o) => /^(female|woman)\b/.test(o),
    male: (o) => /^(male|man)\b/.test(o),
    non_binary: (o) => /non[- ]?binary/.test(o),
    decline: (o) => DECLINE.test(o),
  },
  hispanicLatino: {
    yes: (o) => /^yes\b/.test(o),
    no: (o) => /^no\b/.test(o),
    decline: (o) => DECLINE.test(o),
  },
  race: {
    american_indian_alaska_native: (o) => /american indian|alaska native/.test(o),
    asian: (o) => /^asian\b/.test(o),
    black_african_american: (o) => /^black|african american/.test(o),
    native_hawaiian_pacific_islander: (o) => /hawaiian|pacific islander/.test(o),
    white: (o) => /^white\b/.test(o),
    two_or_more: (o) => /two or more/.test(o),
    decline: (o) => DECLINE.test(o),
  },
  veteran: {
    protected: (o) => /identify as (one or more|a protected)|^i am a (protected )?veteran/.test(o),
    // Not "I identify as a veteran but not a protected veteran": a veteran's own answer.
    not_protected: (o) =>
      /^(i am )?not a protected veteran|^i am not a (protected )?veteran/.test(o),
    decline: (o) => DECLINE.test(o),
  },
  disability: {
    yes: (o) => /^yes\b/.test(o),
    no: (o) => /^no\b/.test(o),
    decline: (o) => DECLINE.test(o),
  },
};

/** Greenhouse's self-ID field IDs. */
const VOLUNTARY_IDS: Record<string, keyof VoluntaryAnswers> = {
  gender: 'gender',
  hispanic_ethnicity: 'hispanicLatino',
  race: 'race',
  veteran_status: 'veteran',
  disability_status: 'disability',
};

/**
 * Greenhouse's demographic survey (job-boards.greenhouse.io): the same US self-ID questions with
 * numeric field IDs (`4033064002`), known by their exact labels. Its "(optional)" questions (gender
 * identity, a race list taking several answers, LGBTQ+) are other questions, never these.
 */
const DEMOGRAPHIC_LABELS: [RegExp, keyof VoluntaryAnswers][] = [
  [/^gender$/, 'gender'],
  [/^(are you )?hispanic( or |\/)latino\??$/, 'hispanicLatino'],
  [/^race( and| &| or|\/)? ?ethnicity$|^race$/, 'race'],
  [/^veteran status$/, 'veteran'],
  [/^disability status$/, 'disability'],
];

/** Which self-ID answer a question asks for: by Greenhouse's field ID, or its survey's label. */
function voluntaryKeyOf(question: Question): keyof VoluntaryAnswers | undefined {
  const byFieldId = VOLUNTARY_IDS[question.id];
  if (byFieldId || !/^\d+$/.test(question.id)) return byFieldId;
  const label = norm(question.label);
  return DEMOGRAPHIC_LABELS.find(([asks]) => asks.test(label))?.[1];
}

const HISPANIC = /hispanic|latin[oaex]/;
const NOT_HISPANIC = /\bnot (hispanic|latin[oaex])/;

/**
 * The demographic survey's race, which may be one question with "Hispanic or Latino" among its
 * options (EEO-1's combined form, where that answer comes first): then both answers are needed,
 * and "Hispanic or Latino: yes" chooses it. Without that option, the race alone, as before.
 */
function surveyRaceWant(data: FillData): Want | null {
  const race = data.voluntary?.race;
  const hispanic = data.voluntary?.hispanicLatino;
  if (race === undefined && hispanic === undefined) return null;
  const raceMatches = race === undefined ? undefined : VOLUNTARY.race[race];
  return choice((options) => {
    const combined = options.some((option) => HISPANIC.test(norm(option)));
    if (!combined) return raceMatches ? only(options, raceMatches) : null;
    // Not "White (Not Hispanic or Latino)": Lever and Ashby name it in every other race.
    if (hispanic === 'yes') {
      return only(options, (o) => HISPANIC.test(o) && !NOT_HISPANIC.test(o) && !DECLINE.test(o));
    }
    if (hispanic === 'no' && raceMatches) return only(options, raceMatches);
    if (hispanic === 'decline' && race === 'decline') return only(options, (o) => DECLINE.test(o));
    return null;
  });
}

function voluntaryWant(data: FillData, key: keyof VoluntaryAnswers): Want | null {
  const answer = data.voluntary?.[key];
  if (answer === undefined) return null;
  const matches = (VOLUNTARY[key] as Record<string, (option: string) => boolean>)[answer];
  return matches ? choice((options) => only(options, matches)) : null;
}

/** The form's own fields, by ID. */
function byId(question: Question, data: FillData): Want | null | undefined {
  const { person } = data;
  switch (question.id) {
    case 'first_name':
      return textWant(question, person.firstName);
    case 'last_name':
      return textWant(question, person.lastName);
    // Lever's and Ashby's one box for the name: the first and last names, both saved.
    case 'full_name':
      return textWant(
        question,
        person.firstName && person.lastName ? `${person.firstName} ${person.lastName}` : undefined,
      );
    // Lever's and Ashby's race question, which names Hispanic or Latino among its races.
    case 'race_survey':
      return surveyRaceWant(data);
    case 'preferred_name':
      // No preferred name saved: the person goes by their first name.
      return textWant(question, person.preferredName ?? person.firstName);
    case 'email':
      return textWant(question, person.email);
    case 'phone':
      return textWant(
        question,
        person.phone ? `${person.phone.countryCode} ${person.phone.number}` : undefined,
      );
    case 'country': {
      // The phone's country (a choice beside the number): the person's country, as named, or
      // named with its calling code ("United States +1").
      const code = person.location?.country;
      if (!code) return null;
      const names = countryNames(code);
      return choice((options) =>
        only(options, (o) => names.some((name) => o === name || o.startsWith(`${name} +`))),
      );
    }
    case 'resume':
      return data.resume ? { kind: 'file', file: data.resume } : null;
    case 'cover_letter':
      return data.coverLetter ? { kind: 'file', file: data.coverLetter } : null;
    case 'candidate-location': {
      // Greenhouse's "Location (City)": its place search, by the profile's city.
      const pick = question.kind === 'choice' ? cityPick(person) : null;
      const city = person.location?.city;
      const code = person.location?.country;
      if (!pick || !city) return null;
      if (!code) return { kind: 'search', term: city, pick };
      const names = countryNames(code);
      return {
        kind: 'search',
        term: city,
        pick,
        instead: {
          term: countryName(code),
          pick: (options) => only(options, (option) => names.includes(option)),
        },
      };
    }
  }
  const voluntary = voluntaryKeyOf(question);
  if (voluntary === 'race' && /^\d+$/.test(question.id)) return surveyRaceWant(data);
  return voluntary ? voluntaryWant(data, voluntary) : undefined;
}

/** Asks whether the person may work ("are you authorized to work…"). */
const ASKS_AUTHORIZED = /(authori[sz]ed|eligible|permitted) to work|right to work/;
/** Names work authorization, maybe only as the goal ("…sponsorship to maintain work authorization"). */
const NAMES_AUTHORIZATION = /work authori[sz]ation/;
/** Names sponsorship at all. */
const NAMES_SPONSORSHIP = /sponsor/;
/**
 * Asks whether sponsorship is needed, as a question: "will you / do you require … sponsorship",
 * "sponsorship required?", "Require sponsorship?". Not "…without the need for sponsorship".
 */
const ASKS_NEED =
  /(will|would|do|does) you[^?]{0,40}(require|need)[^?]{0,40}sponsor|^(require|need)[^?]{0,40}sponsor|sponsorship[^?]{0,20}(required|needed)/;
/** "…without sponsorship": asks about authorization with no sponsorship. */
const WITHOUT_SPONSORSHIP = /without[^?]{0,30}sponsor/;

/**
 * Work authorization and sponsorship, worded every way forms word them:
 * - "will you need sponsorship (to keep your work authorization)?": the sponsorship answer, even
 *   with a hint like "(select No if you can work without sponsorship)";
 * - "authorized to work …, and will you need sponsorship?": two questions in one, left;
 * - "authorized … without sponsorship?": yes only when authorized and no sponsorship is needed;
 * - "are you authorized to work / your work authorization?": the authorization answer.
 */
function authorizationWant(q: Question, d: FillData, label: string): Want | null {
  const auth = authorizationFor(d, label, q.label);
  if (!auth) return null;
  if (ASKS_NEED.test(label)) {
    return ASKS_AUTHORIZED.test(label) ? null : withLeading(q, auth.needsSponsorship);
  }
  if (WITHOUT_SPONSORSHIP.test(label)) {
    return withStatement(yesNoWant(q, auth.authorized && !auth.needsSponsorship), auth);
  }
  if (NAMES_SPONSORSHIP.test(label) && !ASKS_AUTHORIZED.test(label)) {
    return withLeading(q, auth.needsSponsorship);
  }
  return withStatement(yesNoWant(q, auth.authorized), auth);
}

/** A statement option adds a condition the profile can't confirm: a citizenship, a visa. */
const STATEMENT_NEEDS =
  /citizen|nationality|permanent resident|green card|\bpermit\b|\bvisa\b|\bopt\b|\bcpt\b|\bead\b|\bh-?1b\b|\bstatus\b/;

/**
 * #159: an authorization question whose options are statements, not Yes and No ("I am authorized
 * to work in the United States for any employer", "I require sponsorship…", "I am not authorized
 * …"): the one statement that says what the profile does, never one naming more than it knows.
 */
function statementPick(auth: { authorized: boolean; needsSponsorship: boolean }) {
  return (options: string[]) => {
    const says = (option: string) => {
      if (STATEMENT_NEEDS.test(option)) return false;
      const sponsor = /\b(require|need)s?\b[^.]*\bsponsor/.test(option);
      const notAuthorized = /\bnot (currently |legally )?(authori[sz]ed|eligible)\b/.test(option);
      if (auth.needsSponsorship) return sponsor && !/\b(not|no|without|don'?t)\b/.test(option);
      if (!auth.authorized) return notAuthorized && !sponsor;
      return (
        /\b(authori[sz]ed|eligible)\b/.test(option) &&
        !notAuthorized &&
        !sponsor &&
        !/\bsponsor|\bonly\b|\bunknown\b|present employer|current employer|\bunsure\b/.test(option)
      );
    };
    return only(options, says);
  };
}

/** Says sponsorship isn't needed: "will not require sponsorship", "without sponsorship". */
const DENIES_SPONSOR = /\b(not|no|never|without)\b[^.;]{0,30}\bsponsor|n't\b[^.;]{0,30}\bsponsor/;

/** A Yes/No authorization answer, or, when the options are statements, the one that fits. */
function withStatement(
  want: Want | null,
  auth: { authorized: boolean; needsSponsorship: boolean },
): Want | null {
  if (want?.kind !== 'choice') return want;
  const plain = want.pick;
  const statement = statementPick(auth);
  // "Yes, no restriction." beside "Yes, but I will need sponsorship…": without sponsorship needed,
  // only a yes that names none or says it needs none ("Yes, and I will not require
  // sponsorship"); with it needed, only the yes that says so.
  const leading = leadingPick(auth.authorized, (option) => {
    if (!auth.authorized) return true;
    const names = /sponsor/.test(option);
    const denies = DENIES_SPONSOR.test(option);
    return auth.needsSponsorship ? names && !denies : !names || denies;
  });
  return choice(
    (options) =>
      plain(options) ?? (options.some(isYesNo) ? null : (leading(options) ?? statement(options))),
  );
}

/**
 * An answer that starts with Yes or No and says it in words ("No, I will not require
 * sponsorship"): only on the authorization questions, whose words restate the answer. The one
 * such option, never one naming a condition the profile can't confirm (a visa, a citizenship).
 */
function leadingPick(answer: boolean, fits: (option: string) => boolean = () => true) {
  const word = answer ? 'yes' : 'no';
  return (options: string[]) =>
    only(
      options,
      (option) =>
        new RegExp(`^${word}\\b[,.:;\\s-]`).test(option) &&
        !STATEMENT_NEEDS.test(option) &&
        fits(option),
    );
}

/** A sponsorship answer: Yes or No, or the one option that starts so and says it in words. */
function withLeading(q: Question, answer: boolean): Want | null {
  const want = yesNoWant(q, answer);
  if (want?.kind !== 'choice') return want;
  const plain = want.pick;
  const leading = leadingPick(answer);
  return choice((options) => plain(options) ?? (options.some(isYesNo) ? null : leading(options)));
}

/** A plain Yes or No option: a form offering them is a yes/no question, never statements. */
const isYesNo = (option: string) => /^(yes|no)\.?$/.test(norm(option));

/** A pronouns choice: the option that is the saved pronouns ("They/them"), spacing aside. */
function pronounsWant(q: Question, pronouns: string | undefined): Want | null {
  if (!pronouns) return null;
  if (q.kind !== 'choice') return textWant(q, pronouns);
  const bare = (text: string) => norm(text).replace(/\s+/g, '');
  const saved = bare(pronouns);
  // "They/them" is "They / Them / Theirs" too, never "They/them and she/her".
  return choice((options) =>
    only(options, (option) => {
      const listed = bare(option);
      return listed === saved || (listed.startsWith(`${saved}/`) && /^[a-z/]+$/.test(listed));
    }),
  );
}

/** The person's country: a choice names it (or one of its other names), a text box gets its name. */
function countryWant(q: Question, code: string | undefined): Want | null {
  if (!code) return null;
  if (q.kind === 'text') return textWant(q, countryName(code));
  // In a list of countries, its code is its name too ("US", "UK"), and "the" may lead.
  const names = [...countryNames(code), code.toLowerCase()];
  return choice((options) =>
    only(options, (option) => names.includes(option.replace(/\.$/, '').replace(/^the /, ''))),
  );
}

/**
 * A company's own self-ID questions, worded as such. Not "gender identity" or "sexual orientation"
 * (other questions), and not a free-text box.
 */
const SELF_ID_ASKS = {
  gender:
    /^(what is your |please (select|identify) your |voluntary self-identification of )?gender\??$|^i identify my gender as\b|^(what is your |please (select|identify) your )?sex\??$/,
  hispanicLatino: /^are you hispanic( or |\/)latin[oax]\??$|^hispanic( or |\/)latin[oax]\??$/,
  race: /^(what is your |please (select|identify) your |voluntary self-identification of )?race( (and|or|\/) ?ethnicity)?\??$/,
  veteran:
    /^(what is your |please (select|identify) your |voluntary self-identification of )?(protected )?veteran status\??$/,
  disability:
    /^(what is your |please (select|identify) your |voluntary self-identification of )?disability( status)?\??$/,
} satisfies Partial<Record<keyof VoluntaryAnswers, RegExp>>;

function selfIdWant(q: Question, d: FillData, key: keyof VoluntaryAnswers): Want | null {
  return q.kind === 'choice' ? voluntaryWant(d, key) : null;
}

/** Each company's own questions, by what their label asks. The first rule that names it wins. */
const RULES: {
  asks: RegExp;
  want: (q: Question, d: FillData, label: string) => Want | null;
  /**
   * #119: its "no answer" is final, never filled from a saved answer instead: the right answer
   * depends on the job (work authorization: where the role is), so one saved elsewhere is a guess.
   */
  final?: true;
  /**
   * #118: the profile detail this question asks for, and how a typed answer reads back as its
   * value (undefined: not one the profile could keep as it is, never a guess).
   */
  detail?: { field: FillInField; read: (answer: string) => string | boolean | undefined };
}[] = [
  // First: a "how did you hear" question may name LinkedIn as an example, and isn't a link.
  {
    asks: /how did you (first )?(hear|find|learn)|where did you (first )?(hear|find|learn)|how you (first )?heard|referral source/,
    want: (q, d, label) => {
      const heard = d.applicant?.heardAbout;
      const matches = heard ? HEARD[heard] : undefined;
      if (q.kind === 'choice' && matches) {
        return choice((options) => only(options, (o) => matches.test(o)));
      }
      // #159: a text box gets the source in words (a referral names a person: the job's own),
      // never a follow-up box ("If Other, please specify").
      if (
        /\bif (you )?(selected|chose|answered|other|referred|were referred)|please specify|\b(provide|enter|paste|share|include)\b[^?]*\b(url|link)\b|(please (provide|enter|share|include)|\bdetails?\b)[^?]*\b(if|other|referr\w*)\b|\b(if|other|referr\w*)\b[^?]*(please (provide|enter|share|include)|\bdetails?\b)|\b(who|whom) referred|referred by|\bwhich employee|\b((their|the|your) )?referr(er|al)'?s? name\b|\bemployee name\b|\bname,? if applicable|\bname of\b|\blist (their|the|a) name/.test(
          label,
        )
      ) {
        return null;
      }
      return heard ? textWant(q, HEARD_TEXT[heard]) : null;
    },
    // A referral (by whom) is the job's, never one saved at another company.
    final: true,
  },
  {
    asks: /linkedin/,
    want: (q, d) => textWant(q, d.person.links.linkedin),
    detail: { field: 'links.linkedin', read: onSite(/(^|\.)linkedin\.com$/) },
  },
  {
    asks: /github/,
    want: (q, d) => textWant(q, d.person.links.github),
    detail: { field: 'links.github', read: onSite(/(^|\.)github\.com$/) },
  },
  {
    asks: /portfolio/,
    want: (q, d) => textWant(q, d.person.links.portfolio ?? d.person.links.website),
    detail: { field: 'links.portfolio', read: link },
  },
  {
    asks: /\bwebsite\b|personal (site|page)/,
    want: (q, d) => textWant(q, d.person.links.website ?? d.person.links.portfolio),
    detail: { field: 'links.website', read: link },
  },
  // The profile's first and last names are the legal ones (the preferred name is its own).
  { asks: /^legal (first|given) name\??$/, want: (q, d) => textWant(q, d.person.firstName) },
  {
    asks: /^legal (last|family) name\??$|^legal surname\??$/,
    want: (q, d) => textWant(q, d.person.lastName),
  },
  {
    asks: /preferred (first )?name|name you('d| would) (prefer|like)|prefer to be called/,
    want: (q, d, label) => preferredNameWant(q, d, label),
    detail: { field: 'preferredName', read: (answer) => shortText(answer, 100) },
  },
  {
    // Pronouns, never "How do you pronounce your name?".
    asks: /\bpronouns?\b/,
    want: (q, d) => pronounsWant(q, d.applicant?.pronouns),
    detail: { field: 'pronouns', read: (answer) => shortText(answer, 40) },
  },
  // After the link, name and pronoun rules: their labels may mention sponsorship in passing.
  {
    asks: new RegExp(
      `${ASKS_AUTHORIZED.source}|${NAMES_AUTHORIZATION.source}|${NAMES_SPONSORSHIP.source}`,
    ),
    want: authorizationWant,
    final: true,
  },
  // #159: where the person is ("located in the US?", "based in the SF Bay Area? If not, would
  // you relocate?"), before relocation alone. Not final: a question it can't read falls through
  // to the person's saved answers.
  {
    // Relocation only to a named place ("relocate to …"); plain willingness is the next rule's.
    asks: new RegExp(`${ASKS_WHERE.source}|\\b(relocat\\w*|move|moving) to\\b`),
    want: placeWant,
  },
  {
    asks: /relocat/,
    // Relocation help ("Will you require relocation assistance?") is not willingness to move.
    want: (q, d, label) =>
      NEEDS_HELP.test(label) ? null : yesNoWant(q, d.applicant?.willingToRelocate),
    detail: { field: 'willingToRelocate', read: plainYesNo },
  },
  {
    asks: /\bcountry of (residence|residency)\b|\b(which|what) country (do|are) you (currently )?(live|living|reside|residing|based|located) in\b|\bcountry (you|where you) (currently )?(live|reside)\b/,
    want: (q, d) => countryWant(q, d.person.location?.country),
    final: true,
  },
  // A company's own wording of the US self-ID questions: the saved self-ID answers, choices only,
  // and only the one option that is the answer. Never a saved plain-text answer instead.
  { asks: SELF_ID_ASKS.gender, want: (q, d) => selfIdWant(q, d, 'gender'), final: true },
  {
    asks: SELF_ID_ASKS.hispanicLatino,
    want: (q, d) => selfIdWant(q, d, 'hispanicLatino'),
    final: true,
  },
  {
    asks: SELF_ID_ASKS.race,
    want: (q, d) => (q.kind === 'choice' ? surveyRaceWant(d) : null),
    final: true,
  },
  { asks: SELF_ID_ASKS.veteran, want: (q, d) => selfIdWant(q, d, 'veteran'), final: true },
  { asks: SELF_ID_ASKS.disability, want: (q, d) => selfIdWant(q, d, 'disability'), final: true },
  {
    asks: /\b18 years|at least 18|over (the age of )?18|age of 18|18 or older/,
    want: (q, d) => yesNoWant(q, d.applicant?.over18),
    detail: { field: 'over18', read: plainYesNo },
  },
  {
    asks: /(salary|compensation|pay) (expectation|requirement|range)|(expected|desired) (salary|compensation|pay)/,
    want: (q, d) => textWant(q, salaryText(d)),
  },
  { asks: /notice period/, want: (q, d) => textWant(q, noticeText(d.applicant?.noticePeriodDays)) },
  {
    asks: /(earliest|available|availability)[^?]{0,30}start|start date|when (can|could) you start/,
    want: (q, d) => textWant(q, dateText(d.applicant?.earliestStartDate)),
  },
];

/**
 * A preferred name: the one saved, never for a question asking for a last or full name too.
 * Without one, the first name, only where a form asks plainly for a preferred first name; never
 * where it says to answer only if it differs ("if applicable", "you do not need to respond").
 */
function preferredNameWant(q: Question, d: FillData, label: string): Want | null {
  if (MORE_THAN_FIRST.test(label)) return null;
  if (d.person.preferredName) return textWant(q, d.person.preferredName);
  const onlyIfDifferent =
    /\bif (applicable|different|any|other than|it differs)|\bneed to respond|\bleave (it |this )?blank|\bif you have one/;
  return /preferred first name/.test(label) && !onlyIfDifferent.test(label)
    ? textWant(q, d.person.firstName)
    : null;
}

/** Asks for more of a name than the one a person goes by. */
const MORE_THAN_FIRST = /\blast name\b|\bfull name\b|\bsurname\b|\bfamily name\b/;

/** #118: a web address the profile keeps (https only, as the API checks). */
function link(answer: string): string | undefined {
  const value = answer.trim();
  if (value.length > 500) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname.includes('.') ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Not an answer at all: a placeholder or a decline ("N/A", "Same", "Prefer not to say"). */
const NO_ANSWER = /^(n\/?a|none|same|no|nil|-+|\.+|not applicable)$/;

/** #118: text the profile keeps, at most `max` characters (never a placeholder). */
function shortText(answer: string, max: number): string | undefined {
  const value = answer.trim().replace(/\s+/g, ' ');
  const plain = norm(value).replace(/[.!]+$/, '');
  if (NO_ANSWER.test(plain) || DECLINE.test(plain)) return undefined;
  return value && value.length <= max ? value : undefined;
}

/** #118: a link on the site it names (a LinkedIn answer that's a GitHub address is none). */
function onSite(host: RegExp): (answer: string) => string | undefined {
  return (answer) => {
    const value = link(answer);
    return value && host.test(new URL(value).hostname) ? value : undefined;
  };
}

/** #118: a plain Yes or No (a trailing full stop allowed), never "Yes, with a visa". */
function plainYesNo(answer: string): boolean | undefined {
  const value = norm(answer).replace(/\.$/, '');
  return value === 'yes' ? true : value === 'no' ? false : undefined;
}

/** #118: one detail for the profile, as a form gave it. */
export interface ProfileDetail {
  field: FillInField;
  value: string | boolean;
}

/**
 * #118: the profile detail a question on a form asks for, read from the person's answer, or null:
 * only what maps exactly (a link, a name, pronouns, a plain yes or no; a self-ID choice the
 * person picked, never a decline), never free text parsed into numbers or dates (0019).
 */
export function profileDetailOf(question: Question, answer: string): ProfileDetail | null {
  if (!answer.trim()) return null;
  const voluntary = voluntaryKeyOf(question);
  if (voluntary) {
    const chosen = norm(answer);
    const values = Object.entries(VOLUNTARY[voluntary] as Record<string, (o: string) => boolean>)
      .filter(([, matches]) => matches(chosen))
      .map(([value]) => value);
    const [value] = values;
    // "I am a veteran" (Lever's) fills from "protected", but doesn't say it.
    if (value === 'protected' && !/protected/.test(chosen)) return null;
    return values.length === 1 && value && value !== 'decline'
      ? { field: `voluntary.${voluntary}` as FillInField, value }
      : null;
  }
  // Greenhouse's own preferred-name field.
  if (question.id === 'preferred_name') {
    const value = shortText(answer, 100);
    return value ? { field: 'preferredName', value } : null;
  }
  if (question.kind === 'file' || byId(question, NOTHING) !== undefined) return null;
  const label = norm(question.label);
  // A label naming more than one kind of link ("LinkedIn or GitHub"): never one detail.
  if ((label.match(/linkedin|github|portfolio|website/g) ?? []).length > 1) return null;
  // Someone else's link, or help with a move: never the person's own detail.
  if (
    /\breferr|\bemployer|company'?s|assistance|package|\bsupport|located in|based in/.test(label)
  ) {
    return null;
  }
  const rule = ruleFor(label);
  if (!rule?.detail) return null;
  // "Your preferred first and last name": a whole name, never the one they go by.
  if (rule.detail.field === 'preferredName' && MORE_THAN_FIRST.test(label)) return null;
  // Relocation only as a willingness ("willing to relocate", "open to relocation").
  if (
    rule.detail.field === 'willingToRelocate' &&
    !/(willing|open|able) to relocat|open to relocation/.test(label)
  ) {
    return null;
  }
  // Moving to one named place ("relocate to Austin, TX?") is not the general willingness.
  if (
    rule.detail.field === 'willingToRelocate' &&
    /\b(relocat\w*|move|moving) to (?!(one of |any of )?(our|an?|the company'?s?) (offices?|locations?|sites?|hubs?)\b|another\b|(a |an )?(new|different|other)\b)[a-z]/.test(
      label,
    )
  ) {
    return null;
  }
  // A pronoun option only as pronouns ("they/them"), never "Prefer to self-describe".
  if (rule.detail.field === 'pronouns' && question.kind === 'choice' && !answer.includes('/')) {
    return null;
  }
  const value = rule.detail.read(answer);
  if (value === undefined) return null;
  const detail = { field: rule.detail.field, value };
  // Only what the API takes as it is (one it refuses would fail the whole save).
  return fillInFits(detail) ? detail : null;
}

/** What a question gets, or null to leave it for the person. */
export function answerFor(question: Question, data: FillData): Want | null {
  const known = byId(question, data);
  if (known !== undefined) return known;
  if (question.kind === 'file') return null;
  const label = norm(question.label);
  const rule = ruleFor(label);
  // Where the person is, with sponsorship in it, that no rule can answer: left, never a saved
  // answer from another job ("Are you based in the US and require sponsorship?").
  if (!rule) {
    return ASKS_WHERE.test(label) && NAMES_SPONSORSHIP.test(label)
      ? null
      : savedWant(question, data);
  }
  // A location question that names sponsorship is never answered from one saved elsewhere.
  const final = rule.final || (rule.want === placeWant && NAMES_SPONSORSHIP.test(label));
  // The profile first; a question it has no answer for may still have a saved one (a choice
  // the profile's answer can't be picked from stays the profile's: left for the person).
  return rule.want(question, data, label) ?? (final ? null : savedWant(question, data));
}

/**
 * Questions the deputy never answers, even with an answer the person saved (the Profile page says
 * so): legal statements and signatures, consents, criminal history, and whether they worked
 * somewhere before. Left for the person, and never offered to save.
 */
export const NEVER_ANSWERED = new RegExp(
  [
    // Signatures, statements, consents.
    String.raw`\bsignature\b|\bsign (here|below|your)\b|\be-?sign`,
    String.raw`\bconsent\b|\battest|\bcertify\b|\backnowledge|\bi (agree|understand|confirm|declare)\b|\b(do you |you )?agree (to|that)\b|\bopt[ -]in\b`,
    String.raw`\bterms (and|&|of) (conditions|service|use)\b|\bprivacy (policy|notice|statement)\b`,
    String.raw`\bbackground (check|screening)|\bauthori[sz]e\b.*\b(check|release|verify|contact)`,
    // Criminal history.
    String.raw`\bcriminal\b|\bconvict|\bfelon|\bmisdemea|\bguilty\b|\bno contest\b|\bnolo\b|\b(pending )?charges?\b.*\b(pending|against|filed)|\barrest|\b(criminal )?offen[cs]es?\b`,
    // Earlier employment with the company.
    String.raw`\b(worked|been employed|employed) (for|at|by) (us|here|(this|our|the) company)\b|\b(worked|employed) here\b|\bever (worked|been employed) (for|at|by)\b|\bpreviously (worked|been employed) (for|at|by)\b|\bformer employee\b`,
  ].join('|'),
);

/**
 * Questions about this company itself ("Why do you want to work here?"): an answer written for
 * one company is never reused at another, nor offered to save. They need the person's own words
 * each time.
 */
export const ABOUT_THIS_COMPANY = new RegExp(
  [
    String.raw`\bwhy\b[^?]*\b(work|join|joining|apply|applying|interested)\b[^?]*\b(here|us|our|(this|the) (company|role|position|team|job|opportunity))\b`,
    String.raw`\bwhy (us|our company|(this|the) (company|role|position|opportunity|team))\b`,
    String.raw`\b(interests?|interested|excites?|excited|attracts?|draws?) you\b[^?]*\b(us|our|this|here|the (company|role|position|team|job|opportunity)|working (here|at|for))\b`,
    String.raw`\binterested in (this|our|the) (opportunity|role|position|company|team|job)\b`,
    String.raw`\b(want|like) to work (here|for us|at our|with us)\b|\bwant (this|the) (job|role|position)\b`,
    String.raw`\bwhat do you know about (us|our|the company)\b`,
    // Referrals and people here: the job's own.
    String.raw`\b(who|which employee) referred you\b|\breferr(er|al)'?s? name\b|\breferred by\b`,
    String.raw`\b(know|related to) (anyone|someone|any(one)? employees?) (who )?(works?|working|employed) (here|at|for)\b|\brelatives?\b[^?]*\b(work|working|employed)\b`,
    String.raw`\b(applied|interviewed) (to|at|with|for|here)\b[^?]*\bbefore\b|\bapplied here\b`,
    // Where the job is decides these: never an answer saved for another one.
    String.raw`\bvisa\b|\bcitizen(ship)?\b|\bgreen card\b|\bpermanent resid|\bh-?1b\b|\bwork permit\b`,
  ].join('|'),
);

/**
 * Self-identification asked as a company's own question: never offered to save as one of the
 * person's own (plain text), since only the encrypted self-ID answers (0019) are theirs to keep.
 */
const SELF_ID =
  /\bgender\b|\bsex\b|\brace\b|\bethnicit|\bhispanic|\blatin[oax]\b|\bveteran|\bsexual orientation|\btransgender|\blgbt|\bdisabled\b|\bhave a disability\b|\bdisability status\b/;

const GREENHOUSE_OWN =
  /^(school|degree|discipline|start-(year|month)|end-(year|month)|company-name|title|employment-[\w-]+|education-[\w-]+)(--?\d+)?$|^candidate-location$|^security-input/;

/**
 * Lever's fields but the company's own questions (`cards[…]`, `surveysResponses[…]`): the current
 * company, the note to this employer, the disability form's name and date. As on Greenhouse, a
 * saved one would go stale or reach another employer.
 */
const LEVER_OWN = /^name:(?!(cards|surveysResponses)\[)/;

/** Nothing saved: what the profile's own fields would answer, by the field's ID alone. */
const NOTHING: FillData = {
  person: { links: {} },
  applicant: null,
  voluntary: null,
  questions: [],
  resume: null,
  coverLetter: null,
  education: [],
  unread: [],
};

/**
 * #119: whether a question is one of the person's own to save ("Save N new answers"): never one
 * the profile's fields answer (by its ID, or a rule naming it: #118 offers those), never one the
 * deputy never answers or one about this company, never a file or the box beside one.
 */
export function savable(question: Question): boolean {
  if (question.kind === 'file' || /^(resume|cover_letter)[_-]text$/.test(question.id)) return false;
  // Greenhouse's own fields that aren't questions: education and employment rows, the
  // location, a security code. A saved one would fill the wrong row, or go stale.
  if (GREENHOUSE_OWN.test(question.id) || LEVER_OWN.test(question.id)) return false;
  if (byId(question, NOTHING) !== undefined) return false;
  const label = norm(question.label);
  // #159: a place question names a rule only when it names a place ("What city do you live
  // in?" is the person's own to save).
  if (ruleFor(label)) return false;
  if (/\b(security|verification|confirmation) code\b/.test(label) || SELF_ID.test(label))
    return false;
  return !NEVER_ANSWERED.test(label) && !ABOUT_THIS_COMPANY.test(label);
}

/**
 * #119: a question no rule names, answered from the person's own saved answers ("Your
 * questions"), matched as the API matches them (`questionKey`: case, accents, punctuation, a
 * form's marks and filler words ignored). A choice takes the one option that is the answer.
 */
function savedWant(question: Question, data: FillData): Want | null {
  // The boxes beside a file ("Enter manually"): a résumé or letter, never a saved answer.
  if (/^(resume|cover_letter)[_-]text$/.test(question.id)) return null;
  const label = norm(question.label);
  if (NEVER_ANSWERED.test(label) || ABOUT_THIS_COMPANY.test(label)) return null;
  const key = questionKey(question.label);
  if (!key) return null;
  const saved = data.questions.find((entry) => questionKey(entry.question) === key);
  if (!saved) return null;
  if (question.kind === 'text') return { kind: 'text', value: saved.answer };
  // As the profile's yes/no: a trailing full stop on either side is no difference.
  const bare = (text: string) => text.replace(/[.!]+$/, '');
  const answer = bare(norm(saved.answer));
  return choice((options) => only(options, (option) => bare(option) === answer));
}

/**
 * #160: facts only the person knows, never drafted by AI (a draft would be a guess): who referred
 * them, people they know here, applying before, visa and citizenship, pay, dates, and how they
 * heard of the job.
 */
const FACTS_ONLY = new RegExp(
  [
    String.raw`\b(who|which employee) referred you\b|\breferr(er|al)'?s? name\b|\breferred by\b`,
    String.raw`\b(do|does) you (know|have) (anyone|someone|any(one)?|friends|family|relatives)\b[^?]*\b(work|works|working|employed|here|at)\b|\brelated to (anyone|someone|an? employee)\b|\brelatives?\b[^?]*\b(work|working|employed)\b`,
    String.raw`\bhave you (ever )?(previously )?(applied|interviewed)\b|\b(previously|before) (applied|interviewed)\b|\bapplied (here|to us|with us|to this company)\b`,
    String.raw`\bvisa\b|\bcitizen(ship)?\b|\bgreen card\b|\bpermanent resid|\bh-?1b\b|\bwork permit\b|\bsponsor`,
    String.raw`\bsalary\b|\bcompensation\b|\bpay (range|expectations?)\b|\bexpected (pay|salary)\b|\b(hourly|daily|day|pay|bill(ing)?) rate\b`,
    String.raw`\bstart date\b|\bwhen (can|could|would) you (start|begin|join)\b|\bnotice period\b|\bearliest (start|date|you can)\b|\b(date|when) (are you|you are|you'?re) available\b|\bavailability to start\b`,
    String.raw`\bhow did you (hear|find|learn)\b|\bwhere did you (hear|find|see)\b`,
  ].join('|'),
);

/**
 * #160: an open question the person may ask AI to draft: a long answer (a text area) no rule,
 * profile field or saved answer covers, and never one the deputy never answers, a self-ID or
 * security question, Greenhouse's own rows, the box beside a file, or a fact only they know.
 * About this company ("Why us?") is drafted: for this company, from this posting.
 */
export function draftable(question: Question): boolean {
  if (question.kind !== 'text') return false;
  if (/^(resume|cover_letter)[_-]text$/.test(question.id) || GREENHOUSE_OWN.test(question.id)) {
    return false;
  }
  if (byId(question, NOTHING) !== undefined) return false;
  const label = norm(question.label);
  if (!label || ruleFor(label)) return false;
  if (/\b(security|verification|confirmation) code\b/.test(label) || SELF_ID.test(label)) {
    return false;
  }
  return !NEVER_ANSWERED.test(label) && !FACTS_ONLY.test(label);
}
