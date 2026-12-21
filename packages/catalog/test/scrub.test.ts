import { describe, expect, it } from 'vitest';
import { scrubPersonalData } from '../src/scrub.js';
import { fill, growth, LINEAR } from './scaling.js';

// Every name, address and number here is made up (example.com, 555-01xx and the like).

describe('scrubPersonalData (#381)', () => {
  it('removes email addresses, written or spelled out', () => {
    expect(scrubPersonalData('Send questions to jane.doe+jobs@example.com today.')).toBe(
      'Send questions to today.',
    );
    // Only its label is left: the line goes.
    expect(scrubPersonalData('Write to jane [at] example [dot] com.')).toBe('');
    expect(scrubPersonalData('Contact us at jobs@example.com')).toBe('');
    expect(scrubPersonalData('Recruiter: Jane Doe (jane@example.com)')).toBe('');
    expect(scrubPersonalData('For questions contact Jane.')).toBe('');
    expect(scrubPersonalData('Recruiter: Sean McKenzie')).toBe('');
    // A separator or a dash after the name, or a dash after the label (#381).
    expect(scrubPersonalData('Recruiter: Jane Doe | jane@x.com | +1 415 555 0100')).not.toMatch(
      /Jane/,
    );
    expect(scrubPersonalData('Contact: Jane Doe / jane@x.com')).not.toMatch(/Jane/);
    expect(scrubPersonalData('Recruiter – Jane Doe (jane@x.com)')).not.toMatch(/Jane/);
    expect(scrubPersonalData('Recruiter: Jane Doe | Talent Acquisition')).not.toMatch(/Jane/);
    // A labelled name the sentence runs on from; one word naming no one stays (#381).
    expect(scrubPersonalData('Hiring Manager: Jane Doe will review your application.')).not.toMatch(
      /Jane/,
    );
    const kept = [
      'Recruiter: Greenhouse, Lever and Workday experience required.',
      'Contact: Austin, Texas',
      'Revenue grew to INR 2500000000 last year.',
      'Reach out to Passive Candidates via LinkedIn',
    ];
    for (const line of kept) expect(scrubPersonalData(line)).toBe(line);
  });

  it('takes the phone and name forms of the first review of #502', () => {
    const gone = [
      ['Phone: +44 (0)20 7946 0958', /7946/],
      ['Phone: 555-0100', /555/],
      ['Tél : 01 23 45 67 89', /45 67/],
      ['Telefon: 030 12345678', /12345678/],
      ['Call Jane on 030 12345678', /12345678/],
      ['Ring 0049 30 1234567', /1234567/],
      ['Contact: Dr. Priya Sharma', /Priya/],
      ['Your recruiter for this role is Jane Doe.', /Jane/],
      ['Contact the hiring team: Jane Doe (Talent), John Roe (Eng).', /Jane/],
      ['Ask for Tom Smith on (415) 555-0100.', /555/],
    ] as const;
    for (const [line, data] of gone) expect(scrubPersonalData(line)).not.toMatch(data);
    // A signature under a contact line goes with it.
    expect(
      scrubPersonalData(
        'Apply today.\nEmail: jane@acme.com\nJane Doe\nTalent Acquisition Partner\nAbout Acme',
      ),
    ).toBe('Apply today.\nAbout Acme');
  });

  it('keeps what is not personal: other sentences, and bare figures', () => {
    expect(scrubPersonalData('Must have 5+ years. Contact Austin.')).toBe('Must have 5+ years.');
    for (const line of ['Revenue grew to 2000000000 this year.', 'Ticket 4155550100 is closed.']) {
      expect(scrubPersonalData(line)).toBe(line);
    }
    // Figures after a word that is not a label, and headings under a contact line, stay.
    for (const line of [
      'Mobile app with 10000000 users',
      'Call volume of 1234567 per month',
      'Revenue stood at 2000000000 last year',
    ]) {
      expect(scrubPersonalData(line)).toBe(line);
    }
    expect(scrubPersonalData('Email: jane@acme.com\nAbout Acme\nOur Hiring Process')).toBe(
      'About Acme\nOur Hiring Process',
    );
    expect(scrubPersonalData('Contact: Jane St. Clair')).toBe('');
    for (const line of [
      "Don't hesitate to ask for Visa Sponsorship.",
      'The hiring manager is Bangalore-based and leads a team of 12.',
      'Your main point of contact will be Slack.',
    ]) {
      expect(scrubPersonalData(line)).toBe(line);
    }
    expect(scrubPersonalData('Speak with our recruiter at 4155550100.')).not.toMatch(/4155550100/);
    // A marked phone after a figure's word is still one; a heading under a contact line stays.
    expect(scrubPersonalData('In order to reach Jane, +44 20 7946 0958')).not.toMatch(/7946/);
    for (const line of [
      'Questions? Our customers success team: 415-555-0100',
      'Customers can text 415 555 0100',
      'For order help: 415-555-0100',
    ]) {
      expect(scrubPersonalData(line)).not.toMatch(/555/);
    }
    expect(scrubPersonalData('Apply now. Contact Jane Doe.\nSenior Recruiter')).toBe('Apply now.');
    for (const line of [
      'Version 10 users 4155550100',
      'Questions from customers: 4155550100',
      'Call us at 555 0100.',
    ]) {
      expect(scrubPersonalData(line)).not.toMatch(/0100/);
    }
    expect(scrubPersonalData('Interviews: call on 2026-12-31 to confirm.')).toBe(
      'Interviews: call on 2026-12-31 to confirm.',
    );
    expect(
      scrubPersonalData('Questions: careers@acme.com\nHiring Manager\nYou will report.'),
    ).toMatch(/\nHiring Manager\nYou will report\.$/);
    const long = `${'Work on payments for teams. '.repeat(12)}Roles across the U.S. Contact Jane Doe for details.`;
    expect(scrubPersonalData(long)).not.toMatch(/Jane/);
    for (const line of [
      'Hiring Manager Interview: Technical Deep Dive',
      'Recruiter Screen: Thirty Minutes',
    ]) {
      expect(scrubPersonalData(line)).toBe(line);
    }
    expect(scrubPersonalData('Jane Doe | 4155550100')).not.toMatch(/4155550100/);
    expect(scrubPersonalData('Questions? 9876543210')).not.toMatch(/9876543210/);
    expect(scrubPersonalData('Email jane@x.com or 9876543210')).not.toMatch(/9876543210/);
    expect(scrubPersonalData('Jane Doe - 4155550100')).not.toMatch(/4155550100/);
    expect(scrubPersonalData('Interested candidates share your CV at 9876543210')).not.toMatch(
      /9876543210/,
    );
    expect(scrubPersonalData('Drop a message to 9876543210')).not.toMatch(/9876543210/);
    expect(
      scrubPersonalData('For any queries, please get in touch with Priya at 9876543210.'),
    ).not.toMatch(/9876543210/);
    expect(scrubPersonalData('Recruiter: Jane Doe\nSenior Talent Acquisition Partner\nGo')).toBe(
      'Go',
    );
    expect(scrubPersonalData('SKU 0012345678 ships')).toBe('SKU 0012345678 ships');
    expect(scrubPersonalData('Done.  Next')).toBe('Done.  Next');
    // A run of ten digits a word marks as one to call still goes.
    expect(scrubPersonalData('Reach Jane at 4155550100 today')).not.toMatch(/4155550100/);
    expect(scrubPersonalData("Recruiter: Siobhan O'Brien")).toBe('');
    // A paragraph on one line loses only the sentence naming whom to contact.
    const duty = 'You will build services in TypeScript. '.repeat(10);
    expect(scrubPersonalData(`${duty}Please reach out to Priya Sharma with questions.`)).toBe(
      duty.trim(),
    );
    expect(scrubPersonalData('Write to jane(at)example.co.uk please')).toBe('Write to please');
  });

  it('removes phone numbers in the usual forms', () => {
    // A number or word right after the phone does not hide it.
    for (const [line, kept] of <[string, string][]>[
      ['Mobile: 98765 43210 9am to 6pm IST', '9am to 6pm IST'],
      ['Call (415) 555-0100 24/7', '24/7'],
      ['Phone: 415-555-0100 2nd option', '2nd option'],
      // Nor a number right before it.
      ['Suite 200 415-555-0100', 'Suite 200'],
      ['Hours 9 415-555-0100', 'Hours 9'],
    ]) {
      const out = scrubPersonalData(line);
      expect(out, line).not.toMatch(/\d{4}/);
      expect(out, line).toContain(kept);
    }
    for (const phone of [
      '+1 (555) 010-0199',
      '(555) 010-0199',
      '555-010-0199',
      '555.010.0199',
      '+44 20 7946 0958',
      '+91 98765 43210',
      '+91-9876543210',
      '+44 20—7946—0958',
      '9876543210',
      '0207 946 0958',
      '07700 900123',
      '2125550100',
      '1-415-555-0100',
      '98765-43210',
      '415 555-0100',
    ]) {
      // A phone's own label is no ID's ("number", "No.").
      for (const label of ['Phone number:', 'Mobile No.', 'Contact number -']) {
        expect(scrubPersonalData(`${label} ${phone}`), `${label} ${phone}`).not.toMatch(/\d{3}/);
      }
      expect(scrubPersonalData(`We are hiring now. Call ${phone} for details.`), phone).toBe(
        'We are hiring now. Call for details.',
      );
    }
  });

  it('keeps pay, years, IDs and codes that only look like numbers', () => {
    const kept = [
      'Pay: $120,000 - $150,000 a year.',
      'Pay: ₹ 12 00 000 - 18 00 000 a year.',
      'Employed 2019 - 2024 at a bank.',
      'Req ID: 2026-104233-01',
      'Job no. 1234567890',
      'See https://example.com/jobs/1234567890 for more.',
      'Reference R0012345678 in your application.',
      'Version 1.2.3.4 of the SDK.',
      'Open 9:00 - 17:00, 5 days a week.',
      'Compensation range: 120000 - 180000 USD',
      'Salary range 1500000 - 2500000 INR',
      'Base 1200000 a year.',
      'Step 2: Hiring Manager Interview (45 min)',
      'Recruiter Screen, then a take-home.',
      'Contact Lens experience preferred.',
      'Reach out to Passive Candidates via LinkedIn',
      'Serve as Point of Contact Between teams',
      'Recruiter Responsibilities',
      'Contact Centre Operations',
      '- Experience with CRM Contact Management, Lead Scoring',
      'Hiring Manager: VP Engineering',
      'Experience with react@18.2 and node@20.11',
      'Team (at) Google. We offer perks',
      'Prior experience (at) Amazon.com or similar',
      'Configure the gateway at 192.168.100.200',
      'We serve 1 000 000 000 users',
      'Salesforce Contact Management Systems, HubSpot',
      'Experience with Contact Center AI',
      'Proactively reach out to Key Accounts.',
      'You will contact Enterprise Customers.',
      'Application deadline: 2026-12-31 23:59 GMT',
      'Awards in 2019 2020 2021 for design.',
      'Experience as a Recruiter: Greenhouse, Lever and Workday required',
      'In this role you will reach out to Microsoft for partner escalations.',
      'Contract period: 1.1.2026 - 31.12.2026',
      'Recruiter - Technical Hiring',
      'Our ARR is 1500000000 today',
      'Serve 1000 500 2000 users',
      '- Proactively reach out to Prospects.',
      'Contact Salesforce.',
      'Maintain accurate Contact Records.',
      'Build and segment Contact Lists.',
      'Experience with Contact Tracing.',
      'Questions to Ask',
      'You will reach out to Partners.',
      'Reach out to Engineering Managers to align on priorities.',
      'Reach out to Engineering Leadership.',
    ];
    for (const line of kept) expect(scrubPersonalData(line), line).toBe(line);
  });

  it('removes a line that names whom to contact, and keeps a team to contact', () => {
    const text = [
      'About the role',
      'Recruiter: Jane Doe',
      'For questions, contact Priya Sharma, Talent Partner.',
      'Please reach out to Alex.',
      'For questions, reach out to James.',
      'Contact Jane Doe for details.',
      'For accommodations, contact Human Resources.',
      'Contact Us through the careers page.',
      'Experience with contact center software and call routing.',
      'What you will do',
    ].join('\n');
    expect(scrubPersonalData(text)).toBe(
      [
        'About the role',
        'For accommodations, contact Human Resources.',
        'Contact Us through the careers page.',
        'Experience with contact center software and call routing.',
        'What you will do',
      ].join('\n'),
    );
  });

  it('removes profile links and mail or phone links', () => {
    expect(
      scrubPersonalData('Hiring team: see https://www.linkedin.com/in/jane-doe-123 and more.'),
    ).toBe('Hiring team: see and more.');
    expect(scrubPersonalData('Apply: mailto:jobs@example.com or tel:+15550100199 now')).toBe(
      'Apply: or now',
    );
  });

  it('drops a line left with only its label, and keeps every other line as it was', () => {
    const text =
      'Build APIs in TypeScript.\nEmail: jane@example.com\nPhone: +1 555 010 0199\n\nRemote.';
    expect(scrubPersonalData(text)).toBe('Build APIs in TypeScript.\n\nRemote.');
  });

  it('never makes the text longer, and leaves text without personal data alone', () => {
    const text = 'Senior engineer.\nYou will design C++ and C# services.\n\nBenefits: 401(k).';
    expect(scrubPersonalData(text)).toBe(text);
    const long = `${'word '.repeat(5000)}jane@example.com`;
    expect(scrubPersonalData(long).length).toBeLessThan(long.length);
  });

  it('takes time in step with long text of many digits', () => {
    const grows = growth((n) => scrubPersonalData(fill('1 2 3 4 5 6 7 8 9 0 ', n)));
    expect(grows).toBeLessThan(LINEAR);
  }, 60_000);
});
