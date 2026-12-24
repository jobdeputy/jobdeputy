import { payNote } from '@jobdeputy/catalog/pay-notes';
import { copy, fill, perPeriod } from '@/copy/index.ts';
import type { JobSummary } from '@/lib/api/jobs.ts';

/** A job's facts in words, shared by Matches' table and the job pane (#49, #52). */

/** Where a job is worked, in words: its places, then on-site, hybrid or remote (#49). */
export function whereText(job: Pick<JobSummary, 'locations' | 'workplace'>): string {
  const workplace = job.workplace
    ? ((copy.jobsPage.job.workplace as Record<string, string>)[job.workplace] ?? null)
    : null;
  return [job.locations.map((place) => place.text).join(' · '), workplace]
    .filter(Boolean)
    .join(' · ');
}

/** Dates in the copy's language: one for a date-only posting (kept as midnight UTC), one local. */
const DAY_UTC = new Intl.DateTimeFormat(copy.locale, { dateStyle: 'medium', timeZone: 'UTC' });
const DAY_HERE = new Intl.DateTimeFormat(copy.locale, { dateStyle: 'medium' });

/**
 * The day a job was posted ("Nov 3, 2026"), when the board said. A board that gives only a day
 * is kept as midnight UTC, so that is read in UTC (else it would be the day before here); a real
 * time is read here.
 */
export function postedDay(job: Pick<JobSummary, 'postedAt'>): string | null {
  const at = postedTime(job);
  if (at === undefined) return null;
  const date = new Date(at);
  const dateOnly =
    date.getUTCHours() === 0 &&
    date.getUTCMinutes() === 0 &&
    date.getUTCSeconds() === 0 &&
    date.getUTCMilliseconds() === 0;
  return (dateOnly ? DAY_UTC : DAY_HERE).format(date);
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** From this many days on, a posting's date says more than how long ago it was. */
const FRESH_DAYS = 7;
const AGO = new Intl.RelativeTimeFormat(copy.locale);
/** "today" and "yesterday", for a board that gives only a day. */
const AGO_DAY = new Intl.RelativeTimeFormat(copy.locale, { numeric: 'auto' });

/**
 * #1020: when a job was posted, in plain words for its first week ("3 hours ago", "2 days ago"),
 * then its date (`postedDay`). A board that gives only a day is counted in the reader's calendar
 * days ("today", "yesterday"), never in hours it did not say. A time to come shows its date.
 */
export function postedAgo(
  job: Pick<JobSummary, 'postedAt'>,
  now: Date = new Date(),
): string | null {
  const at = postedTime(job);
  if (at === undefined) return null;
  if (at % DAY_MS === 0) {
    const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    const days = (today - at) / DAY_MS;
    return days >= 0 && days < FRESH_DAYS ? AGO_DAY.format(-days, 'day') : postedDay(job);
  }
  const ago = now.getTime() - at;
  if (ago < 0 || ago >= FRESH_DAYS * DAY_MS) return postedDay(job);
  if (ago >= DAY_MS) return AGO.format(-Math.floor(ago / DAY_MS), 'day');
  if (ago >= HOUR_MS) return AGO.format(-Math.floor(ago / HOUR_MS), 'hour');
  return AGO.format(-Math.max(1, Math.floor(ago / 60_000)), 'minute');
}

/** An amount of pay in its own currency ("$150,000", "£45.50", "₹25,00,000"), never rounded. */
function money(amount: number, currency: string): string {
  return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : copy.locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
  }).format(amount);
}

/**
 * #1020: a job's pay as posted ("$150,000–$190,000 a year"), never converted or guessed, with the
 * note it must show with. Null with no pay, or in a currency that has no approved note.
 */
export function payText(job: Pick<JobSummary, 'salary'>): { pay: string; note: string } | null {
  const words = copy.jobsPage.job.pay;
  if (!job.salary) return null;
  const { min, max, currency, period, basis } = job.salary;
  const note = payNote(currency);
  if (note === undefined) return null;
  const amount =
    min !== undefined && max !== undefined && min !== max
      ? fill(words.range, { min: money(min, currency), max: money(max, currency) })
      : min !== undefined && max === undefined
        ? fill(words.from, { min: money(min, currency) })
        : max !== undefined && min === undefined
          ? fill(words.upTo, { max: money(max, currency) })
          : max !== undefined
            ? money(max, currency)
            : null;
  if (amount === null) return null;
  const pay = `${amount} ${perPeriod(period)}`;
  return { pay: basis === 'ctc' ? fill(words.ctc, { pay }) : pay, note };
}

/** When a job was posted, as a time to sort by; undefined when the board didn't say. */
export function postedTime(job: Pick<JobSummary, 'postedAt'>): number | undefined {
  const at = job.postedAt ? Date.parse(job.postedAt) : Number.NaN;
  return Number.isNaN(at) ? undefined : at;
}

/** A moment's day here ("Nov 3, 2026"), such as when a job was applied to; null if unreadable. */
export function dayHere(iso: string | undefined): string | null {
  const at = iso ? Date.parse(iso) : Number.NaN;
  return Number.isNaN(at) ? null : DAY_HERE.format(at);
}

/** #555: a calendar day (yyyy-mm-dd) in words ("Nov 3, 2026"): the same day everywhere. */
export function dayWords(day: string): string {
  return DAY_UTC.format(Date.parse(`${day}T00:00:00Z`));
}

const DAY_SHORT = new Intl.DateTimeFormat(copy.locale, {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});

/** #850: a calendar day (yyyy-mm-dd) in few words ("Dec 2"), with its year when not this one. */
export function dayShort(day: string): string {
  return day.startsWith(`${new Date().getFullYear()}-`)
    ? DAY_SHORT.format(Date.parse(`${day}T00:00:00Z`))
    : dayWords(day);
}

/**
 * #551: the day a job was one of the daily top 3 ("Dec 20", no year: a pick leaves Matches within
 * 30 days); null if it never was.
 */
export function pickedDay(job: Pick<JobSummary, 'pickedOn'>): string | null {
  const at = job.pickedOn ? Date.parse(`${job.pickedOn}T00:00:00Z`) : Number.NaN;
  return Number.isNaN(at) ? null : DAY_SHORT.format(at);
}
