/**
 * #378: the India pack. Places: the 28 states and 8 union territories with their older
 * names, the larger cities chosen from GeoNames' places of about 300,000 people or more (CC BY 4.0;
 * packages/catalog/data/places/README.md) with the names postings still use ("Bangalore",
 * "Gurgaon", "Bombay"), the tech towns near them ("Noida", "Mohali"), and the districts and
 * parks postings name as the place ("Whitefield", "Hinjewadi", "Gachibowli").
 */
import type { CountryPack, PackArea } from './country.js';

const STATES: readonly (readonly [string, ...string[]])[] = [
  ['Andhra Pradesh'],
  ['Arunachal Pradesh'],
  ['Assam'],
  ['Bihar'],
  ['Chhattisgarh', 'Chattisgarh'],
  ['Goa'],
  ['Gujarat'],
  ['Haryana'],
  ['Himachal Pradesh'],
  ['Jharkhand'],
  ['Karnataka'],
  ['Kerala'],
  ['Madhya Pradesh'],
  ['Maharashtra'],
  ['Manipur'],
  ['Meghalaya'],
  ['Mizoram'],
  ['Nagaland'],
  ['Odisha', 'Orissa'],
  ['Punjab'],
  ['Rajasthan'],
  ['Sikkim'],
  ['Tamil Nadu'],
  ['Telangana'],
  ['Tripura'],
  ['Uttar Pradesh'],
  ['Uttarakhand', 'Uttaranchal'],
  ['West Bengal'],
  ['Andaman and Nicobar Islands'],
  ['Chandigarh'],
  ['Dadra and Nagar Haveli and Daman and Diu'],
  ['Delhi', 'NCT of Delhi', 'National Capital Territory of Delhi'],
  ['Jammu and Kashmir', 'J&K'],
  ['Ladakh'],
  ['Lakshadweep'],
  ['Puducherry', 'Pondicherry'],
];

/**
 * The codes postings write after a city ("Bengaluru, KA", "Gurugram, HR", "Noida, UP"). Left
 * out: those another country uses far more ("BR" Brazil, "CG" Congo, "GA" Georgia the state,
 * "UK" for Uttarakhand, "OR" for Odisha, "CH" Switzerland). "TN" is Tennessee's too, and "HR",
 * "MH" and "MP" are other countries' codes, so beside a town the packs do not know they say
 * nothing (places.ts).
 */
const CODES: Readonly<Record<string, string>> = {
  'Andhra Pradesh': 'AP',
  Assam: 'AS',
  Gujarat: 'GJ',
  Haryana: 'HR',
  'Himachal Pradesh': 'HP',
  Jharkhand: 'JH',
  Karnataka: 'KA',
  Kerala: 'KL',
  'Madhya Pradesh': 'MP',
  Maharashtra: 'MH',
  Odisha: 'OD',
  Punjab: 'PB',
  Rajasthan: 'RJ',
  'Tamil Nadu': 'TN',
  Telangana: 'TS',
  'Uttar Pradesh': 'UP',
  'West Bengal': 'WB',
  Delhi: 'DL',
  'Jammu and Kashmir': 'JK',
};

