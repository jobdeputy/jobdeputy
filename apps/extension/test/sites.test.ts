import { broughtCompanyKey } from '@jobdeputy/shared/brought-job';
import { describe, expect, it, vi } from 'vitest';
import {
  ashbyPosting,
  confirmationOf,
  jobIdFor,
  leverConfirmation,
  leverPosting,
  postingOf,
  smartRecruitersPosting,
} from '../src/fill/posting.ts';
import { answerFor, type Question, type Want } from '../src/greenhouse/answers.ts';
import { contentPosting } from '../src/messages.ts';
import { siteAt } from '../src/sites/index.ts';
import {
  chromeRegistry,
  type Registry,
  SITES_SCRIPT_FILE,
  syncSiteScripts,
} from '../src/sites/register.ts';
import { fillData } from './greenhouse-data.ts';

const ID = '7a1d8c2e-0b3f-4c5d-9e6f-1a2b3c4d5e6f';

describe('Lever and Ashby postings, as the crawl names them (#54, decision 0020)', () => {
  it("reads Lever's form, on its US and EU hosts", () => {
    expect(leverPosting(`https://jobs.lever.co/Acme/${ID}/apply?lever-source=x`)).toEqual({
      companyKey: 'lever:acme',
      postingId: ID,
    });
    expect(leverPosting(`https://jobs.eu.lever.co/acme/${ID}/apply`)).toEqual({
      companyKey: 'lever:eu:acme',
      postingId: ID,
    });
  });

  it("reads Ashby's posting and its form tab", () => {
    for (const address of [
      `https://jobs.ashbyhq.com/Acme/${ID}`,
      `https://jobs.ashbyhq.com/acme/${ID}/application?embed=js`,
    ]) {
      expect(ashbyPosting(address), address).toEqual({ companyKey: 'ashby:acme', postingId: ID });
    }
  });

  it("reads SmartRecruiters' form as the employer's brought jobs are kept (#553)", () => {
    const form = 'https://jobs.smartrecruiters.com/oneclick-ui/company';
    expect(smartRecruitersPosting(`${form}/Visa/publication/${ID}?dcr_ci=Visa`)).toEqual({
      companyKey: broughtCompanyKey('Visa'),
      postingId: ID,
    });
    // Two readings of one name: "ServiceNow", or "Western Digital".
    expect(postingOf(`${form}/WesternDigital/publication/${ID}`)).toEqual({
      companyKey: 'name:westerndigital',
      orCompanyKey: broughtCompanyKey('Western Digital'),
      postingId: ID,
    });
  });

  it('is null anywhere else', () => {
    for (const address of [
      undefined,
      'not a url',
      `http://jobs.lever.co/acme/${ID}/apply`,
      `https://jobs.lever.co:8443/acme/${ID}/apply`,
      `https://jobs.lever.co.evil.test/acme/${ID}/apply`,
      // A Lever posting's description, not its form.
      `https://jobs.lever.co/acme/${ID}`,
      'https://jobs.lever.co/acme/123/apply',
      `https://jobs.lever.co/acme/${ID}/apply/extra`,
      `https://jobs.lever.co/-acme/${ID}/apply`,
      `https://jobs.ashbyhq.com/acme/${ID}/other`,
      'https://jobs.ashbyhq.com/acme',
      `https://jobs.ashbyhq.com/acme/${ID}/application/extra`,
      // A SmartRecruiters posting's description, not its form.
      'https://jobs.smartrecruiters.com/Acme/744000147841209-engineer',
      'https://jobs.smartrecruiters.com/oneclick-ui/company/Acme/publication/123',
      `https://jobs.smartrecruiters.com/oneclick-ui/company/-acme/publication/${ID}`,
      `https://jobs.smartrecruiters.com/oneclick-ui/company/Acme/publication/${ID}/extra`,
      `https://www.smartr.me/oneclick-ui/company/Acme/publication/${ID}`,
    ]) {
      expect(postingOf(address), String(address)).toBeNull();
    }
  });

  it("names the job as the crawl does: the board's key and the posting's ID", async () => {
    const posting = leverPosting(`https://jobs.lever.co/acme/${ID}/apply`);
    expect(posting && (await jobIdFor(posting))).toMatch(/^[0-9a-f]{32}$/);
  });

  it("reads Lever's page after a submit as the posting it confirms", () => {
    expect(leverConfirmation(`https://jobs.lever.co/acme/${ID}/thanks`)).toEqual({
      companyKey: 'lever:acme',
      postingId: ID,
    });
    expect(confirmationOf(`https://jobs.lever.co/acme/${ID}/apply`)).toBeNull();
    expect(confirmationOf(`https://jobs.ashbyhq.com/acme/${ID}/application`)).toBeNull();
  });

  it('finds the site an address is on', () => {
    expect(siteAt(`https://jobs.eu.lever.co/acme/${ID}/apply`)?.id).toBe('lever');
    expect(siteAt('https://jobs.ashbyhq.com/acme')?.id).toBe('ashby');
    expect(siteAt('https://jobs.smartrecruiters.com/Acme')?.id).toBe('smartrecruiters');
    expect(siteAt('https://job-boards.greenhouse.io/acme/jobs/1')).toBeNull();
  });

  it("answers a content script on a Lever or Ashby form, from Chrome's address only", () => {
    const tab = { url: `https://jobs.lever.co/acme/${ID}/apply` };
    expect(contentPosting({ id: 'ext', frameId: 0, tab }, 'ext')?.companyKey).toBe('lever:acme');
    // In a company site's frame: the frame's own address.
    const embed = `https://jobs.ashbyhq.com/acme/${ID}/application?embed=js`;
    expect(
      contentPosting(
        { id: 'ext', frameId: 3, url: embed, tab: { url: 'https://acme.test/jobs' } },
        'ext',
      )?.companyKey,
    ).toBe('ashby:acme');
  });
});

