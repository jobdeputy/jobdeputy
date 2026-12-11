import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createClassifier } from '../src/classify/classify.js';
import type { CountryPack } from '../src/classify/packs/country.js';
import {
  COUNTRY_PACKS,
  countryPack,
  isCountryPlace,
  readJobPay,
  readJobPlaces,
  readPlace,
  readWorkplaceDescription,
  readWorkplaceField,
} from '../src/classify/packs/index.js';
import { MAX_PAY_TEXT, readPay } from '../src/classify/packs/pay.js';
import { cityRows, createPlaceReader } from '../src/classify/packs/places.js';
import { VISIT_TIME_ZONES } from '../src/plan.js';
import {
  GB_PLACES,
  IN_PLACES,
  LAST_PAY,
  LAST_PLACES,
  LAST_WORKPLACE,
  PAY_CASES,
  type PlaceCase,
  REVIEW_PAY,
  REVIEW_PLACES,
  REVIEW_WORKPLACE,
  TITLE_PARTS,
  US_PLACES,
  WORKPLACE_CASES,
} from './classify-country-cases.js';

const placeCases = (cases: readonly PlaceCase[]) => cases.map((one) => [one.text, one] as const);

describe('the country packs (#378)', () => {
  it('are registered: the US, the UK and India, each once', () => {
    expect(COUNTRY_PACKS.map((pack) => pack.country)).toEqual(['US', 'GB', 'IN']);
    expect(countryPack('gb')?.currency).toBe('GBP');
    expect(countryPack('FR')).toBeUndefined();
  });

  it('name the time zone the planner reads each country’s visits in', () => {
    for (const pack of COUNTRY_PACKS) {
      expect(VISIT_TIME_ZONES[pack.country], pack.country).toBe(pack.timeZone);
    }
  });

  it('each have a legal note and their own currency', () => {
    for (const pack of COUNTRY_PACKS) {
      expect(pack.legalNote.length, pack.country).toBeGreaterThan(40);
      expect(pack.money.own, pack.country).toContain(pack.currency);
    }
  });

  // The notes are draft wording, not approved for display: nothing outside the packs reads them.
  it('keep their legal notes to themselves', () => {
    const root = fileURLToPath(new URL('../../../', import.meta.url));
    const sources: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
        const path = `${dir}/${entry.name}`;
        if (entry.isDirectory()) {
          if (!/^(?:node_modules|dist|cdk\.out|coverage|\..*)$/.test(entry.name)) walk(path);
        } else if (/\.(?:ts|tsx|js|mjs)$/.test(entry.name)) {
          sources.push(path);
        }
      }
    };
    for (const dir of ['apps', 'packages', 'infra']) walk(dir);
    // The search itself must have found the packs, or it proves nothing.
    expect(sources).toContain('packages/catalog/src/classify/packs/country.ts');
    const readers = sources
      .filter((file) => !file.startsWith('packages/catalog/src/classify/packs/'))
      .filter((file) => !file.startsWith('packages/catalog/test/classify-country'))
      .filter((file) => readFileSync(join(root, file), 'utf8').includes('legalNote'));
    expect(readers).toEqual([]);
  });

  it('name only regions they have, and list a city in a region once', () => {
    for (const pack of COUNTRY_PACKS) {
      const regions = new Set(pack.regions.map((region) => region.id));
      const seen = new Set<string>();
      for (const [name, region] of cityRows(pack)) {
        expect(regions.has(region as string), `${pack.country}: ${name} in ${region}`).toBe(true);
        const key = `${name}|${region}`;
        expect(seen.has(key), key).toBe(false);
        seen.add(key);
      }
    }
  });

  it('refuse a pack whose city names a region it does not have', () => {
    const us = countryPack('US') as CountryPack;
    expect(() => createPlaceReader([{ ...us, cities: 'Atlantis|ZZ' }])).toThrow(
      'The US pack: Atlantis names a region it does not have: ZZ',
    );
  });

  it('are small: states and regions, metro areas and the larger cities', () => {
    const counts = COUNTRY_PACKS.map((pack) => cityRows(pack).length);
    for (const count of counts) expect(count).toBeLessThan(300);
  });
});

