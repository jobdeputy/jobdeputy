import { describe, expect, it } from 'vitest';
import { eitherPlace, placeLast, readWish } from '../src/typed-wish.js';

describe('readWish (#890)', () => {
  it.each([
    ['remote software engineer', 'software engineer', { remote: true }],
    ['Software Engineer (Remote)', 'Software Engineer', { remote: true }],
    [
      'Software Engineer (Remote, US)',
      'Software Engineer',
      { remote: true, place: 'United States' },
    ],
    [
      'Software Engineer [Remote - UK]',
      'Software Engineer',
      { remote: true, place: 'United Kingdom' },
    ],
    ['junior level data analyst', 'data analyst', { level: 'junior' }],
    ['fully-remote data analyst', 'data analyst', { remote: true }],
    ['data analyst, remote-only', 'data analyst', { remote: true }],
    ['remote site reliability engineer', 'site reliability engineer', { remote: true }],
    ['remote support engineer', 'support engineer', { remote: true }],
    ['remote infrastructure engineer', 'infrastructure engineer', { remote: true }],
    ['data analyst in Portland, OR (remote)', 'data analyst', { remote: true, place: 'Portland' }],
    // #900
    ['hybrid data analyst', 'data analyst', { workplace: 'hybrid' }],
    ['data analyst (on-site)', 'data analyst', { workplace: 'onsite' }],
    ['hybrid remote data analyst', 'data analyst', { workplace: 'hybrid' }],
    // #1014: both are wanted.
    ['hybrid or remote data analyst', 'data analyst', { workplace: 'remote_or_hybrid' }],
    ['data analyst remote or hybrid', 'data analyst', { workplace: 'remote_or_hybrid' }],
    ['software engineer remote/hybrid', 'software engineer', { workplace: 'remote_or_hybrid' }],
    ['data analyst (Hybrid / Remote)', 'data analyst', { workplace: 'remote_or_hybrid' }],
    ['fully remote and hybrid data analyst', 'data analyst', { workplace: 'remote_or_hybrid' }],
    ['data analyst, remote and/or hybrid', 'data analyst', { workplace: 'remote_or_hybrid' }],
    [
      'data analyst remote or hybrid in Seattle',
      'data analyst',
      { workplace: 'remote_or_hybrid', place: 'Seattle' },
    ],
    ['data analyst (Remote, Hybrid)', 'data analyst', { workplace: 'hybrid' }],
    ['data analyst (Hybrid, Onsite)', 'data analyst', { workplace: 'hybrid' }],
    ['entry level mid level data analyst', 'data analyst', { level: 'junior' }],
    ['remote data analyst, work from home', 'data analyst', { remote: true }],
    ['fully onsite data analyst', 'data analyst', { workplace: 'onsite' }],
    ['fully in office data analyst', 'data analyst', { workplace: 'onsite' }],
    ['data analyst near ME', 'data analyst', { place: 'ME' }],
    ['fixed-term data analyst', 'data analyst', { employmentType: 'contract' }],
    ['in office data analyst', 'data analyst', { workplace: 'onsite' }],
    ['data analyst in person', 'data analyst', { workplace: 'onsite' }],
    [
      'data analyst in office in Seattle',
      'data analyst',
      { workplace: 'onsite', place: 'Seattle' },
    ],
    ['data analyst 100% onsite', 'data analyst', { workplace: 'onsite' }],
    ['100% remote data analyst', 'data analyst', { remote: true }],
    ['contract data analyst', 'data analyst', { employmentType: 'contract' }],
    ['full time contract data analyst', 'data analyst', { employmentType: 'contract' }],
    ['Part-Time data analyst', 'data analyst', { employmentType: 'part_time' }],
    ['full time data analyst', 'data analyst', { employmentType: 'full_time' }],
    ['mid-level data analyst', 'data analyst', { level: 'mid' }],
    [
      "I'm looking for a full-time hybrid data analyst job in Seattle",
      'data analyst job',
      { workplace: 'hybrid', employmentType: 'full_time', place: 'Seattle' },
    ],
    ['work from home data analyst', 'data analyst', { remote: true }],
    ['entry level software engineer', 'software engineer', { level: 'junior' }],
    ['Jr. developer', 'developer', { level: 'junior' }],
    ['software engineer with visa sponsorship', 'software engineer', { sponsor: 'sponsors' }],
    ['h1b software engineer', 'software engineer', { sponsor: 'sponsors' }],
    ['software engineer visa sponsorship required', 'software engineer', { sponsor: 'sponsors' }],
    ['H1B sponsorship available data analyst', 'data analyst', { sponsor: 'sponsors' }],
    ['software engineer H1B visa', 'software engineer', { sponsor: 'sponsors' }],
    ['software engineer need H-1B visa sponsorship', 'software engineer', { sponsor: 'sponsors' }],
    [
      'remote entry level data analyst in chicago',
      'data analyst',
      { remote: true, level: 'junior', place: 'Chicago' },
    ],
  ])('reads the filters out of "%s"', (typed, query, understood) => {
    const read = readWish(typed, ['US']);
    expect(read.call.query).toBe(query);
    expect(read.understood).toEqual(understood);
  });

  it.each([
    ['software engineer in Seattle', 'US', ['Seattle'], 'Seattle'],
    ['software engineer new york', 'US', ['new york'], 'New York'],
    ['software engineer, Austin, TX', 'US', ['Austin, TX'], 'Austin'],
    ['software engineer in the Bay Area', 'US', ['Bay Area'], 'Bay Area'],
    ['software engineer in WA', 'US', ['WA'], 'WA'],
    // Not the state of the same name.
    ['software engineer in Washington DC', 'US', ['Washington DC'], 'Washington'],
    ['software engineer in Brooklyn', 'US', ['Brooklyn'], 'New York'],
    ['software engineer in Washington State', 'US', ['Washington State'], 'Washington'],
    ['software engineer in Texas, USA', 'US', ['Texas'], 'Texas'],
    ['software engineer in Seattle, WA, USA', 'US', ['Seattle, WA'], 'Seattle'],
    [
      'software engineer Salt Lake City UT United States',
      'US',
      ['Salt Lake City, UT'],
      'Salt Lake City',
    ],
    ['software engineer in Bengaluru, Karnataka, India', 'IN', ['Bengaluru'], 'Bengaluru'],
    // Virginia's too: no one state is picked.
    ['software engineer in Bangalore, Karnataka', 'IN', ['Bangalore', 'Bengaluru'], 'Bengaluru'],
    ['software engineer in Charlotte, North Carolina', 'US', ['Charlotte, NC'], 'Charlotte'],
    ['software engineer Buffalo, New York', 'US', ['Buffalo, NY'], 'Buffalo'],
    ['software engineer in Chennai, Tamil Nadu, India', 'IN', ['Chennai'], 'Chennai'],
    ['software engineer - San Francisco', 'US', ['San Francisco'], 'San Francisco'],
    ['software engineer in Arlington USA', 'US', ['Arlington'], 'Arlington'],
    ['software engineer in LA', 'US', ['Los Angeles'], 'Los Angeles'],
    ['software engineer near DC', 'US', ['near DC'], 'DC'],
    ['software engineer near Seattle', 'US', ['Seattle', 'near Seattle'], 'Seattle'],
    ['software engineer in Greater Boston', 'US', ['Boston', 'near Boston'], 'Boston'],
    [
      'software engineer in the greater Austin TX',
      'US',
      ['Austin, TX', 'near Austin, TX'],
      'Austin',
    ],
    ['software engineer sf', 'US', ['San Francisco'], 'San Francisco'],
    ['software engineer in Bangalore', 'IN', ['Bangalore', 'Bengaluru'], 'Bengaluru'],
    ['software engineer in Birmingham UK', 'GB', ['Birmingham'], 'Birmingham'],
    ['software engineer in India', 'IN', undefined, 'India'],
    ['software engineer uk', 'GB', undefined, 'United Kingdom'],
  ])('reads the place at the end of "%s"', (typed, country, place, name) => {
    const { call, understood } = readWish(typed, ['US']);
    expect(call).toMatchObject({ query: 'software engineer', country });
    expect(call.place).toEqual(place);
    expect(understood).toEqual({ place: name });
  });

  it('reads one wish the same, however it is written', () => {
    const works = [
      'remote W',
      'W remote',
      'W (remote)',
      'W - remote',
      'fully remote W',
      'W work from home',
    ];
    const places = ['in Portland, OR', 'Portland OR', '(Portland, OR)', 'in Portland, Oregon, USA'];
    for (const level of ['junior ', 'entry-level ', 'jr. ']) {
      for (const work of works) {
        for (const place of places) {
          const typed = `${level}${work.replace('W', 'site reliability engineer')} ${place}`;
          const { call, understood } = readWish(typed, ['US']);
          expect(call.query, typed).toBe('site reliability engineer');
          expect(understood, typed).toEqual({ remote: true, level: 'junior', place: 'Portland' });
        }
      }
    }
  });

  it.each([
    ['senior level software engineer', 'senior software engineer'],
    ['software engineer level 2', 'software engineer 2'],
    ['looking for software engineer', 'software engineer'],
    ['full time software internship', 'software internship'],
    ['i want a data analyst job', 'data analyst job'],
    ['find me a product manager job', 'product manager job'],
    ['software engineers near me', 'software engineers'],
    ['DATA ANALYST NEAR ME', 'DATA ANALYST'],
    ['latest data analyst jobs', 'data analyst jobs'],
    ['urgently hiring: data analyst', 'data analyst'],
    ['data analyst jobs today', 'data analyst jobs'],
    ['data analyst, hiring now', 'data analyst'],
  ])('reads "%s" as "%s", with nothing to say about it (#900)', (typed, query) => {
    expect(readWish(typed, ['US'])).toEqual({ call: { query } });
  });

  it.each([
    ['software engineer or data engineer', ['software engineer', 'data engineer']],
    ['data analyst / business analyst jobs', ['data analyst', 'business analyst']],
    ['frontend or backend engineer', ['frontend engineer', 'backend engineer']],
    ['software engineers or SREs', ['software engineer', 'SRE']],
    ['backend or SRE', ['backend engineer', 'SRE']],
    ['data analyst or help desk', ['data analyst', 'help desk technician']],
    ['help desk or data analyst', ['help desk technician', 'data analyst']],
    ['help desk or desktop support jobs', ['help desk technician', 'desktop support technician']],
    [
      'service desk, IT support or QA engineer',
      ['service desk technician', 'IT support technician', 'QA engineer'],
    ],
    ['help desk analysts or data analyst', ['help desk analyst', 'data analyst']],
    ['data analyst or tech support', ['data analyst', 'technical support engineer']],
    ['help desk or IT support manager', ['help desk manager', 'IT support manager']],
    [
      'technical support or help desk specialist',
      ['technical support specialist', 'help desk specialist'],
    ],
    ['help desk or data scientist', ['help desk technician', 'data scientist']],
    ['QA or help desk', ['QA engineer', 'help desk technician']],
    ['DevOps or IT support', ['DevOps engineer', 'IT support technician']],
    ['backend, frontend or QA', ['backend engineer', 'frontend engineer', 'QA engineer']],
    ['data or business analyst or QA', ['data analyst', 'business analyst', 'QA engineer']],
    ['web or mobile developer or DevOps', ['web developer', 'mobile developer', 'DevOps engineer']],
    [
      'frontend, data analyst or backend engineer',
      ['frontend engineer', 'data analyst', 'backend engineer'],
    ],
    ['data analyst or IT help desk', ['data analyst', 'IT help desk technician']],
    ['IT service desk or data scientist', ['service desk technician', 'data scientist']],
    ['QA or desktop support technician', ['QA engineer', 'desktop support technician']],
    ['business or IT support analyst', ['business analyst', 'IT support analyst']],
    ['backend, data analyst or SRE', ['backend engineer', 'data analyst', 'SRE']],
    ['frontend, data analyst or QA', ['frontend engineer', 'data analyst', 'QA engineer']],
    ['network or IT support technician', ['network technician', 'IT support technician']],
    ['hardware or help desk technician', ['hardware technician', 'help desk technician']],
    ['test automation or QA', ['test automation engineer', 'QA engineer']],
    ['cloud infrastructure or DevOps', ['cloud infrastructure engineer', 'DevOps engineer']],
    ['data platform or help desk', ['data platform engineer', 'help desk technician']],
    ['data, product manager or SRE', ['data engineer', 'product manager', 'SRE']],
    [
      'data, business or product analyst or QA',
      ['data analyst', 'business analyst', 'product analyst', 'QA engineer'],
    ],
    [
      'web, ios or android developer or DevOps',
      ['web developer', 'ios developer', 'android developer', 'DevOps engineer'],
    ],
    [
      'network or systems administrator or DevOps',
      ['network administrator', 'systems administrator', 'DevOps engineer'],
    ],
    ['systems or business analyst or QA', ['systems analyst', 'business analyst', 'QA engineer']],
    ['UX or UI designer or help desk', ['UX designer', 'UI designer', 'help desk technician']],
    [
      'help desk or IT support manager or QA',
      ['help desk manager', 'IT support manager', 'QA engineer'],
    ],
    ['cloud or data architect or DevOps', ['cloud architect', 'data architect', 'DevOps engineer']],
    [
      'machine learning or data scientist or QA',
      ['machine learning scientist', 'data scientist', 'QA engineer'],
    ],
    [
      'data or software engineer or help desk',
      ['data engineer', 'software engineer', 'help desk technician'],
    ],
    ['data or service desk technician', ['data engineer', 'service desk technician']],
    [
      'technical support or help desk technician',
      ['technical support engineer', 'help desk technician'],
    ],
    ['QA, data analyst or SRE', ['QA engineer', 'data analyst', 'SRE']],
    [
      'support, data analyst or help desk technician',
      ['support technician', 'data analyst', 'help desk technician'],
    ],
    [
      'data, product manager or help desk technician',
      ['data engineer', 'product manager', 'help desk technician'],
    ],
    ['help desk or support manager', ['help desk manager', 'support manager']],
    ['help desk or IT manager', ['help desk manager', 'IT manager']],
    ['automation or IT support technician', ['automation technician', 'IT support technician']],
    ['security or help desk technician', ['security technician', 'help desk technician']],
    [
      'cloud or systems administrator or DevOps',
      ['cloud administrator', 'systems administrator', 'DevOps engineer'],
    ],
    [
      'cloud or security consultant or QA',
      ['cloud consultant', 'security consultant', 'QA engineer'],
    ],
    ['help desk / desktop support', ['help desk technician', 'desktop support technician']],
    ['servicedesk or data analyst', ['service desk technician', 'data analyst']],
    ['data analyst / help desk', ['data analyst', 'help desk technician']],
    ['software engineer / IT support', ['software engineer', 'IT support technician']],
    [
      'help desk or technical support engineer',
      ['help desk technician', 'technical support engineer'],
    ],
    ['help desk or IT administrator', ['help desk technician', 'IT administrator']],
    [
      'help desk, data analyst or IT manager',
      ['help desk technician', 'data analyst', 'IT manager'],
    ],
    ['IT support or desktop support engineer', ['IT support engineer', 'desktop support engineer']],
    [
      'service desk or technical support engineer',
      ['service desk engineer', 'technical support engineer'],
    ],
    [
      'IT support or desktop support consultant',
      ['IT support consultant', 'desktop support consultant'],
    ],
    ['IT support or support engineer', ['IT support engineer', 'support engineer']],
    ['QA or DevOps', ['QA engineer', 'DevOps engineer']],
    ['data analyst or QA', ['data analyst', 'QA engineer']],
    [
      'data platform or site reliability engineer',
      ['data platform engineer', 'site reliability engineer'],
    ],
    ['web, ios or android developer', ['web developer', 'ios developer', 'android developer']],
  ])('reads "%s" as jobs, any of which may match (#907)', (typed, titles) => {
    expect(readWish(typed, ['US'])).toEqual({ call: { titles } });
  });

  it.each([
    'senior frontend or backend engineer',
    'senior frontend engineer or Sr. backend engineer',
  ])('reads "senior" in "%s" as the level of each (#907)', (typed) => {
    expect(readWish(typed, ['US'])).toEqual({
      call: { titles: ['frontend engineer', 'backend engineer'], level: 'senior' },
      understood: { level: 'senior' },
    });
  });

  it.each([
    ['companies that sponsor visas', undefined],
    ['jobs at companies that sponsor visas', undefined],
    ['software engineer at companies that sponsor visas', 'software engineer'],
    ['software engineer visa sponsorship United States', 'software engineer'],
    ['software engineer that sponsor Austin, TX', 'software engineer'],
    ['engineer not remote visa sponsorship', 'engineer not remote'],
    ['engineer degree not required visa sponsorship', 'engineer degree not required'],
    ['jobs sponsoring visas', undefined],
    ['employers who sponsor', undefined],
    ['companies that will sponsor H1B visas', undefined],
    ['software engineer sponsorship', 'software engineer'],
    ['software engineer with sponsorship', 'software engineer'],
    ['software engineer sponsorship required', 'software engineer'],
    ['software engineer jobs that sponsor', 'software engineer jobs'],
    ['software engineer that sponsors visas in Seattle', 'software engineer'],
    ['software engineer sponsorship in Seattle', 'software engineer'],
    ['software engineer with sponsorship remote', 'software engineer'],
    ['software engineer with visa sponsorship available', 'software engineer'],
    ['data analyst sponsorship Austin TX', 'data analyst'],
    ['software engineer jobs that sponsor full time', 'software engineer jobs'],
    ['software engineer companies that sponsor visas', 'software engineer'],
    ['software engineer companies sponsoring h1b', 'software engineer'],
    ['software engineer will sponsor h1b visa', 'software engineer'],
    ['software engineer will sponsor', 'software engineer'],
    ['software engineer remote sponsorship', 'software engineer'],
    ['software engineer full time sponsorship', 'software engineer'],
    ['software engineer in Austin TX sponsorship', 'software engineer'],
    ['software engineer in Austin, TX sponsorship', 'software engineer'],
    ['non-profit accountant with sponsorship', 'non-profit accountant'],
  ])('reads "%s" as employers known to sponsor (#927)', (typed, query) => {
    const { call } = readWish(typed, ['US']);
    expect(call.sponsor).toBe('sponsors');
    expect(call.query).toBe(query);
  });

  it.each([
    'software engineer no sponsorship',
    'companies that do not sponsor visas',
    'sponsorship manager',
    'corporate sponsorship',
    'director of sponsorship',
    'manager in charge of sponsorship',
    'marketing, VP sponsorship',
    'software engineer no visa sponsorship required',
    "software engineer don't need sponsorship",
    'software engineer sponsorship not available',
    'software engineer does not sponsor h1b',
    'companies unable to sponsor visas',
    'software engineer no future sponsorship required',
    'software engineer without any sponsorship needed',
    'software engineer companies not willing to sponsor visas',
    'companies unwilling to sponsor visas',
    'companies that refuse to sponsor h1b',
    "companies that don't usually offer visa sponsorship",
    "companies that aren't offering sponsorship",
    'companies no longer sponsoring h1b',
    "software engineer sponsorship isn't required",
    'software engineer sponsorship no longer needed',
    'marketing manager with sponsorship experience',
    'companies that sponsor events',
    "software engineer won't sponsor h1b visa",
    'director of sponsorship sales',
    'sponsor relations analyst',
    'software engineer visa',
  ])('reads no sponsor in "%s" (#927)', (typed) => {
    expect(readWish(typed, ['US']).call).toEqual({ query: typed });
  });

  it.each([
    ['software engineer new england', 'New England', ['CT', 'Maine', 'MA', 'NH', 'RI', 'VT']],
    ['software engineer in New England', 'New England', ['CT', 'Maine', 'MA', 'NH', 'RI', 'VT']],
    ['software engineer on the west coast', 'West Coast', ['CA', 'Oregon', 'WA']],
    ['software engineer in the pacific northwest', 'Pacific Northwest', ['WA', 'Oregon']],
    ['software engineer dmv', 'DMV', ['DC', 'MD', 'VA']],
    ['software engineer dmv area, USA', 'DMV', ['DC', 'MD', 'VA']],
    ['software engineer west coast USA', 'West Coast', ['CA', 'Oregon', 'WA']],
    ['software engineer pnw, United States', 'Pacific Northwest', ['WA', 'Oregon']],
    ['software engineer tri state area', 'Tri-State Area', ['NY', 'NJ', 'CT']],
  ])('reads the region in "%s" (#928)', (typed, name, place) => {
    const { call, understood } = readWish(typed, ['US']);
    expect(call).toMatchObject({ query: 'software engineer', country: 'US' });
    expect(call.place?.slice(0, place.length)).toEqual(place);
    // Some jobs give the region itself as their place.
    expect(call.place).toContain(name);
    expect(understood).toEqual({ place: name });
  });

  it('reads a region beside other filters, and DFW (#928)', () => {
    const { call, understood } = readWish('remote data analyst midwest $100k', ['US']);
    expect(call).toMatchObject({ query: 'data analyst', remote: true, minPay: yearly(100_000) });
    expect(understood?.place).toBe('Midwest');
    const dfw = readWish('software engineer dfw', ['US']);
    expect(dfw.understood?.place).toBe('Dallas-Fort Worth');
    expect(dfw.call.place).toEqual(expect.arrayContaining(['Dallas', 'Fort Worth', 'dfw']));
    expect(readWish('jobs on the east coast', ['US']).call).not.toHaveProperty('query');
  });

  it.each([
    'software engineer not on the east coast',
    'clerk at the DMV',
    'teller Bank of New England',
    'dmv',
    'west coast swing instructor',
  ])('reads no region in "%s" (#928)', (typed) => {
    expect(readWish(typed, ['US']).call).toEqual({ query: typed });
  });

  const yearly = (amount: number, currency = 'USD') => ({ amount, currency, period: 'year' });
  it.each([
    ['software engineer $150k', 'US', yearly(150_000)],
    ['software engineer over 120k', 'US', yearly(120_000)],
    ['software engineer $120,000+', 'US', yearly(120_000)],
    ['software engineer salary 150000', 'US', yearly(150_000)],
    ['software engineer 100k-150k', 'US', yearly(100_000)],
    ['$100-150k software engineer', 'US', yearly(100_000)],
    ['software engineer paying at least $130k a year', 'US', yearly(130_000)],
    ['software engineer with a salary of $130k', 'US', yearly(130_000)],
    ['software engineer 100k or more', 'US', yearly(100_000)],
    ['software engineer $60/hr', 'US', { amount: 60, currency: 'USD', period: 'hour' }],
    ['software engineer 45 per hour', 'US', { amount: 45, currency: 'USD', period: 'hour' }],
    ['software engineer £60k', 'GB', yearly(60_000, 'GBP')],
    ['software engineer $12k/month', 'US', { amount: 12_000, currency: 'USD', period: 'month' }],
    [
      'software engineer ₹50,000 per month',
      'IN',
      { amount: 50_000, currency: 'INR', period: 'month' },
    ],
    ['software engineer between $100k and $150k', 'US', yearly(100_000)],
    ['software engineer between 100 and 150k', 'US', yearly(100_000)],
    ['software engineer and $150k', 'US', yearly(150_000)],
    ['software engineer starting at $150k', 'US', yearly(150_000)],
    ['software engineer around $150k', 'US', yearly(150_000)],
    ['software engineer $150k minimum', 'US', yearly(150_000)],
    ['software engineer 150k annual salary', 'US', yearly(150_000)],
    ['software engineer 80k euros', 'US', yearly(80_000, 'EUR')],
    ['software engineer 100k dollars', 'CA', yearly(100_000, 'CAD')],
    ['software engineer base salary $150k', 'US', yearly(150_000)],
    ['software engineer salary range $100k-$150k', 'US', yearly(100_000)],
    ['software engineer $200k total comp', 'US', yearly(200_000)],
    ['software engineer >$150k', 'US', yearly(150_000)],
    ['software engineer 150k USD or more', 'US', yearly(150_000)],
    ['software engineer 90k pounds', 'US', yearly(90_000, 'GBP')],
    ['software engineer $150k USD', 'US', yearly(150_000)],
    ['software engineer 100k USD', 'GB', yearly(100_000)],
    ['software engineer USD 150,000 per year', 'GB', yearly(150_000)],
    ['software engineer 60k', 'GB', yearly(60_000, 'GBP')],
    ['software engineer 20 lpa', 'IN', yearly(2_000_000, 'INR')],
    ['software engineer salary 2500000', 'IN', yearly(2_500_000, 'INR')],
    ['software engineer 20 lakhs ctc', 'IN', yearly(2_000_000, 'INR')],
    ['software engineer £60k pa', 'GB', yearly(60_000, 'GBP')],
    ['software engineer 60k p.a.', 'GB', yearly(60_000, 'GBP')],
    ['software engineer $60/hr - $80/hr', 'US', { amount: 60, currency: 'USD', period: 'hour' }],
    ['software engineer 100k USD to 150k USD', 'US', yearly(100_000)],
    ['software engineer $150,000.00', 'US', yearly(150_000)],
    ['software engineer $100,000 - $150k', 'US', yearly(100_000)],
    ['software engineer ₹1500000 - 20 lakhs', 'IN', yearly(1_500_000, 'INR')],
    ['software engineer 2 - 4 lpa', 'IN', yearly(200_000, 'INR')],
    ['software engineer 10-50 lpa', 'IN', yearly(1_000_000, 'INR')],
    ['software engineer - $150k', 'US', yearly(150_000)],
    ['$150k | software engineer', 'US', yearly(150_000)],
    ['software engineer salary 25,00,000', 'IN', yearly(2_500_000, 'INR')],
  ])('reads the lowest pay in "%s" (#921)', (typed, country, minPay) => {
    expect(readWish(typed, [country])).toEqual({
      call: { query: 'software engineer', minPay },
      understood: { minPay },
    });
  });

  it.each(['Portland, OR', 'Portland OR', 'portland, or'])(
    'reads pay after "%s" (#921)',
    (place) => {
      const { call } = readWish(`software engineer ${place} $150k`, ['US']);
      expect(call).toMatchObject({ query: 'software engineer', minPay: yearly(150_000) });
      expect(call.place).toBeDefined();
    },
  );

  it.each([
    ['$90k compensation analyst', 'compensation analyst'],
    ['$150k total rewards manager', 'total rewards manager'],
    ['director of compensation $200k', 'director of compensation'],
    ['knowledge base engineer $120k', 'knowledge base engineer'],
    ['software engineer $150k in Pittsburgh, PA', 'software engineer'],
  ])('keeps the job’s name in "%s" (#921)', (typed, query) => {
    const { call } = readWish(typed, ['US']);
    expect(call.query).toBe(query);
    expect(call.minPay).toBeDefined();
  });

  it('reads two jobs beside the pay (#921)', () => {
    const { call } = readWish('frontend or backend engineer - $150k', ['US']);
    expect(call).toEqual({
      ...readWish('frontend or backend engineer', ['US']).call,
      minPay: yearly(150_000),
    });
    expect(call.titles).toHaveLength(2);
  });

  it('reads what is joined to the pay (#921)', () => {
    expect(readWish('software engineer $150k and remote', ['US']).call).toEqual({
      query: 'software engineer',
      remote: true,
      minPay: yearly(150_000),
    });
  });

  it('reads pay after another number (#921)', () => {
    expect(readWish('software engineer 2 - $150k', ['US']).call.minPay).toEqual(yearly(150_000));
    expect(readWish('SDE 2 - 20 lpa', ['IN']).call).toEqual({
      query: 'SDE 2',
      minPay: yearly(2_000_000, 'INR'),
    });
    const { call } = readWish('python and 5 years experience $150k', ['US']);
    expect(call).toEqual({ query: 'python and 5 years experience', minPay: yearly(150_000) });
  });

  it('reads pay beside the other filters, in the currency of the place typed (#921)', () => {
    const { call } = readWish('remote software engineer 60k in London', ['US']);
    expect(call).toMatchObject({
      query: 'software engineer',
      remote: true,
      country: 'GB',
      minPay: yearly(60_000, 'GBP'),
    });
    const { call: jobs } = readWish('100k jobs in Seattle', ['US']);
    expect(jobs).toMatchObject({ minPay: yearly(100_000), place: ['Seattle'] });
    expect(jobs).not.toHaveProperty('query');
  });

  it.each([
    ['software engineer under 100k', 'US'],
    ['software engineer up to $150k', 'US'],
    ['software engineer max salary $150k', 'US'],
    ['software engineer maximum pay of 150k', 'US'],
    ['software engineer no more than 150k', 'US'],
    ['software engineer not over $150k', 'US'],
    ['software engineer $150k max', 'US'],
    ['software engineer $150k and under', 'US'],
    ['software engineer $150k or less', 'US'],
    ['software engineer < $150k', 'US'],
    ['401k analyst', 'US'],
    ['software engineer salary 2500000', 'US'],
    ['software engineer $800 a day', 'US'],
    ['software engineer $3k per week', 'US'],
    ['4k video engineer', 'US'],
    ['software engineer $60', 'US'],
    ['software engineer 2', 'US'],
    ['sap s/4hana developer', 'US'],
    ['engineer 2027', 'US'],
    // In India pay is said in lakhs.
    ['software engineer 100k', 'IN'],
    ['software engineer 100k', 'BR'],
  ])('reads no pay in "%s" (#921)', (typed, country) => {
    expect(readWish(typed, [country])).toEqual({ call: { query: typed } });
  });

  it.each([
    ['remote jobs', { remote: true }],
    ['remote', { remote: true }],
    ['jobs in Seattle', { place: 'Seattle' }],
    ['hybrid jobs in New York', { workplace: 'hybrid', place: 'New York' }],
    ['entry level jobs', { level: 'junior' }],
    ['part time jobs', { employmentType: 'part_time' }],
    ['visa sponsorship jobs', { sponsor: 'sponsors' }],
    ['jobs that sponsor H1B', { sponsor: 'sponsors' }],
    ['companies with visa sponsorship', { sponsor: 'sponsors' }],
  ])('looks for no word of "%s", only what it asks for (#916)', (typed, understood) => {
    const wish = readWish(typed, ['US']);
    expect(wish.understood).toEqual(understood);
    expect(wish.call).not.toHaveProperty('query');
    expect(wish.call).not.toHaveProperty('titles');
  });

  it('reads the filters of two jobs in one line too (#907)', () => {
    const { call, understood } = readWish('remote data analyst or data scientist in Seattle', [
      'US',
    ]);
    expect(call).toMatchObject({ titles: ['data analyst', 'data scientist'], remote: true });
    expect(call).not.toHaveProperty('query');
    expect(understood).toEqual({ remote: true, place: 'Seattle' });
  });

  it('reads a senior product manager as senior, and leaves a manager of people as typed', () => {
    expect(readWish('senior product or project manager', ['US']).call).toEqual({
      titles: ['product manager', 'project manager'],
      level: 'senior',
    });
    expect(readWish('security or network manager', ['US']).call).toEqual({
      titles: ['security manager', 'network manager'],
    });
  });

  it('uses what is typed in place of the saved setting of its kind', () => {
    expect(readWish('hybrid contract data analyst in Seattle', ['US']).call.ignoreSaved).toEqual([
      'places',
      'workplace',
      'employmentTypes',
    ]);
  });

  it('takes a name two countries have as the person’s own, and guesses none', () => {
    expect(readWish('nurse in Cambridge', ['GB']).call.country).toBe('GB');
    expect(readWish('nurse in Cambridge', ['US']).call.country).toBe('US');
    expect(readWish('data analyst in HR', ['IN']).understood).toBeUndefined();
    expect(readWish('engineer in TN', ['IN']).call).toMatchObject({ country: 'IN', place: ['TN'] });
    expect(readWish('engineer in TN', ['US']).call).toMatchObject({ country: 'US', place: ['TN'] });
    expect(readWish('engineer in TN', ['GB']).understood).toBeUndefined();
    // Indiana's Salem, which we don't know, is not India's.
    expect(readWish('nurse in Salem, IN', ['US']).call.country).not.toBe('IN');
    expect(readWish('nurse in Salem, IN', ['IN']).call.country).toBe('IN');
    expect(readWish('engineer in IN', ['IN']).call).toEqual({
      query: 'engineer',
      country: 'IN',
      ignoreSaved: ['places'],
    });
    // Only the US has it.
    expect(readWish('engineer in WA', ['IN']).call).toMatchObject({ country: 'US', place: ['WA'] });
    expect(readWish('nurse in Cambridge', ['IN'])).toEqual({
      call: { query: 'nurse in Cambridge' },
    });
  });

  it.each([
    'data engineer',
    'remote sensing engineer',
    'engineer at Remote',
    'remote site manager',
    'remote desktop engineer',
    'hybrid cloud engineer',
    'hybrid-cloud engineer',
    'on-site-support technician',
    'contract coordinator',
    'contract paralegal',
    'contract pricing analyst',
    'google or data analyst',
    'software engineer, data engineer',
    'software engineer and data engineer',
    'data analyst or',
    'data analyst or engineer',
    'data or help desk',
    'UX or QA',
    'AI / ML',
    'Cloud / Technical Support',
    'Software / IT Support',
    'product manager / platform',
    'solutions architect / cloud',
    'security or data scientist or DevOps',
    'Cloud / Infrastructure',
    'data or product manager or QA',
    'product or QA',
    'business or DevOps',
    'data analyst or security',
    'customer support or data analyst',
    'data analyst or senior help desk',
    'senior security or network manager',
    'google software engineer or data engineer',
    'staff software engineer or data engineer',
    'data analyst or senior data engineer',
    'recent graduate data analyst',
    'urgent care data analyst',
    'jobs at USA Today',
    'hiring manager',
    'new york times data analyst',
    'onsite, hybrid or remote data analyst',
    'full time, part time or contract data analyst',
    'data analyst, remote, hybrid, or onsite',
    'not fully onsite data analyst',
    'contract closeout specialist',
    'senior level designer',
    'general contractor',
    'contract administration lead',
    'part time mba program manager',
    'jobs in office administration',
    'contract directors',
    'hybrid event producer',
    'hybrid battery engineer',
    'contract officer',
    'onsite support technician',
    'smart contract engineer',
    'contract manager',
    'contract-to-hire data analyst',
    'not hybrid data analyst',
    'not hybrid or remote data analyst',
    'remote or hybrid cloud engineer',
    'hybrid or remote sensing engineer',
    'remote or hybrid or onsite data analyst',
    'need for speed',
    'looking for engineers',
    'visa sponsorship manager',
    'software engineer no visa sponsorship',
    'software engineer no H1B visa sponsorship',
    'software engineer without H1B',
    'software engineer visa sponsorship not required',
    'software engineer visa sponsorship is not available',
    'software engineer not requiring visa sponsorship',
    'software engineer not offering visa sponsorship',
    'software engineer no need for visa sponsorship',
    'data analyst in HR',
    'nurse in OR',
    'engineer in ML',
    'Junior Achievement',
    'Junior High teacher',
    'developer in TS',
    'engineer in KA',
    "software engineer don't need visa sponsorship",
    'H1B sponsorship specialist',
    'H1B visa sponsorship analyst',
    'software engineer not remote',
    'software engineer non-remote',
    'software engineer not fully remote',
    'software engineer not in Seattle',
    // One thing or another: neither half alone.
    'software engineer in Seattle or remote',
    'software engineer in Portland or remote',
    'software engineer remote or in Seattle',
    // Two places, or one we don't know.
    'software engineer in London, Ontario',
    'software engineer in Paris, Texas',
    'software engineer in test',
    'manager in training',
    'Bank of America',
    'software engineer Bank of America',
    'Air India',
    'The Hartford',
    'software engineer at The Hartford',
    'software engineer at Boston',
    'University of Washington',
    'City of Austin',
    'engineer Phoenix',
    'Boston Dynamics',
    'jobs',
    'work',
  ])('leaves "%s" as typed', (typed) => {
    expect(readWish(typed, ['US'])).toEqual({ call: { query: typed } });
  });
});

