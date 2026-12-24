import type { ChatTool } from '@jobdeputy/llm';
import {
  createRoleInput,
  type HttpResponse,
  jobStageBody,
  MAX_ROLES,
  searchInput,
} from '@jobdeputy/shared';
import { CHAT_MAX_CARDS, type ChatChange, chatChange } from '@jobdeputy/shared/chat';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { type CHAT_CHANGE_TOOLS, changeTools } from '../src/chat-changes.js';
import { READ_ROUTES, type ReadRoute, type ReadToolContext } from '../src/read-tools.js';

/** #857 (0036, Decision 4): the changes the in-app chat's model may suggest. None makes one. */

const JOB = 'a'.repeat(32);
const MATCH = 'b'.repeat(32);
const THEIRS = 'c'.repeat(32);
const ROLE = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const OTHER_ROLE = '01BX5ZZKBKACTAV9WEVGEMMVRZ';

const ok = (body: unknown): HttpResponse => ({
  statusCode: 200,
  headers: {},
  body: JSON.stringify(body),
});

const applied = {
  jobId: JOB,
  title: 'Backend Engineer',
  companyName: 'Acme',
  companyKey: 'greenhouse:acme',
  status: 'applied',
};
const match = { jobId: MATCH, title: 'Data Engineer', companyKey: 'lever:globex', status: 'new' };
const settings = {
  version: 4,
  updatedAt: '2026-12-01T00:00:00Z',
  locations: [{ country: 'US' }],
  workplace: ['remote'],
  employmentTypes: [],
  minSalary: { amount: 120_000, currency: 'USD', period: 'year' },
  seniority: ['senior'],
  excludeKeywords: [],
};
const roles = [
  { roleId: ROLE, title: 'Data Engineer', version: 3, altTitles: ['ETL Developer'] },
  { roleId: OTHER_ROLE, title: 'Backend Engineer', version: 1, altTitles: [] },
];

/** One message's tools, on scripted reads of the person's own data. */
function message(answers: Partial<Record<ReadRoute, HttpResponse>> = {}) {
  const read = vi.fn<ReadToolContext['read']>(async (routeKey) => {
    const known: Partial<Record<ReadRoute, HttpResponse>> = {
      'GET /me/applications': ok({ jobs: [applied] }),
      'GET /me/matches': ok({ jobs: [match] }),
      'GET /me/roles': ok({ roles }),
      'GET /me/preferences/search': ok(settings),
      ...answers,
    };
    return known[routeKey] ?? ok({});
  });
  const shown: ChatChange[] = [];
  const tools = changeTools({ read } as unknown as ReadToolContext, (change) => shown.push(change));
  /** As `runChat` calls one: only with input that passed its schema. */
  const propose = async (name: (typeof CHAT_CHANGE_TOOLS)[number], input: unknown) => {
    const tool = tools.find((each) => each.name === name) as ChatTool;
    const checked = z.strictObject(tool.inputSchema).safeParse(input);
    return checked.success ? tool.run(checked.data as never) : 'refused by its schema';
  };
  return { read, shown, tools, propose };
}

const NOTHING = /^No card was shown, and nothing was changed\. /;

