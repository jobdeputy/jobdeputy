import type { LinkedEmployer } from './bridges.js';

/**
 * #634: the large US IT employers whose own Workday career site every person who searches in the
 * US may be linked to, largest first (`weight`: estimated IT petitions, fiscal year 2023). Links
 * only: nothing here is read, and no request is made to these hosts (#503).
 *
 * Written by `measure:coverage --workday-links` from the coverage study and the reviewed list
 * `packages/catalog/data/us-employers/workday-links.tsv`: change that list, not this file. Only
 * the API imports it, so the web app's bundle doesn't carry it.
 */
export const WORKDAY_EMPLOYERS: readonly (LinkedEmployer & { weight: number })[] = [
  {
    company: 'Walmart',
    url: 'https://walmart.wd504.myworkdayjobs.com/WalmartExternal',
    weight: 1234,
  },
  {
    company: 'Accenture',
    url: 'https://accenture.wd103.myworkdayjobs.com/AccentureCareers',
    weight: 828,
  },
  {
    company: 'Fidelity Investments',
    url: 'https://wd1.myworkdaysite.com/recruiting/fmr/FidelityCareers',
    weight: 728,
  },
  {
    company: 'Capital One',
    url: 'https://capitalone.wd12.myworkdayjobs.com/Capital_One',
    weight: 640,
  },
  {
    company: 'CVS Health',
    url: 'https://cvshealth.wd1.myworkdayjobs.com/cvs_health_careers',
    weight: 491,
  },
  {
    company: 'Salesforce',
    url: 'https://salesforce.wd12.myworkdayjobs.com/external_career_site',
    weight: 468,
  },
  {
    company: 'Citi',
    url: 'https://citi.wd5.myworkdayjobs.com/2',
    weight: 427,
  },
  {
    company: 'Visa',
    url: 'https://visa.wd5.myworkdayjobs.com/Visa',
    weight: 384,
  },
  {
    company: 'Broadcom',
    url: 'https://broadcom.wd1.myworkdayjobs.com/external_career',
    weight: 337,
  },
  {
    company: 'Qualcomm',
    url: 'https://qualcomm.wd12.myworkdayjobs.com/external',
    weight: 329,
  },
  {
    company: 'Elevance Health',
    url: 'https://elevancehealth.wd1.myworkdayjobs.com/ant',
    weight: 314,
  },
  {
    company: 'Intel',
    url: 'https://intel.wd1.myworkdayjobs.com/External',
    weight: 311,
  },
  {
    company: 'PayPal',
    url: 'https://paypal.wd1.myworkdayjobs.com/jobs',
    weight: 299,
  },
  { company: 'eBay', url: 'https://ebay.wd5.myworkdayjobs.com/apply', weight: 289 },
  {
    company: 'U.S. Bank',
    url: 'https://usbank.wd1.myworkdayjobs.com/US_Bank_Careers',
    weight: 276,
  },
  {
    company: 'Cigna',
    url: 'https://cigna.wd5.myworkdayjobs.com/cignacareers',
    weight: 274,
  },
  {
    company: 'Barclays',
    url: 'https://barclays.wd3.myworkdayjobs.com/External_Career_Site_Barclays',
    weight: 271,
  },
  {
    company: 'Hewlett Packard Enterprise',
    url: 'https://hpe.wd5.myworkdayjobs.com/jobsathpe',
    weight: 270,
  },
  {
    company: 'Comcast',
    url: 'https://comcast.wd115.myworkdayjobs.com/Comcast_Careers',
    weight: 269,
  },
  {
    company: 'Mastercard',
    url: 'https://mastercard.wd1.myworkdayjobs.com/CorporateCareers',
    weight: 260,
  },
  {
    company: 'Synechron',
    url: 'https://synechron.wd1.myworkdayjobs.com/SynechronCareers',
    weight: 259,
  },
  {
    company: 'Bank of America',
    url: 'https://ghr.wd1.myworkdayjobs.com/lateral-us',
    weight: 242,
  },
  {
    company: 'Expedia',
    url: 'https://expedia.wd108.myworkdayjobs.com/search',
    weight: 216,
  },
  {
    company: 'Concentrix',
    url: 'https://cnx.wd1.myworkdayjobs.com/external_global',
    weight: 209,
  },
  {
    company: 'DXC Technology',
    url: 'https://dxctechnology.wd1.myworkdayjobs.com/DXCJobs',
    weight: 202,
  },
  {
    company: 'NVIDIA',
    url: 'https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite',
    weight: 201,
  },
  {
    company: 'Adobe',
    url: 'https://adobe.wd5.myworkdayjobs.com/external_experienced',
    weight: 197,
  },
  {
    company: 'Lowe’s',
    url: 'https://lowes.wd5.myworkdayjobs.com/LWS_External_CS',
    weight: 192,
  },
  {
    company: 'Morgan Stanley',
    url: 'https://ms.wd5.myworkdayjobs.com/external',
    weight: 191,
  },
  {
    company: 'Yahoo',
    url: 'https://ouryahoo.wd5.myworkdayjobs.com/careers',
    weight: 184,
  },
  {
    company: 'Wells Fargo',
    url: 'https://wf.wd1.myworkdayjobs.com/wellsfargojobs',
    weight: 173,
  },
  {
    company: 'Palo Alto Networks',
    url: 'https://paloaltonetworks.wd5.myworkdayjobs.com/panwexternalcareers',
    weight: 148,
  },
  {
    company: 'GEICO',
    url: 'https://geico.wd1.myworkdayjobs.com/external',
    weight: 138,
  },
  {
    company: 'Verizon',
    url: 'https://verizon.wd12.myworkdayjobs.com/verizon-careers',
    weight: 134,
  },
  {
    company: 'Truist',
    url: 'https://truist.wd1.myworkdayjobs.com/careers',
    weight: 132,
  },
  {
    company: 'Rocket Companies',
    url: 'https://quickenloans.wd5.myworkdayjobs.com/rocket_careers',
    weight: 111,
  },
  {
    company: 'Nike',
    url: 'https://nike.wd1.myworkdayjobs.com/nke',
    weight: 108,
  },
  {
    company: 'T-Mobile',
    url: 'https://tmobile.wd1.myworkdayjobs.com/external',
    weight: 107,
  },
  {
    company: 'Deutsche Bank',
    url: 'https://db.wd3.myworkdayjobs.com/dbwebsite',
    weight: 105,
  },
  {
    company: 'Workday',
    url: 'https://workday.wd5.myworkdayjobs.com/workday',
    weight: 101,
  },
  {
    company: 'State Street',
    url: 'https://statestreet.wd1.myworkdayjobs.com/global',
    weight: 99,
  },
  {
    company: 'LexisNexis Risk Solutions',
    url: 'https://relx.wd3.myworkdayjobs.com/RiskSolutions',
    weight: 96,
  },
  {
    company: 'Autodesk',
    url: 'https://autodesk.wd1.myworkdayjobs.com/ext',
    weight: 90,
  },
  {
    company: 'Zillow',
    url: 'https://zillow.wd5.myworkdayjobs.com/zillow_group_external',
    weight: 90,
  },
  {
    company: 'TransUnion',
    url: 'https://transunion.wd5.myworkdayjobs.com/transunion',
    weight: 88,
  },
  {
    company: 'Genpact',
    url: 'https://genpact.wd108.myworkdayjobs.com/External_Careers',
    weight: 85,
  },
  {
    company: 'Target',
    url: 'https://target.wd5.myworkdayjobs.com/targetcareers',
    weight: 83,
  },
  {
    company: 'Home Depot',
    url: 'https://homedepot.wd5.myworkdayjobs.com/CareerDepot',
    weight: 81,
  },
  {
    company: 'AT&T',
    url: 'https://att.wd1.myworkdayjobs.com/ATTGeneral',
    weight: 79,
  },
  {
    company: 'FIS',
    url: 'https://fis.wd5.myworkdayjobs.com/SearchJobs',
    weight: 79,
  },
  {
    company: 'Snap',
    url: 'https://snapchat.wd1.myworkdayjobs.com/snap',
    weight: 77,
  },
  {
    company: 'Chewy',
    url: 'https://chewy.wd5.myworkdayjobs.com/external',
    weight: 74,
  },
  {
    company: 'MUFG',
    url: 'https://mufgub.wd3.myworkdayjobs.com/MUFG-Careers',
    weight: 74,
  },
  {
    company: 'Samsung',
    url: 'https://sec.wd3.myworkdayjobs.com/Samsung_Careers',
    weight: 72,
  },
  {
    company: 'Wolters Kluwer',
    url: 'https://wk.wd3.myworkdayjobs.com/External',
    weight: 70,
  },
  {
    company: 'J.B. Hunt',
    url: 'https://jbhunt.wd501.myworkdayjobs.com/careers',
    weight: 68,
  },
  {
    company: 'Centene',
    url: 'https://centene.wd5.myworkdayjobs.com/centene_external',
    weight: 66,
  },
  {
    company: 'Vanguard',
    url: 'https://vanguard.wd5.myworkdayjobs.com/vanguard_external',
    weight: 60,
  },
  {
    company: 'Nordstrom',
    url: 'https://nordstrom.wd501.myworkdayjobs.com/nordstrom_careers',
    weight: 59,
  },
  {
    company: '7-Eleven',
    url: 'https://7eleven.wd3.myworkdayjobs.com/7eleven',
    weight: 56,
  },
  {
    company: 'Highmark Health',
    url: 'https://highmarkhealth.wd1.myworkdayjobs.com/highmark',
    weight: 56,
  },
  {
    company: 'Caterpillar',
    url: 'https://cat.wd5.myworkdayjobs.com/CaterpillarCareers',
    weight: 55,
  },
  {
    company: 'F5',
    url: 'https://ffive.wd5.myworkdayjobs.com/f5jobs',
    weight: 55,
  },
  {
    company: 'Amgen',
    url: 'https://amgen.wd1.myworkdayjobs.com/careers',
    weight: 53,
  },
  {
    company: 'BlackRock',
    url: 'https://blackrock.wd1.myworkdayjobs.com/blackrock_professional',
    weight: 51,
  },
  {
    company: 'Medline',
    url: 'https://medline.wd5.myworkdayjobs.com/medline',
    weight: 50,
  },
  {
    company: 'Motorola Solutions',
    url: 'https://motorolasolutions.wd5.myworkdayjobs.com/careers',
    weight: 50,
  },
  {
    company: 'Cox Automotive',
    url: 'https://cox.wd1.myworkdayjobs.com/cox_external_career_site_1',
    weight: 48,
  },
  {
    company: 'Cardinal Health',
    url: 'https://cardinalhealth.wd1.myworkdayjobs.com/ext',
    weight: 47,
  },
  {
    company: 'McKesson',
    url: 'https://mckesson.wd3.myworkdayjobs.com/external_careers',
    weight: 47,
  },
  {
    company: 'Equinix',
    url: 'https://equinix.wd1.myworkdayjobs.com/external',
    weight: 45,
  },
  {
    company: 'Manhattan Associates',
    url: 'https://manh.wd5.myworkdayjobs.com/external',
    weight: 45,
  },
  {
    company: 'Freddie Mac',
    url: 'https://freddiemac.wd5.myworkdayjobs.com/external',
    weight: 43,
  },
  {
    company: 'M&T Bank',
    url: 'https://mtb.wd5.myworkdayjobs.com/MTB',
    weight: 43,
  },
  {
    company: 'Southwest Airlines',
    url: 'https://swa.wd1.myworkdayjobs.com/external',
    weight: 43,
  },
  {
    company: 'Stellantis',
    url: 'https://fca.wd3.myworkdayjobs.com/fca_careers',
    weight: 43,
  },
  {
    company: 'USAA',
    url: 'https://usaa.wd1.myworkdayjobs.com/USAAJOBSWD',
    weight: 43,
  },
  {
    company: 'Ameriprise',
    url: 'https://ameriprise.wd5.myworkdayjobs.com/Ameriprise',
    weight: 42,
  },
  {
    company: 'Raymond James',
    url: 'https://raymondjames.wd1.myworkdayjobs.com/raymondjamescareers',
    weight: 42,
  },
  {
    company: 'Thermo Fisher Scientific',
    url: 'https://thermofisher.wd5.myworkdayjobs.com/thermofishercareers',
    weight: 42,
  },
  {
    company: 'Zoom',
    url: 'https://zoom.wd5.myworkdayjobs.com/zoom',
    weight: 42,
  },
  {
    company: 'American Family Insurance',
    url: 'https://amfam.wd1.myworkdayjobs.com/careers',
    weight: 40,
  },
  {
    company: 'CSAA Insurance Group',
    url: 'https://aaaie.wd1.myworkdayjobs.com/csaacareers',
    weight: 40,
  },
  {
    company: 'HCSC',
    url: 'https://hcsc.wd1.myworkdayjobs.com/HCSC_External',
    weight: 40,
  },
  {
    company: 'Broadridge',
    url: 'https://broadridge.wd5.myworkdayjobs.com/Careers',
    weight: 39,
  },
  {
    company: 'LPL Financial',
    url: 'https://lplfinancial.wd1.myworkdayjobs.com/external',
    weight: 39,
  },
  {
    company: 'Medtronic',
    url: 'https://medtronic.wd1.myworkdayjobs.com/medtroniccareers',
    weight: 38,
  },
  {
    company: 'Teladoc Health',
    url: 'https://teladoc.wd503.myworkdayjobs.com/teladochealth_is_hiring',
    weight: 37,
  },
  {
    company: 'Western Alliance Bank',
    url: 'https://westernalliancebank.wd5.myworkdayjobs.com/WAB',
    weight: 37,
  },
  {
    company: 'KLA',
    url: 'https://kla.wd1.myworkdayjobs.com/search',
    weight: 36,
  },
  {
    company: 'Prudential',
    url: 'https://pru.wd5.myworkdayjobs.com/Careers',
    weight: 35,
  },
  {
    company: 'PIMCO',
    url: 'https://pimco.wd1.myworkdayjobs.com/pimco-careers',
    weight: 34,
  },
  {
    company: 'NCR Voyix',
    url: 'https://ncr.wd1.myworkdayjobs.com/ext_us',
    weight: 33,
  },
  {
    company: 'Nationwide',
    url: 'https://nationwide.wd1.myworkdayjobs.com/nationwide_career',
    weight: 33,
  },
  {
    company: 'CrowdStrike',
    url: 'https://crowdstrike.wd5.myworkdayjobs.com/crowdstrikecareers',
    weight: 32,
  },
  {
    company: 'PNC',
    url: 'https://pnc.wd5.myworkdayjobs.com/external',
    weight: 32,
  },
  {
    company: 'Travelers',
    url: 'https://travelers.wd5.myworkdayjobs.com/External',
    weight: 32,
  },
  {
    company: 'Aptiv',
    url: 'https://aptiv.wd5.myworkdayjobs.com/aptiv_careers',
    weight: 31,
  },
  {
    company: 'BMO',
    url: 'https://bmo.wd3.myworkdayjobs.com/external',
    weight: 31,
  },
  {
    company: 'Guardian Life',
    url: 'https://guardianlife.wd5.myworkdayjobs.com/Guardian-Life-Careers',
    weight: 30,
  },
  {
    company: 'OCC (Options Clearing Corporation)',
    url: 'https://theocc.wd5.myworkdayjobs.com/careers',
    weight: 30,
  },
  {
    company: 'Red Hat',
    url: 'https://redhat.wd5.myworkdayjobs.com/jobs',
    weight: 30,
  },
  {
    company: 'Applied Materials',
    url: 'https://amat.wd1.myworkdayjobs.com/external',
    weight: 29,
  },
  {
    company: 'Asurion',
    url: 'https://asurion.wd5.myworkdayjobs.com/asurion_careers',
    weight: 29,
  },
  {
    company: 'Blue Yonder',
    url: 'https://jda.wd5.myworkdayjobs.com/jda_careers',
    weight: 29,
  },
  {
    company: 'Illumina',
    url: 'https://illumina.wd1.myworkdayjobs.com/illumina-careers',
    weight: 29,
  },
  {
    company: 'Labcorp',
    url: 'https://labcorp.wd1.myworkdayjobs.com/External',
    weight: 29,
  },
  {
    company: 'Cadence',
    url: 'https://cadence.wd1.myworkdayjobs.com/External_Careers',
    weight: 28,
  },
  {
    company: 'Wellington Management',
    url: 'https://wellington.wd5.myworkdayjobs.com/external',
    weight: 28,
  },
  {
    company: 'Gilead Sciences',
    url: 'https://gilead.wd1.myworkdayjobs.com/gileadcareers',
    weight: 26,
  },
  {
    company: 'ASML',
    url: 'https://asml.wd3.myworkdayjobs.com/asmlext1',
    weight: 25,
  },
  {
    company: 'HP',
    url: 'https://hp.wd5.myworkdayjobs.com/externalcareersite',
    weight: 25,
  },
  {
    company: 'University of Maryland',
    url: 'https://umd.wd115.myworkdayjobs.com/UMCP',
    weight: 25,
  },
  {
    company: 'Fannie Mae',
    url: 'https://fanniemae.wd1.myworkdayjobs.com/fanniemaecareers',
    weight: 23,
  },
  {
    company: 'Northern Trust',
    url: 'https://ntrs.wd1.myworkdayjobs.com/northerntrust',
    weight: 23,
  },
  {
    company: 'DraftKings',
    url: 'https://draftkings.wd1.myworkdayjobs.com/draftkings',
    weight: 22,
  },
  {
    company: 'Early Warning Services',
    url: 'https://earlywarning.wd5.myworkdayjobs.com/earlywarningcareers',
    weight: 22,
  },
  {
    company: 'IQVIA',
    url: 'https://iqvia.wd1.myworkdayjobs.com/iqvia',
    weight: 22,
  },
  {
    company: 'Proofpoint',
    url: 'https://proofpoint.wd5.myworkdayjobs.com/proofpointcareers',
    weight: 22,
  },
  {
    company: 'Quantiphi',
    url: 'https://quantiphi.wd1.myworkdayjobs.com/Careers_at_Quantiphi',
    weight: 22,
  },
  {
    company: 'CCC Intelligent Solutions',
    url: 'https://ccc.wd5.myworkdayjobs.com/ccc_External',
    weight: 21,
  },
  {
    company: 'AdventHealth',
    url: 'https://adventhealth.wd12.myworkdayjobs.com/ah_external_career_site',
    weight: 20,
  },
  {
    company: 'OCLC',
    url: 'https://oclc.wd1.myworkdayjobs.com/oclc_careers',
    weight: 20,
  },
  {
    company: 'Bristol Myers Squibb',
    url: 'https://bristolmyerssquibb.wd5.myworkdayjobs.com/bms',
    weight: 19,
  },
  {
    company: 'Carilion Clinic',
    url: 'https://carilionclinic.wd12.myworkdayjobs.com/external_careers',
    weight: 19,
  },
  {
    company: 'Cleveland Clinic',
    url: 'https://ccf.wd1.myworkdayjobs.com/clevelandcliniccareers',
    weight: 19,
  },
  {
    company: 'Presbyterian Healthcare Services',
    url: 'https://phsorg.wd1.myworkdayjobs.com/Careers',
    weight: 19,
  },
  {
    company: 'RBC',
    url: 'https://rbc.wd3.myworkdayjobs.com/rbcglobal1',
    weight: 19,
  },
  {
    company: 'Uline',
    url: 'https://uline.wd1.myworkdayjobs.com/uline_careers',
    weight: 19,
  },
  {
    company: 'University of Chicago',
    url: 'https://uchicago.wd5.myworkdayjobs.com/external',
    weight: 19,
  },
  {
    company: 'BlackLine',
    url: 'https://blackline.wd108.myworkdayjobs.com/BlackLineCareers',
    weight: 18,
  },
  {
    company: 'Bose',
    url: 'https://boseallaboutme.wd503.myworkdayjobs.com/bose_careers',
    weight: 18,
  },
  {
    company: 'Copart',
    url: 'https://copart.wd12.myworkdayjobs.com/copart',
    weight: 18,
  },
  {
    company: 'Dexcom',
    url: 'https://dexcom.wd1.myworkdayjobs.com/dexcom',
    weight: 18,
  },
  {
    company: 'GE HealthCare',
    url: 'https://gehc.wd5.myworkdayjobs.com/gehc_externalsite',
    weight: 18,
  },
  {
    company: 'Leidos',
    url: 'https://leidos.wd5.myworkdayjobs.com/external',
    weight: 18,
  },
  {
    company: 'Rackspace',
    url: 'https://rackspace.wd1.myworkdayjobs.com/External',
    weight: 18,
  },
  {
    company: 'Remitly',
    url: 'https://remitly.wd5.myworkdayjobs.com/remitly_careers',
    weight: 18,
  },
  {
    company: 'Vizient',
    url: 'https://vizient.wd1.myworkdayjobs.com/vizient_careers',
    weight: 18,
  },
  {
    company: 'athenahealth',
    url: 'https://athenahealth.wd1.myworkdayjobs.com/external',
    weight: 18,
  },
  {
    company: 'BlueCross BlueShield of Tennessee',
    url: 'https://bcbst.wd1.myworkdayjobs.com/external',
    weight: 17,
  },
  {
    company: 'Cohesity',
    url: 'https://cohesity.wd5.myworkdayjobs.com/cohesity_careers',
    weight: 17,
  },
  {
    company: 'Memorial Sloan Kettering Cancer Center',
    url: 'https://msk.wd108.myworkdayjobs.com/MSKCC_Careers_Primary',
    weight: 17,
  },
  {
    company: 'Newrez',
    url: 'https://newrez.wd1.myworkdayjobs.com/nrz',
    weight: 17,
  },
  {
    company: 'PTC',
    url: 'https://ptc.wd1.myworkdayjobs.com/ptc',
    weight: 17,
  },
  {
    company: 'Shipt',
    url: 'https://shipt.wd1.myworkdayjobs.com/shipt_external',
    weight: 17,
  },
  {
    company: 'Calix',
    url: 'https://calix.wd1.myworkdayjobs.com/external',
    weight: 16,
  },
  {
    company: 'Carnegie Mellon University',
    url: 'https://cmu.wd115.myworkdayjobs.com/cmu',
    weight: 16,
  },
  {
    company: 'Children’s Hospital of Philadelphia',
    url: 'https://chop.wd108.myworkdayjobs.com/CHOPExternalCareers',
    weight: 16,
  },
  {
    company: 'Etsy',
    url: 'https://etsy.wd5.myworkdayjobs.com/etsy_careers',
    weight: 16,
  },
  {
    company: 'Johnson Controls',
    url: 'https://jci.wd5.myworkdayjobs.com/jci',
    weight: 16,
  },
  {
    company: 'Niagara Bottling',
    url: 'https://niagarawater.wd5.myworkdayjobs.com/Niagara',
    weight: 16,
  },
  {
    company: 'BD (Becton Dickinson)',
    url: 'https://bdx.wd1.myworkdayjobs.com/external_career_site_usa',
    weight: 15,
  },
  {
    company: 'CSG',
    url: 'https://csgi.wd5.myworkdayjobs.com/csgcareers',
    weight: 15,
  },
  {
    company: 'Choice Hotels',
    url: 'https://choicehotels.wd5.myworkdayjobs.com/external',
    weight: 15,
  },
  {
    company: 'Fifth Third',
    url: 'https://fifththird.wd5.myworkdayjobs.com/53careers',
    weight: 15,
  },
  {
    company: 'Happen Bank (formerly LendingClub)',
    url: 'https://happen.wd1.myworkdayjobs.com/External',
    weight: 15,
  },
  {
    company: 'Magna',
    url: 'https://wd3.myworkdaysite.com/recruiting/magna/Magna',
    weight: 15,
  },
  {
    company: 'Qualys',
    url: 'https://qualys.wd5.myworkdayjobs.com/careers',
    weight: 15,
  },
  {
    company: 'Rockwell Automation',
    url: 'https://rockwellautomation.wd1.myworkdayjobs.com/external_rockwell_automation',
    weight: 15,
  },
  {
    company: 'ServiceTitan',
    url: 'https://servicetitan.wd1.myworkdayjobs.com/servicetitan',
    weight: 15,
  },
  {
    company: 'University of Southern California',
    url: 'https://usc.wd5.myworkdayjobs.com/ExternalUSCCareers',
    weight: 15,
  },
  {
    company: 'University of Virginia',
    url: 'https://uva.wd1.myworkdayjobs.com/uvajobs',
    weight: 15,
  },
  {
    company: 'Zendesk',
    url: 'https://zendesk.wd1.myworkdayjobs.com/zendesk',
    weight: 15,
  },
  {
    company: 'Ancestry',
    url: 'https://ancestry.wd501.myworkdayjobs.com/Careers',
    weight: 14,
  },
  {
    company: 'CNA',
    url: 'https://cna.wd1.myworkdayjobs.com/CNA_Careers',
    weight: 14,
  },
  {
    company: 'Cloudera',
    url: 'https://cloudera.wd5.myworkdayjobs.com/external_career',
    weight: 14,
  },
  {
    company: 'Genentech',
    url: 'https://roche.wd3.myworkdayjobs.com/rog-a2o-gene',
    weight: 14,
  },
  {
    company: 'Levi Strauss & Co.',
    url: 'https://levistraussandco.wd5.myworkdayjobs.com/external',
    weight: 14,
  },
  {
    company: 'RingCentral',
    url: 'https://ringcentral.wd1.myworkdayjobs.com/ringcentral_careers',
    weight: 14,
  },
  {
    company: 'SS&C Technologies',
    url: 'https://ssctech.wd1.myworkdayjobs.com/ssctechnologies',
    weight: 14,
  },
  {
    company: 'Sonos',
    url: 'https://sonos.wd1.myworkdayjobs.com/sonos',
    weight: 14,
  },
  {
    company: 'Symbotic',
    url: 'https://symbotic.wd504.myworkdayjobs.com/symbotic',
    weight: 14,
  },
  {
    company: 'Thomson Reuters',
    url: 'https://thomsonreuters.wd5.myworkdayjobs.com/external_career_site',
    weight: 14,
  },
  {
    company: 'Avanade',
    url: 'https://accenture.wd103.myworkdayjobs.com/avanadecareers',
    weight: 13,
  },
  {
    company: 'Duck Creek Technologies',
    url: 'https://duckcreek.wd1.myworkdayjobs.com/duckcreekcareers',
    weight: 13,
  },
  {
    company: 'Microchip',
    url: 'https://wd5.myworkdaysite.com/recruiting/microchiphr/External',
    weight: 13,
  },
  {
    company: 'Morningstar',
    url: 'https://morningstar.wd5.myworkdayjobs.com/americas',
    weight: 13,
  },
  {
    company: 'Stryker',
    url: 'https://stryker.wd1.myworkdayjobs.com/strykercareers',
    weight: 13,
  },
  {
    company: 'Unum Group',
    url: 'https://unum.wd1.myworkdayjobs.com/external',
    weight: 13,
  },
  {
    company: 'BlackBerry',
    url: 'https://bb.wd3.myworkdayjobs.com/blackberry',
    weight: 12,
  },
  {
    company: 'DIRECTV',
    url: 'https://directv.wd1.myworkdayjobs.com/Careers',
    weight: 12,
  },
  {
    company: 'Micron',
    url: 'https://micron.wd1.myworkdayjobs.com/External',
    weight: 12,
  },
  {
    company: 'QVC',
    url: 'https://qvc.wd5.myworkdayjobs.com/qrg',
    weight: 12,
  },
  {
    company: 'Regal Rexnord',
    url: 'https://regalrexnord.wd1.myworkdayjobs.com/careers',
    weight: 12,
  },
  {
    company: 'TELUS International',
    url: 'https://telusinternational.wd3.myworkdayjobs.com/External',
    weight: 12,
  },
  {
    company: 'Curriculum Associates',
    url: 'https://curriculumassociates.wd5.myworkdayjobs.com/external',
    weight: 11,
  },
  {
    company: 'Dow Jones',
    url: 'https://dowjones.wd1.myworkdayjobs.com/dow_jones_career',
    weight: 11,
  },
  {
    company: 'Pitney Bowes',
    url: 'https://pitneybowes.wd1.myworkdayjobs.com/PBCareers',
    weight: 11,
  },
  {
    company: 'Regeneron',
    url: 'https://regeneron.wd1.myworkdayjobs.com/careers',
    weight: 11,
  },
  {
    company: 'Trimble',
    url: 'https://trimble.wd1.myworkdayjobs.com/trimblecareers',
    weight: 11,
  },
  {
    company: 'Warner Bros. Discovery',
    url: 'https://warnerbros.wd5.myworkdayjobs.com/global',
    weight: 11,
  },
  {
    company: 'Zoetis',
    url: 'https://zoetis.wd5.myworkdayjobs.com/zoetis',
    weight: 11,
  },
  {
    company: 'American Electric Power',
    url: 'https://aep.wd1.myworkdayjobs.com/aepcareersite',
    weight: 10,
  },
  {
    company: 'FORTNA',
    url: 'https://mhs.wd1.myworkdayjobs.com/careers',
    weight: 10,
  },
  {
    company: 'Ingram Micro',
    url: 'https://ingrammicro.wd5.myworkdayjobs.com/ingrammicro',
    weight: 10,
  },
  {
    company: 'Jade Global',
    url: 'https://jadeglobal.wd5.myworkdayjobs.com/jade_careers',
    weight: 10,
  },
  {
    company: 'Stanley Black & Decker',
    url: 'https://sbdinc.wd1.myworkdayjobs.com/stanley_black_decker_career_site',
    weight: 10,
  },
  {
    company: 'Unisys',
    url: 'https://unisys.wd5.myworkdayjobs.com/external',
    weight: 10,
  },
];
