import { type PickToSave, unsubscribeToken, verifyUnsubscribeToken } from '@jobdeputy/db';
import { describe, expect, it, vi } from 'vitest';
import {
  emailPicks,
  type PicksEmailDeps,
  type PicksEmailMessage,
  type PicksEmailRecipient,
} from '../src/daily-picks-email.js';

/** Synthetic people and jobs only. */
const USER = '00000000-0000-4000-8000-000000000001';
const KEY = 'k'.repeat(64);
const DAY = '2026-12-19';
const NOW = new Date('2026-12-20T08:36:00.000Z');

const pick = (
  jobId: string,
  title: string,
  companyName?: string,
  companyKey = `greenhouse:${jobId}`,
): PickToSave =>
  ({
    posting: {
      jobId,
      title,
      companyKey,
      locations: [{ text: 'Austin, TX' }],
      ...(companyName ? { companyName } : {}),
    },
  }) as unknown as PickToSave;

const PICKS = [
  pick('j1', 'Backend Engineer', 'Rocket Skates'),
  pick('j2', 'Platform Engineer', 'Acme'),
  pick('j3', 'Data Engineer', undefined, 'lever:acme-robotics'),
];

function deps(
  person: PicksEmailRecipient | undefined = { picksEmail: true, email: 'pat@example.com' },
  over: Partial<PicksEmailDeps> = {},
) {
  const sent: PicksEmailMessage[] = [];
  const recipient = vi.fn(async () => person);
  const d: PicksEmailDeps = {
    setting: async () => ({ enabled: true }),
    signingKey: async () => KEY,
    recipient,
    token: unsubscribeToken,
    send: async (message) => {
      sent.push(message);
      return true;
    },
    siteUrl: 'https://jobdeputy.example',
    apiUrl: 'https://api.jobdeputy.example',
    now: () => NOW,
    ...over,
  };
  return { d, sent, recipient };
}

describe('the daily picks email (#546)', () => {
  it('emails a person who chose it the day’s picks, each linking to the job in Matches', async () => {
    const { d, sent } = deps({ picksEmail: true, email: 'pat@example.com', firstName: 'Pat' });
    expect(await emailPicks(USER, PICKS, DAY, d)).toBe('sent');
    expect(sent).toHaveLength(1);
    const [message] = sent as [PicksEmailMessage];
    expect(message.to).toBe('pat@example.com');
    expect(message.subject).toBe('Your 3 JobDeputy picks for today');
    for (const id of ['j1', 'j2', 'j3']) {
      expect(message.text).toContain(`https://jobdeputy.example/matches/${id}`);
      expect(message.html).toContain(`href="https://jobdeputy.example/matches/${id}"`);
    }
    expect(message.text).toContain('Backend Engineer at Rocket Skates (Austin, TX)');
    // #1173: a board that names no company is named by its address.
    expect(message.text).toContain('Data Engineer at Acme Robotics (Austin, TX)');
    expect(message.text).toMatch(/^Hi Pat,/);
  });

  it('leaves the company out where only a site’s address is known (#1173)', async () => {
    const { d, sent } = deps();
    const site = pick('j4', 'Data Engineer', undefined, 'oracle:acme.example.com/cx_1');
    await emailPicks(USER, [site], DAY, d);
    const [message] = sent as [PicksEmailMessage];
    expect(message.text).toContain('Data Engineer (Austin, TX)');
    expect(message.text + message.html).not.toContain('acme.example.com');
  });

  it('every email has a working unsubscribe link and RFC 8058 one-click headers', async () => {
    const { d, sent } = deps();
    await emailPicks(USER, PICKS, DAY, d);
    const [message] = sent as [PicksEmailMessage];
    const link = /Stop these emails: (\S+)/.exec(message.text)?.[1] ?? '';
    expect(link.startsWith('https://api.jobdeputy.example/email/unsubscribe?token=')).toBe(true);
    const token = decodeURIComponent(new URL(link).searchParams.get('token') ?? '');
    expect(verifyUnsubscribeToken(KEY, token, NOW)).toEqual({ userId: USER });
    expect(message.html).toContain(`href="${link}"`);
    expect(message.headers).toEqual([
      { name: 'List-Unsubscribe', value: `<${link}>` },
      { name: 'List-Unsubscribe-Post', value: 'List-Unsubscribe=One-Click' },
    ]);
  });

  it.each<[string, PicksEmailRecipient | undefined]>([
    ['did not choose it', { email: 'pat@example.com' }],
    ['turned it off', { picksEmail: false, email: 'pat@example.com' }],
    ['has no profile (an account deleted)', undefined],
  ])('sends nothing to a person who %s', async (_why, person) => {
    const { d, sent } = deps();
    d.recipient = async () => person;
    expect(await emailPicks(USER, PICKS, DAY, d)).toBe('not_chosen');
    expect(sent).toEqual([]);
  });

  it('sends nothing for a day with no new picks', async () => {
    const { d, sent, recipient } = deps();
    expect(await emailPicks(USER, [], DAY, d)).toBe('not_chosen');
    expect(sent).toEqual([]);
    expect(recipient).not.toHaveBeenCalled();
  });

  it('switched off: nothing is sent, and nothing of the person is read', async () => {
    const { d, sent, recipient } = deps(undefined, { setting: async () => ({ enabled: false }) });
    expect(await emailPicks(USER, PICKS, DAY, d)).toBe('off');
    expect(sent).toEqual([]);
    expect(recipient).not.toHaveBeenCalled();
  });

  it.each<[string, Partial<PicksEmailDeps>, string]>([
    ['no web app to link to', { siteUrl: undefined }, 'off'],
    ['no API for the unsubscribe link', { apiUrl: undefined }, 'off'],
    ['no signing key', { signingKey: async () => undefined }, 'not_set_up'],
  ])('sends nothing with %s', async (_why, over, outcome) => {
    const { d, sent } = deps(undefined, over);
    d.recipient = async () => ({ picksEmail: true, email: 'pat@example.com' });
    expect(await emailPicks(USER, PICKS, DAY, d)).toBe(outcome);
    expect(sent).toEqual([]);
  });

  it('no usable address: nothing is sent', async () => {
    const { d, sent } = deps({ picksEmail: true, email: 'not an address' });
    expect(await emailPicks(USER, PICKS, DAY, d)).toBe('no_address');
    expect(sent).toEqual([]);
  });

  it('never throws: SES refusing, or the switch unreadable, is a failed email', async () => {
    const refused = deps(undefined, {
      send: async () => {
        throw Object.assign(new Error('nope'), { name: 'MessageRejected' });
      },
    });
    refused.d.recipient = async () => ({ picksEmail: true, email: 'pat@example.com' });
    expect(await emailPicks(USER, PICKS, DAY, refused.d)).toBe('failed');
    const unreadable = deps(undefined, {
      setting: async () => {
        throw new Error('throttled');
      },
    });
    expect(await emailPicks(USER, PICKS, DAY, unreadable.d)).toBe('failed');
  });

  it('a job’s words cannot add markup or lines', async () => {
    const { d, sent } = deps();
    await emailPicks(USER, [pick('j1', '<b>Boss</b>\nBcc: x@example.com', 'A & B')], DAY, d);
    const [message] = sent as [PicksEmailMessage];
    expect(message.subject).toBe('Your JobDeputy pick for today');
    expect(message.html).toContain('&lt;b&gt;Boss&lt;/b&gt; Bcc: x@example.com at A &amp; B');
    expect(message.html).not.toContain('<b>');
    expect(message.text).toContain('1. <b>Boss</b> Bcc: x@example.com at A & B (Austin, TX)');
  });
});

