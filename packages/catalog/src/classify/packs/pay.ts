/**
 * #378: pay as a description or a pay field writes it, in the packs' currencies: "$120k–$150k",
 * "USD 120,000 per year", "$45/hr"; "£45,000 pa", "£350 per day", "£45k–£55k DOE";
 * "₹12 LPA", "12–18 LPA", "Rs. 8,00,000 CTC", "1.2 Cr". Stored as written (decision 0034):
 * the amounts in the currency's own units and the period the text gives, never converted.
 *
 * Precision before coverage:
 * - A currency is never guessed from a bare number. "$" and "Rs" are other countries' signs
 *   too, so they are read only for a job whose every country is the pack's; "12 LPA" or
 *   "CTC 8,00,000" with no sign only for a job in India. "C$", "HK$", "R$", or another
 *   currency's code beside the amount ("CAD $120,000", "$120,000 (AUD)"): not read.
 * - A figure counts only beside a pay word ("salary", "pay", "CTC", "rate", "we offer",
 *   "DOE") or "LPA"; a period alone ("per hour"), or rupees in lakhs ("₹3.5L"), is enough
 *   only for a figure that opens its line or sentence. A bonus, a shift differential, revenue, funding, a budget, an allowance, commission, on-target
 *   earnings or an amount in millions is not pay, whether the word is before or after it.
 * - The first figure that passes is kept; the ones before it that fail are passed over.
 * - With no period, only a large amount is read, as a year (10,000 dollars or pounds; 2 lakh
 *   rupees, or any figure in lakhs or crores); a stipend with no period is not read. A
 *   period we do not store ("semi-monthly", "per quarter") is not read either.
 *
 * Only the first 100,000 characters and the first 500 amounts with a sign, a code or a
 * multiplier are read. Every pattern has bounded repeats and no nested ones, so a long or
 * hostile text costs time in proportion to its length.
 */
import type { SalaryPeriod } from '../../job.js';
import type { CountryPack } from './country.js';

export interface PackPay {
  min?: number;
  max?: number;
  /** ISO 4217. */
  currency: string;
  period: SalaryPeriod;
  /** India's "CTC" or "LPA": the cost to the company, not the take-home pay. */
  basis?: 'ctc';
}

export const MAX_PAY_TEXT = 100_000;
/** How far before an amount a pay word, or a word that makes it no pay, is looked for. */
const BEFORE = 80;
/** How far after it the period or such a word is looked for. */
const AFTER = 30;

// A sign or code, an amount (with "," or Indian "8,00,000" grouping), a multiplier, a code
// after it. The amount's characters are bounded, so no match runs on.
const AMOUNT =
  /(\bUS\$|\bUSD|\bGBP|\bINR|\bRs\.?|₹|£|\$)?\s?(\d(?:[\d,]{0,13}\d)?(?:\.\d{1,2})?)(?:\s?(k|lakhs?|lacs?|lpa|l|cr|crores?|mn|m|million|bn|billion)\b)?(?:\s?(USD|GBP|INR)\b)?/gi;
/** Between the two ends of a range. */
const BETWEEN = /^\s{0,3}(?:-|–|—|to|and)\s{0,3}$/i;

const PAY_WORDS =
  /\b(?:salary|salaries|pay|pays|paid|compensation|remuneration|wage|wages|rate|ctc|lpa|stipend|earn|earnings|package|base|range|offer|offers|offering|make|makes|starting|starts|hourly)\b/gi;
/** The words that name pay and nothing else, unlike "range" or "offer". */
const SALARY_WORDS =
  /\b(?:salary|salaries|compensation|remuneration|wages?|ctc|(?:base|annual|total) pay|pay (?:range|rate|band|scale|is|of))\b|\bpay:/i;
const SALARY_AFTER =
  /^\s{0,2}\)?\s{0,2}(?:(?:base\s)?(?:salary|pay|ctc)\b|base\s{0,2}(?:$|[-+,.;)\n]|plus\b))/i;
/** What adds another thing to a figure: "+ $20,000 variable". */
const ADDED = /(?:\s\+|\bplus|\band)\s{0,3}(?:up to\s{1,3})?$/i;
const NOT_PAY_WORDS =
  'bonus|bonuses|sign-on|signing|revenue|revenues|arr|funding|funded|raised|raise|series|valuation|valued|investment|investors?|budget|allowances?|reimburse\\w{0,6}|relocation|equity|stock|rsus?|401\\(?k|match|matching|assets|aum|turnover|gmv|loan|grant|prize|award|referral|tuition|insurance|deals?|quota|spend|customers?|users?|differentials?|premiums?|wellness|internet|commissions?|per diem|mileage|perks?|commut\\w{0,3}|transit|childcare|benefits? worth|stipend for|seed';