describe('two places (#940)', () => {
  it.each([
    [
      'software engineer New York or New Jersey',
      'New York or New Jersey',
      ['New York', 'New Jersey'],
    ],
    ['software engineer in NY or NJ', 'NY or NJ', ['NY', 'NJ']],
    ['software engineer in Boston or Seattle', 'Boston or Seattle', ['Boston', 'Seattle']],
    ['software engineer in Seattle or Austin', 'Seattle or Austin', ['Seattle', 'Austin']],
    ['software engineer Seattle and Austin', 'Seattle or Austin', ['Seattle', 'Austin']],
    [
      'software engineer in Boston, Denver or Seattle',
      'Boston or Denver or Seattle',
      ['Boston', 'Denver', 'Seattle'],
    ],
    [
      'software engineer near Boston or Seattle',
      'Boston or Seattle',
      ['near Boston', 'near Seattle'],
    ],
    [
      'software engineer in Boston, Denver, CO or Seattle',
      'Boston or Denver or Seattle',
      ['Boston', 'Denver, CO', 'Seattle'],
    ],
    [
      'software engineer in Boston, Denver, CO, or Seattle',
      'Boston or Denver or Seattle',
      ['Boston', 'Denver, CO', 'Seattle'],
    ],
    [
      'software engineer in Portland, OR or Seattle, WA',
      'Portland or Seattle',
      ['Portland, OR', 'Seattle, WA'],
    ],
    [
      'software engineer in New York, New Jersey or Connecticut',
      'New York or New Jersey or Connecticut',
      ['New York', 'New Jersey', 'Connecticut'],
    ],
    [
      'software engineer in Virginia, Maryland, Washington or Boston',
      'Virginia or Maryland or Washington or Boston',
      ['Virginia', 'Maryland', 'Washington', 'Boston'],
    ],
    ['software engineer in NY, NJ or CT', 'NY or NJ or CT', ['NY', 'NJ', 'CT']],
    ['software engineer Dallas/Austin', 'Dallas or Austin', ['Dallas', 'Austin']],
  ])('reads both in "%s"', (typed, name, places) => {
    const { call, understood } = readWish(typed, ['US']);
    expect(call).toMatchObject({ query: 'software engineer', country: 'US' });
    expect(understood).toEqual({ place: name });
    for (const place of places) expect(call.place).toContain(place);
  });

  it('keeps what is said of each place, and Oregon beside other filters', () => {
    const near = readWish('software engineer in Boston or near Seattle', ['US']).call.place;
    expect(near).toEqual(['Boston', 'Seattle', 'near Seattle']);
    const boston = readWish('software engineer near Boston or in Seattle', ['US']).call.place;
    expect(boston).toEqual(['Boston', 'near Boston', 'Seattle']);
    expect(
      readWish('software engineer in Seattle or Portland, OR remote', ['US']).understood,
    ).toEqual({ remote: true, place: 'Seattle or Portland' });
  });

  it.each([
    'software engineer London or New York',
    'software engineer remote or Boston',
    'java or Boston',
    'software engineer in Charleston, WV or Pittsburgh',
    'software engineer in Columbia, MD or Baltimore',
    'software engineer US or Canada',
    'Bank of Boston or Seattle',
  ])('reads no two places in "%s"', (typed) => {
    expect(readWish(typed, ['US']).understood?.place ?? '').not.toMatch(/ or /);
  });
});

