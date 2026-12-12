import type { Document } from '@jobdeputy/db';
import type { StructuredResume } from '@jobdeputy/shared';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import { type DocumentsDeps, route, SUGGESTIONS_WAIT_MS } from '../src/documents.js';
import { monthOf, placeOf, suggestionsFrom, yearsSince } from '../src/resume-suggestions.js';

const NOW = new Date('2026-12-11T12:00:00.000Z');

const RESUME: StructuredResume = {
  contact: {
    name: 'Alex Jordan Morgan',
    headline: 'Staff software engineer',
    email: 'alex@example.com',
    phone: '+1 206 555 0100',
    location: 'Seattle, WA, USA',
    links: ['https://linkedin.com/in/alex', 'https://github.com/alex', 'https://alex.dev'],
  },
  summary: 'Builds things.',
  skills: [
    { group: 'Languages', items: ['TypeScript', 'Go'] },
    { group: 'Cloud', items: ['AWS', 'typescript'] },
  ],
  experience: [
    {
      id: 'e1',
      employer: 'Acme Cloud',
      title: 'Staff engineer',
      start: 'Mar 2021',
      end: 'Present',
      bullets: ['Led the platform team.', 'Cut deploys to 6 minutes.'],
    },
    {
      id: 'e2',
      employer: 'Northwind',
      title: 'Engineer',
      start: '06/2015',
      end: '2021-02',
      bullets: [],
    },
  ],
  education: [
    {
      id: 'd1',
      school: 'University of Washington',
      degree: 'BSc',
      field: 'Computer Science',
      end: 'June 2015',
      details: [],
    },
  ],
  certifications: [],
  projects: [],
};

describe('monthOf (#479)', () => {
  it.each([
    ['Mar 2021', '2021-03'],
    ['March 2021', '2021-03'],
    ['03/2021', '2021-03'],
    ['3/2021', '2021-03'],
    ['2021-03', '2021-03'],
    ['2021', '2021-01'],
  ])('reads %s as %s', (text, month) => {
    expect(monthOf(text)).toBe(month);
  });

  it.each(['Present', 'current', 'Now', '', 'soon'])('reads %s as no month', (text) => {
    expect(monthOf(text)).toBeUndefined();
  });

  it('reads nothing from no text', () => {
    expect(monthOf(undefined)).toBeUndefined();
  });
});

describe('yearsSince (#479)', () => {
  it('counts whole years from the earliest start', () => {
    expect(yearsSince(['Mar 2021', '06/2015'], NOW)).toBe(11);
  });

  it('is undefined with no start it can read', () => {
    expect(yearsSince([undefined, 'Present'], NOW)).toBeUndefined();
  });

  it('never goes below 0 (a start in the future)', () => {
    expect(yearsSince(['2030'], NOW)).toBe(0);
  });
});

describe('placeOf (#479)', () => {
  it.each([
    ['Seattle, WA, USA', { city: 'Seattle', country: 'US' }],
    ['London, United Kingdom', { city: 'London', country: 'GB' }],
    ['Bengaluru, India', { city: 'Bengaluru', country: 'IN' }],
    ['Berlin, Germany', { city: 'Berlin' }],
    ['Remote', {}],
  ])('reads %s', (location, place) => {
    expect(placeOf(location)).toEqual(place);
  });

  it('reads nothing from no location', () => {
    expect(placeOf(undefined)).toEqual({});
  });
});

describe('suggestionsFrom (#479)', () => {
  const found = suggestionsFrom(RESUME, NOW);

  it('splits the name: the first word, then the rest', () => {
    expect(found.profile).toMatchObject({ firstName: 'Alex', lastName: 'Jordan Morgan' });
  });

  it('gives the contact, the place, the headline, and the years', () => {
    expect(found.profile).toMatchObject({
      email: 'alex@example.com',
      phone: '+1 206 555 0100',
      city: 'Seattle',
      country: 'US',
      headline: 'Staff software engineer',
      yearsExperience: 11,
    });
  });

  it('flattens the skills, each once whatever its case', () => {
    expect(found.profile.skills).toEqual(['TypeScript', 'Go', 'AWS']);
  });

  it('sorts the links by where they point', () => {
    expect(found.profile.links).toEqual({
      linkedin: 'https://linkedin.com/in/alex',
      github: 'https://github.com/alex',
      portfolio: 'https://alex.dev',
    });
  });

  it('gives each job with its months and its bullets as the description', () => {
    expect(found.experience).toEqual([
      {
        company: 'Acme Cloud',
        title: 'Staff engineer',
        start: '2021-03',
        description: 'Led the platform team.\nCut deploys to 6 minutes.',
      },
      { company: 'Northwind', title: 'Engineer', start: '2015-06', end: '2021-02' },
    ]);
  });

  it('gives each school with its degree and field, and its year', () => {
    expect(found.education).toEqual([
      { school: 'University of Washington', degree: 'BSc, Computer Science', end: '2015' },
    ]);
  });

  it('leaves out what the résumé does not say', () => {
    const bare = suggestionsFrom(
      { ...RESUME, contact: { name: 'Cher', links: [] }, experience: [], education: [] },
      NOW,
    );
    expect(bare.profile).toEqual({
      firstName: 'Cher',
      skills: ['TypeScript', 'Go', 'AWS'],
      links: {},
    });
  });
});

