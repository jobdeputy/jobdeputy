/**
 * #378: places, pay and workplace phrases and what the US, UK and India packs make of them,
 * written by hand (no real person's or employer's data). Data only, so the labelled set and
 * its gate (#379) can take these rows as they are. `null` says the text gives nothing sure.
 */

import type { PackCountry } from '../src/classify/packs/country.js';
import type { PackPay } from '../src/classify/packs/pay.js';
import type { PackPlace } from '../src/classify/packs/places.js';
import type { Workplace } from '../src/job.js';

export interface PlaceCase {
  text: string;
  place: PackPlace | null;
  why?: string;
}

const at = (country: PackCountry, region?: string, city?: string): PackPlace => ({
  country,
  ...(region !== undefined ? { region } : {}),
  ...(city !== undefined ? { city } : {}),
});
const none = (why: string, ...texts: string[]): PlaceCase[] =>
  texts.map((text) => ({ text, place: null, why }));

export const US_PLACES: readonly PlaceCase[] = [
  { text: 'Austin, TX', place: at('US', 'TX', 'Austin') },
  { text: 'Austin, Texas, United States', place: at('US', 'TX', 'Austin') },
  { text: 'San Francisco, CA', place: at('US', 'CA', 'San Francisco') },
  { text: 'San Francisco, California, USA', place: at('US', 'CA', 'San Francisco') },
  { text: 'New York, NY', place: at('US', 'NY', 'New York') },
  { text: 'NYC', place: at('US', 'NY', 'New York') },
  { text: 'New York', place: at('US', 'NY', 'New York'), why: 'the city before the state' },
  { text: 'Brooklyn, NY', place: at('US', 'NY', 'New York') },
  { text: 'Washington, DC', place: at('US', 'DC', 'Washington') },
  { text: 'Washington D.C.', place: at('US', 'DC', 'Washington') },
  { text: 'Seattle, Washington', place: at('US', 'WA', 'Seattle') },
  { text: 'Washington', place: at('US'), why: 'the state or DC: both in the US' },
  { text: 'Portland, OR', place: at('US', 'OR', 'Portland') },
  { text: 'Portland, ME', place: at('US', 'ME', 'Portland') },
  { text: 'Portland', place: at('US'), why: 'Oregon or Maine' },
  { text: 'Indianapolis, IN', place: at('US', 'IN', 'Indianapolis'), why: 'IN is Indiana here' },
  { text: 'Oklahoma City, OK', place: at('US', 'OK', 'Oklahoma City') },
  { text: 'Honolulu, HI', place: at('US', 'HI', 'Honolulu') },
  { text: 'Birmingham, AL', place: at('US', 'AL', 'Birmingham') },
  { text: 'Cambridge, MA', place: at('US', 'MA', 'Cambridge') },
  { text: 'Richmond, VA', place: at('US', 'VA', 'Richmond') },
  { text: 'Salem, OR', place: at('US', 'OR', 'Salem') },
  { text: 'Springfield, IL', place: at('US', 'IL', 'Springfield') },
  { text: 'Springfield', place: at('US'), why: 'in three states' },
  { text: 'Kansas City', place: at('US'), why: 'in Missouri and Kansas' },
  { text: 'San Jose, CA', place: at('US', 'CA', 'San Jose') },
  { text: 'Saint Louis, MO', place: at('US', 'MO', 'Saint Louis') },
  { text: 'St. Louis, MO', place: at('US', 'MO', 'Saint Louis') },
  { text: 'Mountain View, CA', place: at('US', 'CA', 'Mountain View') },
  { text: 'Redmond, WA', place: at('US', 'WA', 'Redmond') },
  { text: 'Bellevue, WA, United States', place: at('US', 'WA', 'Bellevue') },
  { text: 'Smallville, TX', place: at('US', 'TX'), why: 'an unknown town in a state' },
  { text: 'Smallville, Kansas', place: at('US', 'KS') },
  { text: 'Smallville, CA, USA', place: at('US', 'CA'), why: 'USA settles CA' },
  { text: 'USA-CA-San Jose', place: at('US', 'CA', 'San Jose'), why: "Workday's form" },
  { text: 'California', place: at('US', 'CA') },
  { text: 'Indiana', place: at('US', 'IN') },
  { text: 'Greater Boston Area', place: at('US', 'MA', 'Boston') },
  { text: 'Seattle Metro Area', place: at('US', 'WA', 'Seattle') },
  { text: 'Bay Area', place: at('US', 'CA') },
  { text: 'San Francisco Bay Area', place: at('US', 'CA') },
  { text: 'Tri-State Area', place: at('US'), why: 'which three states varies' },
  { text: 'DMV', place: at('US'), why: 'DC, Maryland and Virginia' },
  { text: 'United States', place: at('US') },
  { text: 'USA', place: at('US') },
  { text: 'U.S.', place: at('US') },
  ...none('a state code alone is a word as often', 'IN', 'OR', 'ME', 'OK', 'HI'),
  ...none('California or Canada', 'CA'),
  ...none('Canada: CA is its code too', 'Smallville, CA', 'Toronto, CA', 'London, CA'),
  ...none(
    'the same name in another country or another pack',
    'Cambridge',
    'Birmingham',
    'Richmond',
    'Salem',
    'San Jose',
    'Vancouver',
    'Saint Petersburg',
    'Georgia',
  ),
  ...none('Canada', 'Vancouver, CA', 'Richmond, CA', 'Vancouver, BC', 'London, Ontario'),
  ...none('Georgia the country', 'Tbilisi, Georgia'),
  ...none('Costa Rica', 'San Jose, Costa Rica'),
];