it('reads an H-1B transfer as sponsorship (#942)', () => {
  expect(readWish('software engineer h1b transfer', ['US'])).toMatchObject({
    call: { query: 'software engineer', sponsor: 'sponsors' },
  });
  expect(readWish('software engineer no h1b transfer', ['US']).understood).toBeUndefined();
});

describe('a place first (#950)', () => {
  it.each([
    ['seattle software engineer', 'software engineer', 'Seattle'],
    ['new york data analyst', 'data analyst', 'New York'],
    ['Austin, TX data analyst jobs', 'data analyst jobs', 'Austin'],
    ['ny software engineer', 'software engineer', 'NY'],
    ['bay area senior software engineer', 'senior software engineer', 'Bay Area'],
    ['staff seattle software engineer', 'staff software engineer', 'Seattle'],
    ['ny or nj software engineer', 'software engineer', 'NY or NJ'],
    ['seattle/new york software engineer', 'software engineer', 'Seattle or New York'],
    ['software engineer seattle/new york', 'software engineer', 'Seattle or New York'],
    ['in NYC or NJ data analyst', 'data analyst', 'New York or NJ'],
    ['seattle software engineer level 2', 'software engineer 2', 'Seattle'],
    ['boston or seattle software engineer', 'software engineer', 'Boston or Seattle'],
    // #1116
    ['dallas .net developer', '.net developer', 'Dallas'],
    ['seattle c++ developer', 'c++ developer', 'Seattle'],
    ['Seattle AI/ML engineer', 'AI/ML engineer', 'Seattle'],
    ['austin senior c# developer', 'senior c# developer', 'Austin'],
    ['nyc sql developer jobs', 'sql developer jobs', 'New York'],
    ['seattle service desk analyst', 'service desk analyst', 'Seattle'],
    ['seattle sdet', 'sdet', 'Seattle'],
    ['dc sales engineer', 'sales engineer', 'DC'],
    ['nc forward deployed engineer', 'forward deployed engineer', 'NC'],
    ['atlanta release manager', 'release manager', 'Atlanta'],
    ['dallas .net jobs', '.net jobs', 'Dallas'],
    ['seattle c++ jobs', 'c++ jobs', 'Seattle'],
    ['seattle director of engineering', 'director of engineering', 'Seattle'],
  ])('reads "%s"', (typed, query, place) => {
    const wish = readWish(typed, ['US']);
    expect(wish.call).toMatchObject({ query, country: 'US' });
    expect(wish.understood).toEqual({ place });
  });

  it('reads a place before a list of tools (#1116)', () => {
    for (const [first, last] of [
      ['seattle react or angular developer', 'react or angular developer seattle'],
      ['dallas java or c# developer', 'java or c# developer dallas'],
      ['dallas .net or java jobs', '.net or java jobs dallas'],
    ] as const) {
      expect(readWish(first, ['US']).understood, first).toMatchObject({
        place: first.startsWith('seattle') ? 'Seattle' : 'Dallas',
      });
      expect(readWish(first, ['US']), first).toEqual(readWish(last, ['US']));
    }
  });

  it('keeps "Dallas/Fort Worth" one place, with the cities around it', () => {
    for (const typed of [
      'software engineer Dallas/Fort Worth',
      'dallas/fort worth software engineer',
    ])
      expect(readWish(typed, ['US']).call.place).toContain('near Dallas');
  });

  it("reads states' codes at the start in the US alone", () => {
    expect(readWish('CA jobs', ['US']).understood).toEqual({ place: 'CA' });
    expect(readWish('CA jobs', ['IN']).understood).toBeUndefined();
  });

  it('reads "seattle jobs" as any job there, with the other filters', () => {
    expect(readWish('seattle careers', ['US'])).toEqual(readWish('seattle jobs', ['US']));
    const { call, understood } = readWish('remote seattle jobs', ['US']);
    expect(call.query).toBeUndefined();
    expect(understood).toEqual({ remote: true, place: 'Seattle' });
    expect(readWish('london software engineer', ['GB']).call).toMatchObject({ country: 'GB' });
  });

  it.each([
    'new york times software engineer',
    'boston scientific software engineer',
    'boston scientific .net developer',
    'texas instruments sales engineer',
    'mobile sales engineer',
    'boston build jobs',
    // A data center's, numerical control's and veterans'.
    'dc build technician',
    'nc build technician',
    'va performance analyst',
    'dc gpu technician',
    'dc data or build technician',
    'ga release manager',
    'texas instruments software engineer',
    'washington post data engineer',
    'phoenix developer',
    'georgia tech jobs',
    'Virginia Tech careers',
    'mobile developer',
    'it jobs',
    'qa engineer',
  ])('reads no place in "%s"', (typed) => {
    expect(readWish(typed, ['US']).understood).toBeUndefined();
  });
});

