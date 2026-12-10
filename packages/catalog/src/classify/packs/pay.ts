/**
 * #378: pay as a description or a pay field writes it, in the packs' currencies: "$120k–$150k",
 * "USD 120,000 per year", "$45/hr"; "£45,000 pa", "£350 per day", "£45k–£55k DOE";
 * "₹12 LPA", "12–18 LPA", "Rs. 8,00,000 CTC", "1.2 Cr". Stored as written (decision 0034):
 * the amounts in the currency's own units and the period the text gives, never converted.
 *
 * Precision before coverage:
 * - A currency is never guessed from a bare number. "$" and "Rs" are other countries' signs
 *   too, so they are read only for a job whose every country is the pack's; "12 LPA" or
 *   "CTC 8,00,000" with no sign only for a job in India.
 * - A figure counts only beside a pay word ("salary", "pay", "CTC", "rate"), a period
 *   ("per hour", "pa", "LPA") or both. A bonus, revenue, funding, a budget or an amount in
 *   millions is not pay.
 * - With no period, only an amount of 10,000 or more is read, as a year; "$45" alone is not.
 *
 * Only the first 100,000 characters are read. Every pattern has bounded repeats and no
 * nested ones, so a long or hostile text costs time in proportion to its length.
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
  /(\bUS\$|\bUSD|\bGBP|\bINR|\bRs\.?|₹|£|\$)?\s?(\d(?:[\d,]{0,13}\d)?(?:\.\d{1,2})?)(?:\s?(k|lakhs?|lacs?|lpa|cr|crores?|mn|m|million|bn|billion)\b)?(?:\s?(USD|GBP|INR)\b)?/gi;
/** Between the two ends of a range. */
const BETWEEN = /^\s{0,3}(?:-|–|—|to|and)\s{0,3}$/i;

const PAY_WORDS =
  /\b(?:salary|salaries|pay|paid|compensation|remuneration|wage|wages|rate|ctc|lpa|stipend|earn|earnings|ote|package|base|range)\b/gi;
const NOT_PAY =
  /\b(?:bonus|bonuses|sign-on|signing|revenue|revenues|arr|funding|funded|raised|raise|series|valuation|valued|investment|investors?|budget|allowance|reimburse\w{0,6}|relocation|equity|stock|rsus?|401\(?k|match|matching|assets|aum|turnover|gmv|loan|grant|prize|award|referral|tuition|insurance|deals?|quota|spend|customers?|users?)\b/gi;
/** Words right after an amount that make it no pay: "$5,000 signing bonus", "$2B in revenue". */
const AFTER_NOT_PAY =
  /^\s{0,2}(?:(?:in|of) (?:[a-z]{1,12} ){0,2}(?:revenue|funding|sales|arr|equity|stock|bonus|matching|seed)|bonus|signing|sign-on|arr|revenue|funding|budget|allowance)\b/i;
/** A pay word right after the amount: "£45,000 salary", "$150k base". */
const PAY_AFTER = /^\s{0,2}(?:salary|base|ote|ctc|stipend|pay)\b/i;
/** "Up to £60,000": the most, not the least. */
const UP_TO = /\b(?:up to|upto|max(?:imum)?|not more than)[:\s]{0,3}$/i;

const PERIOD_AFTER: readonly (readonly [RegExp, SalaryPeriod])[] = [
  [/^\s{0,2}(?:\/|per|an|a|p\/)\s{0,2}(?:hour|hr)\b|^\s{0,2}(?:hourly|ph)\b/i, 'hour'],
  [/^\s{0,2}(?:\/|per|a)\s{0,2}day\b|^\s{0,2}(?:daily|day rate|pd)\b/i, 'day'],
  [/^\s{0,2}(?:\/|per|a)\s{0,2}(?:week|wk)\b|^\s{0,2}(?:weekly|pw)\b/i, 'week'],
  [/^\s{0,2}(?:\/|per|a)\s{0,2}(?:month|mo|mth)\b|^\s{0,2}(?:monthly|pm)\b/i, 'month'],
  [
    /^\s{0,2}(?:\/|per|an|a)\s{0,2}(?:year|yr|annum)\b|^\s{0,2}(?:p\.a\.|pa|annually|yearly|ctc)(?![a-z])/i,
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
}

const MULTIPLY: Record<string, number> = {
  k: 1_000,
  lakh: 100_000,
  lakhs: 100_000,
  lac: 100_000,
  lacs: 100_000,
  lpa: 100_000,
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
  const multiplier = unit !== undefined ? MULTIPLY[unit] : undefined;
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
    ...(multiplier !== undefined ? { unit: multiplier } : {}),
    ...(currency !== undefined ? { currency } : {}),
    ...(shared !== undefined ? { shared } : {}),
    ...(unit !== undefined && /^(?:lakhs?|lacs?|lpa|cr|crores?)$/.test(unit)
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
    const amount = amountOf(m, packs);
    if (amount) found.push(amount);
  }

  for (let i = 0; i < found.length; i++) {
    const low = { ...(found[i] as Amount) };
    const next = found[i + 1];
    const high = next && isRange(body, low, next) ? next : undefined;
    if (high) i += 1;
    // "$120–150k", "12–18 LPA": the multiplier after the range is both ends'.
    if (high && low.unit === undefined && high.unit !== undefined) {
      low.value *= high.unit;
      if (high.lakhs) low.lakhs = true;
      if (high.lpa) low.lpa = true;
    }
    if (low.millions || high?.millions) continue;
    const end = (high ?? low).end;
    const before = body.slice(Math.max(0, low.start - BEFORE), low.start);
    const after = body.slice(end, end + AFTER);
    const ctc =
      low.lpa === true ||
      high?.lpa === true ||
      /\bctc\b/i.test(before.slice(-20)) ||
      /^\s{0,2}ctc\b/i.test(after);
    const currency = currencyOf(low, ctc) ?? (high ? currencyOf(high, ctc) : undefined);
    if (currency === undefined) continue;

    // A pay word must come after the last word that makes the figure something else.
    const notPay = lastAt(NOT_PAY, before);
    const pay = lastAt(PAY_WORDS, before);
    if (notPay > pay) continue;
    if (AFTER_NOT_PAY.test(after)) continue;

    let period = PERIOD_AFTER.find(([pattern]) => pattern.test(after))?.[1];
    if (period === undefined && (low.lpa || high?.lpa)) period = 'year';
    if (period === undefined) {
      let at = -1;
      for (const [pattern, which] of PERIOD_BEFORE) {
        const where = lastAt(pattern, before);
        if (where > at) {
          at = where;
          period = which;
        }
      }
    }
    if (pay < 0 && period === undefined && !ctc && !PAY_AFTER.test(after)) continue;
    if (high && high.value < low.value) continue;
    if (period === undefined) {
      // A year by its size alone: 10,000 or more.
      if (low.value < 10_000) continue;
      period = 'year';
    }

    const upTo = !high && UP_TO.test(before);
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