// The route: GET /me/profile/suggestions, from the documents API.

const ID = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D';
const OTHER = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2E';

function event(sub = 'user-a') {
  return {
    routeKey: 'GET /me/profile/suggestions',
    requestContext: {
      requestId: 'req-1',
      authorizer: { jwt: { claims: { sub, username: `${sub}-n` } } },
    },
    isBase64Encoded: false,
  } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;
}

const STRUCTURED = {
  s3Key: `derived/users/user-a/documents/${ID}/structured-e.json`,
  eTag: '"e"',
  promptVersion: 'structure-resume@v1',
  coverage: 0.9,
  rejections: 0,
  createdAt: '2026-12-11T11:58:00.000Z',
};

const doc = (over: Partial<Document> = {}): Document => ({
  userId: 'user-a',
  documentId: ID,
  type: 'document',
  kind: 'resume',
  origin: 'uploaded',
  title: 'cv',
  fileName: 'cv.pdf',
  mimeType: 'application/pdf',
  format: 'pdf',
  s3Key: `users/user-a/documents/${ID}/original`,
  status: 'ready',
  isDefault: true,
  version: 1,
  eTag: '"e"',
  parsed: { textS3Key: 'k', pageCount: 1, charCount: 10, noText: false, truncated: false },
  createdAt: '2026-12-11T11:55:00.000Z',
  updatedAt: '2026-12-11T11:58:00.000Z',
  schemaVersion: 1,
  ...over,
});

function deps(documents: Document[]) {
  const d = {
    audit: vi.fn(),
    newId: () => ID,
    now: () => NOW,
    isBeingDeleted: vi.fn(async () => false),
    presignUpload: vi.fn(),
    presignDownload: vi.fn(),
    deleteFiles: vi.fn(),
    readJson: vi.fn(async (): Promise<unknown> => RESUME),
    writeJson: vi.fn(),
    repo: {
      list: vi.fn(async () => documents),
      get: vi.fn(),
      create: vi.fn(),
      rename: vi.fn(),
      setDefault: vi.fn(),
      delete: vi.fn(),
      saveEditedStructured: vi.fn(),
    },
  };
  return d as unknown as typeof d & DocumentsDeps;
}

async function ask(documents: Document[]) {
  const d = deps(documents);
  const res = await route(event(), d);
  return { d, status: res.statusCode, body: JSON.parse(res.body ?? '{}') };
}

describe('GET /me/profile/suggestions (#479)', () => {
  it('is none with no résumé', async () => {
    expect((await ask([])).body).toEqual({ status: 'none' });
  });

  it.each(['pending', 'processing'] as const)('is reading while the file is %s', async (status) => {
    expect((await ask([doc({ status })])).body).toEqual({ status: 'reading' });
  });

  it.each(['rejected', 'failed'] as const)('is none for a %s file', async (status) => {
    expect((await ask([doc({ status })])).body).toEqual({ status: 'none' });
  });

  it('is reading while a ready file is still being read, then none', async () => {
    const justReady = doc({ updatedAt: new Date(NOW.getTime() - 60_000).toISOString() });
    expect((await ask([justReady])).body).toEqual({ status: 'reading' });
    const longReady = doc({
      updatedAt: new Date(NOW.getTime() - SUGGESTIONS_WAIT_MS - 1).toISOString(),
    });
    expect((await ask([longReady])).body).toEqual({ status: 'none' });
  });

  it('is none at once for a file with no text', async () => {
    const noText = doc({
      parsed: { textS3Key: 'k', pageCount: 1, charCount: 0, noText: true, truncated: false },
    });
    expect((await ask([noText])).body).toEqual({ status: 'none' });
  });

  it('gives what the résumé says, with where to save edits back', async () => {
    const { body, status, d } = await ask([doc({ structured: STRUCTURED })]);
    expect(status).toBe(200);
    expect(d.readJson).toHaveBeenCalledWith(STRUCTURED.s3Key);
    expect(body).toMatchObject({
      status: 'ready',
      documentId: ID,
      savedAt: STRUCTURED.createdAt,
      profile: { firstName: 'Alex', lastName: 'Jordan Morgan', country: 'US' },
    });
    expect(body.experience).toHaveLength(2);
  });

  it('never reads a copy made from an earlier file', async () => {
    const stale = doc({ structured: { ...STRUCTURED, eTag: '"old"' } });
    const { body, d } = await ask([stale]);
    expect(d.readJson).not.toHaveBeenCalled();
    expect(body).toEqual({ status: 'reading' });
  });

  it('reads the default résumé over a newer one, and never a generated version', async () => {
    const newer = doc({
      documentId: OTHER,
      isDefault: false,
      createdAt: '2026-12-11T11:59:00.000Z',
      status: 'processing',
    });
    const generated = doc({
      documentId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2F',
      origin: 'generated' as Document['origin'],
      isDefault: false,
      createdAt: '2026-12-11T11:59:30.000Z',
    });
    const { body } = await ask([newer, generated, doc({ structured: STRUCTURED })]);
    expect(body).toMatchObject({ status: 'ready', documentId: ID });
  });
});
