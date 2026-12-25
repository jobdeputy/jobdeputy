import type { PickToSave } from '@jobdeputy/db';
import {
  createLogger,
  PICKS_EMAIL_UNSUBSCRIBE_PATH,
  type PicksEmailSwitch,
} from '@jobdeputy/shared';
import { boardCompanyName } from '@jobdeputy/shared/board-name';
import { picksEmailCopy as copy } from './daily-picks-email-copy.js';
import type { FollowUpToday } from './daily-picks-follow-ups.js';

const logger = createLogger('daily-picks-email');

/** What an email of the day's picks holds, ready for SES. */
export interface PicksEmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** RFC 2369 and RFC 8058: one-click unsubscribe, the same link as the email's own. */
  headers: { name: string; value: string }[];
}

/** The profile's part the email needs: whether they chose it, where it goes, what to call them. */
export interface PicksEmailRecipient {
  picksEmail?: boolean | undefined;
  email?: string | undefined;
  firstName?: string | undefined;
  preferredName?: string | undefined;
}

export interface PicksEmailDeps {
  /** Its own switch (`/jobdeputy/<stack>/daily-picks-email`); throws while it cannot be read. */
  setting: () => Promise<PicksEmailSwitch>;
  /** The unsubscribe links' key; undefined while it is not there (no email then). */
  signingKey: () => Promise<string | undefined>;
  /** The person's profile, as saved (undefined when there is none). */
  recipient: (userId: string) => Promise<PicksEmailRecipient | undefined>;
  /** #555: the person's applications to follow up on that day (yyyy-mm-dd); absent: none. */
  followUps?: (userId: string, day: string) => Promise<FollowUpToday[]>;
  /** Signs an unsubscribe token for the person (`unsubscribeToken`). */
  token: (key: string, userId: string, now: Date) => string;
  /** Sends one email; false when sending is not set up here. Throws when SES refuses. */
  send: (message: PicksEmailMessage) => Promise<boolean>;
  /** The web app (`https://jobdeputy.com`) and the API (`https://api.jobdeputy.com`), no slash. */
  siteUrl?: string | undefined;
  apiUrl?: string | undefined;
  now: () => Date;
}

/**
 * How the email of a day's picks went. Only `sent` means one went out. `off`: its switch, or the
 * stack has no web app or API address to link to; `not_chosen`: the person did not ask for it;
 * `not_set_up`: no signing key, or no sending identity.
 */
export type PicksEmailOutcome =
  | 'sent'
  | 'off'
  | 'not_chosen'
  | 'no_address'
  | 'not_set_up'
  | 'failed';