const NOT_PAY = new RegExp(`\\b(?:${NOT_PAY_WORDS})\\b`, 'gi');
/** The rest of the amount's own clause, up to a mark or a word that joins another thing. */
const CLAUSE = /^[^.;,+\n(]{0,40}?(?=[.;,+\n(]| plus | and | with |$)/i;
const NOT_PAY_AFTER = new RegExp(`\\b(?:${NOT_PAY_WORDS})\\b`, 'i');
/** A pay word right after the amount: "£45,000 salary", "$150k base". */
const PAY_AFTER =
  /^\s{0,2}\)?\s{0,2}(?:salary|base|ctc|stipend|pay|doe|depending on experience)\b/i;
/** On-target earnings are no base pay: "up to $200k OTE", "On-target earnings of $180,000". */
const OTE_BEFORE = /\b(?:ote|on[- ]target(?: earnings)?)\b[^.;\n]{0,12}$/i;
const OTE_AFTER = /^\s{0,2}(?:ote|on[- ]target)\b/i;
/** Periods we do not store: "semi-monthly", "per quarter", "bi-weekly". */
const OTHER_PERIOD =
  /^\s{0,2}(?:semi-?monthly|semi-?annual(?:ly)?|bi-?weekly|bi-?monthly|fortnightly|quarterly|(?:\/|per|a)\s{0,2}(?:quarter|fortnight))\b/i;
/** Another currency's code beside the amount: "CAD $120,000", "$120,000 (AUD)". */
const OTHER_CODES =
  'CAD|AUD|NZD|SGD|HKD|MXN|TWD|BRL|EUR|CHF|JPY|CNY|RMB|ZAR|AED|SAR|SEK|NOK|DKK|PLN|CZK|HUF|ILS|KRW|PHP|MYR|IDR|THB|VND|PKR|LKR|BDT|NPR|EGP|NGN|KES|ARS|CLP|COP|PEN|TRY|RUB';
const CODE_BEFORE = new RegExp(`\\b(?:${OTHER_CODES})\\s?$`);
const CODE_AFTER = new RegExp(`^\\s?\\(?\\s?(?:${OTHER_CODES})\\b`);
/**
 * The least each currency's pay is for a period, so "$1 - $2 per hour" or "$200 per month
 * for internet" is no pay; and `unstated`, the least read as a year when no period is given.
 */
const FLOORS: Readonly<Record<string, Readonly<Record<SalaryPeriod | 'unstated', number>>>> = {
  USD: { hour: 5, day: 40, week: 150, month: 500, year: 8_000, unstated: 10_000 },
  GBP: { hour: 5, day: 40, week: 150, month: 500, year: 8_000, unstated: 10_000 },
  INR: { hour: 50, day: 300, week: 1_500, month: 3_000, year: 50_000, unstated: 200_000 },
};
/**
 * #1200: more than any job pays for a period: "a weekly view of each business. Salary: $125,000"
 * is a year's, and "$130,000,000" a year is mistyped.
 */
const CEILINGS: Readonly<Record<string, Readonly<Record<SalaryPeriod, number>>>> = {
  USD: { hour: 2_000, day: 10_000, week: 40_000, month: 100_000, year: 10_000_000 },
  GBP: { hour: 2_000, day: 10_000, week: 40_000, month: 100_000, year: 10_000_000 },
  INR: { hour: 50_000, day: 200_000, week: 1_000_000, month: 5_000_000, year: 500_000_000 },
};
/** #1200: commas that group the digits: "120,000", "8,00,000"; not "$254,0000" or "$170,00". */
const GROUPED = /^(?:\d{1,3}(?:,\d{3}){1,5}|\d{1,2}(?:,\d{2}){1,5},\d{3})(?:\.\d+)?$/;
/** At most this many amounts are looked at: a real description has a handful. */
const MAX_CANDIDATES = 500;
/** "Up to £60,000": the most, not the least. */
const UP_TO = /\b(?:up to|upto|max(?:imum)?|not more than)[:\s]{0,3}$/i;

const PERIOD_AFTER: readonly (readonly [RegExp, SalaryPeriod])[] = [
  [/^\s{0,2}(?:\/|per|an|a|p\/)\s{0,2}(?:hour|hr|h)\b|^\s{0,2}(?:hourly|ph)\b/i, 'hour'],
  [/^\s{0,2}(?:\/|per|a)\s{0,2}day\b|^\s{0,2}(?:daily|day rate|pd)\b/i, 'day'],
  [/^\s{0,2}(?:\/|per|a)\s{0,2}(?:week|wk)\b|^\s{0,2}(?:weekly|pw)\b/i, 'week'],
  [/^\s{0,2}(?:\/|per|a)\s{0,2}(?:month|mo|mth)\b|^\s{0,2}(?:monthly|pm|pcm)\b/i, 'month'],
  [
    /^\s{0,2}(?:\/|per|an|a)\s{0,2}(?:year|yr|annum)\b|^\s{0,2}(?:p\.a\.|pa|annually|yearly|ctc|pro[- ]rata)(?![a-z])/i,
    'year',
  ],
];
/** A period named before the amount: "Hourly rate: $45", "Day rate £350". */
const PERIOD_BEFORE: readonly (readonly [RegExp, SalaryPeriod])[] = [
  [/\bhourly\b/gi, 'hour'],
  [/\bday rate\b|\bdaily rate\b/gi, 'day'],
  [/\bweekly\b/gi, 'week'],
  [/\bmonthly\b/gi, 'month'],
  [/\bannual\b|\bannually\b|\byearly\b|\bper annum\b|\bctc\b/gi, 'year'],
];

interface Amount {
  start: number;
  end: number;
  value: number;
  /** The multiplier written after it ("k", "lakh"), when one is. */
  unit?: number;
  currency?: string;
  /** "$" or "Rs": a sign other countries use too. */
  shared?: string;
  /** Counted in lakhs or crores: India's way. */
  lakhs?: boolean;
  /** "LPA": lakhs per annum, the cost to the company. */
  lpa?: boolean;
  millions?: boolean;
  /** Another currency's: "C$", "CAD" beside it. */
  foreign?: boolean;
  /** Its commas group no number: "$254,0000". */
  mistyped?: boolean;
  /** "$180,000k": a "k" after thousands already written, not counted. */
  spare?: boolean;
}

const MULTIPLY: Record<string, number> = {
  k: 1_000,
  lakh: 100_000,
  lakhs: 100_000,
  lac: 100_000,
  lacs: 100_000,
  lpa: 100_000,
  l: 100_000,
  cr: 10_000_000,
  crore: 10_000_000,
  crores: 10_000_000,
};
const signOf = (text: string) => text.toUpperCase().replace(/\.$/, '');

function amountOf(match: RegExpExecArray, packs: readonly CountryPack[]): Amount | undefined {
  const [whole, before, digits, written, code] = match;
  const number = Number((digits as string).replace(/,/g, ''));
  if (!Number.isFinite(number) || number <= 0) return undefined;
  const unit = written?.toLowerCase();
  // #1200: "$180,000k" is $180,000: the thousands are written already.
  const spare = unit === 'k' && number >= 10_000 && digits?.includes(',');
  const multiplier = unit !== undefined && !spare ? MULTIPLY[unit] : undefined;
  let currency: string | undefined;
  let shared: string | undefined;
  for (const one of [before, code]) {
    if (one === undefined) continue;
    const sign = signOf(one);
    for (const pack of packs) {
      if (sign === pack.currency || pack.money.own.some((own) => signOf(own) === sign)) {
        currency = pack.currency;
      } else if (pack.money.shared.some((s) => signOf(s) === sign)) {
        shared = sign;
      }
    }
  }
  return {
    start: match.index,
    end: match.index + whole.length,
    value: number * (multiplier ?? 1),
    ...(digits?.includes(',') && !GROUPED.test(digits) ? { mistyped: true } : {}),
    ...(multiplier !== undefined ? { unit: multiplier } : {}),
    ...(spare ? { spare } : {}),
    ...(currency !== undefined ? { currency } : {}),
    ...(shared !== undefined ? { shared } : {}),
    ...(unit !== undefined && /^(?:lakhs?|lacs?|lpa|l|cr|crores?)$/.test(unit)
      ? { lakhs: true }
      : {}),
    ...(unit === 'lpa' ? { lpa: true } : {}),
    ...(unit !== undefined && /^(?:mn|m|million|bn|billion)$/.test(unit) ? { millions: true } : {}),
  };
}

/** The last index of a match of `pattern` (global) in `text`, or -1. */
function lastAt(pattern: RegExp, text: string): number {
  let at = -1;
  pattern.lastIndex = 0;
  for (let m = pattern.exec(text); m !== null; m = pattern.exec(text)) at = m.index;
  return at;
}

/** Whether the words between two amounts make them one range. */
function isRange(body: string, low: Amount, high: Amount): boolean {
  const between = body.slice(low.end, high.start);
  if (!BETWEEN.test(between)) return false;
  // "and" joins a range only after "between": elsewhere it joins two things.
  return (
    !/and/i.test(between) || /\bbetween\b/i.test(body.slice(Math.max(0, low.start - 20), low.start))
  );
}

/**
 * The first pay the text states, or `undefined`. `countries` are the job's (ISO codes), for
 * the signs other countries share.
 */
export function readPay(
  text: string,
  packs: readonly CountryPack[],
  countries: readonly string[] = [],
): PackPay | undefined {
  const body = text.slice(0, MAX_PAY_TEXT);
  const only = (country: string) => countries.length > 0 && countries.every((c) => c === country);
  const currencyOf = (amount: Amount, ctc: boolean): string | undefined => {
    if (amount.currency !== undefined) return amount.currency;
    const shared = amount.shared;
    if (shared !== undefined) {
      return packs.find((p) => p.money.shared.some((s) => signOf(s) === shared) && only(p.country))
        ?.currency;
    }
    // "12 LPA", "8 lakh", "CTC 8,00,000": India's way of counting, read only for India's jobs.
    if (amount.lakhs || ctc) {
      return packs.find((p) => p.currency === 'INR' && only(p.country))?.currency;
    }
    return undefined;
  };

  const found: Amount[] = [];
  AMOUNT.lastIndex = 0;
  for (let m = AMOUNT.exec(body); m !== null; m = AMOUNT.exec(body)) {
    // A bare number counts only as an end of a range ("12–18 LPA") or after "CTC".
    const marked = m[1] !== undefined || m[3] !== undefined || m[4] !== undefined;
    const end = m.index + m[0].length;
    const lead = body.slice(Math.max(0, m.index - 10), m.index);
    if (
      !marked &&
      !/^\s{0,3}(?:-|–|—|to\b|and\b)/i.test(body.slice(end, end + 6)) &&
      !/(?:-|–|—|\bto|\band)\s{0,3}$/i.test(lead) &&
      !/\bctc\b[^a-z\d]{0,4}$/i.test(lead)
    ) {
      continue;
    }
    const amount = amountOf(m, packs);
    if (!amount) continue;
    // "C$", "HK$", "NT$", "R$", "E£": another country's dollar or pound. Or another
    // currency's code beside it: "CAD $120,000", "$120,000 (AUD)".
    const sign = m[1];
    if (
      (sign !== undefined && /^[$£₹]$/.test(sign) && /[a-z]$/i.test(lead)) ||
      CODE_BEFORE.test(lead) ||
      CODE_AFTER.test(body.slice(end, end + 7))
    ) {
      amount.foreign = true;
    }
    found.push(amount);
    if (found.length >= MAX_CANDIDATES) break;
  }

  // Where the last figure left out as a mistake ends: its pay word is not the next figure's
  // ("The base salary is $180,0000 + $20,000 variable").
  let from = 0;
  for (let i = 0; i < found.length; i++) {
    let low = { ...(found[i] as Amount) };
    const next = found[i + 1];
    let high = next && isRange(body, low, next) ? next : undefined;
    if (high) i += 1;
    // Its top is mistyped: the least alone would count as all the job pays, so no pay is kept.
    if ((high ?? low).mistyped) {
      // "Salary for levels 3,4 and 5,6: $120,000": only an amount of money takes the pay word.
      const money = [low, high].some(
        (one) => one && (one.value >= 10_000 || (one.currency ?? one.shared ?? one.unit)),
      );
      if (money) from = (high ?? low).end;
      continue;
    }
    // "$120–150k", "12–18 LPA": the multiplier after the range is both ends'.
    if (high && low.unit === undefined && high.unit !== undefined) {
      low.value *= high.unit;
      if (high.lakhs) low.lakhs = true;
      if (high.lpa) low.lpa = true;
    }
    if (low.millions || high?.millions || low.foreign || high?.foreign) continue;
    const end = (high ?? low).end;
    // "$180,0000 base + $20,000 variable": an extra to the figure left out.
    const extra = ADDED.test(body.slice(Math.max(0, low.start - 12), low.start));
    if (
      from > 0 &&
      extra &&
      low.start - from < BEFORE &&
      !PAY_AFTER.test(body.slice(end, end + AFTER))
    ) {
      from = end;
      continue;
    }
    // "Salary ranges: NY $133,000 - $254,0000; CA $120,000 - $200,000": a range is pay again.
    const before = body.slice(Math.max(high ? 0 : from, low.start - BEFORE), low.start);
    const start = low.start;
    // "$170,00 - $235,000": up to $235,000. The currency may be on either end.
    const onlyMost = high !== undefined && low.mistyped === true;
    if (high && onlyMost) {
      const { currency = low.currency, shared = low.shared } = high;
      low = {
        ...high,
        ...(currency !== undefined ? { currency } : {}),
        ...(shared !== undefined ? { shared } : {}),
      };
      high = undefined;
    }
    const after = body.slice(end, end + AFTER);
    const ctc =
      low.lpa === true ||
      high?.lpa === true ||
      /\bctc\b/i.test(before.slice(-20)) ||
      /^\s{0,2}ctc\b/i.test(after);
    const currency = currencyOf(low, ctc) ?? (high ? currencyOf(high, ctc) : undefined);
    if (currency === undefined) continue;
    // A pay word must come after the last word that makes the figure something else, and
    // nothing in the amount's own clause after it may make it so ("$1,500 per year wellness
    // budget"). A pay word right after it wins: "$200k OTE ($100k base)".
    const payAfter = PAY_AFTER.test(after);
    // "Projects range from $10,000K to $50,000K": millions, unless it is called a salary.
    const lead = before.trimEnd();
    const clause = lead.slice(Math.max(...['. ', ';', '\n'].map((m) => lead.lastIndexOf(m))) + 1);
    const called = SALARY_WORDS.test(clause) || SALARY_AFTER.test(after);
    if ((low.spare || high?.spare) && !called) {
      from = end;
      continue;
    }
    if (OTE_AFTER.test(after) || OTHER_PERIOD.test(after)) continue;
    if (OTE_BEFORE.test(before) && !payAfter) continue;
    const notPay = lastAt(NOT_PAY, before);
    const pay = lastAt(PAY_WORDS, before);
    if (notPay > pay && !payAfter) continue;
    if (NOT_PAY_AFTER.test(CLAUSE.exec(after)?.[0] ?? '')) continue;

    const ceilings = (CEILINGS[currency] ?? CEILINGS.USD) as (typeof CEILINGS)[string];
    let period = PERIOD_AFTER.find(([pattern]) => pattern.test(after))?.[1];
    if (period === undefined && (low.lpa || high?.lpa)) period = 'year';
    if (period === undefined) {
      let at = -1;
      for (const [pattern, which] of PERIOD_BEFORE) {
        const where = lastAt(pattern, before);
        if (where > at && (high ?? low).value <= ceilings[which]) {
          at = where;
          period = which;
        }
      }
    }
    // A period alone is enough only for a figure that opens its line or sentence:
    // "£45,000 per annum", "About the role. $20/hour, full time".
    const opensLine =
      /(?:\n|[.!?]\s{1,3})[\s*•·:-]{0,6}$/.test(before) ||
      (from === 0 && start <= BEFORE && /^[\s*•·:-]{0,6}$/.test(before));
    if (
      pay < 0 &&
      !ctc &&
      !payAfter &&
      !((period !== undefined || (low.lakhs && currency === 'INR')) && opensLine)
    )
      continue;
    if (high && high.value < low.value) continue;
    const floors = (FLOORS[currency] ?? FLOORS.USD) as (typeof FLOORS)[string];
    if (period === undefined) {
      // A year by its size alone; never a stipend, which is mostly a month's.
      const stipend = /\bstipend\b/i.test(before.slice(-30)) || /^\s{0,2}stipend\b/i.test(after);
      if (stipend) continue;
      if (!(low.lakhs && currency === 'INR') && low.value < floors.unstated) continue;
      period = 'year';
    }
    if (low.value < floors[period]) continue;
    if ((high ?? low).value > ceilings[period]) {
      from = end;
      continue;
    }

    const upTo = onlyMost || (!high && UP_TO.test(before));
    return {
      ...(upTo ? { max: low.value } : { min: low.value }),
      ...(high && high.value !== low.value ? { max: high.value } : {}),
      currency,
      period,
      ...(ctc && currency === 'INR' ? { basis: 'ctc' as const } : {}),
    };
  }
  return undefined;
}
