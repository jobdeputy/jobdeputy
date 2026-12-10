/**
 * #378: the United States pack. Places: the 50 states and DC, the larger cities chosen from
 * GeoNames' places of about 100,000 people or more (CC BY 4.0;
 * packages/catalog/data/places/README.md), the smaller towns where many tech jobs are
 * ("Mountain View", "Redmond"), and the metro areas postings use.
 */
import type { CountryPack, PackRegion } from './country.js';

const STATES: readonly PackRegion[] = [
  ['AL', 'Alabama'],
  ['AK', 'Alaska'],
  ['AZ', 'Arizona'],
  ['AR', 'Arkansas'],
  ['CA', 'California'],
  ['CO', 'Colorado'],
  ['CT', 'Connecticut'],
  ['DE', 'Delaware'],
  ['DC', 'District of Columbia', 'Washington DC', 'Washington D.C.', 'D.C.'],
  ['FL', 'Florida'],
  ['GA', 'Georgia'],
  ['HI', 'Hawaii'],
  ['ID', 'Idaho'],
  ['IL', 'Illinois'],
  ['IN', 'Indiana'],
  ['IA', 'Iowa'],
  ['KS', 'Kansas'],
  ['KY', 'Kentucky'],
  ['LA', 'Louisiana'],
  ['ME', 'Maine'],
  ['MD', 'Maryland'],
  ['MA', 'Massachusetts'],
  ['MI', 'Michigan'],
  ['MN', 'Minnesota'],
  ['MS', 'Mississippi'],
  ['MO', 'Missouri'],
  ['MT', 'Montana'],
  ['NE', 'Nebraska'],
  ['NV', 'Nevada'],
  ['NH', 'New Hampshire'],
  ['NJ', 'New Jersey'],
  ['NM', 'New Mexico'],
  ['NY', 'New York', 'New York State'],
  ['NC', 'North Carolina'],
  ['ND', 'North Dakota'],
  ['OH', 'Ohio'],
  ['OK', 'Oklahoma'],
  ['OR', 'Oregon'],
  ['PA', 'Pennsylvania'],
  ['RI', 'Rhode Island'],
  ['SC', 'South Carolina'],
  ['SD', 'South Dakota'],
  ['TN', 'Tennessee'],
  ['TX', 'Texas'],
  ['UT', 'Utah'],
  ['VT', 'Vermont'],
  ['VA', 'Virginia'],
  ['WA', 'Washington', 'Washington State'],
  ['WV', 'West Virginia'],
  ['WI', 'Wisconsin'],
  ['WY', 'Wyoming'],
].map(([code, name, ...aliases]) => ({
  id: code as string,
  code: code as string,
  name: name as string,
  ...(aliases.length > 0 ? { aliases } : {}),
}));