const ADDRESS = /^[^\s@<>",]+@[^\s@<>",]+\.[^\s@<>",]+$/;

/**
 * #546: one email of the day's picks (up to 3), after they are saved, to a person who chose it.
 * Never throws: the picks are saved whatever happens here, and the day is made once, so a failed
 * email is logged by the caller and not tried again (at most one email a day).
 */
export async function emailPicks(
  userId: string,
  picks: readonly PickToSave[],
  /** The picks' own day (yyyy-mm-dd, `picksDay`): each is emailed once, and so its follow-ups. */
  day: string,
  deps: PicksEmailDeps,
): Promise<PicksEmailOutcome> {
  if (picks.length === 0) return 'not_chosen';
  try {
    if (!(await deps.setting()).enabled || !deps.siteUrl || !deps.apiUrl) return 'off';
    const person = await deps.recipient(userId);
    if (person?.picksEmail !== true) return 'not_chosen';
    if (!person.email || !ADDRESS.test(person.email)) return 'no_address';
    const key = await deps.signingKey();
    if (!key) return 'not_set_up';
    const token = deps.token(key, userId, deps.now());
    const unsubscribeUrl = `${deps.apiUrl}${PICKS_EMAIL_UNSUBSCRIBE_PATH}?token=${encodeURIComponent(token)}`;
    const message = picksEmail({
      to: person.email,
      name: person.preferredName ?? person.firstName,
      picks,
      followUps: await followUpsToday(userId, day, deps),
      siteUrl: deps.siteUrl,
      unsubscribeUrl,
    });
    return (await deps.send(message)) ? 'sent' : 'not_set_up';
  } catch (error) {
    // The error's name only (an SES refusal, a sandbox address): never the address or the jobs.
    logger.warn('Daily picks email not sent', {
      error: (error as { name?: string }).name ?? 'unknown',
    });
    return 'failed';
  }
}

/** The picks go out all the same when the applications cannot be read. */
async function followUpsToday(
  userId: string,
  day: string,
  deps: PicksEmailDeps,
): Promise<FollowUpToday[]> {
  try {
    return (await deps.followUps?.(userId, day)) ?? [];
  } catch (error) {
    logger.warn('Follow-ups left out of the daily picks email', {
      error: (error as { name?: string }).name ?? 'unknown',
    });
    return [];
  }
}

/** How many applications the email names; the rest are a count. */
const FOLLOW_UPS_SHOWN = 3;

const escapeHtml = (value: string): string =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

/** One line of text, so a job's title can never add lines or headers of its own. */
const oneLine = (value: string): string => value.replace(/\s+/g, ' ').trim();

/** The email: plain text and a minimal HTML twin, each job linking to it in Matches. */
export function picksEmail(input: {
  to: string;
  name?: string | undefined;
  picks: readonly PickToSave[];
  /** #555: applications whose follow-up day it is. */
  followUps?: readonly FollowUpToday[] | undefined;
  siteUrl: string;
  unsubscribeUrl: string;
}): PicksEmailMessage {
  const { picks, siteUrl, unsubscribeUrl } = input;
  const name = input.name ? oneLine(input.name) : undefined;
  const jobs = picks.map(({ posting }) => ({
    title: oneLine(posting.title),
    company: oneLine(posting.companyName ?? boardCompanyName(posting.companyKey)) || undefined,
    where: posting.locations.map((place) => oneLine(place.text)).find(Boolean),
    url: `${siteUrl}/matches/${encodeURIComponent(posting.jobId)}`,
  }));
  const allFollowUps = input.followUps ?? [];
  const followUps = allFollowUps.slice(0, FOLLOW_UPS_SHOWN).map((job) => ({
    title: oneLine(job.title),
    company: job.companyName ? oneLine(job.companyName) : undefined,
    // The job at its follow-up, as Today's own link (FOLLOW_UP_HASH in apps/web).
    url: `${siteUrl}/applications/${encodeURIComponent(job.jobId)}#follow-up`,
  }));
  const more = allFollowUps.length - followUps.length;
  const label = (job: { title: string; company?: string | undefined }): string =>
    [job.title, job.company ? `${copy.at} ${job.company}` : undefined].filter(Boolean).join(' ');
  const text = [
    copy.greeting(name),
    '',
    copy.intro(jobs.length),
    '',
    ...jobs.flatMap((job, i) => [
      `${i + 1}. ${label(job)}${job.where ? ` (${job.where})` : ''}`,
      `   ${job.url}`,
      '',
    ]),
    `${copy.allMatches}: ${siteUrl}/matches`,
    '',
    ...(followUps.length > 0
      ? [
          copy.followUps(allFollowUps.length),
          '',
          ...followUps.flatMap((job) => [`- ${label(job)}`, `  ${job.url}`, '']),
          ...(more > 0 ? [`${copy.moreFollowUps(more)}: ${siteUrl}/applications`, ''] : []),
        ]
      : []),
    copy.signOff,
    '',
    '--',
    copy.why,
    `${copy.stop}: ${unsubscribeUrl}`,
  ].join('\n');
  const followUpsHtml =
    followUps.length === 0
      ? ''
      : `
<p>${escapeHtml(copy.followUps(allFollowUps.length))}</p>
<ul>
${followUps.map((job) => `<li><a href="${escapeHtml(job.url)}">${escapeHtml(label(job))}</a></li>`).join('\n')}
</ul>${more > 0 ? `\n<p><a href="${escapeHtml(`${siteUrl}/applications`)}">${escapeHtml(copy.moreFollowUps(more))}</a></p>` : ''}`;
  const html = `<p>${escapeHtml(copy.greeting(name))}</p>
<p>${escapeHtml(copy.intro(jobs.length))}</p>
<ol>
${jobs
  .map(
    (job) =>
      `<li><a href="${escapeHtml(job.url)}">${escapeHtml(label(job))}</a>${job.where ? ` (${escapeHtml(job.where)})` : ''}</li>`,
  )
  .join('\n')}
</ol>
<p><a href="${escapeHtml(`${siteUrl}/matches`)}">${escapeHtml(copy.allMatches)}</a></p>${followUpsHtml}
<p>${escapeHtml(copy.signOff)}</p>
<hr>
<p><small>${escapeHtml(copy.why)} <a href="${escapeHtml(unsubscribeUrl)}">${escapeHtml(copy.stop)}</a></small></p>`;
  return {
    to: input.to,
    subject: copy.subject(jobs.length),
    text,
    html,
    headers: [
      { name: 'List-Unsubscribe', value: `<${unsubscribeUrl}>` },
      { name: 'List-Unsubscribe-Post', value: 'List-Unsubscribe=One-Click' },
    ],
  };
}