describe('places', () => {
  it.each(placeCases(US_PLACES))('US: %s', (text, one) => {
    expect(readPlace(text), one.why).toEqual(one.place ?? undefined);
  });
  it.each(placeCases(GB_PLACES))('UK: %s', (text, one) => {
    expect(readPlace(text), one.why).toEqual(one.place ?? undefined);
  });
  it.each(placeCases(IN_PLACES))('India: %s', (text, one) => {
    expect(readPlace(text), one.why).toEqual(one.place ?? undefined);
  });
  it.each(placeCases([...REVIEW_PLACES, ...LAST_PLACES]))('review: %s', (text, one) => {
    expect(readPlace(text), one.why).toEqual(one.place ?? undefined);
  });

  it('reads several places in one text, each alone', () => {
    const job = readJobPlaces([{ text: 'New York, NY; London, UK | Bangalore or Cambridge' }]);
    expect(job.countries).toEqual(['GB', 'IN', 'US']);
  });

  it('gives one location for each place in one field', () => {
    const job = readJobPlaces([{ text: 'New York, NY; London, UK; Bangalore, India' }]);
    expect(job.locations.map(({ country, region, city }) => [country, region, city])).toEqual([
      ['US', 'NY', 'New York'],
      ['GB', 'England', 'London'],
      ['IN', 'Karnataka', 'Bengaluru'],
    ]);
  });

  it('keeps every part of a field, a part no pack knows as its text alone', () => {
    const job = readJobPlaces([{ text: 'New York, NY; London, UK; Berlin, Germany' }]);
    expect(job.locations).toEqual([
      { text: 'New York, NY', city: 'New York', region: 'NY', country: 'US' },
      { text: 'London, UK', city: 'London', region: 'England', country: 'GB' },
      { text: 'Berlin, Germany' },
    ]);
    expect(job.countries).toEqual(['GB', 'US']);
    expect(job.remoteCountries).toEqual([]);
  });

  it('keeps a part repeated across a job’s places once', () => {
    const one = 'New York, NY; London, UK; Berlin, Germany';
    const job = readJobPlaces([
      ...Array.from({ length: 20 }, () => ({ text: one })),
      { text: 'Berlin, Germany; London, UK' },
    ]);
    expect(job.locations.map((place) => place.text)).toEqual([
      'New York, NY',
      'London, UK',
      'Berlin, Germany',
    ]);
    expect(job.countries).toEqual(['GB', 'US']);
  });

  it('gives a field of unknown parts one text-only place each, and no country', () => {
    expect(readJobPlaces([{ text: 'Berlin, Germany; Paris, France' }])).toEqual({
      locations: [{ text: 'Berlin, Germany' }, { text: 'Paris, France' }],
      countries: [],
      remoteCountries: [],
    });
  });

  it('keeps the unknown part beside one it knows, and its country alone', () => {
    const job = readJobPlaces([{ text: 'Remote - London, UK / Berlin, Germany' }]);
    expect(job.locations).toEqual([
      { text: 'London, UK', city: 'London', region: 'England', country: 'GB' },
      { text: 'Berlin, Germany' },
    ]);
    expect(job).toMatchObject({ countries: ['GB'], remoteCountries: ['GB'], workplace: 'remote' });
  });

  it('stores each part as the field wrote it, not as the workplace reader left it', () => {
    const texts = (text: string) => readJobPlaces([{ text }]).locations.map((one) => one.text);
    expect(texts('Remote - The Hague / London, UK')).toEqual(['The Hague', 'London, UK']);
    expect(texts('Hybrid - Bengaluru, IN / Pune')).toEqual(['Bengaluru, IN', 'Pune']);
    expect(texts('Hybrid - 3 days in office - London; Leeds')).toEqual(['London', 'Leeds']);
    expect(texts('Remote sites / London')).toEqual(['Remote sites', 'London']);
    expect(readJobPlaces([{ text: 'Hybrid - Bengaluru, IN / Pune' }]).countries).toEqual(['IN']);
  });

  it('keeps every whole place of a field longer than 200 characters', () => {
    const chicago = 'Chicago, IL; '.repeat(14);
    const lisbon = readJobPlaces([{ text: `${chicago}Lisbon, Portugal; Dublin` }]);
    expect(lisbon.locations.map((one) => one.text)).toEqual([
      'Chicago, IL',
      'Lisbon, Portugal',
      'Dublin',
    ]);
    const remote = readJobPlaces([{ text: `Remote - US; ${chicago}Tallinn, Estonia` }]);
    expect(remote.locations.map((one) => one.text)).toEqual([
      'US',
      'Chicago, IL',
      'Tallinn, Estonia',
    ]);
    expect(remote).toMatchObject({
      countries: ['US'],
      remoteCountries: ['US'],
      workplace: 'remote',
    });
  });

  it('drops only the part that runs past the 1,000 characters read', () => {
    const parts = Array.from({ length: 11 }, (_, i) => `Place ${i} ${'x'.repeat(85)}`);
    const got = readJobPlaces([{ text: parts.join('; ') }]).locations.map((one) => one.text);
    expect(got).toEqual(parts.slice(0, 10));
  });

  it('keeps no part that is only a postcode or a street address', () => {
    const job = readJobPlaces([{ text: 'London, UK; EC1A 1BB; 12 Example Street; 94105' }]);
    expect(job.locations).toEqual([
      { text: 'London, UK', city: 'London', region: 'England', country: 'GB' },
    ]);
  });

  it('stores a place met before in any of the job’s places once', () => {
    const job = readJobPlaces([
      { text: 'London, UK' },
      { text: 'London, UK; Berlin, Germany' },
      { text: 'Berlin, Germany' },
    ]);
    expect(job.locations.map((one) => one.text)).toEqual(['London, UK', 'Berlin, Germany']);
    expect(job.countries).toEqual(['GB']);
  });

  it('reads nothing from a text too long to be a place', () => {
    expect(readPlace(`London ${'x'.repeat(300)}`)).toBeUndefined();
  });
});

