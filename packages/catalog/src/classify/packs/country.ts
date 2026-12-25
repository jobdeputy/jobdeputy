/**
 * #378: what a country pack gives (docs/flows/catalog.md, "Three ways to extend"; decision
 * 0034, section 2): its place names, its pay words, its remote phrases, the time zone its
 * visits are read in, and its legal note. A pack is data; the readers that use it are
 * `places.ts`, `pay.ts` and `workplace.ts`, and the classifier core takes only `isPlace`
 * (`createClassifier({ isPlace })`).
 *
 * Precision before coverage: a name that is a place in two countries, or in two states of one
 * country, is not guessed. It is resolved only as far as every reading agrees, and only by a
 * qualifier the text itself gives ("Birmingham, AL", "Hyderabad, Telangana").
 */
import type { Workplace } from '../../job.js';

/** The countries with a pack (ISO 3166-1 alpha-2). */
export type PackCountry = 'US' | 'GB' | 'IN';

export interface PackRegion {
  /** As the pack stores it: a US state's postal code, a UK nation's or an Indian state's name. */
  id: string;
  name: string;
  /** Other ways it is written ("Orissa" for Odisha). Each one names only this region. */
  aliases?: readonly string[];
  /** A two-letter code that may stand after a city ("Austin, TX"). */
  code?: string;
}

/** A name for an area that is no city: a metro area, a county, a nickname. */
export interface PackArea {
  name: string;
  /** The region it lies in, when it lies in one. */
  region?: string;
  /** The city it is part of or stands for ("Greater London", "Whitefield" in Bengaluru). */
  city?: string;
}

export interface CountryPack {
  country: PackCountry;
  /** The country's names, its codes included ("United Kingdom", "UK", "GBR"). */
  names: readonly string[];
  regions: readonly PackRegion[];
  /**
   * The larger cities, one a line: `name|region|alias|alias`. Selected by population from
   * GeoNames and edited by hand (packages/catalog/data/places/README.md).
   */
  cities: string;
  areas: readonly PackArea[];
  /**
   * #1196: towns read only right before their own region's code, where the code alone could be
   * another country's: the names of each region, by its code, with "|" between them.
   */
  towns?: Readonly<Record<string, string>>;
  /**
   * The pack's names that are also a large place outside the three packs' countries, with
   * where ("Hyderabad": "PK"): such a name alone is not resolved. A name two packs share
   * ("Birmingham") needs no line here: the readers see both.
   */
  elsewhere: Readonly<Record<string, string>>;
  /** ISO 4217: the currency its pay is written in. */
  currency: 'USD' | 'GBP' | 'INR';
  /** How its pay names the currency, beyond the ISO code ("£"; "₹", "Rs"). */
  money: {
    /** Signs that name only this currency, wherever the job is ("£", "₹", "US$"). */
    own: readonly string[];
    /** Signs other countries use too ("$", "Rs"): read only for a job in this country. */
    shared: readonly string[];
  };
  /** The country's own ways of saying where the work is done ("WFO", "home-based"). */
  workplace: Readonly<Record<Workplace, readonly string[]>>;
  /** The one time zone its boards' visits are read in (decision 0034, section 8). */
  timeZone: string;
  /**
   * What the catalog's figures for the country do and do not say, meant to show beside its
   * jobs. The US, UK and India notes were approved for display by the maintainer on 2026-12-11,
   * exactly as written: a test pins each one, so a change to the words needs the maintainer's
   * approval again. Still never send a whole pack object to a client, in an API answer or a
   * page: pick the fields it needs.
   */
  legalNote: string;
}

/**
 * One spelling for a place name or a phrase: lower case, no accents, `&` as "and", "St." as
 * "saint", and every other mark a space.
 */
export function placeKey(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\bst\b\.?/g, 'saint')
    .replace(/\bft\b\.?/g, 'fort')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
