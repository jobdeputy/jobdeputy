import { beforeAll, describe, expect, it } from 'vitest';
import type { FixedAccount } from './fixed-accounts.js';
import { account } from './fixed-setup.js';
import { callApi, stackOutputs } from './stack.js';

/**
 * Deployed wiring of T05b: real tables, conditional writes, Cognito email, and
 * user isolation. Validation permutations are unit-tested. See docs/testing.md.
 */
let api: string;
let alice: FixedAccount;
let bob: FixedAccount;

beforeAll(async () => {
  const outputs = await stackOutputs();
  api = outputs.ApiUrl ?? '';
  [alice, bob] = [account('main'), account('other')];
});

describe('profile, search settings, and roles (deployed)', () => {
  it('saves the profile, and a stale save gets a conflict', async () => {
    const empty = await callApi(api, 'GET', 'me/profile', alice.accessToken);
    expect(empty.body).toMatchObject({ version: 0, email: alice.email, homeCell: 'iad' });

    const saved = await callApi(api, 'PUT', 'me/profile', alice.accessToken, {
      version: 0,
      firstName: 'Ada',
      lastName: 'Lovelace',
      skills: ['TypeScript'],
    });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ version: 1, firstName: 'Ada', email: alice.email });

    const stale = await callApi(api, 'PUT', 'me/profile', alice.accessToken, {
      version: 0,
      firstName: 'Other',
      lastName: 'Tab',
    });
    expect(stale.status).toBe(409);
    const after = await callApi(api, 'GET', 'me/profile', alice.accessToken);
    expect(after.body).toMatchObject({ version: 1, firstName: 'Ada' });

    // Bob's profile is untouched by Alice's save.
    expect((await callApi(api, 'GET', 'me/profile', bob.accessToken)).body.version).toBe(0);
  });

  it('saves search settings', async () => {
    const res = await callApi(api, 'PUT', 'me/preferences/search', alice.accessToken, {
      version: 0,
      workplace: ['remote'],
      minSalary: { amount: 4500000, currency: 'INR', period: 'year' },
      // #1036
      excludeCompanies: ['Example Corp', 'example corp'],
      postedWithin: 'week',
      payStatedOnly: true,
    });
    expect(res.status).toBe(200);
    const got = await callApi(api, 'GET', 'me/preferences/search', alice.accessToken);
    expect(got.body).toMatchObject({
      version: 1,
      workplace: ['remote'],
      excludeCompanies: ['Example Corp'],
      postedWithin: 'week',
      payStatedOnly: true,
    });
  });

  it('manages roles, and nobody else can change them', async () => {
    const created = await callApi(api, 'POST', 'me/roles', alice.accessToken, {
      title: 'Backend Engineer',
    });
    expect(created.status).toBe(201);
    const { roleId } = created.body;

    const asBob = { title: 'Hijacked', version: 1 };
    expect((await callApi(api, 'PUT', `me/roles/${roleId}`, bob.accessToken, asBob)).status).toBe(
      404,
    );
    expect((await callApi(api, 'DELETE', `me/roles/${roleId}`, bob.accessToken)).status).toBe(404);
    expect((await callApi(api, 'GET', 'me/roles', bob.accessToken)).body.roles).toEqual([]);

    const updated = await callApi(api, 'PUT', `me/roles/${roleId}`, alice.accessToken, {
      title: 'Staff Engineer',
      version: 1,
    });
    expect(updated.body).toMatchObject({ roleId, title: 'Staff Engineer', version: 2 });
    expect((await callApi(api, 'DELETE', `me/roles/${roleId}`, alice.accessToken)).status).toBe(
      204,
    );
    expect((await callApi(api, 'GET', 'me/roles', alice.accessToken)).body.roles).toEqual([]);
  });
});

