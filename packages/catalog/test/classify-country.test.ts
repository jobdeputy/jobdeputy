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
import { payNote } from '../src/classify/packs/pay-notes.js';
import { cityRows, createPlaceReader, tidyPart } from '../src/classify/packs/places.js';
import { US_TOWNS } from '../src/classify/packs/us-towns.js';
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

  // Approved for display by the maintainer on 2026-12-11, exactly as written. A change to these
  // words needs the maintainer's approval again; then change the pack and this test together.
  it('keep the legal notes the maintainer approved, word for word', () => {
    expect(Object.fromEntries(COUNTRY_PACKS.map((pack) => [pack.country, pack.legalNote]))).toEqual(
      {
        US: 'Pay is shown as the employer posted it, in US dollars, and is not checked or converted. Several states and cities require a pay range in a job posting; whether a posting meets them is for the employer.',
        GB: 'Pay is shown as the employer posted it, in pounds before tax, and is not checked or converted. A day rate is for a contract, not a salary.',
        IN: 'Pay is shown as the employer posted it, in rupees, and is not checked or converted. A figure given as CTC or LPA is the cost to the company for a year, which is more than the take-home pay.',
      },
    );
  });

  it('give pay the note of its own currency, and none to a currency no pack has (#1020)', () => {
    for (const pack of COUNTRY_PACKS) expect(payNote(pack.currency)).toBe(pack.legalNote);
    expect(payNote('EUR')).toBeUndefined();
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
  it('tidies a part’s marks, in a time that does not grow with the square of them', () => {
    expect(tidyPart(', - London, UK –')).toBe('London, UK');
    expect(tidyPart('Washington, D.C. -')).toBe('Washington, D.C.');
    expect(tidyPart('Washington, D.C...')).toBe('Washington, D.C.');
    expect(tidyPart('Austin, Tex..')).toBe('Austin, Tex');
    expect(tidyPart(' -.')).toBe('');
    // The pattern this was (CodeQL #39) takes over a minute here: the test's own timeout fails it.
    const row = `Austin${'-'.repeat(200_000)}a`;
    expect(tidyPart(row)).toBe(row);
  });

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

  it('reads a town beside its own state’s code when no town of the other country has its name (#1196)', () => {
    for (const [text, region] of [
      ['Hawthorne, CA', 'CA'],
      ['Redlands, CA', 'CA'],
      ['Littleton, CO', 'CO'],
      ['Woodinville, WA', 'WA'],
      ['Highland Park, IL', 'IL'],
      ['South Bend, IN', 'IN'],
      ['Coeur d’Alene, ID', 'ID'],
    ] as const) {
      expect(readPlace(text), text).toEqual({ country: 'US', region });
    }
    for (const text of [
      // Canada's, Germany's and Australia's too, or theirs alone.
      ...['Waterloo, CA', 'Toronto, CA', 'Concord, CA', 'Ontario, CA', 'Windsor, CA'],
      ...['Stuttgart, DE', 'Munich, DE', 'Perth, WA', 'Auburn, WA'],
      // Another state's town, and the town alone.
      ...['Hawthorne, CO', 'Hawthorne', 'Redlands'],
    ]) {
      expect(readPlace(text), text).toBeUndefined();
    }
    expect(isCountryPlace('Hawthorne')).toBe(false);
  });

  it('reads every town of the list beside its code (#1196)', () => {
    for (const [region, names] of Object.entries(US_TOWNS)) {
      for (const name of names.split('|').map((one) => one.trim())) {
        if (name === '') continue;
        expect(readPlace(`${name}, ${region}`), `${name}, ${region}`).toEqual({
          country: 'US',
          region,
        });
      }
    }
    expect(readPlace('Kent, WA, United States')).toEqual({ country: 'US', region: 'WA' });
    expect(readPlace('Kent, UK')).toMatchObject({ country: 'GB' });
    expect(readPlace('Arlington, Washington')).toEqual({ country: 'US' });
  });

  it('reads a list of places with only commas between them (#1198)', () => {
    const places = (text: string) =>
      readWorkplaceField(text).places.map((one) =>
        [one.country, one.region, one.city].filter((word) => word !== undefined).join('/'),
      );
    const SF = 'US/CA/San Francisco';
    const NYC = 'US/NY/New York';
    const LONDON = 'GB/England/London';
    for (const [text, expected] of [
      ['San Francisco, New York City, Seattle', [SF, NYC, 'US/WA/Seattle']],
      ['San Francisco, New York, Chicago', [SF, NYC, 'US/IL/Chicago']],
      ['NY, US, CA, US, IL, US - Remote', ['US/NY', 'US/CA', 'US/IL']],
      [
        'Redwood City, CA, United States, San Francisco, CA, United States',
        ['US/CA/Redwood City', SF],
      ],
      ['Stamford, CT and New York, NY', ['US/CT/Stamford', NYC]],
      ['Washington, DC, New York', ['US/DC/Washington', NYC]],
      ['California, Texas, Florida', ['US/CA', 'US/TX', 'US/FL']],
      ['Chicago, London, New York City', ['US/IL/Chicago', LONDON, NYC]],
      ['US, London', ['US', LONDON]],
      ['US, UK - India', ['US', 'GB', 'IN']],
      ['Boston, MA - Surgery, OR', ['US/MA/Boston']],
      ['New York, NY - Parsippany, NJ', [NYC, 'US/NJ']],
      ['US & IN', ['US', 'IN']],
      ['US, IN, UK', ['US', 'IN', 'GB']],
      ['US-IN', ['US']],
      ['California - UK', ['US/CA', 'GB']],
      ['Essex - United States', ['US']],
      ['Austin, TX - 1234 Research Blvd, Austin, TX 78759', ['US/TX/Austin']],
      ['India - IN', ['IN']],
      ['London, England, DE', []],
      ['TN, KY, United States, Austin, TX', []],
      ['UK - IN', ['GB', 'IN']],
      ['US, London, UK, and India', ['US', LONDON, 'IN']],
      ['CA, TX, FL, NY, Boston', ['US/CA', 'US/TX', 'US/FL', 'US/NY', 'US/MA/Boston']],
      ['California, Georgia, Texas', ['US/CA', 'US/GA', 'US/TX']],
      ['Brooklyn, New York, Boston', [NYC, 'US/MA/Boston']],
      ['Armonk, New York, United States, Austin, Texas, United States', ['US/NY', 'US/TX/Austin']],
      ['London, UK - 5 Broadway, New York, NY', [LONDON, NYC]],
      ['Seattle, Portland, New York', ['US/WA/Seattle', 'US', NYC]],
      ['California, Texas, UK', ['US/CA', 'US/TX', 'GB']],
      ['US-Chicago, US, US-Seattle, US', ['US/IL/Chicago', 'US/WA/Seattle']],
      [
        'United States, Austin, TX, United States, Boston, MA',
        ['US', 'US/TX/Austin', 'US/MA/Boston'],
      ],
      ['Austin, TX - 1234 Research Blvd, TX 78759', ['US/TX/Austin']],
      ['US, UK, IN', ['US', 'GB', 'IN']],
      ['New York, New Jersey, Connecticut', [NYC, 'US/NJ', 'US/CT']],
      ['Chicago, Washington, Boston', ['US/IL/Chicago', 'US', 'US/MA/Boston']],
      ['UK, DE, CA', []],
      ['Georgia, London', []],
      ['TX, FL, NY, Boston', ['US/TX', 'US/FL', 'US/NY', 'US/MA/Boston']],
      ['Boston, Chicago, New York, United States', ['US/MA/Boston', 'US/IL/Chicago', NYC]],
      ['US-Chicago, US-Remote, US-Seattle', ['US/IL/Chicago', 'US/WA/Seattle']],
      ['United States, England, UK', ['US', 'GB/England']],
      ['Seattle, Portland, Denver', ['US/WA/Seattle', 'US', 'US/CO/Denver']],
      ['Georgia, United States, Texas, United States', ['US/GA', 'US/TX']],
      ['Brighton & Hove, London, Leeds', ['GB/England/Brighton', LONDON, 'GB/England/Leeds']],
      ['London, KY, Boston, MA', ['US/KY', 'US/MA/Boston']],
      // One item we do not know, or a state that is not the city's, leaves it all unread.
      ['London, Paris', []],
      ['London, ON', []],
      ['London, Ontario, Boston', []],
      ['London, CA, Boston', []],
      ['UK, Manchester, US, Boston', []],
      ['US, Boston, UK, London', []],
      ['Panaji, GA, India', []],
      ['Dehradun, UK, India', []],
    ] as const) {
      expect(places(text), text).toEqual(expected);
    }
    // Each is kept with the words that named it.
    expect(
      readJobPlaces([{ text: 'San Francisco, New York City, Seattle' }]).locations.map(
        (one) => one.text,
      ),
    ).toEqual(['San Francisco', 'New York City', 'Seattle']);
  });

  it('refuses a town list for a region the pack does not have', () => {
    const us = countryPack('US') as CountryPack;
    expect(() => createPlaceReader([{ ...us, towns: { ZZ: 'Atlantis' } }])).toThrow(
      'The US pack: its list of towns names a region it does not have: ZZ',
    );
  });

  it('reads a place field however it orders its country (#1196)', () => {
    const read = (text: string) => readWorkplaceField(text).places;
    const sanMateo = { country: 'US', region: 'CA', city: 'San Mateo' };
    const london = { country: 'GB', region: 'England', city: 'London' };
    const pune = { country: 'IN', region: 'Maharashtra', city: 'Pune' };
    const newYork = { country: 'US', region: 'NY', city: 'New York' };
    const sanFrancisco = { country: 'US', region: 'CA', city: 'San Francisco' };
    for (const [text, places] of [
      ['San Mateo, CA United States', [sanMateo]],
      ['United States, San Mateo, CA', [sanMateo]],
      ['San Francisco, CA. USA', [sanFrancisco]],
      ['UK - London', [london]],
      ['US-NYC', [newYork]],
      ['India - Pune', [pune]],
      ['UK - London; India - Pune', [london, pune]],
      ['London, United Kingdom - Deliveroo', [london]],
      ['London, Greater London, England, United Kingdom', [london]],
      ['Austin, Texas, United States, AMER', [{ country: 'US', region: 'TX', city: 'Austin' }]],
      ['Remote, Colorado, United States, AMER', [{ country: 'US', region: 'CO' }]],
      ['Northeast - United States', [{ country: 'US' }]],
      ['US, MA, Lexington', [{ country: 'US', region: 'MA' }]],
      ['United States, California, San Mateo', [sanMateo]],
      ['San Francisco, CA - New York, NY', [sanFrancisco, newYork]],
      ['New York, NY - London, UK', [newYork, london]],
      ['US & UK', [{ country: 'US' }, { country: 'GB' }]],
      ['US, UK', [{ country: 'US' }, { country: 'GB' }]],
      ['US, UK & India', [{ country: 'US' }, { country: 'GB' }, { country: 'IN' }]],
      ['US - Manchester', [{ country: 'US', region: 'NH', city: 'Manchester' }]],
      ['US, TX', [{ country: 'US', region: 'TX' }]],
      ['US and UK', [{ country: 'US' }, { country: 'GB' }]],
      ['US, UK, and India', [{ country: 'US' }, { country: 'GB' }, { country: 'IN' }]],
      ['US, UK - London', [{ country: 'US' }, { country: 'GB' }]],
      ['London, UK - Texas, US', [london, { country: 'US', region: 'TX' }]],
      ['London, UK - No sponsorship', [london]],
      ['San Jose, CA - Engineering, US', [{ country: 'US', region: 'CA', city: 'San Jose' }]],
      ['Remote - India - US', [{ country: 'IN' }, { country: 'US' }]],
      [
        'San Francisco, CA • New York, NY • United States',
        [sanFrancisco, newYork, { country: 'US' }],
      ],
    ] as const) {
      expect(read(text), text).toEqual(places);
    }
    for (const text of [
      ...['Germany - Berlin', 'Berlin, Germany - HQ', 'Toronto, ON - HQ', 'Latin America'],
      ...['Dublin, Ireland, EMEA', 'EMEA', 'USAGE', 'Paris - Industry', 'Office - Focus'],
      ...['Remote - Non-US', 'Outside US', 'Remote (Outside the United States)'],
      ...['Remote - Ex-US', 'Anywhere but US', 'Panaji, GA, India', 'Dehradun, UK, India'],
      ...['London - US', 'US - London'],
    ]) {
      expect(read(text), text).toEqual([]);
    }
    // Each of two places is kept as the field wrote it, less its workplace words.
    expect(
      readJobPlaces([{ text: 'San Francisco, CA (Hybrid) - New York, NY (Hybrid)' }]).locations,
    ).toEqual([
      { text: 'San Francisco, CA', ...sanFrancisco },
      { text: 'New York, NY', ...newYork },
    ]);
    // A field only: a sentence is still read strictly.
    expect(readPlace('UK - London')).toBeUndefined();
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

  it('leaves out a mistyped amount, and keeps the top of its range (#1200)', () => {
    const usd = (text: string) => readPay(text, COUNTRY_PACKS, ['US']);
    const year = { currency: 'USD', period: 'year' };
    for (const [text, pay] of [
      // The least alone would count as all the job pays, for someone who wants $150,000.
      ['Compensation: $133,000 - $254,0000', undefined],
      ['Base salary range: $170,00 - 235,000 annually', { max: 235_000, ...year }],
      ['Salary: 170,00 - 235,000 USD', { max: 235_000, ...year }],
      // The next figure is not the salary the mistyped one was.
      ['The base salary is $180,0000 + $20,000 variable', undefined],
      ['Projects range from $10,000K to $50,000K in value', undefined],
      [
        'Prepare monthly reports.\nSalary: $90,000 - $120,000',
        { min: 90_000, max: 120_000, ...year },
      ],
      ['Base salary range: $170,00 - $235,000 annually.', { max: 235_000, ...year }],
      ['Salary range: $120,000 - $185,000', { min: 120_000, max: 185_000, ...year }],
      ['The monthly rate for this internship is $12,5000 USD', undefined],
      ['Salary: $170,00 - $235,00', undefined],
      ['The salary is $130,000,000 - $150,000,000 per year', undefined],
      ['Salary: $125,000 per hour', undefined],
      ['The base salary is $180,000k + $120,000 variable', { min: 180_000, ...year }],
      ['The salary range is $130,000 - 150,000K (OTE)', { min: 130_000, max: 150_000, ...year }],
      ['Salary: $180k', { min: 180_000, ...year }],
      ['Sign-on bonus $10,0000 + $150,000 base salary', { min: 150_000, ...year }],
      ['The base salary is $180,0000 plus up to $20,000 - $30,000 variable', undefined],
      ['Grow our customer base. $10,000K to $50,000K projects are typical.', undefined],
      ['Manage a $50,000K base business across the region', undefined],
      ['Compensation\n$180,000K - $200,000K', { min: 180_000, max: 200_000, ...year }],
      ['We offer $180,000k base + bonus', { min: 180_000, ...year }],
      ['Salary for levels 10,11 and 12,13: $120,000', { min: 120_000, ...year }],
      ['Salary: $180,0000 base + $20,000 - $30,000 variable', undefined],
      [
        'Salary ranges: NY $133,000 - $254,0000 plus benefits; CA $120,000 - $200,000',
        { min: 120_000, max: 200_000, ...year },
      ],
      ['The base salary is $180,0000 + $20,000 - $30,000 variable', undefined],
      ['Salary: 133,000 - 254,0000 + $20,000 variable', undefined],
      ['Grow our customer base. Projects range from $10,000K to $50,000K in value', undefined],
      ['Support a $50,000K DOE cleanup program', undefined],
      ['Pay range: $150,000K - $180,000K', { min: 150_000, max: 180_000, ...year }],
      ['$180,000k base salary', { min: 180_000, ...year }],
      ['Base pay: $180,000k + $120,000 variable', { min: 180_000, ...year }],
      ['Salary for levels 3,4 and 5,6: $120,000', { min: 120_000, ...year }],
      [
        'Salary ranges: NY $133,000 - $254,0000; CA $120,000 - $200,000',
        { min: 120_000, max: 200_000, ...year },
      ],
      // A period named before it counts only when the amount can be pay for it.
      [
        'A clear weekly view of each business.\nSalary: $125,000 - $175,000',
        { min: 125_000, max: 175_000, ...year },
      ],
      ['Weekly rate: $2,500', { min: 2_500, currency: 'USD', period: 'week' }],
    ] as const) {
      expect(usd(text), text).toEqual(pay);
    }
    // India's grouping is no mistake.
    expect(readPay('Salary: ₹12,00,000 per annum', COUNTRY_PACKS, ['IN'])).toEqual({
      min: 1_200_000,
      currency: 'INR',
      period: 'year',
    });
  });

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