export const GB_PLACES: readonly PlaceCase[] = [
  { text: 'London', place: at('GB', 'England', 'London') },
  { text: 'London, UK', place: at('GB', 'England', 'London') },
  { text: 'London, England, United Kingdom', place: at('GB', 'England', 'London') },
  { text: 'London (UK)', place: at('GB', 'England', 'London') },
  { text: 'Greater London', place: at('GB', 'England', 'London') },
  { text: 'City of London', place: at('GB', 'England', 'London') },
  { text: 'Canary Wharf', place: at('GB', 'England', 'London') },
  { text: 'Manchester, UK', place: at('GB', 'England', 'Manchester') },
  { text: 'Greater Manchester', place: at('GB', 'England') },
  { text: 'Birmingham, UK', place: at('GB', 'England', 'Birmingham') },
  { text: 'Birmingham, England', place: at('GB', 'England', 'Birmingham') },
  { text: 'Cambridge, UK', place: at('GB', 'England', 'Cambridge') },
  { text: 'Cambridge, Cambridgeshire', place: null, why: 'a county is no qualifier we read' },
  { text: 'Edinburgh', place: at('GB', 'Scotland', 'Edinburgh') },
  { text: 'Edinburgh, Scotland', place: at('GB', 'Scotland', 'Edinburgh') },
  { text: 'Cardiff, Wales', place: at('GB', 'Wales', 'Cardiff') },
  { text: 'Belfast, Northern Ireland', place: at('GB', 'Northern Ireland', 'Belfast') },
  { text: 'Newcastle upon Tyne', place: at('GB', 'England', 'Newcastle upon Tyne') },
  { text: 'Hull', place: null, why: 'also in Quebec' },
  { text: 'Kingston upon Hull', place: at('GB', 'England', 'Hull') },
  { text: 'Reading, Berkshire', place: null, why: 'a county is no qualifier we read' },
  { text: 'Reading, UK', place: at('GB', 'England', 'Reading') },
  { text: 'Reading', place: null, why: 'also in Pennsylvania' },
  { text: 'Bristol, England', place: at('GB', 'England', 'Bristol') },
  { text: 'Bristol', place: null, why: 'also in Connecticut' },
  { text: 'Hertfordshire', place: at('GB', 'England') },
  { text: 'Home Counties', place: at('GB', 'England') },
  { text: 'Kent', place: null, why: 'also a city in Washington' },
  { text: 'Kent, UK', place: at('GB', 'England') },
  { text: 'Smalltown, Scotland', place: at('GB', 'Scotland') },
  { text: 'Scotland', place: at('GB', 'Scotland') },
  { text: 'United Kingdom', place: at('GB') },
  { text: 'UK', place: at('GB') },
  { text: 'Great Britain', place: at('GB') },
  ...none('in England and in a US state', 'Manchester', 'Lincoln', 'Worcester', 'Norfolk'),
  ...none('London, Ontario', 'London, ON'),
  ...none('not one place', 'Remote', 'Multiple Locations', 'Various', 'Anywhere', 'Nationwide'),
];