describe('the job sites the person turned on (#54, decision 0020)', () => {
  function fake(granted: string[], registered: string[] = []) {
    const state = { registered: [...registered] };
    const registry: Registry = {
      granted: async (origins) => origins.every((origin) => granted.includes(origin)),
      registered: async () => state.registered,
      register: vi.fn(async (matches: string[]) => {
        state.registered = [...matches];
      }),
      unregister: vi.fn(async () => {
        state.registered = [];
      }),
    };
    return { registry, state };
  }

  it("registers the sites' script for exactly the hosts granted", async () => {
    const { registry, state } = fake(['https://jobs.lever.co/*', 'https://jobs.eu.lever.co/*']);
    await syncSiteScripts(registry);
    expect(state.registered).toEqual(['https://jobs.lever.co/*', 'https://jobs.eu.lever.co/*']);
  });

  it('never registers it on a site only half granted, and drops it when nothing is', async () => {
    const half = fake(['https://jobs.lever.co/*'], ['https://jobs.ashbyhq.com/*']);
    await syncSiteScripts(half.registry);
    expect(half.state.registered).toEqual([]);
    expect(half.registry.register).not.toHaveBeenCalled();
  });

  it('leaves it be when it already matches the grants', async () => {
    const { registry } = fake(['https://jobs.ashbyhq.com/*'], ['https://jobs.ashbyhq.com/*']);
    await syncSiteScripts(registry);
    expect(registry.unregister).not.toHaveBeenCalled();
    expect(registry.register).not.toHaveBeenCalled();
  });

  it("registers through Chrome's scripting, in every frame, kept across sessions", async () => {
    const registerContentScripts = vi.fn(async () => undefined);
    const registry = chromeRegistry({
      permissions: { contains: async () => true },
      scripting: {
        getRegisteredContentScripts: async () => [],
        registerContentScripts,
        unregisterContentScripts: async () => undefined,
      },
    });
    await registry.register(['https://jobs.ashbyhq.com/*']);
    expect(registerContentScripts).toHaveBeenCalledWith([
      expect.objectContaining({
        js: [SITES_SCRIPT_FILE],
        matches: ['https://jobs.ashbyhq.com/*'],
        allFrames: true,
        persistAcrossSessions: true,
      }),
    ]);
  });
});