describe('the follow-ups in it (#555)', () => {
  const due = (jobId: string) => ({ jobId, title: 'QA Engineer', companyName: 'Initech' });

  it('names the applications to follow up on that day, each linking to its follow-up', async () => {
    const followUps = vi.fn(async () => [due('a1'), { jobId: 'a2', title: '<i>Dev</i>\nBcc: x' }]);
    const { d, sent } = deps(undefined, { followUps });
    expect(await emailPicks(USER, PICKS, DAY, d)).toBe('sent');
    expect(followUps).toHaveBeenCalledWith(USER, DAY);
    const [message] = sent as [PicksEmailMessage];
    expect(message.subject).toBe('Your 3 JobDeputy picks for today');
    expect(message.text).toContain('to follow up on these applications:');
    expect(message.text).toContain(
      '- QA Engineer at Initech\n  https://jobdeputy.example/applications/a1#follow-up',
    );
    expect(message.text).toContain('- <i>Dev</i> Bcc: x\n');
    expect(message.html).toContain('href="https://jobdeputy.example/applications/a1#follow-up"');
    expect(message.html).toContain('&lt;i&gt;Dev&lt;/i&gt; Bcc: x');
    expect(message.text).not.toContain('more in Applications');
  });

  it('names three and counts the rest', async () => {
    const followUps = async () => ['a1', 'a2', 'a3', 'a4', 'a5'].map((id) => due(id));
    const { d, sent } = deps(undefined, { followUps });
    await emailPicks(USER, PICKS, DAY, d);
    const [message] = sent as [PicksEmailMessage];
    expect(message.text).not.toContain('/applications/a4');
    expect(message.text).toContain(
      'And 2 more in Applications: https://jobdeputy.example/applications\n',
    );
    expect(message.html).toContain('>And 2 more in Applications</a>');
  });

  it('says nothing of them when none is due, or when they cannot be read', async () => {
    const none = deps(undefined, { followUps: async () => [] });
    await emailPicks(USER, PICKS, DAY, none.d);
    const unreadable = deps(undefined, {
      followUps: async () => {
        throw new Error('throttled');
      },
    });
    expect(await emailPicks(USER, PICKS, DAY, unreadable.d)).toBe('sent');
    for (const [message] of [none.sent, unreadable.sent] as [PicksEmailMessage][]) {
      expect(message.text).not.toMatch(/follow up|applications/i);
      expect(message.html).not.toMatch(/follow up|applications/i);
    }
  });

  it('reads no application of a person who did not choose the email', async () => {
    const followUps = vi.fn(async () => []);
    const { d } = deps({ email: 'pat@example.com' }, { followUps });
    expect(await emailPicks(USER, PICKS, DAY, d)).toBe('not_chosen');
    expect(followUps).not.toHaveBeenCalled();
  });
});