export const IN_PLACES: readonly PlaceCase[] = [
  { text: 'Bengaluru', place: at('IN', 'Karnataka', 'Bengaluru') },
  { text: 'Bangalore', place: at('IN', 'Karnataka', 'Bengaluru') },
  { text: 'Bangalore, Karnataka, India', place: at('IN', 'Karnataka', 'Bengaluru') },
  { text: 'Bengaluru, Karnataka, IND', place: at('IN', 'Karnataka', 'Bengaluru') },
  { text: 'Bangalore Urban', place: at('IN', 'Karnataka', 'Bengaluru') },
  { text: 'IN-KA-Bangalore', place: at('IN', 'Karnataka', 'Bengaluru'), why: "Workday's form" },
  { text: 'Whitefield, Bangalore', place: at('IN', 'Karnataka', 'Bengaluru') },
  { text: 'Gurgaon', place: at('IN', 'Haryana', 'Gurugram') },
  { text: 'Gurugram, Haryana', place: at('IN', 'Haryana', 'Gurugram') },
  { text: 'Mumbai', place: at('IN', 'Maharashtra', 'Mumbai') },
  { text: 'Bombay', place: at('IN', 'Maharashtra', 'Mumbai') },
  { text: 'Navi Mumbai', place: at('IN', 'Maharashtra', 'Navi Mumbai') },
  { text: 'Chennai', place: at('IN', 'Tamil Nadu', 'Chennai') },
  { text: 'Madras', place: at('IN', 'Tamil Nadu', 'Chennai') },
  { text: 'Kolkata', place: at('IN', 'West Bengal', 'Kolkata') },
  { text: 'Pune, Maharashtra', place: at('IN', 'Maharashtra', 'Pune') },
  { text: 'Pune, IN', place: at('IN', 'Maharashtra', 'Pune'), why: 'Pune is only in India' },
  { text: 'Hinjewadi', place: at('IN', 'Maharashtra', 'Pune') },
  { text: 'Hyderabad, Telangana', place: at('IN', 'Telangana', 'Hyderabad') },
  { text: 'Hyderabad, India', place: at('IN', 'Telangana', 'Hyderabad') },
  { text: 'Gachibowli', place: at('IN', 'Telangana', 'Hyderabad') },
  { text: 'Salem, Tamil Nadu', place: at('IN', 'Tamil Nadu', 'Salem') },
  { text: 'New Delhi', place: at('IN', 'Delhi', 'Delhi') },
  { text: 'Delhi', place: at('IN', 'Delhi', 'Delhi'), why: 'the city before the territory' },
  { text: 'Delhi NCR', place: at('IN') },
  { text: 'Noida', place: at('IN', 'Uttar Pradesh', 'Noida') },
  { text: 'Kochi, Kerala', place: at('IN', 'Kerala', 'Kochi') },
  { text: 'Cochin', place: at('IN', 'Kerala', 'Kochi') },
  { text: 'Trivandrum', place: at('IN', 'Kerala', 'Thiruvananthapuram') },
  { text: 'Orissa', place: at('IN', 'Odisha') },
  { text: 'Aurangabad', place: at('IN'), why: 'in Maharashtra and Bihar' },
  { text: 'Smalltown, Karnataka', place: at('IN', 'Karnataka') },
  { text: 'India', place: at('IN') },
  ...none('also a city in Pakistan', 'Hyderabad', 'Hyderabad, Sindh'),
  ...none("Pakistan's province too", 'Punjab', 'Lahore, Punjab'),
  ...none('also a city in Japan', 'Kochi'),
  ...none('India or Indiana', 'Salem, IN', 'Smalltown, IN'),
  ...none('the Philippines has one too', 'NCR'),
];

export interface TitlePlaceCase {
  text: string;
  isPlace: boolean;
}

/** The classifier core asks `isPlace` of a whole part of a title ("Engineer - Bangalore"). */
export const TITLE_PARTS: readonly TitlePlaceCase[] = [
  ...['Bangalore', 'Bengaluru', 'Gurgaon', 'London', 'Greater London', 'New York City', 'NYC'].map(
    (text) => ({ text, isPlace: true }),
  ),
  ...['San Francisco Bay Area', 'Hyderabad', 'Cambridge', 'Delhi NCR', 'Karnataka', 'Texas'].map(
    (text) => ({ text, isPlace: true }),
  ),
  ...['Bangalore/Hyderabad', 'United Kingdom', 'India'].map((text) => ({ text, isPlace: true })),
  // Codes and names that are also words or roles in a title.
  ...['IN', 'OR', 'ME', 'OK', 'HI', 'CA', 'PA', 'MD', 'IT'].map((text) => ({
    text,
    isPlace: false,
  })),
  ...['Reading', 'Phoenix', 'Aurora', 'Mobile', 'Salem', 'DMV', 'Midwest'].map((text) => ({
    text,
    isPlace: false,
  })),
  ...['Payments', 'Platform', 'Remote', 'Engineering', 'London Engineer'].map((text) => ({
    text,
    isPlace: false,
  })),
];