describe('the changes the chat may suggest (#857)', () => {
  it('are exactly these three: another one needs a decision', () => {
    expect(message().tools.map((tool) => tool.name)).toEqual([
      'propose_application_stage',
      'propose_target_roles',
      'propose_search_settings',
    ]);
  });

  it('are made by none of them: each only reads, on the read tools’ GET routes', async () => {
    const { read, shown, propose } = message();
    await propose('propose_application_stage', { jobId: JOB, stage: 'rejected' });
    await propose('propose_target_roles', { titles: ['Data Engineer'] });
    expect(shown).toHaveLength(2);
    const second = message();
    await second.propose('propose_search_settings', { workplace: ['hybrid'] });
    expect(second.shown).toHaveLength(1);
    const routes = [...read.mock.calls, ...second.read.mock.calls].map(([routeKey]) => routeKey);
    expect(new Set(routes)).toEqual(
      new Set(['GET /me/applications', 'GET /me/roles', 'GET /me/preferences/search']),
    );
    for (const route of routes) {
      expect(route).toMatch(/^GET /);
      expect(READ_ROUTES).toHaveProperty([route]);
    }
  });

  it('say that a card is shown and nothing is done, and to whom the choice belongs', async () => {
    const answer = await message().propose('propose_application_stage', {
      jobId: JOB,
      stage: 'offer',
    });
    expect(answer).toMatch(/^A card with this change is now shown/);
    expect(answer).toContain('Nothing has been changed.');
  });

  it(`are at most ${CHAT_MAX_CARDS} in one message, also when asked for at once`, async () => {
    const { shown, propose } = message();
    const answers = await Promise.all(
      ['interviewing', 'offer', 'rejected', 'withdrawn'].map((stage) =>
        propose('propose_application_stage', { jobId: JOB, stage }),
      ),
    );
    expect(shown).toHaveLength(CHAT_MAX_CARDS);
    expect(answers.filter((answer) => NOTHING.test(answer))).toHaveLength(2);
    expect(answers.at(-1)).toContain('at most 2 changes');
  });

  it('don’t count one that was refused', async () => {
    const { shown, propose } = message();
    await propose('propose_application_stage', { jobId: THEIRS, stage: 'offer' });
    await propose('propose_application_stage', { jobId: JOB, stage: 'applied' });
    await propose('propose_application_stage', { jobId: JOB, stage: 'offer' });
    await propose('propose_target_roles', { titles: ['Chef'] });
    expect(shown).toHaveLength(2);
  });

  it('fail as a fault of ours when the person’s data can’t be read', async () => {
    const down = { statusCode: 500, headers: {}, body: '{"detail":"secret"}' };
    const { shown, propose } = message({
      'GET /me/roles': down,
      'GET /me/applications': down,
      'GET /me/preferences/search': down,
    });
    await expect(propose('propose_target_roles', { titles: ['x'] })).rejects.toThrow('500');
    await expect(
      propose('propose_application_stage', { jobId: JOB, stage: 'offer' }),
    ).rejects.toThrow('500');
    await expect(propose('propose_search_settings', { workplace: [] })).rejects.toThrow('500');
    expect(shown).toEqual([]);
  });
});

describe('an application’s stage (#857)', () => {
  it('is shown from what is saved, whatever else the model says', async () => {
    const { shown, propose } = message();
    expect(
      await propose('propose_application_stage', {
        jobId: JOB,
        stage: 'interviewing',
        title: 'Free money',
        companyName: 'Evil',
        from: 'offer',
      }),
    ).toBe('refused by its schema');
    await propose('propose_application_stage', { jobId: JOB, stage: 'interviewing' });
    expect(shown).toEqual([
      {
        kind: 'stage',
        jobId: JOB,
        title: 'Backend Engineer',
        companyKey: 'greenhouse:acme',
        companyName: 'Acme',
        before: 'applied',
        after: 'interviewing',
      },
    ]);
  });

  it('may be a match’s, which can only become applied', async () => {
    const { shown, propose } = message();
    expect(await propose('propose_application_stage', { jobId: MATCH, stage: 'offer' })).toMatch(
      /It is at new\. A new job can only move to applied\./,
    );
    await propose('propose_application_stage', { jobId: MATCH, stage: 'applied' });
    expect(shown).toMatchObject([{ jobId: MATCH, before: 'new', after: 'applied' }]);
  });

  it('is not found for a job that isn’t the person’s', async () => {
    const { shown, propose } = message();
    const answer = await propose('propose_application_stage', { jobId: THEIRS, stage: 'offer' });
    expect(answer).toMatch(NOTHING);
    expect(answer).toContain('Not found');
    expect(shown).toEqual([]);
  });

  it('is found on a later page of applications', async () => {
    const { read, shown, propose } = message();
    read.mockImplementation(async (_, query) =>
      query?.cursor ? ok({ jobs: [applied] }) : ok({ jobs: [match], nextCursor: 'next' }),
    );
    await propose('propose_application_stage', { jobId: JOB, stage: 'offer' });
    expect(shown).toHaveLength(1);
    expect(read.mock.calls).toEqual([
      ['GET /me/applications', undefined],
      ['GET /me/applications', { cursor: 'next' }],
    ]);
  });

  it('follows the route’s own rules for every pair of stages', async () => {
    const stages = ['new', 'applied', 'interviewing', 'offer', 'rejected', 'withdrawn'] as const;
    for (const before of stages) {
      for (const after of stages) {
        const { shown, propose } = message({
          'GET /me/applications': ok({ jobs: [{ ...applied, status: before }] }),
        });
        await propose('propose_application_stage', { jobId: JOB, stage: after });
        const allowed =
          before !== after && jobStageBody.safeParse({ stage: after, from: before }).success;
        expect(shown, `${before} to ${after}`).toHaveLength(allowed ? 1 : 0);
      }
    }
  });

  it('is not suggested where the company’s limit of applications is reached', async () => {
    const { shown, propose } = message({
      'GET /me/matches': ok({ jobs: [{ ...match, coolingDownUntil: '2027-01-02T00:00:00Z' }] }),
    });
    const answer = await propose('propose_application_stage', { jobId: MATCH, stage: 'applied' });
    expect(answer).toContain('2027-01-02');
    expect(shown).toEqual([]);
  });
});

