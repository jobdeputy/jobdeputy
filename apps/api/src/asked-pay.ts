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
  euro: 'EUR',
  pound: 'GBP',
  rupee: 'INR',
};
const CODE = '(?:usd|gbp|eur|inr|cad|aud|(?:dollar|euro|pound|rupee)s?)';
const UNIT = 'k| ?lpa| ?lakhs?';
const OR_MORE = String.raw`(?:\+| plus\b| or (?:more|above|over)\b| and (?:above|up|over)\b)?`;
const PER = String.raw` ?(?:/ ?|per |an? )(?:year|yr|annum|month|mo|week|wk|day|hour|hr)\b| (?:annually|yearly|monthly|weekly|daily|hourly)\b| ?p[./]a(?:\.|\b)`;
/** Pay words that are a job's name too: "$90k compensation analyst", "$150k total rewards manager". */
const ENDS = String.raw`(?=$|[,+]| (?:in|and|or|with|remote|hybrid|jobs?|roles?)\b)`;
const TAIL = [
  'base|annual|min|minimum|salary|pay|comp|tc|ctc',
  String.raw`total(?= (?:salary|pay|comp|compensation|package|ctc)\b)`,
  '(?<=(?:total|base|annual) )compensation',
  `(?:compensation|package|range)${ENDS}`,
].join('|');
const AMOUNT = new RegExp(
  [
    String.raw`(?<![\p{L}\p{N}.,$£€₹/-])`,
    `(?:(?<codeBefore>${CODE}) ?)?`,
    String.raw`(?<sign>[$£€₹])? ?(?<num>\d{1,3}(?:,\d{2,3}){1,2}(?:\.\d{1,2})?|\d{1,7}(?:\.\d{1,2})?)(?<unit>${UNIT})?`,
    // The high end of a range: the low one is the least wanted. "And 5 years" is none.
    String.raw`(?:(?: ?(?<codeLow>${CODE})\b)?(?<perLow>${PER})?`,
    String.raw`(?: ?(?:-|–|to) ?| and (?=[$£€₹]|\d{1,3}(?:${UNIT}|,\d{3})|\d{5,7}\b))`,
    String.raw`(?:${CODE} ?)?[$£€₹]?(?<high>\d[\d,.]{0,9})(?<highUnit>${UNIT})?)?`,
    OR_MORE,
    String.raw`(?: ?(?<code>${CODE})\b)?`,
    `(?<per>${PER})?`,
    String.raw`(?: (?<codeAfter>${CODE})\b)?`,
    String.raw`(?<tail>(?: (?:${TAIL})(?![\p{L}\p{N}])){1,4})?`,
    OR_MORE,
    String.raw`(?![\p{L}\p{N}])`,
  ].join(''),
  'giu',
);
/** What is said before an amount. Not a job's own name: "director of compensation". */
const LEAD = new RegExp(
  `(?:^|[ ,])(?:(?:${[
    'with|and|between|a|an|that|which|for|of|is|at least|more than|over|above|>=?|from',
    'starting(?: at)?|around|about|min|minimum|annual|base(?= (?:salary|pay|comp))',
    'pays?|paying|paid|earn|earning|making|salary|salaries|tc|ctc',
    '(?:total |base |annual |salary |pay )(?:comp|compensation|package|range)',
    '(?:compensation|comp|package)(?= (?:of|range)\\b)|(?<=(?:compensation|comp) )range',
  ].join('|')})[ :]{1,3}){1,6}$`,
  'i',
);
const NAMES_PAY = /\b(?:pay|pays|paying|paid|salary|salaries|compensation|earn|earning|making)\b/i;
/** The search has no highest pay. */
const AT_MOST =
  /(?:\b(?:under|below|less than|up to|max|maximum|at most|not|no|or|to)|<=?|≤)[ :]{0,3}$/i;
const AT_MOST_AFTER = /^ ?(?:max|maximum|tops|at most|or|(?:and|&) (?:under|below|less|lower))\b/i;

const BESIDE_END = /(?: ?[,;:|–-]){1,3}$/;
const BESIDE_START = /^(?: ?[,;:|–-]){0,3} ?(?:(?:&|and\b|with\b)(?= ))? ?/i;

/**
 * #921: the lowest pay a typed line asks for, and the line without it: "software engineer $150k",
 * "over 120k", "$60/hr", "20 lpa". Undefined when it names none for sure. `minPay` gives the
 * amount once the country asked for is known, and none where its currency is not. `home`: the
 * person's own country.
 */
