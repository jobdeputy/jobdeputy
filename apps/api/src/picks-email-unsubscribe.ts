import type { Profile, ProfileRepository } from '@jobdeputy/db';
import { VersionConflictError, verifyUnsubscribeToken } from '@jobdeputy/db';
import { createLogger, type HttpResponse } from '@jobdeputy/shared';
import type { UserAudit } from './audited.js';

const logger = createLogger('api-picks-email-unsubscribe');

/**
 * #546: the unsubscribe page's words (the API's own: the page is served here, so the link works
 * without the web app or a sign-in).
 */
export const unsubscribeCopy = {
  title: 'JobDeputy email',
  ask: 'Stop the daily email of your job picks?',
  button: 'Stop these emails',
  done: 'Done. You won’t get the daily email of your job picks any more. Your picks still appear in Jobs for you.',
  again: 'You can turn the email back on in JobDeputy, on your Profile page, under Your search.',
  invalid:
    'This link is out of date or not right. Sign in to JobDeputy and turn the email off on your Profile page, under Your search.',
  busy: 'Something went wrong on our side. Please try the link again in a few minutes.',
} as const;

export interface UnsubscribeDeps {
  /** The links' key; undefined while it is not set up (then no link is honoured). */
  signingKey: () => Promise<string | undefined>;
  profiles: Pick<ProfileRepository, 'get' | 'save'>;
  /** T12: nothing is written for an account being deleted (its emails stop with it). */
  isBeingDeleted: (userId: string) => Promise<boolean>;
  audit: UserAudit;
  now: () => Date;
}

/** Plain HTML: nothing loaded, no script, the token never sent on as a referrer. */
function page(statusCode: number, body: string): HttpResponse {
  return {
    statusCode,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; form-action 'self'; frame-ancestors 'none'",
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
    },
    body: `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${unsubscribeCopy.title}</title></head>
<body>${body}</body></html>`,
  };
}

/** Up to this many tries when the profile is saved meanwhile. */
const TRIES = 3;

/**
 * #546: `GET` and `POST /email/unsubscribe?token=…`, open without a token at API Gateway (its own
 * throttle): the token is the proof. GET only asks (a mail scanner that opens links changes
 * nothing); POST, from that page's button or a mail app's one-click (RFC 8058, body
 * `List-Unsubscribe=One-Click`), turns the profile's `picksEmail` off. Says the same whether the
 * account exists or not.
 */
export async function unsubscribe(
  method: 'GET' | 'POST',
  token: string | undefined,
  deps: UnsubscribeDeps,
): Promise<HttpResponse> {
  const key = await deps.signingKey();
  const person = key && token ? verifyUnsubscribeToken(key, token, deps.now()) : undefined;
  if (!person) {
    logger.info('Unsubscribe link refused', { method });
    return page(400, `<p>${unsubscribeCopy.invalid}</p>`);
  }
  if (method === 'GET') {
    // The form posts back to this same address, token included (form-action 'self').
    return page(
      200,
      `<form method="post"><p>${unsubscribeCopy.ask}</p><button type="submit">${unsubscribeCopy.button}</button></form>`,
    );
  }
  for (let attempt = 1; !(await deps.isBeingDeleted(person.userId)); attempt += 1) {
    const profile = await deps.profiles.get(person.userId);
    // No profile (an account deleted) or the email already off: nothing to change.
    if (profile?.picksEmail !== true) break;
    try {
      await deps.profiles.save(
        person.userId,
        { ...fieldsOf(profile), picksEmail: false },
        profile.version,
        deps.audit(
          'profile.picksEmailStopped',
          { type: 'profile', id: 'PROFILE' },
          'Daily picks email turned off from its unsubscribe link',
          { version: profile.version + 1 },
        ),
      );
      break;
    } catch (error) {
      if (!(error instanceof VersionConflictError) || attempt >= TRIES) {
        logger.error('Unsubscribe failed', { error: error as Error });
        return page(503, `<p>${unsubscribeCopy.busy}</p>`);
      }
    }
  }
  logger.info('Unsubscribed from the daily picks email');
  return page(200, `<p>${unsubscribeCopy.done}</p><p>${unsubscribeCopy.again}</p>`);
}

/** The saved profile's own fields, without the keys every stored item carries. */
function fieldsOf(profile: Profile) {
  const {
    userId: _u,
    sk: _s,
    type: _t,
    version: _v,
    createdAt: _c,
    updatedAt: _a,
    schemaVersion: _sv,
    ...fields
  } = profile as Profile & { type: string; sk: string };
  return fields;
}