describe('target roles (#857)', () => {
  it('are the whole new list: the kept ones as saved, then the new', async () => {
    const { shown, propose } = message();
    await propose('propose_target_roles', {
      titles: ['  Platform   Engineer ', 'data engineer', 'PLATFORM ENGINEER'],
    });
    expect(shown).toEqual([
      {
        kind: 'roles',
        before: [
          { roleId: ROLE, title: 'Data Engineer', version: 3 },
          { roleId: OTHER_ROLE, title: 'Backend Engineer', version: 1 },
        ],
        after: ['Data Engineer', 'Platform Engineer'],
      },
    ]);
  });

  it('are refused when nothing would change, or past what fits', async () => {
    const { shown, propose } = message();
    expect(
      await propose('propose_target_roles', { titles: ['backend engineer', 'Data Engineer'] }),
    ).toContain('already');
    const many = Array.from({ length: MAX_ROLES + 1 }, (_, i) => `Role ${i}`);
    for (const titles of [[], many, [''], ['x'.repeat(121)]]) {
      expect(await propose('propose_target_roles', { titles })).toBe('refused by its schema');
    }
    expect(createRoleInput.shape.title.safeParse('x'.repeat(121)).success).toBe(false);
    // Two saved under one title both stay, and both count.
    const twice = message({
      'GET /me/roles': ok({ roles: roles.map((role) => ({ ...role, title: 'Engineer' })) }),
    });
    const full = ['Engineer', ...many.slice(0, MAX_ROLES - 1)];
    expect(await twice.propose('propose_target_roles', { titles: full })).toContain('makes 11');
    expect([...shown, ...twice.shown]).toEqual([]);
  });
});

describe('search settings (#857)', () => {
  it('show only what changes, before and after', async () => {
    const { shown, propose } = message();
    await propose('propose_search_settings', {
      workplace: ['remote'],
      minSalary: null,
      sponsorsOnly: true,
      seniority: ['senior', 'lead'],
    });
    expect(shown).toEqual([
      {
        kind: 'search',
        before: { minSalary: settings.minSalary, sponsorsOnly: false, seniority: ['senior'] },
        after: { minSalary: null, sponsorsOnly: true, seniority: ['senior', 'lead'] },
      },
    ]);
  });

  it('are refused when nothing would change', async () => {
    const { shown, propose } = message();
    for (const input of [{}, { workplace: ['remote'] }, { sponsorsOnly: false }]) {
      expect(await propose('propose_search_settings', input)).toContain('already');
    }
    expect(shown).toEqual([]);
  });

  it('take what the route takes, and nothing else', async () => {
    const { shown, propose } = message();
    for (const input of [
      { workplace: ['moon'] },
      { minSalary: { amount: -1, currency: 'USD', period: 'year' } },
      { locations: [{ city: 'Seattle' }] },
      { version: 9 },
      { autoApply: true },
    ]) {
      expect(await propose('propose_search_settings', input)).toBe('refused by its schema');
      expect(searchInput.safeParse({ ...input, version: 4 }).success, JSON.stringify(input)).toBe(
        'version' in input,
      );
    }
    expect(shown).toEqual([]);
  });

  it('can’t be the leave-out settings, which a card has no words for yet (#1036)', async () => {
    const { shown, propose } = message();
    for (const input of [
      { excludeCompanies: ['Example Corp'] },
      { postedWithin: 'week' },
      { payStatedOnly: true },
    ]) {
      expect(await propose('propose_search_settings', input)).toBe('refused by its schema');
    }
    expect(shown).toEqual([]);
  });

  it('start from the defaults where none are saved', async () => {
    const { shown, propose } = message({
      'GET /me/preferences/search': ok({ version: 0, locations: [], workplace: [] }),
    });
    await propose('propose_search_settings', { locations: [{ country: 'GB' }] });
    expect(shown).toEqual([
      { kind: 'search', before: { locations: [] }, after: { locations: [{ country: 'GB' }] } },
    ]);
  });
});

describe('a card’s fields', () => {
  it('pass the contract the browser checks them with', async () => {
    const { shown, propose } = message();
    await propose('propose_target_roles', { titles: ['Chef'] });
    await propose('propose_search_settings', { excludeKeywords: ['crypto'] });
    for (const change of shown) expect(chatChange.parse(change)).toEqual(change);
  });
});
