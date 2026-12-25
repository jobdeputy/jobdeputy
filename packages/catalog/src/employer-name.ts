import { boardCompanyName } from '@jobdeputy/shared/board-name';
import { cleanedName } from '@jobdeputy/shared/job-id';
import { workdayCompanyName } from '@jobdeputy/shared/workday-board';

/**
 * An employer's name as names are compared: for its sponsor record (#399), one employer over
 * several boards (#551), and the companies a person leaves out (#1036). Pure.
 */

/**
 * Words dropped from a name's end, again and again ("Acme Holdings Co Ltd" keeps "holdings"):
 * legal forms, and the country a subsidiary names ("Spotify USA Inc", "Google (UK) Limited"),
 * which is the same employer to someone reading a job ad. Not "America": "Bank of America".
 */
const LEGAL_SUFFIXES = new Set([
  ...['inc', 'incorporated', 'llc', 'ltd', 'limited', 'corp', 'corporation', 'co', 'company'],
  ...['plc', 'lp', 'llp', 'pllc', 'pc', 'gmbh', 'ag', 'sa', 'bv', 'nv', 'pty', 'lc', 'ltda'],
  ...['us', 'usa', 'uk'],
]);

/**
 * A name as matching reads it: lower case, accents off, "&" as "and", punctuation as spaces,
 * legal suffixes off the end, a leading "the" off. Empty when nothing is left.
 */
export function normalizeEmployer(name: string, keepThe = false): string {
  const words = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  // "L.L.C.", "S.A.": the letters of a suffix written apart, as single letters.
  const spelledApart = (n: number) =>
    words.length > n &&
    words.slice(-n).every((word) => word.length === 1) &&
    LEGAL_SUFFIXES.has(words.slice(-n).join(''));
  while (words.length > 1) {
    if (spelledApart(3)) words.splice(-3);
    else if (spelledApart(2)) words.splice(-2);
    else if (LEGAL_SUFFIXES.has(words.at(-1) as string)) words.pop();
    // "Goldman Sachs & Co LLC": the "and" left before a dropped "Co".
    else if (words.at(-1) === 'and' && words.length > 2) words.pop();
    else break;
  }
  if (!keepThe && words[0] === 'the' && words.length > 1) words.shift();
  return words.join(' ');
}

/**
 * #1036: a company's name as the ones left out are compared: `normalizeEmployer`, without its
 * spaces, so "Core Weave" is "CoreWeave" and a board's `acme-robotics` is "Acme Robotics". A name
 * in letters that drops is compared as written. Empty: it says nothing.
 */
export function employerKey(name: string): string {
  return (normalizeEmployer(name) || cleanedName(name)).replaceAll(' ', '');
}

/**
 * #1036: a job's company, by `employerKey`: the name its listing gives, else the one its board's
 * key says (`greenhouse:acme`, or Workday's tenant), as its address and (#1173) as it is shown:
 * `ashby:applied` is "applied" and "Applied Intuition". Empty when neither names one (a site's own
 * address does not).
 */
export function jobEmployerKeys(job: {
  companyName?: string | undefined;
  companyKey?: string | undefined;
}): string[] {
  const { companyName = '', companyKey = '' } = job;
  const listed = employerKey(companyName);
  if (listed) return [listed];
  const board = companyKey.slice(companyKey.indexOf(':') + 1);
  const ofBoard = workdayCompanyName(companyKey) ?? (/[./]/.test(board) ? '' : board);
  const shown = boardCompanyName(companyKey);
  const names = [ofBoard, shown === board ? '' : shown].map(employerKey);
  return [...new Set(names)].filter((name) => name !== '');
}