export interface PayCase {
  text: string;
  /** The job's countries. */
  countries: readonly string[];
  pay: PackPay | null;
  why?: string;
}

const pay = (
  currency: string,
  period: PackPay['period'],
  min?: number,
  max?: number,
  basis?: 'ctc',
): PackPay => ({
  ...(min !== undefined ? { min } : {}),
  ...(max !== undefined ? { max } : {}),
  currency,
  period,
  ...(basis ? { basis } : {}),
});
const US = ['US'];
const GB = ['GB'];
const IN = ['IN'];

export const PAY_CASES: readonly PayCase[] = [
  // The US.
  {
    text: 'The base salary range for this role is $120,000 - $150,000.',
    countries: US,
    pay: pay('USD', 'year', 120_000, 150_000),
  },
  { text: 'Salary: $120k–$150k', countries: US, pay: pay('USD', 'year', 120_000, 150_000) },
  { text: 'Pay: $120–150K', countries: US, pay: pay('USD', 'year', 120_000, 150_000) },
  { text: 'Compensation: USD 120,000 per year', countries: [], pay: pay('USD', 'year', 120_000) },
  {
    text: 'Salary range\n$120,000—$150,000 USD',
    countries: [],
    pay: pay('USD', 'year', 120_000, 150_000),
  },
  { text: 'Pay rate: $45/hr', countries: US, pay: pay('USD', 'hour', 45) },
  {
    text: 'This position pays $45.50 - $60.00 per hour.',
    countries: US,
    pay: pay('USD', 'hour', 45.5, 60),
  },
  {
    text: 'The hourly rate for this position is between $30 and $40.',
    countries: US,
    pay: pay('USD', 'hour', 30, 40),
  },
  { text: 'Salary: $8,000 per month', countries: US, pay: pay('USD', 'month', 8_000) },
  {
    text: 'Base pay $150,000 plus a $20,000 signing bonus',
    countries: US,
    pay: pay('USD', 'year', 150_000),
  },
  {
    text: 'Salary: $120,000 to $150,000',
    countries: ['US', 'CA'],
    pay: null,
    why: '"$" for a job also in Canada names no one currency',
  },
  { text: 'Salary: $120,000', countries: [], pay: null, why: 'no country: "$" is not sure' },
  { text: 'We raised $50M in Series B funding.', countries: US, pay: null },
  {
    text: 'We reached $2B in revenue last year, with salaries to match.',
    countries: US,
    pay: null,
  },
  { text: 'You will get a $5,000 sign-on bonus.', countries: US, pay: null },
  { text: 'A $1,500 annual learning budget.', countries: US, pay: null },
  { text: 'Our 401(k) match is up to $6,000.', countries: US, pay: null },
  { text: 'You will manage deals of $100,000 to $500,000.', countries: US, pay: null },
  { text: 'Salary: 120000', countries: US, pay: null, why: 'a bare number has no currency' },
  { text: 'Pay: $45', countries: US, pay: null, why: 'small, with no period' },
  { text: 'Founded in 2015, 2,000 employees.', countries: US, pay: null },
  // The UK.
  { text: 'Salary: £45,000 pa', countries: GB, pay: pay('GBP', 'year', 45_000) },
  { text: '£45,000 per annum + benefits', countries: GB, pay: pay('GBP', 'year', 45_000) },
  { text: 'Salary £45k–£55k DOE', countries: GB, pay: pay('GBP', 'year', 45_000, 55_000) },
  { text: 'Day rate: £350 per day (outside IR35)', countries: GB, pay: pay('GBP', 'day', 350) },
  { text: 'Rate: £350/day', countries: GB, pay: pay('GBP', 'day', 350) },
  { text: 'Day rate £400-£500', countries: GB, pay: pay('GBP', 'day', 400, 500) },
  { text: '£12.50 per hour', countries: GB, pay: pay('GBP', 'hour', 12.5) },
  { text: 'Salary: up to £60,000', countries: GB, pay: pay('GBP', 'year', undefined, 60_000) },
  { text: 'Salary: GBP 70,000', countries: [], pay: pay('GBP', 'year', 70_000) },
  {
    text: '£45,000 salary for a job in the US',
    countries: US,
    pay: pay('GBP', 'year', 45_000),
    why: '"£" is only the pound',
  },
  {
    text: 'Salary: £45,000 in London, £40,000 elsewhere',
    countries: GB,
    pay: pay('GBP', 'year', 45_000),
    why: 'the first figure, as written',
  },
  { text: 'Salary: Competitive', countries: GB, pay: null },
  { text: 'Our pay is fair: we closed £4,000,000 in seed funding.', countries: GB, pay: null },
  { text: 'We have £30m of funding.', countries: GB, pay: null },
  { text: 'Plus a £2,000 annual bonus.', countries: GB, pay: null },
  // India.
  { text: 'CTC: ₹12 LPA', countries: IN, pay: pay('INR', 'year', 1_200_000, undefined, 'ctc') },
  { text: '₹12 LPA', countries: [], pay: pay('INR', 'year', 1_200_000, undefined, 'ctc') },
  {
    text: 'Salary: 12–18 LPA',
    countries: IN,
    pay: pay('INR', 'year', 1_200_000, 1_800_000, 'ctc'),
  },
  {
    text: 'CTC Rs. 8,00,000 - 12,00,000',
    countries: IN,
    pay: pay('INR', 'year', 800_000, 1_200_000, 'ctc'),
  },
  {
    text: 'Package: INR 15,00,000 per annum',
    countries: [],
    pay: pay('INR', 'year', 1_500_000),
  },
  { text: 'Salary: Rs 50,000 per month', countries: IN, pay: pay('INR', 'month', 50_000) },
  { text: 'Stipend: ₹25,000 per month', countries: IN, pay: pay('INR', 'month', 25_000) },
  {
    text: 'CTC up to 1.2 Cr',
    countries: IN,
    pay: pay('INR', 'year', undefined, 12_000_000, 'ctc'),
  },
  {
    text: 'Salary: 12–18 LPA',
    countries: [],
    pay: null,
    why: 'lakhs with no sign, for a job not known to be in India',
  },
  { text: 'Salary: Rs 50,000 per month', countries: ['PK'], pay: null, why: "Pakistan's rupee" },
  { text: 'Salary: 8,00,000', countries: IN, pay: null, why: 'a bare number has no currency' },
  { text: 'The company has raised ₹500 crore in funding.', countries: IN, pay: null },
  { text: 'Annual turnover of ₹200 Cr.', countries: IN, pay: null },
];

