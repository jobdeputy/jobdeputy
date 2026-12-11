/**
 * #378: the United Kingdom pack (ISO code GB). Places: the four nations, the English regions
 * and the counties postings name, and the towns and cities of about 100,000 people or more in
 * GeoNames (CC BY 4.0; packages/catalog/data/places/README.md) less London's boroughs and
 * districts, which are kept as parts of London. A place's region is its nation.
 */
import type { CountryPack, PackArea } from './country.js';

const ENGLAND = 'England';

// name|nation|aliases
const CITIES = `
London|England|City of London|Central London|City of Westminster
Birmingham|England
Glasgow|Scotland
Manchester|England
Sheffield|England
Leeds|England
Edinburgh|Scotland
Liverpool|England
Bristol|England
Cardiff|Wales
Leicester|England
Bradford|England
Belfast|Northern Ireland
Coventry|England
Birkenhead|England
Nottingham|England
Reading|England
Hull|England|Kingston upon Hull
Preston|England
Swansea|Wales
Newcastle upon Tyne|England|Newcastle-upon-Tyne
Southend-on-Sea|England|Southend
Brighton|England|Brighton and Hove|Brighton & Hove
Derby|England
Southampton|England
Wolverhampton|England
Plymouth|England
Stoke-on-Trent|England
Milton Keynes|England
Northampton|England
Oldham|England
Luton|England
Portsmouth|England
Swindon|England
Dudley|England
Aberdeen|Scotland
Ipswich|England
Wigan|England
Warrington|England
Walsall|England
Mansfield|England
Sunderland|England
Slough|England
Bournemouth|England
Peterborough|England
Oxford|England
Newport|Wales
York|England
Telford|England
Poole|England
Huddersfield|England
Dundee|Scotland
Blackburn|England
Cambridge|England
Blackpool|England
Basildon|England
Norwich|England
Middlesbrough|England
Bolton|England
Stockport|England
High Wycombe|England
Gloucester|England
Exeter|England
Colchester|England
Salford|England
Solihull|England
Watford|England
Crawley|England
Cheltenham|England
Rotherham|England
Worthing|England
Doncaster|England
Chelmsford|England
Wakefield|England
Basingstoke|England
Maidstone|England
Bedford|England
Woking|England
Lincoln|England
Eastbourne|England
Worcester|England
Bath|England
Guildford|England
Stirling|Scotland
Inverness|Scotland
Perth|Scotland
Derry|Northern Ireland|Londonderry
`;

// The parts of London postings name, as London.
const LONDON_PARTS = [
  'Greater London',
  'Canary Wharf',
  'Shoreditch',
  'Islington',
  'Croydon',
  'Hammersmith',
  'Southwark',
  'King’s Cross',
  "King's Cross",
  'Kings Cross',
  'Paddington',
  'Holborn',
  'Farringdon',
];

// Regions and counties of England postings name; each is in England only.
const ENGLISH_AREAS = [
  'North East England',
  'North West England',
  'Yorkshire and the Humber',
  'Yorkshire',
  'West Yorkshire',
  'South Yorkshire',
  'North Yorkshire',
  'East Midlands',
  'West Midlands',
  'Midlands',
  'East of England',
  'East Anglia',
  'South East England',
  'South West England',
  'Home Counties',
  'Thames Valley',
  'M4 Corridor',
  'Greater Manchester',
  'Merseyside',
  'Tyne and Wear',
  'Berkshire',
  'Buckinghamshire',
  'Cambridgeshire',
  'Cheshire',
  'Cornwall',
  'Cumbria',
  'Derbyshire',
  'Devon',
  'Dorset',
  'Essex',
  'Gloucestershire',
  'Hampshire',
  'Hertfordshire',
  'Lancashire',
  'Leicestershire',
  'Lincolnshire',
  'Norfolk',
  'Northamptonshire',
  'Nottinghamshire',
  'Oxfordshire',
  'Somerset',
  'Staffordshire',
  'Suffolk',
  'Kent',
  'Surrey',
  'Sussex',
  'East Sussex',
  'West Sussex',
  'Warwickshire',
  'Wiltshire',
  'Worcestershire',
];

const areas: PackArea[] = [
  ...LONDON_PARTS.map((name) => ({ name, region: ENGLAND, city: 'London' })),
  ...ENGLISH_AREAS.map((name) => ({ name, region: ENGLAND })),
  { name: 'Scottish Highlands', region: 'Scotland' },
  { name: 'Central Belt', region: 'Scotland' },
  { name: 'South Wales', region: 'Wales' },
  { name: 'North Wales', region: 'Wales' },
];

export const gbPack: CountryPack = {
  country: 'GB',
  names: [
    'United Kingdom',
    'UK',
    'U.K.',
    'GB',
    'GBR',
    'Great Britain',
    'Britain',
    'United Kingdom of Great Britain and Northern Ireland',
  ],
  regions: [
    { id: ENGLAND, name: ENGLAND },
    { id: 'Scotland', name: 'Scotland' },
    { id: 'Wales', name: 'Wales', aliases: ['Cymru'] },
    { id: 'Northern Ireland', name: 'Northern Ireland', aliases: ['NI'] },
  ],
  cities: CITIES,
  areas,
  // From GeoNames: a place of 50,000 people or more of the same name in another country, at
  // least a tenth the size of ours, and not in the packs' tables (US towns included).
  elsewhere: {
    Aberdeen: 'HK',
    Perth: 'AU',
    Bristol: 'US',
    Cambridge: 'CA',
    Dundee: 'ZA',
    Gloucester: 'CA',
    Guildford: 'CA',
    Hull: 'CA',
    Mansfield: 'US',
    Peterborough: 'CA',
    Plymouth: 'US',
    Portsmouth: 'US',
    Reading: 'US',
    Wakefield: 'US',
    Worcester: 'ZA',
    Kent: 'US',
    Suffolk: 'US',
    Surrey: 'CA',
  },
  currency: 'GBP',
  money: { own: ['£', 'GBP'], shared: [] },
  workplace: {
    remote: ['home-based', 'homebased', 'home working', 'working from home'],
    hybrid: ['hybrid working'],
    // A field-based job travels to customers or sites: it is not done from home.
    onsite: ['office-based', 'field-based'],
  },
  timeZone: 'Europe/London',
  legalNote:
    'Pay is shown as the employer posted it, in pounds before tax, and is not checked or converted. A day rate is for a contract, not a salary.',
};
