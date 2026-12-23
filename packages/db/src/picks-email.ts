import { createHmac, timingSafeEqual } from 'node:crypto';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import {
  createLogger,
  PICKS_EMAIL_OFF,
  PICKS_EMAIL_UNSUBSCRIBE_DAYS,
  type PicksEmailSwitch,
  picksEmailSwitch,
} from '@jobdeputy/shared';
import { LIMITS_CACHE_MS } from './crawl-limits.js';
import { withSecondRead } from './second-read.js';

const logger = createLogger('picks-email');

/**
 * #546: the daily picks email's switch from SSM, cached 5 minutes like the picks' own. A missing
 * or invalid setting is off, and logged. One that cannot be read throws.
 */
export function cachedPicksEmailSwitch(
  read: () => Promise<string | undefined>,
  now: () => number = Date.now,
): () => Promise<PicksEmailSwitch> {
  let cached: { value: PicksEmailSwitch; at: number } | undefined;
  const readTwice = withSecondRead(read);
  return async () => {
    if (cached && now() - cached.at < LIMITS_CACHE_MS) return cached.value;
    const raw = await readTwice();
    let value = PICKS_EMAIL_OFF;
    try {
      const parsed = picksEmailSwitch.safeParse(JSON.parse(raw ?? ''));
      if (parsed.success) value = parsed.data;
      else logger.error('Invalid picks email switch; off', { issues: parsed.error.issues });
    } catch {
      logger.error('The picks email switch is missing or not JSON; off');
    }
    cached = { value, at: now() };
    return value;
  };
}

/** A parameter's value, or undefined when it does not exist; any other failure throws. */
export function ssmValue(
  name: string,
  { decrypt = false, ssm = new SSMClient({}) }: { decrypt?: boolean; ssm?: SSMClient } = {},
): () => Promise<string | undefined> {
  return async () => {
    try {
      const res = await ssm.send(new GetParameterCommand({ Name: name, WithDecryption: decrypt }));
      return res.Parameter?.Value;
    } catch (error) {
      if (error instanceof Error && error.name === 'ParameterNotFound') return undefined;
      throw error;
    }
  };
}

export function ssmPicksEmailSwitch(parameterName: string): () => Promise<PicksEmailSwitch> {
  return cachedPicksEmailSwitch(ssmValue(parameterName));
}

/**
 * The signing key of the unsubscribe links (a SecureString written by
 * `scripts/picks-email-key.sh`, never by the template), cached like the switch. Undefined while
 * it is not there, or shorter than 32 characters: then no email is sent, and no link is honoured.
 */
export function cachedSigningKey(
  read: () => Promise<string | undefined>,
  now: () => number = Date.now,
): () => Promise<string | undefined> {
  let cached: { value: string | undefined; at: number } | undefined;
  const readTwice = withSecondRead(read);
  return async () => {
    if (cached && now() - cached.at < LIMITS_CACHE_MS) return cached.value;
    const raw = (await readTwice())?.trim();
    const value = raw && raw.length >= 32 ? raw : undefined;
    if (!value) logger.warn('The picks email signing key is missing or too short');
    cached = { value, at: now() };
    return value;
  };
}

/** What the token's signature covers, apart from the user and the expiry: only this use. */
const PURPOSE = 'jobdeputy:picks-email:unsubscribe:v1';
const USER_ID = /^[0-9a-f-]{36}$/;

const mac = (key: string, userId: string, expires: number): Buffer =>
  createHmac('sha256', key).update(`${PURPOSE}\n${userId}\n${expires}`).digest();

/**
 * #546: an unsubscribe token for one person: `<userId>.<expiry, epoch seconds>.<HMAC-SHA256,
 * base64url>`. It switches only the picks email off, and only for that person; it carries
 * nothing else of them.
 */
export function unsubscribeToken(
  key: string,
  userId: string,
  now: Date,
  days: number = PICKS_EMAIL_UNSUBSCRIBE_DAYS,
): string {
  const expires = Math.floor(now.getTime() / 1000) + days * 86_400;
  return `${userId}.${expires}.${mac(key, userId, expires).toString('base64url')}`;
}

/** The person a token names, when its signature holds and it has not expired; else undefined. */
export function verifyUnsubscribeToken(
  key: string,
  token: string,
  now: Date,
): { userId: string } | undefined {
  const parts = token.split('.');
  if (parts.length !== 3) return undefined;
  const [userId, expiresText, signature] = parts as [string, string, string];
  if (!USER_ID.test(userId) || !/^\d{1,12}$/.test(expiresText)) return undefined;
  if (!/^[A-Za-z0-9_-]{43}$/.test(signature)) return undefined;
  const expires = Number(expiresText);
  const given = Buffer.from(signature, 'base64url');
  const wanted = mac(key, userId, expires);
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return undefined;
  if (expires * 1000 <= now.getTime()) return undefined;
  return { userId };
}