export interface WorkplaceCase {
  text: string;
  source: 'field' | 'description';
  workplace: Workplace | null;
  /** For a remote job: the countries it is open to. */
  openTo?: readonly PackCountry[];
  /** The places a field names. */
  places?: readonly PackPlace[];
}

export const WORKPLACE_CASES: readonly WorkplaceCase[] = [
  // Place fields.
  { text: 'Remote', source: 'field', workplace: 'remote', places: [] },
  { text: 'Remote - US', source: 'field', workplace: 'remote', openTo: ['US'] },
  { text: 'US - Remote', source: 'field', workplace: 'remote', openTo: ['US'] },
  { text: 'Remote (US only)', source: 'field', workplace: 'remote', openTo: ['US'] },
  {
    text: 'Remote - California',
    source: 'field',
    workplace: 'remote',
    openTo: ['US'],
    places: [at('US', 'CA')],
  },
  { text: 'Remote within the UK', source: 'field', workplace: 'remote', openTo: ['GB'] },
  { text: 'Remote, UK', source: 'field', workplace: 'remote', openTo: ['GB'] },
  { text: 'Home-based, UK', source: 'field', workplace: 'remote', openTo: ['GB'] },
  { text: 'Remote (India)', source: 'field', workplace: 'remote', openTo: ['IN'] },
  {
    text: 'WFH - Bengaluru',
    source: 'field',
    workplace: 'remote',
    openTo: ['IN'],
    places: [at('IN', 'Karnataka', 'Bengaluru')],
  },
  { text: 'Virtual - USA', source: 'field', workplace: 'remote', openTo: ['US'] },
  { text: 'Remote, IN', source: 'field', workplace: 'remote', places: [], openTo: [] },
  {
    text: 'London (Hybrid)',
    source: 'field',
    workplace: 'hybrid',
    places: [at('GB', 'England', 'London')],
  },
  {
    text: 'Hybrid - 3 days in office - London',
    source: 'field',
    workplace: 'hybrid',
    places: [at('GB', 'England', 'London')],
  },
  {
    text: 'Pune (WFO)',
    source: 'field',
    workplace: 'onsite',
    places: [at('IN', 'Maharashtra', 'Pune')],
  },
  {
    text: 'Field-based - Midlands',
    source: 'field',
    workplace: 'onsite',
    places: [at('GB', 'England')],
  },
  {
    text: 'Austin, TX (On-site)',
    source: 'field',
    workplace: 'onsite',
    places: [at('US', 'TX', 'Austin')],
  },
  { text: 'Remote or on-site', source: 'field', workplace: null },
  {
    text: 'Portland, OR',
    source: 'field',
    workplace: null,
    places: [at('US', 'OR', 'Portland')],
  },
  // Descriptions.
  { text: 'This is a fully remote role.', source: 'description', workplace: 'remote' },
  {
    text: 'This role is remote within the UK. You will join a small team.',
    source: 'description',
    workplace: 'remote',
    openTo: ['GB'],
  },
  {
    text: 'We are hiring for a remote position (US only).',
    source: 'description',
    workplace: 'remote',
  },
  {
    text: 'This is a remote role, open to candidates remote in the United States.',
    source: 'description',
    workplace: 'remote',
    openTo: ['US'],
  },
  { text: 'Permanent WFH. Laptop provided.', source: 'description', workplace: 'remote' },
  {
    text: 'Hybrid working: 2 days a week in the office.',
    source: 'description',
    workplace: 'hybrid',
  },
  {
    text: 'You will work from office 5 days a week in our Pune office.',
    source: 'description',
    workplace: 'onsite',
  },
  { text: 'Work from office (WFO) in Gurgaon.', source: 'description', workplace: 'onsite' },
  {
    text: 'This is a field-based role covering the North West.',
    source: 'description',
    workplace: 'onsite',
  },
  {
    text: 'You will build remote monitoring tools in our remote-first culture.',
    source: 'description',
    workplace: null,
  },
  {
    text: 'Our hybrid cloud platform runs on site at hospitals.',
    source: 'description',
    workplace: null,
  },
  {
    text: 'Fully remote, though work from office is welcome on Fridays.',
    source: 'description',
    workplace: null,
  },
];