// name|state|aliases. A name in several states is listed in each; the reader then gives only
// the country unless the state is written beside it.
const CITIES = `
New York|NY|New York City|NYC|Manhattan|Brooklyn|Queens|The Bronx|Staten Island
Los Angeles|CA
Chicago|IL
Houston|TX
Phoenix|AZ
Philadelphia|PA|Philly
San Antonio|TX
San Diego|CA
Dallas|TX
Jacksonville|FL
Fort Worth|TX
San Jose|CA
Austin|TX
Columbus|OH
Columbus|GA
Charlotte|NC
Indianapolis|IN
San Francisco|CA
Seattle|WA
Denver|CO
Washington|DC|Washington DC|Washington D.C.
Nashville|TN
Oklahoma City|OK
El Paso|TX
Boston|MA
Portland|OR
Portland|ME
Detroit|MI
Las Vegas|NV
Memphis|TN
Louisville|KY
Baltimore|MD
Albuquerque|NM
Milwaukee|WI
Tucson|AZ
Fresno|CA
Sacramento|CA
Atlanta|GA
Miami|FL
Omaha|NE
Raleigh|NC
Kansas City|MO
Kansas City|KS
Long Beach|CA
Mesa|AZ
Colorado Springs|CO
Virginia Beach|VA
Oakland|CA
Tampa|FL
Tulsa|OK
Minneapolis|MN
Wichita|KS
Arlington|TX
Arlington|VA
Bakersfield|CA
Cleveland|OH
New Orleans|LA
Aurora|CO
Aurora|IL
Honolulu|HI
Anaheim|CA
Orlando|FL
Lexington|KY
Riverside|CA
Corpus Christi|TX
Cincinnati|OH
Santa Ana|CA
Stockton|CA
Pittsburgh|PA
Saint Paul|MN
Lincoln|NE
Anchorage|AK
Henderson|NV
Greensboro|NC
Plano|TX
Newark|NJ
Newark|DE
Newark|OH
Newark|CA
Madison|WI
Saint Louis|MO
Chula Vista|CA
Toledo|OH
Jersey City|NJ
Reno|NV
Chandler|AZ
Fort Wayne|IN
Buffalo|NY
Durham|NC
Saint Petersburg|FL
Irvine|CA
Laredo|TX
Lubbock|TX
Gilbert|AZ
Winston-Salem|NC
Glendale|AZ
Glendale|CA
Norfolk|VA
Garland|TX
Scottsdale|AZ
Irving|TX
Boise|ID
Chesapeake|VA
Fremont|CA
Spokane|WA
Baton Rouge|LA
Richmond|VA
Richmond|CA
Tacoma|WA
San Bernardino|CA
Salt Lake City|UT
Huntsville|AL
Des Moines|IA
Rochester|NY
Rochester|MN
Worcester|MA
Little Rock|AR
Tallahassee|FL
Panama City|FL
Yonkers|NY
Akron|OH
Vancouver|WA
Birmingham|AL
Montgomery|AL
Grand Rapids|MI
Providence|RI
Knoxville|TN
Overland Park|KS
Fort Lauderdale|FL
Chattanooga|TN
Eugene|OR
Tempe|AZ
Salem|OR
Sioux Falls|SD
Fort Collins|CO
Springfield|MO
Springfield|MA
Springfield|IL
Cary|NC
Alexandria|VA
Sunnyvale|CA
Frisco|TX
Pasadena|CA
Pasadena|TX
Jackson|MS
Naperville|IL
Savannah|GA
Bridgeport|CT
Syracuse|NY
Torrance|CA
Columbia|SC
Columbia|MO
Bellevue|WA
Bellevue|NE
Manhattan|KS
Dayton|OH
Charleston|SC
Stamford|CT
New Haven|CT
Hartford|CT
Santa Clara|CA
Berkeley|CA
Ann Arbor|MI
Boulder|CO
Cambridge|MA
Manchester|NH
Albany|NY
Lansing|MI
Provo|UT
San Mateo|CA
Edison|NJ
Hillsboro|OR
Renton|WA
Everett|WA
Burbank|CA
Costa Mesa|CA
Carlsbad|CA
Richardson|TX
Round Rock|TX
Mountain View|CA
Palo Alto|CA
Menlo Park|CA
Cupertino|CA
Redwood City|CA
South San Francisco|CA
San Ramon|CA
Pleasanton|CA
Santa Monica|CA
Culver City|CA
El Segundo|CA
Redmond|WA
Kirkland|WA
Reston|VA
Herndon|VA
McLean|VA
Bethesda|MD
Rockville|MD
Somerville|MA
Waltham|MA
Hoboken|NJ
Princeton|NJ
White Plains|NY
Alpharetta|GA
Lehi|UT
Bentonville|AR
`;

