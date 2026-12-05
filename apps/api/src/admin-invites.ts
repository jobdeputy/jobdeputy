import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { GetParameterCommand, PutParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import {
  callerFromEvent,
  createLogger,
  type HttpResponse,
  json,
  parseJsonBody,
  problem,
  setRequestKeys,
  validationProblem,
} from '@jobdeputy/shared';
import {
  ADMIN_ERRORS,
  type InviteResult,
  type InvitesView,
  inviteInput,
  parseInviteList,
  removeInviteEmail,
} from '@jobdeputy/shared/admin';
import type { APIGatewayProxyEventV2WithJWTAuthorizer, Context } from 'aws-lambda';

const logger = createLogger('api-admin-invites');

/** Who the invite comes from, and where a reply goes (#318's inbox). */
export const INVITE_FROM = 'JobDeputy <admin@jobdeputy.com>';
export const INVITE_REPLY_TO = 'support@jobdeputy.com';

export interface AdminInvitesDeps {
  /** The invite list (#321), as stored. */
  readList(): Promise<string[]>;
  writeList(list: string[]): Promise<void>;
  /** Emails the invite; false when it couldn't go (never throws). */
  sendInvite(email: string): Promise<boolean>;
}

type Event = APIGatewayProxyEventV2WithJWTAuthorizer;

/**
 * #324: the private beta's invites, for an admin only (the `admin` group, web scope): the list
 * #321's sign-up check reads, and an email from admin@jobdeputy.com to each new invitee. The list
 * is the admin's own cell's (one cell, iad, exists; each keeps its own, decision 0017). Two edits
 * at the same moment may lose one (read, then write): with one admin, an accepted risk.
 */
export async function route(event: Event, deps: AdminInvitesDeps): Promise<HttpResponse> {
  const requestId = event.requestContext.requestId;
  const caller = callerFromEvent(event);
  if (!caller) return problem(401, 'Unauthorized', { requestId });
  if (!caller.admin || !caller.webScope) {
    logger.warn('Refused a non-admin caller', { routeKey: event.routeKey });
    return problem(403, 'Forbidden', { requestId, code: ADMIN_ERRORS.notAdmin });
  }

  switch (event.routeKey) {
    case 'GET /admin/invites': {
      const view: InvitesView = { invites: await deps.readList() };
      return json(200, view);
    }
    case 'POST /admin/invites': {
      const input = inviteInput.safeParse(parseJsonBody(event.body, event.isBase64Encoded));
      if (!input.success) return validationProblem(input.error, requestId);
      const { email } = input.data;
      const list = await deps.readList();
      if (!list.includes(email)) {
        list.push(email);
        try {
          await deps.writeList(list);
        } catch (error) {
          // A standard parameter holds 4 KB (about 150 addresses): remove some, or open sign-up.
          if ((error as { name?: string }).name !== 'ValidationException') throw error;
          return problem(409, 'The invite list is full', {
            requestId,
            code: ADMIN_ERRORS.listFull,
          });
        }
      }
      // Sent again for an address already invited: the admin asked for it (a lost email).
      const emailSent = await deps.sendInvite(email);
      logger.info('Invited an address', { invites: list.length, emailSent });
      const result: InviteResult = { email, emailSent, invites: list };
      return json(200, result);
    }
    case 'DELETE /admin/invites': {
      const email = removeInviteEmail.safeParse(event.queryStringParameters?.email ?? '');
      if (!email.success) return validationProblem(email.error, requestId);
      const list = await deps.readList();
      const kept = list.filter((invited) => invited !== email.data);
      if (kept.length !== list.length) await deps.writeList(kept);
      logger.info('Removed an invite', { invites: kept.length });
      const view: InvitesView = { invites: kept };
      return json(200, view);
    }
    default:
      return problem(404, 'Not found', { requestId });
  }
}

/** The invite's words: plain text and a simple HTML twin. */
export function inviteMessage(siteUrl: string): { subject: string; text: string; html: string } {
  const subject = 'You’re invited to the JobDeputy private beta';
  const text = [
    'Hi,',
    '',
    'You’re invited to try JobDeputy, a free, open-source helper for your job search.',
    '',
    `Create your account at ${siteUrl} with this email address (or Continue with Google, if it’s a Google address). Only invited addresses can sign up during the private beta.`,
    '',
    'Questions? Just reply to this email.',
    '',
    'JobDeputy',
  ].join('\n');
  const html = `<p>Hi,</p>
<p>You’re invited to try JobDeputy, a free, open-source helper for your job search.</p>
<p><a href="${siteUrl}">Create your account</a> with this email address (or Continue with Google, if it’s a Google address). Only invited addresses can sign up during the private beta.</p>
<p>Questions? Just reply to this email.</p>
<p>JobDeputy</p>`;
  return { subject, text, html };
}

function defaultDeps(): AdminInvitesDeps {
  const { SIGN_UP_INVITES_PARAMETER, INVITE_SENDER_PARAMETER, SITE_URL } = process.env;
  if (!SIGN_UP_INVITES_PARAMETER) throw new Error('SIGN_UP_INVITES_PARAMETER must be set');
  const ssm = new SSMClient({});
  const ses = new SESv2Client({});
  return {
    async readList() {
      try {
        const found = await ssm.send(
          new GetParameterCommand({ Name: SIGN_UP_INVITES_PARAMETER, WithDecryption: true }),
        );
        return parseInviteList(found.Parameter?.Value);
      } catch (error) {
        // No list yet: nobody is invited.
        if ((error as { name?: string }).name === 'ParameterNotFound') return [];
        throw error;
      }
    },
    async writeList(list) {
      await ssm.send(
        new PutParameterCommand({
          Name: SIGN_UP_INVITES_PARAMETER,
          Type: 'SecureString',
          Overwrite: true,
          // An empty list is stored as one comma: SSM refuses an empty value.
          Value: list.length > 0 ? list.join(',') : ',',
        }),
      );
    },
    async sendInvite(email) {
      if (!INVITE_SENDER_PARAMETER || !SITE_URL) return false;
      try {
        // The management account's jobdeputy.com identity (#318), which lets this account send
        // as it (sending authorization, written by infra/bootstrap/09-invite-sender.sh).
        const sender = await ssm.send(new GetParameterCommand({ Name: INVITE_SENDER_PARAMETER }));
        const identityArn = sender.Parameter?.Value;
        if (!identityArn) return false;
        const message = inviteMessage(SITE_URL);
        await ses.send(
          new SendEmailCommand({
            FromEmailAddress: INVITE_FROM,
            FromEmailAddressIdentityArn: identityArn,
            ReplyToAddresses: [INVITE_REPLY_TO],
            Destination: { ToAddresses: [email] },
            Content: {
              Simple: {
                Subject: { Data: message.subject, Charset: 'UTF-8' },
                Body: {
                  Text: { Data: message.text, Charset: 'UTF-8' },
                  Html: { Data: message.html, Charset: 'UTF-8' },
                },
              },
            },
          }),
        );
        return true;
      } catch (error) {
        // Not set up here, the sandbox (an unverified address), or SES refused: the invite stands.
        logger.warn('Could not send an invite email', {
          error: (error as { name?: string }).name ?? 'unknown',
        });
        return false;
      }
    },
  };
}

let deps: AdminInvitesDeps | undefined;

export async function handler(event: Event, context: Context): Promise<HttpResponse> {
  logger.addContext(context);
  setRequestKeys({ apiRequestId: event.requestContext.requestId });
  try {
    deps ??= defaultDeps();
    return await route(event, deps);
  } catch (error) {
    logger.error('Unhandled error', { error: error as Error });
    return problem(500, 'Internal error', { requestId: event.requestContext.requestId });
  }
}