// --- Rows from the second review of #464, each checked by running it. ---

/** Places the review found wrong, or asked to be sure of, in both directions. */
export const REVIEW_PLACES: readonly PlaceCase[] = [
  // Western Australia's "WA" (item 2); "NT" and "SA" are no US state, so no qualifier at all.
  ...none('Western Australia', 'Perth, WA', 'Fremantle, WA', 'Bunbury, WA', 'Perth'),
  ...none('Australia', 'Darwin, NT', 'Adelaide, SA', 'Perth, WA, Australia'),
  { text: 'Perth, Scotland', place: at('GB', 'Scotland', 'Perth') },
  { text: 'Redmond, WA', place: at('US', 'WA', 'Redmond') },
  { text: 'Smallville, WA, USA', place: at('US', 'WA') },
  // Trailing ZIP codes, postcodes and PINs (item 9).
  { text: 'Austin, TX 78701', place: at('US', 'TX', 'Austin') },
  { text: 'New York, NY 10001', place: at('US', 'NY', 'New York') },
  { text: 'London EC2A 4NE', place: at('GB', 'England', 'London') },
  { text: 'London, EC1', place: at('GB', 'England', 'London') },
  { text: 'Mumbai 400001', place: at('IN', 'Maharashtra', 'Mumbai') },
  { text: 'Bengaluru, Karnataka 560066', place: at('IN', 'Karnataka', 'Bengaluru') },
  // Indian state codes (item 10).
  { text: 'Bengaluru, KA', place: at('IN', 'Karnataka', 'Bengaluru') },
  { text: 'Gurugram, HR', place: at('IN', 'Haryana', 'Gurugram') },
  { text: 'Noida, UP', place: at('IN', 'Uttar Pradesh', 'Noida') },
  { text: 'Hyderabad, TS', place: at('IN', 'Telangana', 'Hyderabad') },
  { text: 'Mumbai, MH', place: at('IN', 'Maharashtra', 'Mumbai') },
  { text: 'Chennai, TN', place: at('IN', 'Tamil Nadu', 'Chennai') },
  { text: 'Nashville, TN', place: at('US', 'TN', 'Nashville'), why: 'TN is Tennessee here' },
  { text: 'Smalltown, KA', place: at('IN', 'Karnataka') },
  ...none('Tennessee or Tamil Nadu', 'Smalltown, TN'),
  ...none('Croatia', 'Zagreb, HR'),
  ...none('the Marshall Islands, or Maharashtra', 'Smalltown, MH'),
  // Same names (item 11).
  ...none('also County Durham', 'Durham'),
  { text: 'Durham, NC', place: at('US', 'NC', 'Durham') },
  {
    text: 'York',
    place: at('GB', 'England', 'York'),
    why: 'York, PA (44,000) is under 50,000 and under a third the size',
  },
  { text: 'Newark', place: at('US'), why: 'New Jersey, Delaware, Ohio, California' },
  { text: 'Newark, NJ', place: at('US', 'NJ', 'Newark') },
  { text: 'Bellevue', place: at('US'), why: 'Washington or Nebraska' },
  { text: 'Manhattan', place: at('US'), why: 'New York or Kansas' },
  { text: 'Manhattan, KS', place: at('US', 'KS', 'Manhattan') },
  // Unknown towns beside state codes (item 12): only codes boards use abroad say nothing.
  { text: 'Malvern, PA', place: at('US', 'PA') },
  { text: 'Burlington, MA', place: at('US', 'MA') },
  { text: 'Columbia, MD', place: at('US', 'MD') },
  { text: 'Athens, GA', place: at('US', 'GA') },
  ...none('DE is Germany too', 'Smalltown, DE', 'Berlin, DE'),
  { text: 'Wilmington, DE', place: at('US', 'DE'), why: 'no German town has the name (#1196)' },
  ...none('IL is Israel too', 'Smalltown, IL'),
];

