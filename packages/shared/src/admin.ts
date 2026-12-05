import { z } from 'zod';
import { isReservedEmailDomain } from './auth.js';

/**
 * #324: the Cognito group of the people who may manage the private beta's invites (#321). Only
 * the maintainer adds someone (`scripts/make-admin.sh`), never the app.
 */
export const ADMIN_GROUP = 'admin';

/** #324: the admin's invite routes (web scope and the `admin` group only). */
export const ADMIN_INVITES_PATH = '/admin/invites';

/** The longest address an invite takes (RFC 5321's limit). */
const MAX_EMAIL = 254;

/** A plain address the invite list can hold: no commas (the list's separator), quotes or spaces. */
const PLAIN_EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;

/** An invited address as the list keeps it: trimmed and in lower case. */
export const inviteEmail = z
  .string()
  .trim()
  .max(MAX_EMAIL)
  .regex(PLAIN_EMAIL, 'Enter an email address, like name@example.org.')
  .transform((email) => email.toLowerCase())
  .refine((email) => !isReservedEmailDomain(email), 'This email domain can never sign up.');

/**
 * `DELETE /admin/invites?email=`: any entry the list holds, even one the invite rules would refuse
 * now (written by `scripts/sign-up-invites.sh`), so the admin can always take it off.
 */
export const removeInviteEmail = z
  .string()
  .trim()
  .min(1)
  .max(MAX_EMAIL)
  .transform((email) => email.toLowerCase());

/** `POST /admin/invites`. */
export const inviteInput = z.object({ email: inviteEmail }).strict();

/** `GET /admin/invites`: the invited addresses, in the order they were added. */
export interface InvitesView {
  invites: string[];
}

/**
 * `POST /admin/invites`: the address is invited either way; `emailSent` is false when the email
 * couldn't go (sending not set up, or SES refused it), so the admin shares the link by hand.
 */
export interface InviteResult extends InvitesView {
  email: string;
  emailSent: boolean;
}

/** The invite routes' refusals (`code`). */
export const ADMIN_ERRORS = {
  /** Not in the `admin` group (or not the web app). */
  notAdmin: 'not-admin',
  /** The stored list is at its size limit (409). */
  listFull: 'list-full',
} as const;

/** Reads the stored list: comma-separated, any case and spaces; empty entries dropped, no repeats. */
export function parseInviteList(value: string | undefined): string[] {
  const seen = new Set<string>();
  for (const entry of (value ?? '').split(',')) {
    const email = entry.trim().toLowerCase();
    if (email !== '') seen.add(email);
  }
  return [...seen];
}