// name|state|aliases
const CITIES = `
Mumbai|Maharashtra|Bombay|Greater Mumbai
Delhi|Delhi|New Delhi
Bengaluru|Karnataka|Bangalore|Bengaluru Urban|Bangalore Urban
Hyderabad|Telangana
Secunderabad|Telangana
Ahmedabad|Gujarat
Chennai|Tamil Nadu|Madras
Kolkata|West Bengal|Calcutta
Surat|Gujarat
Pune|Maharashtra|Poona
Jaipur|Rajasthan
Kanpur|Uttar Pradesh
Navi Mumbai|Maharashtra|New Bombay
Lucknow|Uttar Pradesh
Nagpur|Maharashtra
Coimbatore|Tamil Nadu
Indore|Madhya Pradesh
Thane|Maharashtra
Vadodara|Gujarat|Baroda
Bhopal|Madhya Pradesh
Pimpri-Chinchwad|Maharashtra
Patna|Bihar
Ludhiana|Punjab
Nashik|Maharashtra|Nasik
Madurai|Tamil Nadu
Agra|Uttar Pradesh
Faridabad|Haryana
Rajkot|Gujarat
Jamshedpur|Jharkhand
Meerut|Uttar Pradesh
Srinagar|Jammu and Kashmir
Ghaziabad|Uttar Pradesh
Aurangabad|Maharashtra|Chhatrapati Sambhajinagar
Aurangabad|Bihar
Varanasi|Uttar Pradesh|Banaras|Benares
Amritsar|Punjab
Vijayawada|Andhra Pradesh
Ranchi|Jharkhand
Jabalpur|Madhya Pradesh
Prayagraj|Uttar Pradesh|Allahabad
Visakhapatnam|Andhra Pradesh|Vizag|Vishakhapatnam
Jodhpur|Rajasthan
Gwalior|Madhya Pradesh
Howrah|West Bengal
Raipur|Chhattisgarh
Tiruchirappalli|Tamil Nadu|Trichy
Kota|Rajasthan
Solapur|Maharashtra|Sholapur
Chandigarh|Chandigarh
Tiruppur|Tamil Nadu
Guwahati|Assam
Hubballi|Karnataka|Hubli|Hubli-Dharwad
Mysuru|Karnataka|Mysore
Salem|Tamil Nadu
Gurugram|Haryana|Gurgaon
Bhubaneswar|Odisha
Jalandhar|Punjab
Thiruvananthapuram|Kerala|Trivandrum
Warangal|Telangana
Puducherry|Puducherry|Pondicherry
Kochi|Kerala|Cochin|Ernakulam
Cuttack|Odisha
Jammu|Jammu and Kashmir
Kozhikode|Kerala|Calicut
Dehradun|Uttarakhand
Mangaluru|Karnataka|Mangalore
Belagavi|Karnataka|Belgaum
Vellore|Tamil Nadu
Udaipur|Rajasthan
Thrissur|Kerala|Trichur
Noida|Uttar Pradesh
Greater Noida|Uttar Pradesh
Gandhinagar|Gujarat
Mohali|Punjab|SAS Nagar|Sahibzada Ajit Singh Nagar
Panchkula|Haryana
Manesar|Haryana
Kalaburagi|Karnataka|Gulbarga
Shivamogga|Karnataka|Shimoga
Tumakuru|Karnataka|Tumkur
Durgapur|West Bengal
Siliguri|West Bengal
Nellore|Andhra Pradesh
Guntur|Andhra Pradesh
Tirupati|Andhra Pradesh
Kakinada|Andhra Pradesh
Panaji|Goa|Panjim
Margao|Goa|Madgaon
Shimla|Himachal Pradesh
`;

const areas: PackArea[] = [
  { name: 'Delhi NCR' },
  { name: 'NCR Delhi' },
  { name: 'Delhi-NCR' },
  { name: 'Delhi/NCR' },
  { name: 'New Delhi NCR' },
  { name: 'Mumbai Metropolitan Region', region: 'Maharashtra' },
  { name: 'MMR', region: 'Maharashtra' },
  ...[
    'Whitefield',
    'Electronic City',
    'Koramangala',
    'Marathahalli',
    'Bellandur',
    'Manyata Tech Park',
  ].map((name) => ({ name, region: 'Karnataka', city: 'Bengaluru' })),
  ...['Hinjewadi', 'Hinjawadi', 'Kharadi', 'Magarpatta', 'Viman Nagar', 'Baner'].map((name) => ({
    name,
    region: 'Maharashtra',
    city: 'Pune',
  })),
  ...['Powai', 'Andheri', 'Bandra Kurla Complex', 'BKC', 'Goregaon', 'Lower Parel', 'Malad'].map(
    (name) => ({ name, region: 'Maharashtra', city: 'Mumbai' }),
  ),
  ...['Gachibowli', 'HITEC City', 'Hitech City', 'Madhapur', 'Kondapur', 'Cyberabad'].map(
    (name) => ({ name, region: 'Telangana', city: 'Hyderabad' }),
  ),
  ...['Sholinganallur', 'Guindy', 'Perungudi', 'Siruseri', 'OMR Chennai'].map((name) => ({
    name,
    region: 'Tamil Nadu',
    city: 'Chennai',
  })),
  ...['Salt Lake Sector V', 'Rajarhat'].map((name) => ({
    name,
    region: 'West Bengal',
    city: 'Kolkata',
  })),
  { name: 'Technopark', region: 'Kerala', city: 'Thiruvananthapuram' },
  { name: 'Infopark', region: 'Kerala', city: 'Kochi' },
  { name: 'GIFT City', region: 'Gujarat', city: 'Gandhinagar' },
];

export const inPack: CountryPack = {
  country: 'IN',
  names: ['India', 'IND', 'Bharat', 'Republic of India'],
  regions: STATES.map(([name, ...aliases]) => ({
    id: name,
    name,
    ...(aliases.length > 0 ? { aliases } : {}),
    ...(CODES[name] !== undefined ? { code: CODES[name] } : {}),
  })),
  cities: CITIES,
  areas,
  elsewhere: {
    Hyderabad: 'PK',
    Punjab: 'PK',
    Kochi: 'JP',
  },
  currency: 'INR',
  money: { own: ['₹', 'INR'], shared: ['Rs', 'Rs.'] },
  workplace: {
    remote: ['WFH', 'permanent WFH'],
    hybrid: [],
    onsite: ['WFO', 'work from office'],
  },
  timeZone: 'Asia/Kolkata',
  legalNote:
    'Pay is shown as the employer posted it, in rupees, and is not checked or converted. A figure given as CTC or LPA is the cost to the company for a year, which is more than the take-home pay.',
};