export const REVIEW_PAY: readonly PayCase[] = [
  // Another currency's dollar (item 3).
  ...[
    'C$120,000 salary',
    'A$120,000 salary',
    'S$120,000 salary',
    'HK$120,000 salary',
    'NZ$120,000 salary',
    'MX$120,000 salary',
    'Salary: NT$1,200,000',
    'Salary: R$12,000 per month',
    'CAD $120,000 salary',
    'Salary: AUD $120,000',
    'Salary: $120,000 CAD',
    'Salary: $120,000 (CAD)',
    'Salary: $120,000 AUD',
    'Salary: $100,000 - $120,000 CAD',
  ].map((text) => ({ text, countries: US, pay: null, why: 'another currency' })),
  { text: 'Salary: US$120,000', countries: [], pay: pay('USD', 'year', 120_000) },
  // Rupees with no period (item 5).
  ...[
    'Salary: ₹30,000',
    'Salary: Rs 25,000',
    '₹25,000 - ₹35,000',
    'Stipend: ₹15,000',
    '₹50,000 stipend',
  ].map((text) => ({ text, countries: IN, pay: null, why: 'no period, too small for a year' })),
  { text: 'Salary: ₹6,00,000', countries: IN, pay: pay('INR', 'year', 600_000) },
  { text: 'Salary: 6 lakh', countries: IN, pay: pay('INR', 'year', 600_000) },
  // The first figure is not always the pay (item 6).
  {
    text: '2nd shift differential $2/hr. Pay: $18/hr',
    countries: US,
    pay: pay('USD', 'hour', 18),
  },
  {
    text: 'Weekend premium of $3 per hour. Base pay $20 per hour',
    countries: US,
    pay: pay('USD', 'hour', 20),
  },
  {
    text: 'Perks: $1,500 per year wellness budget. Salary $100k',
    countries: US,
    pay: pay('USD', 'year', 100_000),
  },
  {
    text: 'We cover $200 per month for internet. Pay $45/hr',
    countries: US,
    pay: pay('USD', 'hour', 45),
  },
  { text: 'We pay $25,000 a year in tuition reimbursement', countries: US, pay: null },
  { text: '$75,000 per year in commissions possible', countries: US, pay: null },
  { text: '$1 - $2 per hour', countries: US, pay: null },
  { text: 'We offer $500 per month toward your commute.', countries: US, pay: null },
  { text: 'Mileage paid at $0.65 per mile.', countries: US, pay: null },
  { text: 'Pay: $18/hr for the night shift', countries: US, pay: pay('USD', 'hour', 18) },
  // On-target earnings (item 7).
  { text: 'Earn up to $200k OTE', countries: US, pay: null },
  { text: 'OTE $200k', countries: US, pay: null },
  { text: 'On-target earnings of $180,000', countries: US, pay: null },
  { text: '$200k OTE ($100k base)', countries: US, pay: pay('USD', 'year', 100_000) },
  // Periods we do not store (item 8).
  { text: 'Salary: $45,000 semi-monthly', countries: US, pay: null },
  { text: 'Salary: $12,000 per quarter', countries: US, pay: null },
  { text: 'Salary: £2,500 pcm', countries: GB, pay: pay('GBP', 'month', 2_500) },
];

