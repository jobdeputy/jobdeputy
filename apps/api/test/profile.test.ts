import { RoleLimitError, VersionConflictError } from '@jobdeputy/db';
import { DECLINED_VOLUNTARY } from '@jobdeputy/shared';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import { addSkill, agentDraftsPerDay, type ProfileDeps, route } from '../src/profile.js';
import { addAnswers } from '../src/questions.js';
import type { VoluntaryView } from '../src/voluntary.js';

const ROLE_ID = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D';
const stored = { userId: 'user-a', sk: 'PROFILE', type: 'profile', schemaVersion: 1, version: 1 };

function event(
  routeKey: string,
  extra: Record<string, unknown> = {},
  sub: string | null = 'user-a',
) {
  return {
    routeKey,
    requestContext: {
      requestId: 'req-1',
      ...(sub ? { authorizer: { jwt: { claims: { sub, username: `${sub}-name` } } } } : {}),
    },
    isBase64Encoded: false,
    ...extra,
  } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;
}

function deps() {
  const d = {
    audit: vi.fn((name: string, entity: { type: string; id: string }, summary: string) => ({
      table: 'Audit',
      entry: { auditId: 'A', name, entity, actor: 'user' as const, summary },
    })),
    cell: 'iad',
    isBeingDeleted: vi.fn(async () => false),
    emailOf: vi.fn(async () => 'a@example.com'),
    profiles: {
      get: vi.fn(async () => undefined as unknown),
      save: vi.fn(async (_u: string, f: object, v: number, _audit?: unknown) => ({
        ...stored,
        ...f,
        version: v + 1,
      })),
      setSkills: vi.fn(async (p: { version: number }, skills: string[]) => ({
        ...p,
        skills,
        version: p.version + 1,
      })),
    },
    applicants: {
      get: vi.fn(async () => undefined as unknown),
      save: vi.fn(async (_u: string, f: object, v: number) => ({
        ...stored,
        sk: 'APPLICANT',
        type: 'applicant',
        ...f,
        version: v + 1,
      })),
    },
    questions: {
      get: vi.fn(async () => undefined as unknown),
      save: vi.fn(async (_u: string, f: object, v: number, _audit?: unknown) => ({
        ...stored,
        sk: 'QUESTIONS',
        type: 'questions',
        ...f,
        version: v + 1,
      })),
    },
    skillAnswers: { get: vi.fn(async () => undefined), save: vi.fn() },
    ownWords: {
      get: vi.fn(async () => undefined),
      save: vi.fn(async (_u: string, f: object, v: number) => ({ ...f, version: v + 1 })),
    },
    now: () => new Date('2026-11-28T12:00:00.000Z'),
    autoApply: { markPersonEdit: vi.fn(async () => undefined) },
    voluntary: {
      get: vi.fn(async (): Promise<VoluntaryView> => ({ version: 0, ...DECLINED_VOLUNTARY })),
      state: vi.fn(async () => ({ version: 0, fromForm: false })),
      save: vi.fn(
        async (_u: string, a: object, v: number, _audit?: unknown, _fromForm?: boolean) => ({
          ...a,
          version: v + 1,
        }),
      ),
    },
    preferences: {
      getSearch: vi.fn(async () => undefined as unknown),
      saveSearch: vi.fn(async (_u: string, f: object, v: number) => ({
        ...stored,
        ...f,
        version: v + 1,
      })),
      listRoles: vi.fn(async () => [] as unknown[]),
      createRole: vi.fn(async (_u: string, f: object) => ({ ...stored, ...f, roleId: ROLE_ID })),
      updateRole: vi.fn(async (_u: string, id: string, f: object, v: number) => ({
        ...stored,
        ...f,
        roleId: id,
        version: v + 1,
      })),
      deleteRole: vi.fn(async () => true),
    },
  };
  return d as typeof d & ProfileDeps;
}

const json = (body: unknown) => ({ body: JSON.stringify(body) });