describe('two places side by side (#1129)', () => {
  it.each([
    ['software engineer ny nj', 'software engineer in ny or nj'],
    ['software engineer New York New Jersey', 'software engineer in New York or New Jersey'],
    ['data analyst seattle bellevue remote', 'data analyst in seattle or bellevue remote'],
    ['software engineer raleigh-durham', 'software engineer in raleigh or durham'],
    ['software engineer near boston cambridge', 'software engineer near boston or cambridge'],
    ['engineer austin tx dallas tx', 'engineer in austin tx or dallas tx'],
    ['software engineer in ny nj', 'software engineer in ny or nj'],
    ['software engineer near ny nj', 'software engineer near ny or nj'],
    ['software engineer sf la', 'software engineer in sf or la'],
    ['software engineer ny nj ct', 'software engineer in ny or nj or ct'],
    [
      'software engineer ny nj h1b visa sponsorship',
      'software engineer in ny or nj h1b visa sponsorship',
    ],
    ['software engineer nj pa', 'software engineer in nj or pa'],
    ['software engineer nyc nj', 'software engineer in nyc or nj'],
    ['software engineer NYC New Jersey', 'software engineer in NYC or New Jersey'],
    ['software engineer Washington DC Virginia', 'software engineer in Washington DC or Virginia'],
    ['software engineer new york boston', 'software engineer in new york or boston'],
    ['software engineer - Seattle Bellevue', 'software engineer in Seattle or Bellevue'],
  ])('reads "%s"', (line, either) => {
    expect(eitherPlace(line, ['US'])).toBe(either);
    expect(readWish(either, ['US']).understood?.place).toMatch(/ or /);
  });

  it.each([
    'software engineer washington dc',
    'software engineer kansas city missouri',
    'software engineer dallas fort worth',
    'software engineer new york ny',
    'boston scientific seattle',
    'software engineer london seattle',
    'seattle bellevue',
    // A city in its state, though we don't know it there.
    'software engineer Lexington MA',
    'software engineer Springfield Ohio',
    'software engineer Texas Austin',
    'software engineer sf ca',
    'software engineer ny us',
    'software engineer Boston MA NY',
    'software engineer Alexandria LA',
    'software engineer Washington Seattle',
    'software engineer Washington Oregon',
    'software engineer New York Albany',
    'West Virginia Maryland',
    'software engineer ny ny',
    'ny nj ct',
    'software engineer ny, nj ct',
    'software engineer ny / nj ct',
    'software engineer ny nj ct pa ma',
    'software engineer seattle / salem',
    // Read already.
    'software engineer seattle / austin',
    'software engineer portland or boston',
  ])('finds one place or none in "%s"', (line) => {
    expect(eitherPlace(line, ['US'])).toBeUndefined();
  });
});