describe('the classifier core’s isPlace', () => {
  it.each(TITLE_PARTS.map((one) => [one.text, one.isPlace] as const))('%s: %s', (text, want) => {
    expect(isCountryPlace(text)).toBe(want);
  });

  it('takes the place out of a title', () => {
    const classify = createClassifier({ isPlace: isCountryPlace });
    const plain = classify({ title: 'Software Engineer' });
    expect(classify({ title: 'Software Engineer - Bangalore' }).occ).toEqual(plain.occ);
    expect(classify({ title: 'Software Engineer (Gurgaon)' }).occ).toEqual(plain.occ);
    expect(classify({ title: 'Software Engineer, Greater London' }).occ).toEqual(plain.occ);
  });

  // A limit of the core: it asks `isPlace` of a whole part of the title, so a place inside a
  // part, with no mark before it, goes only when it is the job's own (`locations`). The
  // title then comes out by its closest match, at lower confidence.
  it.fails.each(['Software Engineer Bangalore', 'Software Engineer in Bengaluru'])(
    'a known limit: %s',
    (title) => {
      const classify = createClassifier({ isPlace: isCountryPlace });
      expect(classify({ title }).occ).toEqual(classify({ title: 'Software Engineer' }).occ);
    },
  );
});

describe('pay', () => {
  it.each([...PAY_CASES, ...REVIEW_PAY, ...LAST_PAY].map((one) => [one.text, one] as const))(
    '%s',
    (text, one) => {
      expect(readPay(text, COUNTRY_PACKS, one.countries), one.why).toEqual(one.pay ?? undefined);
    },
  );

  it('is read for a job through readJobPay, with the job’s countries', () => {
    expect(readJobPay('Salary: $100,000', ['US'])).toEqual({
      min: 100_000,
      currency: 'USD',
      period: 'year',
    });
  });

  it('reads only the first 100,000 characters', () => {
    const late = `${'x '.repeat(MAX_PAY_TEXT / 2)}Salary: £45,000 pa`;
    expect(readPay(late, COUNTRY_PACKS, ['GB'])).toBeUndefined();
  });

  it('takes time in proportion to a long, hostile text', () => {
    const texts = [
      '1,'.repeat(50_000),
      '$1'.repeat(50_000),
      `${'9'.repeat(99_990)}£`,
      'Rs. 1, '.repeat(14_000),
      '₹ 1 lakh - '.repeat(9_000),
      'C$1 '.repeat(25_000),
      '1 - '.repeat(25_000),
      'bonus $1 '.repeat(11_000),
      '$1 CAD '.repeat(14_000),
    ];
    for (const text of texts) {
      const started = performance.now();
      readPay(text, COUNTRY_PACKS, ['IN']);
      expect(performance.now() - started, text.slice(0, 10)).toBeLessThan(500);
    }
  });
});