describe('profile', () => {
  it('returns an empty profile with the Cognito email before the first save', async () => {
    const res = await route(event('GET /me/profile'), deps());
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({
      version: 0,
      email: 'a@example.com',
      homeCell: 'iad',
    });
  });

  it('#700: reading the profile (every web visit) records the visit; other routes do not', async () => {
    const seen = vi.fn(async () => {});
    const d = { ...deps(), seen };
    expect((await route(event('GET /me/profile'), d)).statusCode).toBe(200);
    expect(seen).toHaveBeenCalledWith('user-a');
    await route(event('GET /me/preferences/search'), d);
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it('#546: saves the daily picks email choice, and refuses anything but true or false', async () => {
    const d = deps();
    const res = await route(
      event(
        'PUT /me/profile',
        json({ version: 0, firstName: 'Ada', lastName: 'L', picksEmail: true }),
      ),
      d,
    );
    expect(res.statusCode).toBe(200);
    expect(d.profiles.save).toHaveBeenCalledWith(
      'user-a',
      expect.objectContaining({ picksEmail: true }),
      0,
      expect.anything(),
    );
    expect(JSON.parse(res.body)).toMatchObject({ picksEmail: true });
    const wrong = await route(
      event(
        'PUT /me/profile',
        json({ version: 1, firstName: 'Ada', lastName: 'L', picksEmail: 'daily' }),
      ),
      d,
    );
    expect(wrong.statusCode).toBe(400);
  });

  it('saves for the token user, with server-set email and home cell, and hides storage keys', async () => {
    const d = deps();
    const res = await route(
      event('PUT /me/profile', json({ version: 0, firstName: 'Ada', lastName: 'L' })),
      d,
    );
    expect(res.statusCode).toBe(200);
    expect(d.profiles.save).toHaveBeenCalledWith(
      'user-a',
      expect.objectContaining({ firstName: 'Ada', email: 'a@example.com', homeCell: 'iad' }),
      0,
      {
        table: 'Audit',
        entry: expect.objectContaining({ name: 'profile.saved', summary: 'Profile saved' }),
      },
    );
    const body = JSON.parse(res.body);
    expect(body.version).toBe(1);
    for (const k of ['userId', 'sk', 'type', 'schemaVersion']) expect(body).not.toHaveProperty(k);
  });

  it('stamps when the terms were agreed to, once per version, and refuses a stamp sent (#408)', async () => {
    const d = deps();
    const agree = (version: number, termsVersion: string) =>
      route(
        event(
          'PUT /me/profile',
          json({ version, firstName: 'Ada', lastName: 'L', termsVersion, marketingEmails: false }),
        ),
        d,
      );
    expect((await agree(0, '2026-12-07')).statusCode).toBe(200);
    const first = d.profiles.save.mock.calls[0]?.[1] as { termsAcceptedAt?: string };
    expect(first).toMatchObject({ termsVersion: '2026-12-07', marketingEmails: false });
    expect(first.termsAcceptedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    // Saved again with the same version: the first time stays.
    d.profiles.get.mockResolvedValueOnce({
      termsVersion: '2026-12-07',
      termsAcceptedAt: '2026-12-07T10:00:00.000Z',
    });
    await agree(1, '2026-12-07');
    expect(d.profiles.save.mock.calls[1]?.[1]).toMatchObject({
      termsAcceptedAt: '2026-12-07T10:00:00.000Z',
    });
    // The time is the server's: one sent is refused.
    const sent = await route(
      event(
        'PUT /me/profile',
        json({
          version: 2,
          firstName: 'A',
          lastName: 'B',
          termsAcceptedAt: '2020-01-01T00:00:00Z',
        }),
      ),
      d,
    );
    expect(sent.statusCode).toBe(400);
  });

  it('returns 409 on a version conflict', async () => {
    const d = deps();
    d.profiles.save.mockRejectedValueOnce(new VersionConflictError(3));
    const res = await route(
      event('PUT /me/profile', json({ version: 1, firstName: 'A', lastName: 'B' })),
      d,
    );
    expect(res.statusCode).toBe(409);
  });

  it.each([
    ['malformed JSON', { body: '{' }],
    [
      'a user ID in the body',
      json({ version: 0, firstName: 'A', lastName: 'B', userId: 'user-b' }),
    ],
    [
      'a home cell in the body',
      json({ version: 0, firstName: 'A', lastName: 'B', homeCell: 'bom' }),
    ],
  ])('rejects %s without saving', async (_, extra) => {
    const d = deps();
    const res = await route(event('PUT /me/profile', extra), d);
    expect(res.statusCode).toBe(400);
    expect(d.profiles.save).not.toHaveBeenCalled();
  });
});

describe('POST /me/profile/skills (#51 PR C, "I have this")', () => {
  const saved = {
    ...stored,
    version: 4,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-02T00:00:00.000Z',
    firstName: 'Ada',
    lastName: 'L',
    email: 'a@example.com',
    homeCell: 'iad',
    skills: ['TypeScript'],
    languages: [],
    links: { other: [] },
  };
  const add = (skill: unknown) => event('POST /me/profile/skills', json({ skill }));

  // #273 save_skills: an agent's add.
  const agent = {
    guard: { ConditionCheck: { TableName: 'G' } },
    platform: 'claude',
    grantId: 'g1',
  };

  it('writes an agent’s add as skills alone, with its guard, naming the agent', async () => {
    const d = deps();
    d.profiles.get.mockResolvedValue(saved);
    const res = await addSkill('user-a', 'Go', d as unknown as ProfileDeps, 'req', agent as never);
    expect(res.statusCode).toBe(200);
    expect(d.profiles.save).not.toHaveBeenCalled();
    expect(d.profiles.setSkills).toHaveBeenCalledWith(
      saved,
      ['TypeScript', 'Go'],
      expect.anything(),
      agent.guard,
    );
    expect(d.audit).toHaveBeenCalledWith(
      'profile.skillAdded',
      { type: 'profile', id: 'PROFILE' },
      'Skill added: Go',
      { version: 5, client: 'mcp', platform: 'claude', grantId: 'g1' },
    );
  });

  it('refuses an agent’s add while the account is being deleted, writing nothing', async () => {
    const d = deps();
    d.profiles.get.mockResolvedValue(saved);
    d.isBeingDeleted.mockResolvedValue(true);
    const res = await addSkill('user-a', 'Go', d as unknown as ProfileDeps, 'req', agent as never);
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(d.profiles.setSkills).not.toHaveBeenCalled();
  });

  it('answers 409 to an agent when every try met another save', async () => {
    const d = deps();
    d.profiles.get.mockResolvedValue(saved);
    d.profiles.setSkills.mockRejectedValue(new VersionConflictError(-1));
    const res = await addSkill('user-a', 'Go', d as unknown as ProfileDeps, 'req', agent as never);
    expect(res.statusCode).toBe(409);
    expect(d.profiles.setSkills).toHaveBeenCalledTimes(3);
  });

  it('adds the skill at the version it read, keeping the rest, and audits it', async () => {
    const d = deps();
    d.profiles.get.mockResolvedValue(saved);
    const res = await route(add('  Terraform '), d);
    expect(res.statusCode).toBe(200);
    expect(d.profiles.save).toHaveBeenCalledWith(
      'user-a',
      {
        firstName: 'Ada',
        lastName: 'L',
        email: 'a@example.com',
        homeCell: 'iad',
        skills: ['TypeScript', 'Terraform'],
        languages: [],
        links: { other: [] },
      },
      4,
      {
        table: 'Audit',
        entry: expect.objectContaining({
          name: 'profile.skillAdded',
          summary: 'Skill added: Terraform',
        }),
      },
    );
    const body = JSON.parse(res.body);
    expect(body).toMatchObject({ version: 5, skills: ['TypeScript', 'Terraform'] });
    for (const k of ['userId', 'sk', 'type', 'schemaVersion']) expect(body).not.toHaveProperty(k);
  });

  it('changes nothing for a skill already there, in any case', async () => {
    const d = deps();
    d.profiles.get.mockResolvedValue(saved);
    const res = await route(add('typescript'), d);
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ version: 4, skills: ['TypeScript'] });
    expect(d.profiles.save).not.toHaveBeenCalled();
  });

  it('reads again when another save lands first, up to 3 tries, then answers 409', async () => {
    const d = deps();
    d.profiles.get.mockResolvedValue(saved);
    d.profiles.save
      .mockRejectedValueOnce(new VersionConflictError(-1))
      .mockRejectedValueOnce(new VersionConflictError(-1));
    expect((await route(add('Go'), d)).statusCode).toBe(200);
    expect(d.profiles.get).toHaveBeenCalledTimes(3);

    const busy = deps();
    busy.profiles.get.mockResolvedValue(saved);
    busy.profiles.save.mockRejectedValue(new VersionConflictError(-1));
    expect((await route(add('Go'), busy)).statusCode).toBe(409);
    expect(busy.profiles.save).toHaveBeenCalledTimes(3);
  });

  it('answers 409 profile-needed before the first profile save', async () => {
    const d = deps();
    const res = await route(add('Go'), d);
    expect(res.statusCode).toBe(409);
    expect(JSON.parse(res.body)).toMatchObject({ code: 'profile-needed' });
    expect(d.profiles.save).not.toHaveBeenCalled();
  });

  it('answers 422 skills-full at 100 skills', async () => {
    const d = deps();
    d.profiles.get.mockResolvedValue({
      ...saved,
      skills: Array.from({ length: 100 }, (_, i) => `S${i}`),
    });
    const res = await route(add('Go'), d);
    expect(res.statusCode).toBe(422);
    expect(JSON.parse(res.body)).toMatchObject({ code: 'skills-full' });
    expect(d.profiles.save).not.toHaveBeenCalled();
  });

  it.each([
    ['an empty skill', json({ skill: '  ' })],
    ['a skill over 60 characters', json({ skill: 'x'.repeat(61) })],
    ['another field', json({ skill: 'Go', version: 1 })],
  ])('rejects %s without reading or saving', async (_, extra) => {
    const d = deps();
    const res = await route(event('POST /me/profile/skills', extra), d);
    expect(res.statusCode).toBe(400);
    expect(d.profiles.get).not.toHaveBeenCalled();
  });
});

describe('search settings', () => {
  it('returns defaults, then saves with the version', async () => {
    const d = deps();
    const empty = JSON.parse((await route(event('GET /me/preferences/search'), d)).body);
    expect(empty).toMatchObject({ version: 0, workplace: [] });
    const res = await route(
      event('PUT /me/preferences/search', json({ version: 0, workplace: ['remote'] })),
      d,
    );
    expect(res.statusCode).toBe(200);
    expect(d.preferences.saveSearch).toHaveBeenCalledWith(
      'user-a',
      expect.objectContaining({ workplace: ['remote'] }),
      0,
      { table: 'Audit', entry: expect.objectContaining({ name: 'search.saved' }) },
    );
  });
});

describe('roles', () => {
  it('creates a role for the token user (201)', async () => {
    const d = deps();
    const res = await route(event('POST /me/roles', json({ title: 'Backend Engineer' })), d);
    expect(res.statusCode).toBe(201);
    expect(d.preferences.createRole).toHaveBeenCalledWith(
      'user-a',
      expect.objectContaining({ title: 'Backend Engineer' }),
      10,
      expect.any(Function),
    );
    // The entry names the new role (its ID is only known inside the repository).
    const call = vi.mocked(d.preferences.createRole).mock.calls[0] as unknown[];
    const auditFor = call[3] as (id: string) => unknown;
    expect(auditFor('R1')).toMatchObject({
      entry: {
        name: 'role.created',
        entity: { type: 'role', id: 'R1' },
        summary: 'Target role added: Backend Engineer',
      },
    });
  });

  it('audits role updates and removals with the role ID', async () => {
    const d = deps();
    const id = { pathParameters: { roleId: ROLE_ID } };
    await route(
      event('PUT /me/roles/{roleId}', {
        ...id,
        body: JSON.stringify({ version: 1, title: 'Staff Engineer' }),
      }),
      d,
    );
    await route(event('DELETE /me/roles/{roleId}', id), d);
    const update = (vi.mocked(d.preferences.updateRole).mock.calls[0] as unknown[])[4];
    const remove = (vi.mocked(d.preferences.deleteRole).mock.calls[0] as unknown[])[2];
    expect(update).toMatchObject({
      entry: {
        name: 'role.updated',
        entity: { type: 'role', id: ROLE_ID },
        summary: 'Target role updated: Staff Engineer',
      },
    });
    expect(remove).toMatchObject({
      entry: {
        name: 'role.deleted',
        entity: { type: 'role', id: ROLE_ID },
        summary: 'Target role removed',
      },
    });
  });

  it('returns 422 past the role limit', async () => {
    const d = deps();
    d.preferences.createRole.mockRejectedValueOnce(new RoleLimitError('x'));
    expect((await route(event('POST /me/roles', json({ title: 'X' })), d)).statusCode).toBe(422);
  });

  it('lists roles without storage keys', async () => {
    const d = deps();
    d.preferences.listRoles.mockResolvedValueOnce([
      { ...stored, sk: `ROLE#${ROLE_ID}`, roleId: ROLE_ID, title: 'X' },
    ]);
    const body = JSON.parse((await route(event('GET /me/roles'), d)).body);
    expect(body.roles).toEqual([{ version: 1, roleId: ROLE_ID, title: 'X' }]);
  });

  it('updates and deletes by role ID, returning 404 when missing', async () => {
    const d = deps();
    const path = { pathParameters: { roleId: ROLE_ID } };
    const upd = await route(
      event('PUT /me/roles/{roleId}', { ...path, ...json({ title: 'Y', version: 1 }) }),
      d,
    );
    expect(upd.statusCode).toBe(200);
    expect((await route(event('DELETE /me/roles/{roleId}', path), d)).statusCode).toBe(204);

    d.preferences.updateRole.mockResolvedValueOnce(undefined as never);
    d.preferences.deleteRole.mockResolvedValueOnce(false);
    expect(
      (
        await route(
          event('PUT /me/roles/{roleId}', { ...path, ...json({ title: 'Y', version: 1 }) }),
          d,
        )
      ).statusCode,
    ).toBe(404);
    expect((await route(event('DELETE /me/roles/{roleId}', path), d)).statusCode).toBe(404);
  });

  it('rejects invalid role IDs before touching storage', async () => {
    const d = deps();
    const res = await route(
      event('DELETE /me/roles/{roleId}', { pathParameters: { roleId: '../x' } }),
      d,
    );
    expect(res.statusCode).toBe(400);
    expect(d.preferences.deleteRole).not.toHaveBeenCalled();
  });
});

describe('application answers (#53)', () => {
  const answers = {
    workAuthorization: [{ country: 'US', authorized: true, needsSponsorship: true }],
    noticePeriodDays: 14,
    earliestStartDate: '2027-01-04',
    expectedSalary: { min: 150000, max: 180000, currency: 'USD', period: 'year' },
    willingToRelocate: false,
    workSetups: ['remote', 'hybrid'],
    over18: true,
    securityClearance: 'none',
    pronouns: 'she/her',
    heardAbout: 'company_website',
  };

  it('GET returns nothing answered (version 0) before the first save', async () => {
    const res = await route(event('GET /me/applicant'), deps());
    expect(JSON.parse(res.body)).toEqual({ version: 0, workAuthorization: [], workSetups: [] });
  });

  it('GET returns the saved answers without storage keys', async () => {
    const d = deps();
    d.applicants.get.mockResolvedValue({
      ...stored,
      sk: 'APPLICANT',
      type: 'applicant',
      ...answers,
    });
    const body = JSON.parse((await route(event('GET /me/applicant'), d)).body);
    expect(body).toEqual({ version: 1, ...answers });
  });

  it('PUT saves at the version read and audits without the values', async () => {
    const d = deps();
    const res = await route(event('PUT /me/applicant', json({ version: 0, ...answers })), d);
    expect(res.statusCode).toBe(200);
    expect(d.applicants.save).toHaveBeenCalledWith('user-a', answers, 0, expect.anything());
    expect(d.audit).toHaveBeenCalledWith(
      'applicant.saved',
      { type: 'applicant', id: 'APPLICANT' },
      'Application answers saved',
      { version: 1 },
    );
    expect(JSON.parse(res.body)).toMatchObject({ version: 1, noticePeriodDays: 14 });
    // #248: the person's edit resets every assistant's auto-apply streak, before the write.
    expect(d.autoApply.markPersonEdit).toHaveBeenCalledWith('user-a');
  });

  it('PUT accepts nothing answered (every field optional)', async () => {
    const d = deps();
    const res = await route(event('PUT /me/applicant', json({ version: 2 })), d);
    expect(res.statusCode).toBe(200);
    expect(d.applicants.save).toHaveBeenCalledWith(
      'user-a',
      { workAuthorization: [], workSetups: [] },
      2,
      expect.anything(),
    );
  });

  it.each([
    ['current salary (never stored)', { currentSalary: { min: 1 } }],
    ['an unknown field', { visaType: 'H-1B' }],
    [
      'a country twice',
      { workAuthorization: [answers.workAuthorization[0], answers.workAuthorization[0]] },
    ],
    [
      'a range upside down',
      { expectedSalary: { min: 2, max: 1, currency: 'USD', period: 'year' } },
    ],
    ['a setup twice', { workSetups: ['remote', 'remote'] }],
    ['a bad date', { earliestStartDate: '2027-13-01' }],
    ['a notice over a year', { noticePeriodDays: 366 }],
    ['an unknown clearance', { securityClearance: 'cosmic' }],
  ])('PUT rejects %s', async (_name, extra) => {
    const d = deps();
    const res = await route(event('PUT /me/applicant', json({ version: 0, ...extra })), d);
    expect(res.statusCode).toBe(400);
    expect(d.applicants.save).not.toHaveBeenCalled();
  });

  it('PUT says 409 when another save landed first', async () => {
    const d = deps();
    d.applicants.save.mockRejectedValue(new VersionConflictError(3));
    const res = await route(event('PUT /me/applicant', json({ version: 1 })), d);
    expect(res.statusCode).toBe(409);
  });
});

describe('own words (#1267)', () => {
  const job = {
    id: '00000000-0000-4000-8000-000000000001',
    title: 'Data analyst',
    employer: 'Sample Bank',
    did: 'I ran the month-end reports.',
  };

  it('GET is empty before a save; PUT saves for the caller alone', async () => {
    const d = deps();
    const read = await route(event('GET /me/own-words'), d);
    expect(JSON.parse(read.body)).toEqual({ version: 0, jobs: [] });
    const saved = await route(event('PUT /me/own-words', json({ version: 0, jobs: [job] })), d);
    expect(saved.statusCode).toBe(200);
    expect(JSON.parse(saved.body)).toMatchObject({ version: 1, jobs: [job] });
    expect(d.ownWords.save.mock.calls[0]?.[0]).toBe('user-a');
  });

  it('PUT refuses a job with no words (400), and says 409 when another save landed first', async () => {
    const d = deps();
    const { did: _did, ...empty } = job;
    const bad = await route(event('PUT /me/own-words', json({ version: 0, jobs: [empty] })), d);
    expect(bad.statusCode).toBe(400);
    const late = await route(event('PUT /me/own-words', json({ version: 2, jobs: [job] })), d);
    expect(late.statusCode).toBe(409);
    expect(d.ownWords.save).not.toHaveBeenCalled();
  });
});

describe('voluntary self-identification (#53)', () => {
  const chosen = {
    gender: 'female',
    hispanicLatino: 'no',
    race: 'asian',
    veteran: 'not_protected',
    disability: 'decline',
  };

  it('GET returns what the store returns (every answer declined at first)', async () => {
    const body = JSON.parse((await route(event('GET /me/voluntary'), deps())).body);
    expect(body).toEqual({ version: 0, ...DECLINED_VOLUNTARY });
  });

  it('PUT saves and audits only that it was saved, never the answers', async () => {
    const d = deps();
    const res = await route(event('PUT /me/voluntary', json({ version: 0, ...chosen })), d);
    expect(res.statusCode).toBe(200);
    expect(d.voluntary.save).toHaveBeenCalledWith('user-a', chosen, 0, expect.anything());
    expect(d.audit).toHaveBeenCalledWith(
      'voluntary.saved',
      { type: 'voluntary', id: 'VOLUNTARY' },
      'Voluntary self-identification saved',
      { version: 1 },
    );
    expect(JSON.stringify(d.audit.mock.calls)).not.toMatch(/female|asian|not_protected/);
    expect(JSON.parse(res.body)).toEqual({ version: 1, ...chosen });
  });

  it.each([
    ['a missing answer', { ...chosen, race: undefined }],
    ['an unknown answer', { ...chosen, gender: 'other' }],
    ['an extra field', { ...chosen, religion: 'decline' }],
  ])('PUT rejects %s', async (_name, answers) => {
    const d = deps();
    const res = await route(event('PUT /me/voluntary', json({ version: 0, ...answers })), d);
    expect(res.statusCode).toBe(400);
    expect(d.voluntary.save).not.toHaveBeenCalled();
  });

  it('PUT says 409 when another save landed first', async () => {
    const d = deps();
    d.voluntary.save.mockRejectedValue(new VersionConflictError(2));
    const res = await route(event('PUT /me/voluntary', json({ version: 1, ...chosen })), d);
    expect(res.statusCode).toBe(409);
  });
});

describe('account deletion (T12)', () => {
  it.each([
    'PUT /me/profile',
    'PUT /me/applicant',
    'PUT /me/voluntary',
    'POST /me/profile/skills',
    'PUT /me/preferences/search',
    'POST /me/roles',
  ])('%s is refused while the account is being deleted', async (routeKey) => {
    const d = deps();
    d.isBeingDeleted.mockResolvedValue(true);
    const res = await route(
      event(routeKey, json({ version: 0, firstName: 'A', lastName: 'B', title: 'X' })),
      d,
    );
    expect(res.statusCode).toBe(410);
    expect(d.profiles.save).not.toHaveBeenCalled();
    expect(d.applicants.save).not.toHaveBeenCalled();
    expect(d.voluntary.save).not.toHaveBeenCalled();
    expect(d.preferences.createRole).not.toHaveBeenCalled();
  });

  it('does not check on reads', async () => {
    const d = deps();
    await route(event('GET /me/profile'), d);
    expect(d.isBeingDeleted).not.toHaveBeenCalled();
  });
});

describe('auth', () => {
  it.each([
    'GET /me/profile',
    'PUT /me/profile',
    'POST /me/profile/skills',
    'GET /me/roles',
    'POST /me/roles',
    'GET /me/applicant',
    'PUT /me/applicant',
    'GET /me/voluntary',
    'PUT /me/voluntary',
    'GET /me/questions',
    'PUT /me/questions',
    'POST /me/questions/answers',
    'GET /me/skill-answers',
    'PUT /me/skill-answers',
    'POST /me/profile/fill-ins',
  ])('%s rejects requests without verified claims', async (routeKey) => {
    const d = deps();
    expect((await route(event(routeKey, json({}), null), d)).statusCode).toBe(401);
    expect(d.questions.get).not.toHaveBeenCalled();
    expect(d.skillAnswers.get).not.toHaveBeenCalled();
    expect(d.voluntary.get).not.toHaveBeenCalled();
    expect(d.applicants.get).not.toHaveBeenCalled();
    expect(d.profiles.save).not.toHaveBeenCalled();
    expect(d.preferences.createRole).not.toHaveBeenCalled();
  });
});

describe('your questions (#119)', () => {
  const ID = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D';
  const saved = (entries: object[], version = 1) => ({
    ...stored,
    sk: 'QUESTIONS',
    type: 'questions',
    version,
    entries,
  });
  const visa = {
    id: ID,
    question: 'Why do you want to work here?',
    answer: 'The mission.',
    savedAt: '2026-11-01T00:00:00.000Z',
  };

  it('reads none before the first save, and the saved ones with their version after', async () => {
    const d = deps();
    expect(JSON.parse((await route(event('GET /me/questions'), d)).body)).toEqual({
      version: 0,
      entries: [],
    });
    d.questions.get.mockResolvedValue(saved([visa], 3));
    const body = JSON.parse((await route(event('GET /me/questions'), d)).body);
    expect(body).toEqual({ version: 3, entries: [visa] });
  });

  it('adds only questions not saved yet, matched however they are asked, and never overwrites', async () => {
    const d = deps();
    d.questions.get.mockResolvedValue(saved([visa]));
    const res = await route(
      event(
        'POST /me/questions/answers',
        json({
          answers: [
            { question: 'WHY do you want to work here? (optional)', answer: 'Something else' },
            { question: 'Your favourite tool?*', answer: 'Vim' },
            { question: 'Favourite tool', answer: 'Emacs' },
          ],
        }),
      ),
      d,
    );
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.skipped).toEqual(['WHY do you want to work here? (optional)', 'Favourite tool']);
    expect(body.full).toEqual([]);
    const [, fields, version, audit] = d.questions.save.mock.calls[0] ?? [];
    expect(version).toBe(1);
    expect((fields as { entries: unknown[] }).entries).toEqual([
      visa,
      {
        id: expect.stringMatching(/^[0-9A-Z]{26}$/),
        question: 'Your favourite tool?',
        answer: 'Vim',
        savedAt: '2026-11-28T12:00:00.000Z',
      },
    ]);
    // Audited by how many, never with the answers.
    expect(audit).toMatchObject({
      entry: { name: 'questions.added', summary: '1 answer saved from a form' },
    });
    expect(JSON.stringify(audit)).not.toContain('Vim');
  });

  it('saves nothing when every question is saved already', async () => {
    const d = deps();
    d.questions.get.mockResolvedValue(saved([visa]));
    const res = await route(
      event(
        'POST /me/questions/answers',
        json({ answers: [{ question: visa.question, answer: 'x' }] }),
      ),
      d,
    );
    expect(JSON.parse(res.body)).toMatchObject({ version: 1, skipped: [visa.question] });
    expect(d.questions.save).not.toHaveBeenCalled();
  });

  it('says the ones past 200 are full', async () => {
    const d = deps();
    const many = Array.from({ length: 199 }, (_, i) => ({
      ...visa,
      id: `${i}`,
      question: `Q ${i}`,
    }));
    d.questions.get.mockResolvedValue(saved(many));
    const res = await route(
      event(
        'POST /me/questions/answers',
        json({
          answers: [
            { question: 'New one', answer: 'a' },
            { question: 'Another', answer: 'b' },
          ],
        }),
      ),
      d,
    );
    expect(JSON.parse(res.body).full).toEqual(['Another']);
    const [, fields] = d.questions.save.mock.calls[0] ?? [];
    expect((fields as { entries: unknown[] }).entries).toHaveLength(200);
  });

  it('counts UTF-8 bytes, not characters: long answers in Devanagari stop at the byte cap', async () => {
    const d = deps();
    const long = 'क'.repeat(1000); // 1,000 characters, 3,000 bytes
    const many = Array.from({ length: 96 }, (_, i) => ({
      ...visa,
      id: `${i}`,
      question: `Q ${i}`,
      answer: long,
    }));
    d.questions.get.mockResolvedValue(saved(many));
    const res = await route(
      event(
        'POST /me/questions/answers',
        json({
          answers: [
            { question: 'One more', answer: long },
            { question: 'Two more', answer: long },
          ],
        }),
      ),
      d,
    );
    expect(JSON.parse(res.body).full).toEqual(['Two more']);
    const put = await route(
      event(
        'PUT /me/questions',
        json({
          version: 1,
          entries: Array.from({ length: 101 }, (_, i) => ({ question: `Q ${i}`, answer: long })),
        }),
      ),
      d,
    );
    expect(put.statusCode).toBe(422);
    expect(JSON.parse(put.body).code).toBe('questions-too-large');
  });

  it('tries again over a save made meanwhile', async () => {
    const d = deps();
    d.questions.save.mockRejectedValueOnce(new VersionConflictError(2));
    const res = await route(
      event('POST /me/questions/answers', json({ answers: [{ question: 'Q', answer: 'a' }] })),
      d,
    );
    expect(res.statusCode).toBe(200);
    expect(d.questions.save).toHaveBeenCalledTimes(2);
  });

  it('says to try again when the questions stay busy, with a code the extension can tell apart', async () => {
    const d = deps();
    d.questions.save.mockRejectedValue(new VersionConflictError(2));
    const res = await route(
      event('POST /me/questions/answers', json({ answers: [{ question: 'Q', answer: 'a' }] })),
      d,
    );
    expect(res.statusCode).toBe(409);
    expect(JSON.parse(res.body).code).toBe('try-again');
    expect(d.questions.save).toHaveBeenCalledTimes(3);
  });

  it("saves the web app's edits and deletions at the version read, keeping unchanged entries as they were", async () => {
    const d = deps();
    const other = {
      ...visa,
      id: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2E',
      question: 'Notice?',
      answer: '2 weeks',
    };
    d.questions.get.mockResolvedValue(saved([visa, other], 2));
    const res = await route(
      event(
        'PUT /me/questions',
        json({
          version: 2,
          entries: [
            { id: visa.id, question: visa.question, answer: visa.answer },
            { question: 'Added here', answer: 'Yes' },
          ],
        }),
      ),
      d,
    );
    expect(res.statusCode).toBe(200);
    const [, fields, version] = d.questions.save.mock.calls[0] ?? [];
    expect(version).toBe(2);
    expect((fields as { entries: unknown[] }).entries).toEqual([
      visa,
      {
        id: expect.any(String),
        question: 'Added here',
        answer: 'Yes',
        savedAt: '2026-11-28T12:00:00.000Z',
      },
    ]);
    // #248: an answer removed is the person's edit: every assistant's streak starts again.
    expect(d.autoApply.markPersonEdit).toHaveBeenCalledWith(expect.any(String));
  });

  it('#248: only adding answers is not an edit (no streak reset); changing one is', async () => {
    const d = deps();
    d.questions.get.mockResolvedValue(saved([visa], 2));
    await route(
      event(
        'PUT /me/questions',
        json({
          version: 2,
          entries: [
            { id: visa.id, question: visa.question, answer: visa.answer },
            { question: 'Added here', answer: 'Yes' },
          ],
        }),
      ),
      d,
    );
    expect(d.autoApply.markPersonEdit).not.toHaveBeenCalled();
    await route(
      event(
        'PUT /me/questions',
        json({
          version: 2,
          entries: [{ id: visa.id, question: visa.question, answer: 'Changed' }],
        }),
      ),
      d,
    );
    expect(d.autoApply.markPersonEdit).toHaveBeenCalledTimes(1);
  });

  it('says a save over a version changed meanwhile is a conflict, before anything else', async () => {
    const d = deps();
    d.questions.get.mockResolvedValue(saved([visa], 3));
    const res = await route(
      event(
        'PUT /me/questions',
        json({
          version: 2,
          entries: [{ id: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2F', question: 'Gone', answer: 'a' }],
        }),
      ),
      d,
    );
    expect(res.statusCode).toBe(409);
    expect(d.questions.save).not.toHaveBeenCalled();
  });

  it('writes no new version when nothing changed', async () => {
    const d = deps();
    d.questions.get.mockResolvedValue(saved([visa], 3));
    const res = await route(
      event(
        'PUT /me/questions',
        json({
          version: 3,
          entries: [{ id: visa.id, question: visa.question, answer: visa.answer }],
        }),
      ),
      d,
    );
    expect(JSON.parse(res.body)).toEqual({ version: 3, entries: [visa] });
    expect(d.questions.save).not.toHaveBeenCalled();
  });

  it('refuses an entry that is not saved, a question twice, and more than 200', async () => {
    const d = deps();
    d.questions.get.mockResolvedValue(saved([], 1));
    const unknown = await route(
      event(
        'PUT /me/questions',
        json({ version: 1, entries: [{ id: ID, question: 'Q', answer: 'a' }] }),
      ),
      d,
    );
    expect(unknown.statusCode).toBe(400);
    expect(JSON.parse(unknown.body).code).toBe('unknown-question');
    const twice = await route(
      event(
        'PUT /me/questions',
        json({
          version: 1,
          entries: [
            { question: 'Your notice?', answer: 'a' },
            { question: 'notice', answer: 'b' },
          ],
        }),
      ),
      d,
    );
    expect(twice.statusCode).toBe(400);
    const tooMany = await route(
      event(
        'PUT /me/questions',
        json({
          version: 1,
          entries: Array.from({ length: 201 }, (_, i) => ({ question: `Q ${i}`, answer: 'a' })),
        }),
      ),
      d,
    );
    expect(tooMany.statusCode).toBe(400);
    expect(d.questions.save).not.toHaveBeenCalled();
    // One that a save can't keep never loses the rest of the form's answers.
    d.questions.get.mockResolvedValue(saved([], 1));
    const mixed = await route(
      event(
        'POST /me/questions/answers',
        json({
          answers: [
            { question: '(optional) *', answer: 'a' },
            { question: 'Essay?', answer: 'x'.repeat(1001) },
            { question: 'Kept?', answer: 'Yes' },
          ],
        }),
      ),
      d,
    );
    expect(mixed.statusCode).toBe(200);
    expect(JSON.parse(mixed.body)).toMatchObject({
      invalid: ['(optional) *', 'Essay?'],
      skipped: [],
    });
    const [, kept] = d.questions.save.mock.calls[0] ?? [];
    expect((kept as { entries: { question: string }[] }).entries.map((e) => e.question)).toEqual([
      'Kept?',
    ]);
  });
});

describe('POST /me/profile/fill-ins (#118)', () => {
  const profile = {
    ...stored,
    firstName: 'Ada',
    lastName: 'L',
    links: { linkedin: 'https://www.linkedin.com/in/ada', other: [] },
    skills: [],
    languages: [],
  };

  it('saves each detail only where the profile has none, and says which it kept', async () => {
    const d = deps();
    d.profiles.get.mockResolvedValue(profile);
    d.applicants.get.mockResolvedValue({
      ...stored,
      sk: 'APPLICANT',
      type: 'applicant',
      workAuthorization: [],
      workSetups: [],
      pronouns: 'she/her',
    });
    const res = await route(
      event(
        'POST /me/profile/fill-ins',
        json({
          preferredName: 'Addie',
          links: {
            linkedin: 'https://www.linkedin.com/in/other',
            github: 'https://github.com/ada',
          },
          pronouns: 'they/them',
          over18: true,
        }),
      ),
      d,
    );
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({
      saved: ['preferredName', 'links.github', 'over18'],
      kept: ['links.linkedin', 'pronouns'],
      needsProfile: [],
      failed: [],
    });
    const [, fields, version, audit] = d.profiles.save.mock.calls[0] ?? [];
    expect(version).toBe(1);
    expect(fields).toMatchObject({
      firstName: 'Ada',
      preferredName: 'Addie',
      links: {
        linkedin: 'https://www.linkedin.com/in/ada',
        github: 'https://github.com/ada',
        other: [],
      },
      // Refreshed as the web app's save does.
      email: 'a@example.com',
      homeCell: 'iad',
    });
    expect(fields).not.toHaveProperty('userId');
    // Audited by which details, never their values.
    expect(JSON.stringify(audit)).not.toContain('Addie');
    expect(d.applicants.save.mock.calls[0]?.[1]).toMatchObject({
      pronouns: 'she/her',
      over18: true,
    });
  });

  it('says profile details need a profile first, and still creates the application answers', async () => {
    const d = deps();
    const res = await route(
      event(
        'POST /me/profile/fill-ins',
        json({ preferredName: 'Addie', willingToRelocate: false }),
      ),
      d,
    );
    expect(JSON.parse(res.body)).toEqual({
      saved: ['willingToRelocate'],
      kept: [],
      needsProfile: ['preferredName'],
      failed: [],
    });
    expect(d.profiles.save).not.toHaveBeenCalled();
    expect(d.applicants.save.mock.calls[0]?.slice(1, 3)).toEqual([
      { workAuthorization: [], workSetups: [], willingToRelocate: false },
      0,
    ]);
  });

  it('saves self-ID only while the person never saved theirs, declining the rest, never audited with them', async () => {
    const d = deps();
    const res = await route(
      event('POST /me/profile/fill-ins', json({ voluntary: { gender: 'female' } })),
      d,
    );
    expect(JSON.parse(res.body)).toEqual({
      saved: ['voluntary.gender'],
      kept: [],
      needsProfile: [],
      failed: [],
    });
    // Nothing was decrypted to know it was never saved.
    expect(d.voluntary.get).not.toHaveBeenCalled();
    const [, answers, version, audit] = d.voluntary.save.mock.calls[0] ?? [];
    expect(answers).toEqual({ ...DECLINED_VOLUNTARY, gender: 'female' });
    expect(version).toBe(0);
    expect(JSON.stringify(audit)).not.toContain('female');
    expect(JSON.stringify(audit)).not.toContain('gender');
    // Saved once: their own answers (even "decline") stay.
    d.voluntary.state.mockResolvedValue({ version: 1, fromForm: false });
    const again = await route(
      event('POST /me/profile/fill-ins', json({ voluntary: { race: 'asian' } })),
      d,
    );
    expect(JSON.parse(again.body)).toMatchObject({ saved: [], kept: ['voluntary.race'] });
    // A "decline" is never saved as an answer (it would close self-ID to later forms).
    d.voluntary.state.mockResolvedValue({ version: 0, fromForm: false });
    d.voluntary.save.mockClear();
    const declined = await route(
      event('POST /me/profile/fill-ins', json({ voluntary: { veteran: 'decline' } })),
      d,
    );
    expect(JSON.parse(declined.body)).toMatchObject({ saved: [], kept: ['voluntary.veteran'] });
    expect(d.voluntary.save).not.toHaveBeenCalled();
  });

  it('lets later forms fill self-ID still at decline while only forms made it, never once the person saved theirs', async () => {
    const d = deps();
    d.voluntary.state.mockResolvedValue({ version: 1, fromForm: true });
    d.voluntary.get.mockResolvedValue({ version: 1, ...DECLINED_VOLUNTARY, gender: 'female' });
    const res = await route(
      event('POST /me/profile/fill-ins', json({ voluntary: { gender: 'male', race: 'asian' } })),
      d,
    );
    expect(JSON.parse(res.body)).toMatchObject({
      saved: ['voluntary.race'],
      kept: ['voluntary.gender'],
    });
    const [, answers, version, , fromForm] = d.voluntary.save.mock.calls[0] ?? [];
    expect(answers).toEqual({ ...DECLINED_VOLUNTARY, gender: 'female', race: 'asian' });
    expect(version).toBe(1);
    expect(fromForm).toBe(true);
  });

  it('never re-saves self-ID with an answer it can’t read back, saying the part failed', async () => {
    const d = deps();
    d.voluntary.state.mockResolvedValue({ version: 1, fromForm: true });
    d.voluntary.get.mockResolvedValue({ version: 1, ...DECLINED_VOLUNTARY, unreadable: ['race'] });
    const res = await route(
      event('POST /me/profile/fill-ins', json({ voluntary: { race: 'asian', gender: 'male' } })),
      d,
    );
    // The whole part waits: re-saving would save the unreadable answer as decline.
    expect(JSON.parse(res.body)).toMatchObject({
      saved: [],
      // Kept as they are (a retry can't read them back either).
      kept: ['voluntary.gender', 'voluntary.race'],
      failed: [],
    });
    expect(d.voluntary.save).not.toHaveBeenCalled();
  });

  it('says a part that failed as failed, keeping what the others saved', async () => {
    const d = deps();
    d.profiles.get.mockResolvedValue(profile);
    d.applicants.save.mockRejectedValue(new VersionConflictError(5));
    const res = await route(
      event('POST /me/profile/fill-ins', json({ preferredName: 'Addie', pronouns: 'they/them' })),
      d,
    );
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({
      saved: ['preferredName'],
      kept: [],
      needsProfile: [],
      failed: ['pronouns'],
    });
  });

  it('tries again over a save made meanwhile, and refuses an empty or odd body', async () => {
    const d = deps();
    d.profiles.get.mockResolvedValue(profile);
    d.profiles.save.mockRejectedValueOnce(new VersionConflictError(2));
    const res = await route(
      event('POST /me/profile/fill-ins', json({ preferredName: 'Addie' })),
      d,
    );
    expect(JSON.parse(res.body).saved).toEqual(['preferredName']);
    expect(d.profiles.save).toHaveBeenCalledTimes(2);
    expect((await route(event('POST /me/profile/fill-ins', json({})), d)).statusCode).toBe(400);
    expect(
      (
        await route(
          event('POST /me/profile/fill-ins', json({ links: { linkedin: 'http://x.test' } })),
          d,
        )
      ).statusCode,
    ).toBe(400);
    expect(
      (await route(event('POST /me/profile/fill-ins', json({ firstName: 'X' })), d)).statusCode,
    ).toBe(400);
  });
});

describe('addAnswers by an assistant (save_answers, #273)', () => {
  const agent = {
    guard: { ConditionCheck: { TableName: 'G' } },
    platform: 'claude',
    grantId: 'g1',
  };
  const OLD = { id: 'Q1', question: 'Notice period?', answer: 'Two weeks.', savedAt: 'x' };
  const current = { ...stored, sk: 'QUESTIONS', type: 'questions', version: 4, entries: [OLD] };
  const agentDeps = () => {
    const d = deps();
    d.questions.get.mockResolvedValue(current);
    const addForAgent = vi.fn(async (w: { entries: unknown[]; current?: { version: number } }) => ({
      ...current,
      entries: w.entries,
      version: (w.current?.version ?? 0) + 1,
    }));
    return { d, addForAgent, all: { ...d, addForAgent } as unknown as ProfileDeps };
  };
  const ANSWERS = {
    answers: [
      { question: 'Why us?', answer: 'Your API work.' },
      { question: 'notice period', answer: 'A month.' },
    ],
  };

  it('adds only new questions through addForAgent, never a put, naming the assistant', async () => {
    const { d, addForAgent, all } = agentDeps();
    const res = await addAnswers('user-a', ANSWERS, all, 'req', agent as never);
    expect(res.statusCode).toBe(200);
    expect(d.questions.save).not.toHaveBeenCalled();
    expect(addForAgent).toHaveBeenCalledTimes(1);
    const write = addForAgent.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    expect(write).toMatchObject({ userId: 'user-a', current, added: 1, agent });
    // The saved answer is kept as it was; the new one follows it.
    expect(write.entries).toEqual([
      OLD,
      expect.objectContaining({ question: 'Why us?', answer: 'Your API work.' }),
    ]);
    expect(d.audit).toHaveBeenCalledWith(
      'questions.added',
      { type: 'questions', id: 'QUESTIONS' },
      '1 answer saved by Claude',
      { version: 5, count: 1, client: 'mcp', platform: 'claude', grantId: 'g1' },
    );
    expect(JSON.parse(res.body)).toMatchObject({ skipped: ['notice period'] });
  });

  it('names another app in the audit, else "an assistant"', async () => {
    for (const [platform, by] of [
      ['generic', 'Other MCP apps'],
      ['somewhere', 'an assistant'],
    ]) {
      const { d, all } = agentDeps();
      await addAnswers('user-a', ANSWERS, all, 'req', { ...agent, platform } as never);
      expect(d.audit.mock.calls[0]?.[2]).toBe(`1 answer saved by ${by}`);
    }
  });

  it('gives a generic or unknown app its share of the day’s answers', () => {
    expect(agentDraftsPerDay('claude')).toBe(30);
    expect(agentDraftsPerDay('generic')).toBe(15);
    expect(agentDraftsPerDay('somewhere')).toBe(15);
  });

  it('writes nothing and counts nothing when every question is already saved', async () => {
    const { addForAgent, all } = agentDeps();
    const res = await addAnswers(
      'user-a',
      { answers: [{ question: 'Notice period?', answer: 'Now.' }] },
      all,
      'req',
      agent as never,
    );
    expect(res.statusCode).toBe(200);
    expect(addForAgent).not.toHaveBeenCalled();
  });

  it('refuses while the account is being deleted, writing nothing', async () => {
    const { d, addForAgent, all } = agentDeps();
    d.isBeingDeleted.mockResolvedValue(true);
    const res = await addAnswers('user-a', ANSWERS, all, 'req', agent as never);
    expect(res.statusCode).toBe(410);
    expect(JSON.parse(res.body)).toMatchObject({ code: 'account-deleted' });
    expect(addForAgent).not.toHaveBeenCalled();
  });

  it('reads afresh after a save made meanwhile, then answers 409 after 3 tries', async () => {
    const { d, addForAgent, all } = agentDeps();
    addForAgent.mockRejectedValue(new VersionConflictError(-1));
    const res = await addAnswers('user-a', ANSWERS, all, 'req', agent as never);
    expect(res.statusCode).toBe(409);
    expect(addForAgent).toHaveBeenCalledTimes(3);
    expect(d.questions.get).toHaveBeenCalledTimes(3);
  });

  it('lets the day’s limit and a failed guard through to the MCP answer', async () => {
    const { addForAgent, all } = agentDeps();
    const limit = new Error('limit');
    addForAgent.mockRejectedValue(limit);
    await expect(addAnswers('user-a', ANSWERS, all, 'req', agent as never)).rejects.toBe(limit);
  });

  it('refuses an agent add when the deps are not wired (never a silent put)', async () => {
    const d = deps();
    await expect(
      addAnswers('user-a', ANSWERS, d as unknown as ProfileDeps, 'req', agent as never),
    ).rejects.toThrow('addForAgent');
    expect(d.questions.save).not.toHaveBeenCalled();
  });
});