describe('"jobs senior" (#1124)', () => {
  // #1125
  it.each([
    ['jobs IT', 'IT jobs'],
    ['jobs IT in Pune', 'IT jobs in Pune'],
    ['remote jobs IT', 'remote IT jobs'],
    ['jobs IT Pune', 'IT jobs Pune'],
    ['jobs tech', 'tech jobs'],
  ])('reads "%s" as "%s"', (line, usual) => {
    for (const home of ['IN', 'US'])
      expect(readWish(line, [home])).toEqual(readWish(usual, [home]));
  });

  it.each([
    ['jobs senior', 'senior jobs'],
    ['remote jobs senior', 'senior remote jobs'],
    ['jobs senior remote', 'senior remote jobs'],
    ['jobs senior seattle', 'senior jobs seattle'],
    ['roles sr. in Austin, TX', 'sr. roles in Austin, TX'],
    ['jobs senior in the UK', 'senior jobs in the UK'],
    ['jobs senior in PA', 'senior jobs in PA'],
    ['jobs senior CA', 'senior jobs CA'],
    ['jobs senior ny or nj', 'senior jobs ny or nj'],
    ['jobs senior in the Bay Area', 'senior jobs in the Bay Area'],
  ])('reads "%s"', (last, first) => {
    expect(readWish(last, ['US'])).toEqual(readWish(first, ['US']));
  });

  it.each([
    ['jobs data analyst', 'data analyst'],
    ['jobs senior data analyst', 'senior data analyst'],
    ['jobs software engineer seattle', 'software engineer seattle'],
    ['openings devops in Austin, TX', 'devops in Austin, TX'],
    ['jobs data science', 'data science'],
    ['jobs frontend or backend', 'frontend or backend'],
  ])('leaves "jobs" out of "%s"', (line, job) => {
    expect(readWish(line, ['US'])).toEqual(readWish(job, ['US']));
  });

  it.each([
    'job developer',
    'jobs marketing',
    'careers consultant',
    'jobs at Databricks data engineer',
  ])('keeps "%s" as typed', (line) => {
    expect(readWish(line, ['US']).call.query).toBe(line);
  });
});