export const REVIEW_WORKPLACE: readonly WorkplaceCase[] = [
  // Negation (item 4).
  ...[
    'This is not a remote role',
    'Remote work is not available',
    'This position is not eligible for remote work.',
    'Not a work from home position',
    'Remote working is not possible for this role.',
    'Telecommute not available',
    'This is not a fully remote role',
    'Fully remote: no',
    'This is not a hybrid role',
  ].map((text) => ({ text, source: 'description' as const, workplace: null })),
  // Some remote work, not a remote job.
  ...[
    'Occasional remote working',
    'Option to work from home on Fridays',
    'Flexible working from home 1 day a week',
    'A work from home allowance is provided.',
    'We have a WFH policy for emergencies only',
    'You will use remote working tools such as Zoom.',
  ].map((text) => ({ text, source: 'description' as const, workplace: null })),
  { text: 'Remote work is available for this role.', source: 'description', workplace: 'remote' },
  {
    text: 'This is an on-site role, 5 days a week.',
    source: 'description',
    workplace: 'onsite',
  },
  // Place fields.
  { text: 'No remote', source: 'field', workplace: null, places: [] },
  {
    text: 'Austin, TX (No remote)',
    source: 'field',
    workplace: null,
    places: [at('US', 'TX', 'Austin')],
  },
  { text: 'Remote sites', source: 'field', workplace: null },
  { text: 'Hybrid cloud', source: 'field', workplace: null },
  { text: 'On-site parking', source: 'field', workplace: null },
  {
    text: 'Remote - must reside in CA, NY or TX',
    source: 'field',
    workplace: 'remote',
    openTo: ['US', 'US', 'US'],
    places: [at('US', 'CA'), at('US', 'NY'), at('US', 'TX')],
  },
];

// --- Rows from the third review of #464, each checked by running it. ---

export const LAST_PLACES: readonly PlaceCase[] = [
  // Other countries' codes that are also US states' (item 1).
  ...none('Morocco', 'Casablanca, MA', 'Rabat, MA'),
  ...none('Moldova', 'Chisinau, MD'),
  ...none('Panama', 'Panama City, PA', 'Panama City'),
  ...none('Albania', 'Tirana, AL'),
  { text: 'Panama City, FL', place: at('US', 'FL', 'Panama City') },
  { text: 'Malvern, PA', place: at('US', 'PA') },
  { text: 'Burlington, MA', place: at('US', 'MA') },
  { text: 'Columbia, MD', place: at('US', 'MD') },
  // Item 4.
  {
    text: 'Hyderabad, AP',
    place: null,
    why: 'Hyderabad has been in Telangana since 2014; "AP" beside it is left for #379',
  },
];

export const LAST_PAY: readonly PayCase[] = [
  // Pay words (item 3).
  { text: 'We offer $20/hour', countries: US, pay: pay('USD', 'hour', 20) },
  { text: 'You will make $25 per hour', countries: US, pay: pay('USD', 'hour', 25) },
  { text: 'Starting at $18/hour', countries: US, pay: pay('USD', 'hour', 18) },
  { text: 'Hourly: $22', countries: US, pay: pay('USD', 'hour', 22) },
  {
    text: 'About the role. $20/hour, full time',
    countries: US,
    pay: pay('USD', 'hour', 20),
  },
  {
    text: 'Benefits: $65,000 - $75,000 per year',
    countries: US,
    pay: null,
    why: 'no pay word, and not the start of a line or sentence (left unread, as agreed)',
  },
  { text: 'We offer $500 per month toward your commute.', countries: US, pay: null },
  // Item 4.
  { text: '£45k-£55k DOE', countries: GB, pay: pay('GBP', 'year', 45_000, 55_000) },
  { text: '£30,000 pro rata', countries: GB, pay: pay('GBP', 'year', 30_000) },
  { text: '₹3.5L - ₹4.5L', countries: IN, pay: pay('INR', 'year', 350_000, 450_000) },
  { text: 'INR 25L', countries: IN, pay: pay('INR', 'year', 2_500_000) },
  { text: '$50/h', countries: US, pay: pay('USD', 'hour', 50) },
];

export const LAST_WORKPLACE: readonly WorkplaceCase[] = [
  // Negation after the phrase is the phrase's own (item 2).
  { text: 'Remote (not eligible in CO)', source: 'field', workplace: 'remote' },
  ...[
    'This is a remote position (not eligible in CO, NY)',
    'This is a fully remote role, not hybrid or on-site.',
    'Remote job - you do not need to relocate',
    'Remote role, with a laptop and equipment provided',
    'Remote role (UK) with flexible working policy',
    'Work from home 5 days a week',
  ].map((text) => ({ text, source: 'description' as const, workplace: 'remote' as const })),
  ...['Hybrid role, not remote', 'Hybrid working - not fully remote'].map((text) => ({
    text,
    source: 'description' as const,
    workplace: 'hybrid' as const,
  })),
];