describe('application answers (#53, deployed)', () => {
  it('saves the answers beside the profile, versioned, and keeps users apart', async () => {
    expect((await callApi(api, 'GET', 'me/applicant', alice.accessToken)).body).toEqual({
      version: 0,
      workAuthorization: [],
      workSetups: [],
    });
    const answers = {
      workAuthorization: [{ country: 'US', authorized: true, needsSponsorship: false }],
      noticePeriodDays: 14,
      expectedSalary: { min: 150000, currency: 'USD', period: 'year' },
      workSetups: ['remote'],
      over18: true,
      heardAbout: 'company_website',
    };
    const saved = await callApi(api, 'PUT', 'me/applicant', alice.accessToken, {
      version: 0,
      ...answers,
    });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ version: 1, ...answers });
    const stale = await callApi(api, 'PUT', 'me/applicant', alice.accessToken, { version: 0 });
    expect(stale.status).toBe(409);
    expect((await callApi(api, 'GET', 'me/applicant', alice.accessToken)).body).toMatchObject({
      version: 1,
      ...answers,
    });
    expect((await callApi(api, 'GET', 'me/applicant', bob.accessToken)).body.version).toBe(0);
  });

  it('adds new answers to your questions once each, edits them at the version read, and keeps users apart (#119)', async () => {
    expect((await callApi(api, 'GET', 'me/questions', alice.accessToken)).body).toEqual({
      version: 0,
      entries: [],
    });
    const added = await callApi(api, 'POST', 'me/questions/answers', alice.accessToken, {
      answers: [{ question: 'Why do you want to work here?', answer: 'The mission.' }],
    });
    expect(added.status).toBe(200);
    expect(added.body).toMatchObject({ version: 1, skipped: [], full: [] });
    // Asked again, however worded: kept as it was.
    const again = await callApi(api, 'POST', 'me/questions/answers', alice.accessToken, {
      answers: [{ question: 'WHY do you want to work here (optional)', answer: 'Other' }],
    });
    expect(again.body).toMatchObject({
      version: 1,
      skipped: ['WHY do you want to work here (optional)'],
    });
    const [entry] = added.body.entries;
    const edited = await callApi(api, 'PUT', 'me/questions', alice.accessToken, {
      version: 1,
      entries: [{ id: entry.id, question: entry.question, answer: 'The team.' }],
    });
    expect(edited.status).toBe(200);
    expect(edited.body.entries).toMatchObject([{ id: entry.id, answer: 'The team.' }]);
    const stale = await callApi(api, 'PUT', 'me/questions', alice.accessToken, {
      version: 1,
      entries: [],
    });
    expect(stale.status).toBe(409);
    expect((await callApi(api, 'GET', 'me/questions', bob.accessToken)).body).toEqual({
      version: 0,
      entries: [],
    });
  });

  it('saves voluntary answers through KMS and reads them back only for their user', async () => {
    expect((await callApi(api, 'GET', 'me/voluntary', alice.accessToken)).body).toEqual({
      version: 0,
      gender: 'decline',
      hispanicLatino: 'decline',
      race: 'decline',
      veteran: 'decline',
      disability: 'decline',
    });
    const answers = {
      gender: 'non_binary',
      hispanicLatino: 'no',
      race: 'native_hawaiian_pacific_islander',
      veteran: 'not_protected',
      disability: 'decline',
    };
    const saved = await callApi(api, 'PUT', 'me/voluntary', alice.accessToken, {
      version: 0,
      ...answers,
    });
    expect(saved.status).toBe(200);
    expect(saved.body).toEqual({ version: 1, ...answers });
    expect((await callApi(api, 'GET', 'me/voluntary', alice.accessToken)).body).toEqual({
      version: 1,
      ...answers,
    });
    expect(
      (await callApi(api, 'PUT', 'me/voluntary', alice.accessToken, { version: 0, ...answers }))
        .status,
    ).toBe(409);
    expect((await callApi(api, 'GET', 'me/voluntary', bob.accessToken)).body.version).toBe(0);
    // That only ciphertext is stored is unit-tested (repository + store): the CI role may not
    // read `users`, by design (cicd-stack testDataStatement).
  });

  it('fills in only the details the profile has none of, and keeps the rest as they are (#118)', async () => {
    // Bob has a profile with a LinkedIn link; Alice's answers above are left alone.
    const made = await callApi(api, 'PUT', 'me/profile', bob.accessToken, {
      version: 0,
      firstName: 'Bob',
      lastName: 'B',
      links: { linkedin: 'https://www.linkedin.com/in/bob', other: [] },
    });
    expect(made.status).toBe(200);
    const filled = await callApi(api, 'POST', 'me/profile/fill-ins', bob.accessToken, {
      preferredName: 'Bobby',
      links: {
        linkedin: 'https://www.linkedin.com/in/someone-else',
        github: 'https://github.com/bob',
      },
      pronouns: 'he/him',
    });
    expect(filled.status).toBe(200);
    expect(filled.body).toEqual({
      saved: ['preferredName', 'links.github', 'pronouns'],
      kept: ['links.linkedin'],
      needsProfile: [],
      failed: [],
    });
    const profile = (await callApi(api, 'GET', 'me/profile', bob.accessToken)).body;
    expect(profile).toMatchObject({
      preferredName: 'Bobby',
      links: { linkedin: 'https://www.linkedin.com/in/bob', github: 'https://github.com/bob' },
    });
    expect((await callApi(api, 'GET', 'me/applicant', bob.accessToken)).body).toMatchObject({
      pronouns: 'he/him',
    });
    // Self-ID through the deployed KMS store: saved while never saved, then read back.
    const selfId = await callApi(api, 'POST', 'me/profile/fill-ins', bob.accessToken, {
      voluntary: { veteran: 'not_protected' },
    });
    expect(selfId.body).toMatchObject({ saved: ['voluntary.veteran'] });
    expect((await callApi(api, 'GET', 'me/voluntary', bob.accessToken)).body).toMatchObject({
      version: 1,
      veteran: 'not_protected',
      gender: 'decline',
    });
  });
});