describe('a place before the rest of the line (#1122)', () => {
  it.each([
    ['senior seattle jobs', 'senior jobs seattle'],
    ['seattle jobs senior', 'senior jobs seattle'],
    ['sr NYC tech jobs', 'sr tech jobs NYC'],
    ['seattle senior jobs', 'senior jobs seattle'],
  ])('reads "%s"', (first, last) => {
    expect(readWish(first, ['US'])).toEqual(readWish(last, ['US']));
  });

  it.each([
    ['Seattle data engineering visa sponsorship', 'data engineering in Seattle visa sponsorship'],
    ['seattle data engineering h1b', 'data engineering in seattle h1b'],
    ['seattle h1b data engineering', 'data engineering in seattle h1b'],
    ['visa sponsorship seattle data science', 'data science in seattle visa sponsorship'],
    ['remote seattle full time data science', 'remote data science in seattle full time'],
    ['seattle data science sponsorship', 'data science in seattle sponsorship'],
    ['seattle data science h1b visa sponsorship', 'data science in seattle h1b visa sponsorship'],
    ['seattle data science with visa sponsorship', 'data science in seattle with visa sponsorship'],
    ['seattle data science contract', 'data science in seattle contract'],
  ])('puts the place of "%s" behind the work', (line, moved) => {
    expect(placeLast(line, ['US'])).toBe(moved);
  });

  it.each(['staff seattle jobs', 'senior boston scientific jobs', 'senior georgia tech jobs'])(
    'reads none in "%s"',
    (line) => {
      expect(readWish(line, ['US']).understood).toBeUndefined();
    },
  );
});

it.each([
  'full time portland or data science',
  'portland or data science full time',
  'full time portland Or data science',
])('reads Oregon before a filter in "%s" (#1122)', (line) => {
  const moved = placeLast(line, ['US']) ?? '';
  expect(moved).toBe('data science in portland OR full time');
  expect(readWish(moved, ['US'])).toMatchObject({
    call: { query: 'data science', employmentType: 'full_time' },
    understood: { place: expect.stringContaining('Portland') },
  });
});

describe('the work, not a filter, after a place (#1122)', () => {
  it.each([
    'seattle sponsorship manager',
    'seattle sponsorship program manager',
    'seattle sponsorship data analyst',
    'boston visa sponsorship specialist',
    'seattle h1b visa analyst',
    'seattle data contract',
    'seattle program sponsorship',
    'seattle project sponsorship',
    'seattle data science full time and part time',
    'seattle full time and part time data science',
    'seattle data engineering and h1b',
    'portland full time or part time data science',
    'portland full time or remote data science',
    'portland h1b or data science',
  ])('leaves "%s"', (line) => {
    expect(placeLast(line, ['US'])).toBeUndefined();
  });
});

describe('a level after a job and its place (#1118)', () => {
  it.each([
    ['software engineer seattle senior', 'senior software engineer seattle'],
    ['seattle c++ developer senior', 'senior c++ developer seattle'],
    ['data engineer in Austin, TX, senior', 'senior data engineer in Austin, TX'],
    ['product manager seattle remote senior', 'senior product manager seattle remote'],
    ['software engineer NYC staff', 'staff software engineer NYC'],
    ['SRE seattle senior', 'senior SRE seattle'],
    ['devops NYC senior', 'senior devops NYC'],
    ['help desk seattle senior', 'senior help desk seattle'],
    ['SRE jobs seattle senior', 'senior SRE jobs seattle'],
    ['SDET seattle senior', 'senior SDET seattle'],
    ['seattle SDET senior', 'senior SDET seattle'],
    ['scrum master seattle senior', 'senior scrum master seattle'],
    ['software engineer seattle senior jobs', 'senior software engineer seattle'],
    ['software engineer seattle senior staff', 'senior staff software engineer seattle'],
  ])('reads "%s"', (last, first) => {
    expect(readWish(last, ['US'])).toEqual(readWish(first, ['US']));
  });

  it.each([
    'chief of staff',
    'nurse seattle staff',
    'help desk seattle staff',
    'elementary school principal',
  ])('keeps "%s" as typed', (line) => {
    expect(readWish(line, ['US']).call.query).toBe(line);
  });
});

describe('a place before who does the job (#1053)', () => {
  const read = (line: string, home = ['US']) => readWish(line, home).call;

  it.each([
    ['seattle engineer', 'engineer', 'Seattle'],
    ['new york city developers', 'developers', 'new york city'],
    ['seattle senior engineer', 'senior engineer', 'Seattle'],
    ['ny analyst', 'analyst', 'NY'],
    ['austin designer jobs', 'designer jobs', 'Austin'],
  ])('reads "%s"', (line, query, place) => {
    expect(read(line)).toMatchObject({
      query,
      country: 'US',
      place: expect.arrayContaining([place]),
    });
  });

  it('reads the country so, and what is said before it', () => {
    expect(read('usa developer')).toMatchObject({ query: 'developer', country: 'US' });
    expect(read('us engineer')).toMatchObject({ query: 'engineer', country: 'US' });
    expect(read('remote usa developer')).toMatchObject({
      query: 'developer',
      remote: true,
      country: 'US',
    });
    expect(read('india developer', ['IN'])).toMatchObject({ query: 'developer', country: 'IN' });
    expect(read('bangalore engineer', ['IN'])).toMatchObject({ query: 'engineer', country: 'IN' });
    expect(read('london developer', ['GB'])).toMatchObject({ query: 'developer', country: 'GB' });
  });

  it.each([
    'nc programmer',
    'dc manager',
    'va analyst',
    'mobile engineer',
    'commerce developer',
    'enterprise engineer',
    'boston scientific engineer',
    'texas instruments engineer',
    'georgia tech engineer',
    'us bank developer',
    'it manager',
  ])('leaves "%s" as typed', (line) => {
    expect(read(line)).toEqual({ query: line });
  });
});

describe('tech jobs are any jobs (#997)', () => {
  it.each([
    ['remote tech jobs', { remote: true }],
    ['entry level tech jobs', { level: 'junior' }],
    ['seattle tech jobs', { place: 'Seattle' }],
    ['technology jobs in Austin', { place: 'Austin' }],
  ])('"%s" names no work', (typed, read) => {
    const { call, understood } = readWish(typed, ['US']);
    expect(call.query).toBeUndefined();
    expect(understood).toEqual(read);
  });

  it('reads "IT jobs" so in India alone', () => {
    expect(readWish('remote it jobs', ['IN']).call.query).toBeUndefined();
    expect(readWish('remote it jobs', ['US']).call.query).toBe('it jobs');
  });

  it.each(['remote tech sales jobs', 'remote tech lead', 'remote georgia tech jobs'])(
    '"%s" keeps its work',
    (typed) => expect(readWish(typed, ['US']).call.query).toMatch(/tech/i),
  );
});