const text = (id: string, label = id): Question => ({ id, label, kind: 'text' });
const choice = (id: string, label = id): Question => ({ id, label, kind: 'choice' });
const picked = (want: Want | null, options: string[]) => {
  if (want?.kind !== 'choice') return null;
  const index = want.pick(options);
  return index === null ? null : (options[index] ?? null);
};

describe("Lever's and Ashby's questions (#54)", () => {
  const data = fillData();

  it('a full name from the first and last names, both saved', () => {
    const want = answerFor(text('full_name', 'Full name'), data);
    expect(want).toEqual({ kind: 'text', value: 'Sam Example' });
    const half = fillData({ person: { ...data.person, lastName: undefined } });
    expect(answerFor(text('full_name', 'Full name'), half)).toBeNull();
  });

  it('a race list naming Hispanic or Latino with each race', () => {
    const options = [
      'Hispanic or Latino',
      'White (Not Hispanic or Latino)',
      'Asian (Not Hispanic or Latino)',
      'Decline to self-identify',
    ];
    expect(picked(answerFor(choice('race_survey', 'Race'), data), options)).toBe(
      'Asian (Not Hispanic or Latino)',
    );
    const hispanic = fillData({ voluntary: { ...data.voluntary, hispanicLatino: 'yes' } });
    expect(picked(answerFor(choice('race_survey', 'Race'), hispanic), options)).toBe(
      'Hispanic or Latino',
    );
    // Not saved whether Hispanic: "Asian (Not Hispanic or Latino)" would say more than is known.
    const unknown = fillData({ voluntary: { race: 'asian' } });
    expect(picked(answerFor(choice('race_survey', 'Race'), unknown), options)).toBeNull();
  });

  it('"I do not want to answer" is a decline', () => {
    const options = [
      'Yes, I have a disability, or have had one in the past',
      'No, I do not have a disability and have not had one in the past',
      'I do not want to answer',
    ];
    expect(picked(answerFor(choice('disability_status', 'Disability status'), data), options)).toBe(
      'I do not want to answer',
    );
  });

  it('an authorization yes that says no sponsorship is needed, or the one that says it is', () => {
    const options = [
      'Yes, and I will not require sponsorship now or in the future',
      'Yes, but I will require sponsorship now or in the future to maintain work authorization',
      'No, I am not currently authorized to work in this location',
    ];
    const q = choice('path:x', 'Are you legally authorized to work in this location?');
    expect(picked(answerFor(q, data), options)).toBe(options[0]);
    const needs = fillData({
      applicant: {
        ...data.applicant,
        workAuthorization: [{ country: 'US', authorized: true, needsSponsorship: true }],
      },
    });
    expect(picked(answerFor(q, needs), options)).toBe(options[1]);
  });

  it('never answers "How do you pronounce your name?" with pronouns', () => {
    expect(
      answerFor(text('name:x', 'Name Pronunciation | How do you pronounce your name?'), data),
    ).toBeNull();
    expect(answerFor(text('name:y', 'Pronouns:'), data)).toEqual({
      kind: 'text',
      value: 'they/them',
    });
  });

  it("searches the person's city, and their country when a city lists nothing", () => {
    const person = {
      ...data.person,
      location: { city: 'San Francisco', region: 'CA', country: 'US' },
    };
    const want = answerFor(choice('candidate-location', 'Location'), fillData({ person }));
    expect(want?.kind === 'search' && want.term).toBe('San Francisco');
    const instead = want?.kind === 'search' ? want.instead : undefined;
    expect(instead?.term).toBe('United States');
    const countries = ['United States Minor Outlying Islands', 'United States'];
    expect(instead && countries[instead.pick(countries) ?? -1]).toBe('United States');
  });
});
