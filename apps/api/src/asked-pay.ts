import type { SearchCall } from './saved-search.js';

/** What each country pays in. India's pay is said in lakhs: "100k" there says nothing sure. */
const PAID_IN: Readonly<Record<string, string>> = {
  US: 'USD',
  GB: 'GBP',
  IN: 'INR',
  CA: 'CAD',
  AU: 'AUD',
  IE: 'EUR',
  DE: 'EUR',
  FR: 'EUR',
  NL: 'EUR',
  ES: 'EUR',
};
const SIGNS: Readonly<Record<string, string>> = { '£': 'GBP', '€': 'EUR', '₹': 'INR' };
const LAKH = 100_000;

const NAMES: Readonly<Record<string, string>> = {
  dollar: 'USD',
  euro: 'EUR',
  pound: 'GBP',
  rupee: 'INR',
};
const CODE = '(?:usd|gbp|eur|inr|cad|aud|(?:dollar|euro|pound|rupee)s?)';
const UNIT = 'k| ?lpa| ?lakhs?';
const AMOUNT = new RegExp(
  [
    String.raw`(?<![\p{L}\p{N}.,$£€₹/-])`,
    `(?:(?<codeBefore>${CODE}) ?)?`,
    String.raw`(?<sign>[$£€₹])? ?(?<num>\d{1,3}(?:,\d{2,3}){1,2}|\d{1,7}(?:\.\d{1,2})?)(?<unit>${UNIT})?`,
    // The high end of a range: the low one is the least wanted. "And 5 years" is none.
    String.raw`(?:(?: ?(?:-|–|to) ?| and (?=[$£€₹]|\d{1,3}(?:${UNIT}|,\d{3})|\d{5,7}\b))`,
    String.raw`[$£€₹]?\d[\d,.]{0,9}(?<highUnit>${UNIT})?)?`,
    String.raw`(?:\+| plus\b| or (?:more|above|over)\b| and (?:above|up|over)\b)?`,
    String.raw`(?: ?(?<code>${CODE})\b)?`,
    String.raw`(?<per> ?(?:/ ?|per |an? )(?:year|yr|annum|month|mo|week|wk|day|hour|hr)\b| (?:annually|yearly|monthly|weekly|daily|hourly)\b)?`,
    String.raw`(?: (?<codeAfter>${CODE})\b)?`,
    String.raw`(?<tail>(?: (?:salary|pay|base|min|minimum|annual)\b){1,3})?`,
    String.raw`(?![\p{L}\p{N}])`,
  ].join(''),
  'giu',
);
/** What is said before an amount. */
const LEAD =
  /(?:^|[ ,])(?:(?:with|and|between|a|an|that|which|for|of|is|at least|more than|over|above|from|starting(?: at)?|around|about|min|minimum|pay|pays|paying|paid|salary|salaries|earn|earning|making)[ :]+){1,6}$/i;
const NAMES_PAY = /\b(?:pay|pays|paying|paid|salary|salaries|earn|earning|making)\b/i;
/** The search has no highest pay. */
const AT_MOST = /\b(?:under|below|less than|up to|max|maximum|at most|not|no|or|to)[ :]*$/i;

/**
 * #921: the lowest pay a typed line asks for, and the line without it: "software engineer $150k",
 * "over 120k", "$60/hr", "20 lpa". Undefined when it names none for sure. `minPay` gives the
 * amount once the country asked for is known, and none where its currency is not.
 */
export function askedPay(line: string):
  | {
      rest: string;
      minPay: (country: string | undefined) => SearchCall['minPay'];
    }
  | undefined {
  for (const found of line.matchAll(AMOUNT)) {
    const { sign, num = '', unit, highUnit, per = '', tail, ...codes } = found.groups ?? {};
    const typedCode = (codes.code ?? codes.codeAfter ?? codes.codeBefore)?.toLowerCase();
    const code = typedCode && (NAMES[typedCode.replace(/s$/, '')] ?? typedCode.toUpperCase());
    const before = line.slice(0, found.index);
    const after = line.slice(found.index + found[0].length);
    const lead = LEAD.exec(`${before.trimEnd()} `)?.[0] ?? '';
    const said = (unit ?? highUnit ?? '').trim().toLowerCase();
    const isLakhs = said.startsWith('l');
    const amount = Number(num.replaceAll(',', '')) * (isLakhs ? LAKH : said === 'k' ? 1000 : 1);
    const period = /h(?:ou)?r/i.test(per) ? 'hour' : /mo/i.test(per) ? 'month' : 'year';
    const isPay = sign || code || said || per || tail || NAMES_PAY.test(lead);
    // "401k" is a pension, "4k" a screen, "$60" alone no year's pay.
    const least = { hour: 5, month: 500, year: sign || code ? 10_000 : 20_000 }[period];
    const isRupees = isLakhs || sign === '₹' || code === 'INR';
    const most = isRupees ? 100_000_000 : { hour: 1000, month: 200_000, year: 2_000_000 }[period];
    if (!isPay || amount < least || amount > most || (num === '401' && !sign)) continue;
    const kept = before.trimEnd().slice(0, before.trimEnd().length - lead.trimEnd().length);
    // "Max salary $150k", "no more than 150k"; but "Portland, OR $150k" is a place.
    const isMost = [before, kept].some((said) => AT_MOST.test(said.replace(/, OR *$/, '')));
    if (isMost || /^ ?(?:or|max|maximum)\b/i.test(after)) return undefined;
    // The search takes pay a year, a month or an hour.
    if (/w(?:ee)?k|da/i.test(per)) return undefined;
    return {
      rest: `${kept} ${after}`.replace(/ {2,}/g, ' ').replace(/^[ ,]+|[ ,]+$/g, ''),
      minPay: (country = '') => {
        const own = PAID_IN[country];
        // "100k" is no sure pay in India.
        if (own === 'INR' && !isRupees && !sign && !code && said === 'k') return undefined;
        const dollars = own?.endsWith('D') ? own : 'USD';
        const currency =
          code ?? (isLakhs ? 'INR' : sign === '$' ? dollars : sign ? SIGNS[sign] : own);
        return currency ? { amount, currency, period } : undefined;
      },
    };
  }
  return undefined;
}