describe('a place alone (#952)', () => {
  it.each([
    ['Seattle', 'US', 'US', 'Seattle'],
    ['new york', 'US', 'US', 'New York'],
    ['bangalore', 'IN', 'IN', 'Bengaluru'],
    ['ny', 'US', 'US', 'NY'],
    ['ny or nj', 'US', 'US', 'NY or NJ'],
    ['Austin TX', 'US', 'US', 'Austin'],
    ['boston or seattle', 'US', 'US', 'Boston or Seattle'],
    ['India', 'IN', 'IN', 'India'],
  ])('reads "%s" as any job there', (typed, home, country, place) => {
    const { call, understood } = readWish(typed, [home]);
    expect(call.query).toBeUndefined();
    expect(call.country).toBe(country);
    expect(understood).toEqual({ place });
  });

  it('reads the other filters beside it', () => {
    expect(readWish('remote new york', ['US']).understood).toEqual({
      remote: true,
      place: 'New York',
    });
  });

  it.each(['mobile', 'it', 'qa', 'va', 'dmv', 'reading', 'phoenix'])(
    'leaves "%s" as typed',
    (typed) => {
      expect(readWish(typed, ['US'])).toEqual({ call: { query: typed } });
    },
  );
});

describe("India's words (#953)", () => {
  it.each([
    ['software engineer delhi ncr', 'software engineer', 'Delhi NCR'],
    ['ncr software engineer', 'software engineer', 'Delhi NCR'],
    ['software engineer in NCR, India', 'software engineer', 'Delhi NCR'],
    ['software engineer blr', 'software engineer', 'Bengaluru'],
    ['hyd', undefined, 'Hyderabad'],
    ['software engineer pan india', 'software engineer', 'India'],
    ['pan india software engineer', 'software engineer', 'India'],
    ['software engineer in pan India', 'software engineer', 'India'],
    ['jobs in pan-India', undefined, 'India'],
    ['software engineer, across India', 'software engineer', 'India'],
  ])('reads "%s"', (typed, query, place) => {
    const { call, understood } = readWish(typed, ['IN']);
    expect(call.query).toBe(query);
    expect(call.country).toBe('IN');
    expect(understood).toEqual({ place });
  });

  it('takes "Delhi NCR" for the cities around Delhi too', () => {
    expect(readWish('jobs in Delhi NCR', ['IN']).call.place).toEqual(
      expect.arrayContaining(['Delhi', 'Gurugram', 'Noida']),
    );
  });

  it("reads no region of the US's in India", () => {
    expect(readWish('jobs in east coast India', ['IN']).call.country).not.toBe('US');
    expect(readWish('jobs in Midwest USA', ['IN']).call.country).toBe('US');
  });

  it('leaves the short ones as typed elsewhere: NCR is an employer', () => {
    for (const typed of ['NCR', 'software engineer ncr', 'blr', 'hyd'])
      expect(readWish(typed, ['US'])).toEqual({ call: { query: typed } });
  });
});

describe('"us" and "only" (#954)', () => {
  it.each([
    ['software engineer us', 'software engineer', { place: 'United States' }],
    ['software engineer us only', 'software engineer', { place: 'United States' }],
    [
      'software engineer remote us only',
      'software engineer',
      { remote: true, place: 'United States' },
    ],
    ['US only', undefined, { place: 'United States' }],
  ])('reads "%s"', (typed, query, understood) => {
    const wish = readWish(typed, ['US']);
    expect(wish.call.query).toBe(query);
    expect(wish.understood).toEqual(understood);
  });

  it.each(['join us', 'work with us', 'about us'])('leaves "%s" as typed', (typed) => {
    expect(readWish(typed, ['US'])).toEqual({ call: { query: typed } });
  });
});

describe("a state's code in small letters, last (#959)", () => {
  it.each([
    ['software engineer in ny', 'software engineer', 'NY'],
    ['software engineer ny', 'software engineer', 'NY'],
    ['software engineer NY', 'software engineer', 'NY'],
    ['data analyst jobs tx', 'data analyst jobs', 'TX'],
    ['engineering manager ca', 'engineering manager', 'CA'],
    ['software engineer near dc', 'software engineer', 'DC'],
    ['software engineer in pa', 'software engineer', 'PA'],
    ['software engineer md', 'software engineer', 'MD'],
    ['software engineer in co', 'software engineer', 'CO'],
    ['data analyst in tn or ky', 'data analyst', 'TN or KY'],
    ['software engineer ga or tn', 'software engineer', 'GA or TN'],
    ['software engineer nyc or nj', 'software engineer', 'New York or NJ'],
    ['software engineer in ny, nj', 'software engineer', 'NY or NJ'],
    ['software engineer in sf, ca', 'software engineer', 'San Francisco'],
    ['software engineer la, ca', 'software engineer', 'Los Angeles'],
    ['software engineer in nyc, ny', 'software engineer', 'New York'],
    ['software engineer in nyc, us', 'software engineer', 'New York'],
    ['software engineer in ny, us', 'software engineer', 'NY'],
    ['software engineer in sf, ca or ny', 'software engineer', 'San Francisco or NY'],
    ['software engineer in ny OR nj', 'software engineer', 'NY or NJ'],
    ['software engineer around US', 'software engineer', 'United States'],
    ['software engineer in ny or nj', 'software engineer', 'NY or NJ'],
  ])('reads "%s"', (typed, query, place) => {
    const wish = readWish(typed, ['US']);
    expect(wish.call).toMatchObject({ query, country: 'US' });
    expect(wish.understood).toEqual({ place });
  });

  it('reads it before "sponsorship"', () => {
    expect(readWish('software engineer in ny sponsorship', ['US']).understood).toEqual({
      sponsor: 'sponsors',
      place: 'NY',
    });
  });

  it('reads "Portland, OR remote" as remote in Oregon', () => {
    expect(readWish('Portland, OR remote', ['US']).understood).toEqual({
      remote: true,
      place: 'Portland',
    });
  });

  it.each([
    'join us',
    'work in it',
    'nurse in or',
    'software engineer co',
    'software engineer tn',
    'physician assistant pa',
    'manager in hr',
  ])('leaves "%s" as typed', (typed) => {
    expect(readWish(typed, ['US'])).toEqual({ call: { query: typed } });
  });

  it('reads no country in "near us", and no state in "ca or qa"', () => {
    for (const typed of ['software engineer jobs near us', 'software engineer ca or qa'])
      expect(readWish(typed, ['US']).understood).toBeUndefined();
  });

  it('leaves them to other words for a person elsewhere', () => {
    expect(readWish('jobs in ca', ['IN']).understood).toBeUndefined();
    expect(readWish('auditor ca', ['IN']).understood).toBeUndefined();
  });
});

it.each([
  ['seattle java dev', 'java dev', 'Seattle'],
  ['software dev ny', 'software dev', 'NY'],
  ['seattle sde2', 'sde2', 'Seattle'],
  ['mle2 austin', 'mle2', 'Austin'],
])('reads the place beside a short word: "%s" (#961)', (typed, query, place) => {
  const wish = readWish(typed, ['US']);
  expect(wish.call.query).toBe(query);
  expect(wish.understood).toEqual({ place });
});

it('reads no developer in "business dev" (#961)', () => {
  for (const typed of ['business dev or product manager', 'product dev or data analyst'])
    expect(readWish(typed, ['US']).call).toEqual({ query: typed });
  // Said once for both, in full: a "product dev" may be in development.
  expect(readWish('product or frontend dev', ['US']).call.titles).toEqual([
    'product developer',
    'frontend dev',
  ]);
  // A grade is kept.
  expect(readWish('SDE1 or data engineer', ['US']).call.titles).toEqual(['SDE1', 'data engineer']);
  expect(readWish('java dev or data analyst', ['US']).call.titles).toEqual([
    'java dev',
    'data analyst',
  ]);
});

describe('two levels in one line (#1035)', () => {
  const read = (line: string) => readWish(line, ['US']).call;

  it.each([
    ['senior or staff software engineer', 'software engineer', ['senior', 'lead']],
    ['Senior/Staff Software Engineer', 'Software Engineer', ['senior', 'lead']],
    ['software engineer, senior or staff', 'software engineer', ['senior', 'lead']],
    ['software engineer (mid or senior level)', 'software engineer', ['mid', 'senior']],
    ['junior or mid level data analyst', 'data analyst', ['junior', 'mid']],
    ['junior or senior data analyst', 'data analyst', ['junior', 'senior']],
    ['junior/mid software engineer', 'software engineer', ['junior', 'mid']],
    ['junior to mid level developer', 'developer', ['junior', 'mid']],
    ['junior to senior data analyst', 'data analyst', ['junior', 'mid', 'senior']],
    ['mid-senior data engineer', 'data engineer', ['mid', 'senior']],
    ['mid, senior or staff data engineer', 'data engineer', ['mid', 'senior', 'lead']],
    ['staff or principal engineer', 'engineer', ['lead', 'principal']],
    ['senior or staff or principal engineer', 'engineer', ['senior', 'lead', 'principal']],
    ['senior/staff/principal engineer', 'engineer', ['senior', 'lead', 'principal']],
    ['junior, mid or senior developer', 'developer', ['junior', 'mid', 'senior']],
    ['mid level, senior or staff engineer', 'engineer', ['mid', 'senior', 'lead']],
    ['contract junior, mid or senior developer', 'developer', ['junior', 'mid', 'senior']],
    ['staff or senior staff engineer', 'engineer', ['lead', 'principal']],
    ['senior or senior staff engineer', 'engineer', ['senior', 'principal']],
    ['senior or staff product manager', 'product manager', ['senior', 'lead']],
    ['junior-mid developer', 'developer', ['junior', 'mid']],
    ['entry level or junior developer', 'developer', ['junior']],
    ['intern or entry level developer', 'developer', ['intern', 'junior']],
    ['senior data engineer or staff data engineer', 'data engineer', ['senior', 'lead']],
  ])('reads "%s"', (line, query, level) => {
    expect(read(line)).toMatchObject({ query, level });
  });

  it('leaves a manager of people alone beside a place and other filters', () => {
    expect(read('full time senior or staff engineering manager in Seattle')).toMatchObject({
      query: 'senior or staff engineering manager',
      place: ['Seattle'],
      employmentType: 'full_time',
    });
    expect(read('senior or staff engineering manager in Seattle')).not.toHaveProperty('level');
  });

  it('reads them beside a place, before it or after, and beside other filters', () => {
    for (const line of [
      'remote senior or staff software engineer in Seattle',
      'Seattle senior or staff software engineer remote',
      'remote, senior or staff software engineer in Seattle',
      'software engineer, remote, senior or staff in Seattle',
    ])
      expect(read(line)).toMatchObject({
        query: 'software engineer',
        level: ['senior', 'lead'],
        remote: true,
        place: ['Seattle'],
      });
    expect(read('senior or staff backend or frontend engineer')).toMatchObject({
      titles: ['backend engineer', 'frontend engineer'],
      level: ['senior', 'lead'],
    });
  });

  it.each([
    'senior staff software engineer',
    'senior-staff software engineer',
    'senior software engineer',
    'lead or staff nurse',
    'product lead or senior product manager',
    'senior data engineer or staff data scientist',
    'not senior or staff engineer',
    'tech lead or principal',
    'senior or staff engineering manager',
    'senior or staff lead engineer',
    'QA lead or senior',
    'senior or staff',
  ])('leaves "%s" as it is', (line) => {
    expect(read(line)).toEqual({ query: line });
  });
});