export const usPack: CountryPack = {
  country: 'US',
  names: [
    'United States',
    'United States of America',
    'USA',
    'US',
    'U.S.',
    'U.S.A.',
    'United States (US)',
  ],
  regions: STATES,
  cities: CITIES,
  areas: [
    { name: 'Bay Area', region: 'CA' },
    { name: 'SF Bay Area', region: 'CA' },
    { name: 'San Francisco Bay Area', region: 'CA' },
    { name: 'Silicon Valley', region: 'CA' },
    { name: 'Southern California', region: 'CA' },
    { name: 'Northern California', region: 'CA' },
    { name: 'SoCal', region: 'CA' },
    { name: 'NorCal', region: 'CA' },
    { name: 'Inland Empire', region: 'CA' },
    { name: 'Orange County', region: 'CA' },
    { name: 'DFW', region: 'TX' },
    { name: 'Dallas-Fort Worth', region: 'TX' },
    { name: 'Dallas Fort Worth', region: 'TX' },
    { name: 'Research Triangle', region: 'NC' },
    { name: 'Research Triangle Park', region: 'NC' },
    { name: 'RTP', region: 'NC' },
    { name: 'Twin Cities', region: 'MN' },
    { name: 'Puget Sound', region: 'WA' },
    { name: 'Long Island', region: 'NY' },
    { name: 'Northern Virginia', region: 'VA' },
    { name: 'NoVA', region: 'VA' },
    { name: 'Tri-State', region: undefined },
    { name: 'Tri-State Area', region: undefined },
    { name: 'NY Tri-State', region: undefined },
    { name: 'DMV', region: undefined },
    { name: 'DC Metro', region: undefined },
    { name: 'Pacific Northwest', region: undefined },
    { name: 'Midwest', region: undefined },
  ].map(({ name, region }) => (region === undefined ? { name } : { name, region })),
  // From GeoNames: a place of 50,000 people or more of the same name in another country, at
  // least a tenth the size of ours, and not in the packs' tables. Georgia is the country.
  elsewhere: {
    'San Jose': 'CR PH',
    'Santa Ana': 'SV',
    'Santa Clara': 'CU',
    'San Mateo': 'PH',
    'Saint Paul': 'RE',
    'Saint Louis': 'SN',
    'Saint Petersburg': 'RU',
    Alexandria: 'EG',
    Aurora: 'CA',
    Cambridge: 'CA',
    Richmond: 'CA',
    Toledo: 'ES PH BR',
    Vancouver: 'CA',
    Worcester: 'ZA',
    Georgia: 'GE',
    // County Durham, and Durham, England (each under 50,000 as a city; the county is larger).
    Durham: 'GB',
    // The large cities of countries whose ISO code is also a state's ("Casablanca, MA" is
    // Morocco's), so a town we do not list beside "MA", "MD" or "PA" can stay a US town.
    // From GeoNames, 300,000 people or more. Panama City, Florida, is listed as a city.
    Casablanca: 'MA',
    Rabat: 'MA',
    Fes: 'MA',
    Fez: 'MA',
    Tangier: 'MA',
    Marrakesh: 'MA',
    Marrakech: 'MA',
    Chisinau: 'MD',
    Tirana: 'AL',
    'Panama City': 'PA',
    'San Miguelito': 'PA',
    Libreville: 'GA',
    Baku: 'AZ',
    Vientiane: 'LA',
    'Ulan Bator': 'MN',
    Ulaanbaatar: 'MN',
    Niamey: 'NE',
    Khartoum: 'SD',
    Omdurman: 'SD',
    Tunis: 'TN',
    Podgorica: 'ME',
  },
  currency: 'USD',
  money: { own: ['US$', 'USD'], shared: ['$'] },
  workplace: {
    remote: ['telecommute', 'telecommuting', 'virtual'],
    hybrid: [],
    onsite: ['in person', 'in-person'],
  },
  timeZone: 'America/New_York',
  legalNote:
    'Pay is shown as the employer posted it, in US dollars, and is not checked or converted. Several states and cities require a pay range in a job posting; whether a posting meets them is for the employer.',
};