export function askedPay(
  line: string,
  home?: string,
):
  | {
      rest: string;
      minPay: (country: string | undefined) => SearchCall['minPay'];
    }
  | undefined {
  const amounts = new RegExp(AMOUNT);
  for (let found = amounts.exec(line); found; found = amounts.exec(line)) {
    // Where this is no pay, the next number may be: "software engineer 2 - $150k".
    amounts.lastIndex =
      found.index + found[0].indexOf(found.groups?.num ?? '') + (found.groups?.num?.length ?? 1);
    const { sign, num = '', unit, high = '', highUnit, tail, ...codes } = found.groups ?? {};
    const per = codes.per ?? codes.perLow ?? '';
    const typedCode = (
      codes.code ??
      codes.codeAfter ??
      codes.codeLow ??
      codes.codeBefore
    )?.toLowerCase();
    const isDollars = sign === '$' || typedCode?.startsWith('dollar');
    const code =
      typedCode && !typedCode.startsWith('dollar')
        ? (NAMES[typedCode.replace(/s$/, '')] ?? typedCode.toUpperCase())
        : undefined;
    const before = line.slice(0, found.index);
    const after = line.slice(found.index + found[0].length);
    const lead = LEAD.exec(`${before.trimEnd()} `)?.[0] ?? '';
    // "SDE 2 - 20 lpa" is a level and a pay; "2 - 4 lpa" is a range.
    if (!unit && highUnit && Number(num) <= 3 && Number.parseFloat(high) >= 5 * Number(num))
      continue;
    const said = (unit ?? (Number(num) < 1000 ? highUnit : undefined) ?? '').trim().toLowerCase();
    const isLakhs = said.startsWith('l');
    const amount = Number(num.replaceAll(',', '')) * (isLakhs ? LAKH : said === 'k' ? 1000 : 1);
    const period = /h(?:ou)?r/i.test(per) ? 'hour' : /mo/i.test(per) ? 'month' : 'year';
    const isPay = sign || typedCode || said || per || tail || NAMES_PAY.test(lead);
    // "401k" is a pension, "4k" a screen, "$60" alone no year's pay.
    const least = { hour: 5, month: 500, year: sign || typedCode ? 10_000 : 20_000 }[period];
    const isRupees = isLakhs || sign === '₹' || code === 'INR';
    const most = { hour: 1000, month: 200_000, year: 2_000_000 }[period];
    // "Salary 2500000" is pay in India alone, which `minPay` is told.
    const mayBeRupees = isRupees || !(sign || typedCode || said);
    if (
      !isPay ||
      amount < least ||
      amount > (mayBeRupees ? 100_000_000 : most) ||
      (num === '401' && !sign)
    )
      continue;
    const kept = before.trimEnd().slice(0, before.trimEnd().length - lead.trimEnd().length);
    // "Max salary $150k", "no more than 150k"; but "Portland, OR $150k" is a place.
    const isMost = [before, kept].some((said) =>
      AT_MOST.test(said.replace(/(?:, ?or|\bOR) ?$/, '')),
    );
    if (isMost || AT_MOST_AFTER.test(after)) return undefined;
    // The search takes pay a year, a month or an hour.
    if (/w(?:ee)?k|da/i.test(per)) return undefined;
    // "£60k pa" is a year; "$150k, PA" is Pennsylvania.
    const isInDollars =
      isDollars || code === 'USD' || (!sign && !code && !isLakhs && home === 'US');
    const left = isInDollars ? after : after.replace(/^ ?pa\b/i, '');
    return {
      // The signs beside it go too: "engineer - $150k | remote".
      rest: `${kept.replace(BESIDE_END, '')} ${left.replace(BESIDE_START, '')}`.trim(),
      minPay: (country = '') => {
        const own = PAID_IN[country];
        // "100k" is no sure pay in India.
        if (own === 'INR' && !isRupees && !sign && !typedCode && said === 'k') return undefined;
        const dollars = own?.endsWith('D') ? own : 'USD';
        if (amount > most && !isRupees && own !== 'INR') return undefined;
        const currency = code ?? (isLakhs ? 'INR' : isDollars ? dollars : sign ? SIGNS[sign] : own);
        return currency ? { amount, currency, period } : undefined;
      },
    };
  }
  return undefined;
}