describe('the newest jobs (#1040)', () => {
  it.each([
    ['new software engineer jobs', 'software engineer jobs'],
    ['new data analyst jobs today', 'data analyst jobs'],
    ['recently posted data engineer', 'data engineer'],
    ['newly added data engineer jobs', 'data engineer jobs'],
    ['new senior level data engineer jobs', 'senior data engineer jobs'],
  ])('reads "%s" as "%s"', (line, query) => {
    expect(readWish(line, ['US']).call).toEqual({ query });
  });

  it('reads the other words beside it', () => {
    expect(readWish('new remote data analyst jobs in Austin', ['US']).call).toMatchObject({
      query: 'data analyst jobs',
      remote: true,
      place: ['Austin'],
    });
    expect(readWish('new mid level data analyst jobs', ['US']).call).toEqual({
      query: 'data analyst jobs',
      level: 'mid',
    });
    expect(readWish('new senior or staff data analyst jobs', ['US']).call).toEqual({
      query: 'data analyst jobs',
      level: ['senior', 'lead'],
    });
    // No kind of work is left: what the person saved says which.
    expect(readWish('new remote jobs posted today', ['US']).call).toEqual({ remote: true });
  });

  it('keeps the "New" of a town we do not know', () => {
    for (const line of ['New Boston', 'jobs in New Boston', 'New Philadelphia'])
      expect(readWish(line, ['US']).call.query).toMatch(/new/i);
  });

  it.each(['new grad software engineer jobs', 'new business development jobs', 'new relic jobs'])(
    'leaves "%s" as it is',
    (line) => {
      expect(readWish(line, ['US']).call).toEqual({ query: line });
    },
  );
});

describe('skills to choose from (#1044)', () => {
  const read = (line: string) => readWish(line, ['US']).call;

  it.each([
    ['react or angular developer', ['react developer', 'angular developer']],
    ['cloud engineer aws or azure', ['cloud engineer aws', 'cloud engineer azure']],
    [
      'cloud engineer aws, azure or gcp',
      ['cloud engineer aws', 'cloud engineer azure', 'cloud engineer gcp'],
    ],
    ['java, kotlin, or scala engineer', ['java engineer', 'kotlin engineer', 'scala engineer']],
    ['python aws or gcp developer', ['python aws developer', 'python gcp developer']],
    ['python developer, aws or gcp', ['python developer aws', 'python developer gcp']],
    ['power bi or tableau developer', ['power bi developer', 'tableau developer']],
    ['python or java', ['python', 'java']],
    ['developer with go or python', ['developer with golang', 'developer with python']],
    ['engineer using node or java', ['engineer using nodejs', 'engineer using java']],
    ['java or go backend engineer', ['java backend engineer', 'golang backend engineer']],
    ['java or node backend engineer', ['java backend engineer', 'nodejs backend engineer']],
    // #1058
    [
      'backend engineer python or rails',
      ['backend engineer python', 'backend engineer rails', 'backend engineer ruby on rails'],
    ],
    [
      'hadoop or spark data engineer',
      ['hadoop data engineer', 'spark data engineer', 'apache spark data engineer'],
    ],
  ])('reads "%s"', (line, queries) => {
    expect(read(line)).toEqual({ query: line, queries });
  });

  it('reads the other words beside them', () => {
    expect(read('remote react or angular developer in Seattle')).toMatchObject({
      query: 'react or angular developer',
      queries: ['react developer', 'angular developer'],
      remote: true,
      place: ['Seattle'],
    });
  });

  it('means a "senior" at the start for each', () => {
    expect(read('senior java or go developer')).toEqual({
      query: 'senior java or go developer',
      queries: ['java developer', 'golang developer'],
      level: 'senior',
    });
    // A senior manager of people is a manager to the catalog.
    expect(read('senior java or python engineering manager')).toEqual({
      query: 'senior java or python engineering manager',
      queries: ['senior java engineering manager', 'senior python engineering manager'],
    });
  });

  it.each([
    'google or amazon',
    'react or designer',
    'backend, java or python engineer',
    'data engineer, java or python developer',
    'C/C++ developer',
    'react and angular developer',
    'java or',
  ])('reads no choice of skills in "%s"', (line) => {
    expect(read(line)).not.toHaveProperty('queries');
  });
});

describe('a level ruled out (#1045)', () => {
  const read = (line: string) => readWish(line, ['US']).call;
  const ABOVE = ['lead', 'principal', 'manager', 'director', 'executive'];

  it.each([
    ['software engineer not senior', ['senior', ...ABOVE]],
    ['not senior software engineer', ['senior', ...ABOVE]],
    ['software engineer (non-senior)', ['senior', ...ABOVE]],
    ['software engineer, no staff', ['lead', 'principal']],
    ['software engineer, not staff or principal', ['lead', 'principal']],
    ['software engineer not manager', ['manager', 'director', 'executive']],
    ['software engineer not entry level', ['intern', 'junior']],
    ['software engineer except internships', ['intern']],
    [
      'software engineer not junior, mid or senior',
      ['intern', 'junior', 'mid', 'senior', ...ABOVE],
    ],
    ['software engineer, not junior, no mid level', ['intern', 'junior', 'mid']],
  ])('reads "%s"', (line, notLevel) => {
    const { notLevelNamed: _, ...call } = read(line);
    expect(call).toEqual({ query: 'software engineer', notLevel, ignoreSaved: ['levels'] });
  });

  it('reads the other words beside it', () => {
    expect(read('remote software engineer not senior in Seattle')).toMatchObject({
      query: 'software engineer',
      notLevel: ['senior', ...ABOVE],
      remote: true,
      place: ['Seattle'],
      ignoreSaved: ['places', 'levels'],
    });
    expect(read('mid level engineer, not senior')).toMatchObject({
      query: 'engineer',
      level: 'mid',
    });
    expect(read('remote jobs not senior')).not.toHaveProperty('query');
    expect(read('not senior data engineer in Seattle')).toMatchObject({
      query: 'data engineer',
      notLevel: ['senior', ...ABOVE],
      place: ['Seattle'],
    });
    // The level after a comma is wanted.
    expect(read('software engineer, not entry level, mid level')).toMatchObject({
      query: 'software engineer',
      level: 'mid',
      notLevel: ['intern', 'junior'],
    });
    expect(read('not senior, junior software engineer')).toMatchObject({
      query: 'software engineer',
      level: 'junior',
      notLevel: ['senior', ...ABOVE],
    });
    // Each time one is said.
    expect(read('not senior software engineer, no entry level')).toEqual({
      query: 'software engineer',
      notLevel: ['intern', 'junior', 'senior', ...ABOVE],
      ignoreSaved: ['levels'],
    });
    expect(read('software engineer not senior, remote, no interns')).toMatchObject({
      query: 'software engineer',
      remote: true,
    });
    expect(read('tech lead not senior')).toMatchObject({
      query: 'tech lead',
      notLevel: ['senior', 'manager', 'director', 'executive'],
    });
    // To the catalog a staff engineer and a tech lead are one level.
    expect(read('tech lead not staff')).toMatchObject({
      query: 'tech lead',
      notLevel: [],
    });
    expect(read('software engineer intern, not entry level')).toMatchObject({
      query: 'software engineer intern',
      notLevel: ['junior'],
    });
    // What is named is told apart from what goes with it.
    expect(read('remote jobs no managers')).toMatchObject({ notLevelNamed: ['manager'] });
    expect(read('remote jobs not senior')).not.toHaveProperty('notLevelNamed');
    // A manager is the work asked for.
    expect(read('product manager not senior')).toMatchObject({
      query: 'product manager',
      notLevel: ['senior', 'lead', 'principal'],
    });
  });

  it.each(['sales no lead generation', 'not senior or staff engineer', 'no management consulting'])(
    'leaves "%s" as it is',
    (line) => {
      expect(read(line)).toEqual({ query: line });
    },
  );
});
