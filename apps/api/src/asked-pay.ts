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

const AMOUNT = new RegExp(
  [
    String.raw`(?<![\p{L}\p{N}.,$£€₹/-])`,
    String.raw`(?<sign>[$£€₹])? ?(?<num>\d{1,3}(?:,\d{2,3}){1,2}|\d{1,7}(?:\.\d{1,2})?)`,
    '(?<unit>k| ?lpa| ?lakhs?)?',
    // The high end of a range: the low one is the least wanted.
    String.raw`(?: ?(?:-|–|to) ?[$£€₹]?\d[\d,.]{0,9}(?<highUnit>k| ?lpa| ?lakhs?)?)?`,
    String.raw`(?:\+| plus\b| or (?:more|above|over)\b| and (?:above|up|over)\b)?`,
    String.raw`(?<per> ?(?:/ ?|per |an? )(?:year|yr|annum|hour|hr)\b| (?:annually|yearly|hourly)\b)?`,
    String.raw`(?<tail> (?:salary|pay|base)\b)?`,
    String.raw`(?![\p{L}\p{N}])`,
  ].join(''),
  'giu',
);
/** What is said before an amount. */
const LEAD =
  /(?:^|[ ,])(?:(?:with|and|a|an|that|which|for|of|is|at least|more than|over|above|from|starting|min|minimum|pay|pays|paying|paid|salary|salaries|earn|earning|making)[ :]+){1,6}$/i;
const NAMES_PAY = /\b(?:pay|pays|paying|paid|salary|salaries|earn|earning|making)\b/i;
/** The search has no highest pay. */
const AT_MOST = /\b(?:under|below|less than|up to|max|maximum|at most|not|no|or|and|to)[ :]*$/i;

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
    const { sign, num = '', unit, highUnit, per = '', tail } = found.groups ?? {};
    const before = line.slice(0, found.index);
    const after = line.slice(found.index + found[0].length);
    if (AT_MOST.test(before) || /^ ?(?:or|max|maximum)\b/i.test(after)) return undefined;
    const lead = LEAD.exec(`${before.trimEnd()} `)?.[0] ?? '';
    const said = (unit ?? highUnit ?? '').trim().toLowerCase();
    const isLakhs = said.startsWith('l');
    const amount = Number(num.replaceAll(',', '')) * (isLakhs ? LAKH : said === 'k' ? 1000 : 1);
    const isHourly = /h(?:ou)?r/i.test(per);
    const isPay = sign || said || per || tail || NAMES_PAY.test(lead);
    // "401k" is a pension, "4k" a screen, "$60" alone no year's pay.
    const least = isHourly ? 5 : sign ? 10_000 : 20_000;
    const most = isHourly ? 1000 : isLakhs || sign === '₹' ? 100_000_000 : 2_000_000;
    if (!isPay || amount < least || amount > most || (num === '401' && !sign)) continue;
    const kept = before.trimEnd().slice(0, before.trimEnd().length - lead.trimEnd().length);
    return {
      rest: `${kept} ${after}`.replace(/ {2,}/g, ' ').replace(/^[ ,]+|[ ,]+$/g, ''),
      minPay: (country = '') => {
        const own = PAID_IN[country];
        const currency = isLakhs
          ? 'INR'
          : sign === '$'
            ? own?.endsWith('D')
              ? own
              : 'USD'
            : sign
              ? SIGNS[sign]
              : own;
        if (!currency || (currency === 'INR' && !isLakhs && !sign && said === 'k'))
          return undefined;
        return { amount, currency, period: isHourly ? 'hour' : 'year' };
      },
    };
  }
  return undefined;
}