describe('workplace', () => {
  it.each(
    [...WORKPLACE_CASES, ...REVIEW_WORKPLACE, ...LAST_WORKPLACE].map(
      (one) => [one.source, one.text, one] as const,
    ),
  )('%s: %s', (source, text, one) => {
    const got = source === 'field' ? readWorkplaceField(text) : readWorkplaceDescription(text);
    expect(got.workplace).toBe(one.workplace ?? undefined);
    if (one.openTo !== undefined) {
      expect((got.openTo ?? []).map((place) => place.country)).toEqual(one.openTo);
    }
    if (one.places !== undefined && 'places' in got) expect(got.places).toEqual(one.places);
  });

  it('takes time in proportion to a long, hostile description', () => {
    const texts = [
      'remote '.repeat(15_000),
      '3 days '.repeat(15_000),
      'remote in the '.repeat(8_000),
    ];
    for (const text of texts) {
      const started = performance.now();
      readWorkplaceDescription(text);
      expect(performance.now() - started, text.slice(0, 10)).toBeLessThan(500);
    }
  });
});

describe('a job’s places', () => {
  it('trusts the feed’s country, and adds what the text says of the same country', () => {
    expect(readJobPlaces([{ text: 'Hyderabad', country: 'IN' }])).toEqual({
      locations: [{ text: 'Hyderabad', country: 'IN' }],
      countries: ['IN'],
      remoteCountries: [],
    });
    expect(readJobPlaces([{ text: 'Bangalore', country: 'IN' }]).locations).toEqual([
      { text: 'Bangalore', city: 'Bengaluru', region: 'Karnataka', country: 'IN' },
    ]);
  });

  it('keeps a remote job open only where its place says', () => {
    expect(readJobPlaces([{ text: 'Remote (US only)' }])).toMatchObject({
      countries: ['US'],
      remoteCountries: ['US'],
      workplace: 'remote',
    });
    expect(readJobPlaces([{ text: 'Remote - California' }])).toMatchObject({
      locations: [{ text: 'Remote - California', region: 'CA', country: 'US' }],
      remoteCountries: ['US'],
    });
    expect(readJobPlaces([{ text: 'Remote' }])).toEqual({
      locations: [{ text: 'Remote' }],
      countries: [],
      remoteCountries: [],
      workplace: 'remote',
    });
  });

  it('reads the description only for what the places leave open', () => {
    expect(
      readJobPlaces([{ text: 'Remote' }], {
        description: 'This role is remote within the UK.',
      }),
    ).toMatchObject({ countries: ['GB'], remoteCountries: ['GB'], workplace: 'remote' });
    expect(
      readJobPlaces([{ text: 'London' }], { workplace: 'onsite', description: 'Fully remote.' }),
    ).toMatchObject({ workplace: 'onsite', remoteCountries: [] });
    expect(
      readJobPlaces([{ text: 'London' }], { description: 'This is a fully remote role.' }),
    ).toMatchObject({ workplace: 'remote', countries: ['GB'], remoteCountries: ['GB'] });
  });

  it('gives no country for a place it is not sure of', () => {
    expect(
      readJobPlaces([{ text: 'Cambridge' }, { text: 'Multiple Locations' }]).countries,
    ).toEqual([]);
  });
});
