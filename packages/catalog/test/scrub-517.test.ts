import { describe, expect, it } from 'vitest';
import { storedText } from '../src/details.js';
import { scrubPersonalData } from '../src/scrub.js';
import { htmlToText } from '../src/text.js';
import { fill, growth, LINEAR } from './scaling.js';

// #517: the adversarial set of #502's review B, as committed tests. Every name, address and
// number here is made up (example.com, 555-01xx and the numbers set aside for drama).

const gone = (cases: readonly (readonly [string, RegExp])[]) => {
  for (const [input, data] of cases) {
    expect(scrubPersonalData(input), JSON.stringify(input)).not.toMatch(data);
  }
};
const kept = (lines: readonly string[]) => {
  for (const line of lines) expect(scrubPersonalData(line), line).toBe(line);
};

describe('scrubPersonalData, the gaps of #517', () => {
  it('1: removes spelled-out, spaced, encoded and fullwidth emails', () => {
    gone([
      ['jane dot doe at example dot com', /jane/],
      ['jane at example dot com', /jane/],
      ['jane AT example DOT com', /jane/],
      ['jane [at] example [dot] com', /jane/],
      ['jane(at)example(dot)com', /jane/],
      ['jane {at} example {dot} com', /jane/],
      ['jane <at> example <dot> com', /jane/],
      ['jane{at}example.com', /jane/],
      ['jane[at]example.com', /jane/],
      ['jane @ example . com', /jane/],
      ['jane%40example.com', /jane/],
      ['jane&#64;example.com', /jane/],
      ['Write to jane at example.com', /jane/],
      ['Email: jane at example.com', /jane/],
      ['jane＠example.com', /jane/],
      ['ｊａｎｅ＠ｅｘａｍｐｌｅ．ｃｏｍ', /jane/],
      ['Jane.Doe@EXAMPLE.COM', /Jane/],
      ['jane@example.co.uk', /jane/],
    ]);
    // Fullwidth digits are digits: a fullwidth phone goes too, and the text keeps its length.
    expect(scrubPersonalData('Ｔｅｌ：４１５－５５５－０１００')).toBe('');
    expect(scrubPersonalData('Phone: ４１５-５５５-０１００')).toBe('');
    expect(scrubPersonalData('Ｒｅｍｏｔｅ ｗｏｒｋ')).toBe('Remote work');
    // A sentence with "at" and "dot" is no address; nor is a company's site after "us".
    kept([
      'Look at this dot product.',
      'Experience with dot product and matrix at scale.',
      'Contact us at example.com for more.',
      'Experience at example.com or similar.',
      'Use our app at scale. We ship daily.',
      'Prior experience (at) Amazon.com or similar',
    ]);
  });

  it('2: removes names, titles and sign-offs above a line that lost an email or phone', () => {
    expect(
      scrubPersonalData('About us\nJane Doe\nSenior Technical Recruiter\njane@example.com\nApply.'),
    ).toBe('About us\nApply.');
    expect(scrubPersonalData('Regards,\nJane Doe\njane@example.com')).toBe('');
    // What is left on the same line: only names and titles.
    expect(scrubPersonalData('Jane Doe | Recruiter | jane@example.com')).toBe('');
    expect(scrubPersonalData('Jane Doe, 415.555.0100')).toBe('');
    // A heading above stays.
    expect(scrubPersonalData('Our Mission\nPhone: +1 415 555 0100')).toBe('Our Mission');
    for (const heading of ['Get In Touch', 'Privacy Notice', 'Next Steps', 'Hiring Process']) {
      expect(scrubPersonalData(`${heading}\nEmail: jobs@example.com`)).toBe(heading);
    }
    expect(scrubPersonalData('About Acme\nWe build tools.\nEmail: jobs@example.com')).toBe(
      'About Acme\nWe build tools.',
    );
  });

  it('3: removes a name on the line after its contact label', () => {
    for (const html of [
      '<p>Recruiter:<br>Jane Doe</p>',
      '<p><strong>Recruiter</strong></p><p>Jane Doe</p>',
      '<table><tr><td>Recruiter</td><td>Jane Doe</td></tr></table>',
      '<p>Contact</p><p>Jane Doe<br>jane@example.com<br>+1 415 555 0100</p>',
      '<p>Questions? Email <a href="mailto:jane@example.com">Jane Doe</a>.</p>',
      '<p>Your recruiter, <b>Jane Doe</b>, will reach out.</p>',
      '<p>Recruiter: <a href="https://linkedin.com/in/jane">Jane Doe</a></p>',
      '<ul><li>Recruiter: Jane Doe</li><li>Phone: 415-555-0100</li></ul>',
      '<p>Phone:&nbsp;415&nbsp;555&nbsp;0100</p>',
      '<p>Phone: 415&#8209;555&#8209;0100</p>',
      '<p>jane&#64;example.com</p>',
      '<p>jane&#x40;example.com</p>',
    ]) {
      expect(scrubPersonalData(htmlToText(html)), html).not.toMatch(/Jane|jane|555/);
    }
    expect(scrubPersonalData('Recruiter:\nJane Doe\nAbout the team')).toBe('About the team');
    // A heading whose next line is no name stays.
    kept([
      'Recruiter\nResponsibilities include sourcing.',
      'Contact\nFor accommodations, email HR.',
      'Thanks,\nThe Recruiting Team',
      'Hiring Manager\nYou will report.',
    ]);
  });

  it('4: removes the names other contact verbs and patterns give', () => {
    gone([
      ['Questions? Ask Jane Doe.', /Jane/],
      ['Please email Jane Doe with questions.', /Jane/],
      ['Interested? Message Jane Doe on LinkedIn.', /Jane/],
      ['Questions about this role can be sent to Jane Doe.', /Jane/],
      ['Write to Jane Doe.', /Jane/],
      ['DM Jane on LinkedIn', /Jane/],
      ['Your recruiter, Jane Doe, will reach out.', /Jane/],
      ['Jane Doe is the recruiter for this role.', /Jane/],
      ['Sam Lee will be your recruiter.', /Sam/],
      ['You will report to Jane Doe, VP of Engineering.', /Jane/],
      ['Reporting to Jane Doe (CTO).', /Jane/],
      ['You will report to Sam.', /Sam/],
      ['Posted by Jane Doe', /Jane/],
      ['Please reach out to Alex for details.', /Alex/],
      ['Recruiter: Jane (she/her)', /Jane/],
    ]);
    // A team or a role to report to, a verb inside a sentence, and a thing to ask for stay.
    kept([
      'You will report to the VP of Engineering.',
      'Reports to: Director of Engineering',
      'Reports to: Head of Product',
      'This role reports to Engineering Leadership.',
      'Experience with Message Bus Architecture.',
      'Experience with Message Queues (Kafka, RabbitMQ).',
      'Email Marketing Campaigns',
      'Ask Good Questions and listen.',
      'You can ask for Visa Sponsorship.',
      'Read and write to Data Lakes.',
      'Posted by Acme Talent Team',
      'Please contact Support for help.',
      'Your main point of contact will be Slack.',
    ]);
  });

  it('5: cuts only the keyword and the name from a sentence over 300 characters', () => {
    const filler = 'Long paragraph '.repeat(20);
    const out = scrubPersonalData(`${filler}For questions contact Jane Doe or call 415-555-0100.`);
    expect(out).not.toMatch(/Jane|555/);
    expect(out).toContain(filler.trim());
    expect(out).toMatch(/For questions or call\.$/);
    const tail = scrubPersonalData(
      `${'Long paragraph '.repeat(25)}and for questions contact Jane Doe`,
    );
    expect(tail).toMatch(/and for questions$/);
    // Every name in one long sentence goes, however many.
    const many = scrubPersonalData('and contact Jane Doe or '.repeat(100));
    expect(many).not.toMatch(/Jane/);
  });

  it('6: removes a lowercase name after a contact label', () => {
    expect(scrubPersonalData('Recruiter: jane doe')).toBe('');
    expect(scrubPersonalData('Contact: jane doe.')).toBe('');
    kept(['Contact: see below', 'Recruiter: not applicable', 'Contact: tel aviv office']);
  });

  it('7: keeps places and organisations after a contact word', () => {
    kept([
      'Contact: New York, NY',
      'Contact: San Francisco, CA',
      'Contact: Boston, MA',
      'Contact: Salt Lake City, UT',
      'Contact: Tel Aviv office',
      'Contact: Los Angeles office',
      'Reach out to Jordan Valley Medical for partnership details.',
      'Jordan Valley Medical is an equal opportunity employer.',
      'We are hiring in Tel Aviv and New York.',
    ]);
    // A person's name before a place's word is still a person's.
    expect(scrubPersonalData('Contact: Jane Doe, NY office')).toBe('');
  });

  it('8: Unicode hyphens, other languages, handles and lnkd.in links', () => {
    gone([
      ['415‑555‑0100', /555/],
      ['Phone – 415‒555‒0100', /555/],
      ['Phone: 415−555−0100', /555/],
      ['Ansprechpartner: Frau Anna Müller', /Anna/],
      ['Ansprechpartnerin: Anna Müller', /Anna/],
      ['Kontakt: Anna Müller', /Anna/],
      ['Contacto: María García', /María/],
      ['Reclutadora: Ana López', /Ana/],
      ['Personne à contacter : Marie Dupont', /Marie/],
      ['Referente: Marco Rossi', /Marco/],
      ['Ruf an: 030 12345678', /12345678/],
      ['Twitter: @janedoe', /janedoe/],
      ['X: @jane', /jane/],
      ['Follow our recruiter @jane_recruits', /jane_recruits/],
      ['Connect: lnkd.in/abc123', /abc123/],
      ['Contact number - 415/555/0100', /555/],
      ['Phone: 1-800-FLOWERS', /FLOWERS/],
    ]);
    // Code's at signs are no handles.
    kept([
      'Annotations like @Autowired and @Transactional in Spring.',
      'Angular decorators (@Component, @Input).',
      'Experience with @angular/core and @nestjs/common',
      'Use react@18.2 and node@22.1',
    ]);
  });

  it('passes the rest of the adversarial set, and keeps what is not personal', () => {
    gone([
      ['Call 415-555-0100 for details', /555/],
      ['Phone: 415 555 0100 ext. 22', /555/],
      ['Phone: +1 (415) 555-0100 x22', /555/],
      ['Text us at 4155550100', /4155550100/],
      ['P: 415-555-0100', /555/],
      ['M: +1 415 555 0100', /555/],
      ['Direct line 415 555 0100', /555/],
      ['Office: (415) 555 0100', /555/],
      ['call 1 800 555 0199', /555/],
      ['Tel: +44 (0) 20 7946 0958', /7946/],
      ['Mobile 07700 900123', /900123/],
      ['Call 0161 496 0000', /496/],
      ['Contact: +91 98765 43210', /43210/],
      ['Phone: 080-2345 6789', /6789/],
      ['HR: 98765 43210', /43210/],
      ['Send your CV to Priya on 98765 43210', /43210/],
      ['Téléphone : +33 1 23 45 67 89', /67 89/],
      ['Teléfono: +34 912 345 678', /345 678/],
      ['Tel 06 12 34 56 78', /56 78/],
      ['電話: +81 3-1234-5678', /5678/],
      ['Contact: Jane Doe', /Jane/],
      ['Your recruiter will be Jane Doe', /Jane/],
      ['Reach out to Mr. John Smith.', /John/],
      ['Hiring manager: Dr. Ahmed Khan', /Ahmed/],
      ['Talent Partner — Jane Doe', /Jane/],
      ['SPOC: Ravi Kumar', /Ravi/],
      ['Regards,\nJane Doe\nTalent Acquisition', /Jane/],
      ['Best regards,\nJane Doe', /Jane/],
      ['Thanks,\nJane Doe\nSenior Recruiter, Example Corp', /Jane/],
      ['Thanks,\nJane', /Jane/],
      ['Recruiter Jane Doe', /Jane/],
      ['Hiring manager: Jane O’Neil', /Jane/],
      ['Recruiter: Jean-Luc Picard', /Jean/],
      ['https://in.linkedin.com/in/jane', /in\/jane/],
      ['Contact: Jane Doe, Talent Partner, jane@example.com, 415-555-0100', /Jane|555/],
    ]);
    kept([
      // Office and business addresses are the employer's (the level, #517).
      'Office: 123 Main Street, Springfield, IL 62701',
      'Apply in person at 221B Baker Street, London NW1 6XE',
      'Salary: $120,000 - $150,000 per year',
      'CTC: 12,00,000 - 18,00,000 INR',
      'Job ID 4155550100',
      'Requisition 1234567890',
      'ISBN 978-3-16-148410-0',
      'Start date: 2026-12-31',
      'ZIP 94105-1234',
      'Order of 1 415 555 0100 units',
      'Room 4155550100',
      'Order ID 123-456-7890',
      'Model No. 415-555-0100',
      'Tracking number 1Z 999 AA1 0123 4567 84',
      'Our IBAN DE89 3704 0044 0532 0130 00',
      'Credit card numbers 4111 1111 1111 1111 must be masked (PCI).',
      'Coordinates 37.7749 -122.4194',
      'Contact: Austin, Texas',
      'Contact Austin office for relocation.',
      'Recruiter: Google, Amazon experience a plus',
      'Contact Microsoft Dynamics',
      'Phone: not required',
      'We value Grace Hopper and Alan Turing as inspirations.',
      'Austin Powers is not a person here; Jordan, Utah is a city.',
      'Hiring Manager Interview',
      'Talent Partner Program',
      'Recruiter Job Description',
    ]);
  });

  it('takes time in step with long hostile text (no regex blowup)', () => {
    const units = [
      '1',
      '12-',
      'a.',
      'a',
      'a [at] b [dot] ',
      'a at b dot ',
      'a @ b . ',
      'Contact Jane Doe, ',
      'and contact Jane Doe or ',
      'Recruiter:\n',
      'Regards,\nJane Doe\n',
      'Aaaa Bbbb Cccc Dddd is the ',
      'follow @a ',
      'DE89 3704 ',
      '(she/her) ',
      'ｊａｎｅ＠',
      '\n',
      'a@b.com\nJane Doe\nSenior Recruiter\n',
      '-',
      'é',
      // The second reader (`scrub-roles.ts`) and the emails and phones written apart.
      'A',
      'ā',
      "'",
      "O'",
      '\t',
      ' ',
      '! ',
      '. ',
      'J. ',
      'JANE DOE ',
      'Jane ',
      'Recruiter: ',
      'Recruiter ',
      'recruiter: jane ',
      'reports to the ',
      'Иван ',
      '山田 ',
      '担当者: 山田 ',
      '٠١',
      'a-',
      'a_at_',
      'a-at-b-dot-',
      'a@b.',
      'a@b dot ',
      'a (at) b.',
      'a [dot] ',
      'Aaaaa, ',
      'Mr. ',
      'Aaa',
      '[at]',
      '&#64;',
      '415/',
      '(1) ',
      '1-800-AB ',
      'twitter.com/',
      'skype: a',
      'Senior Recruiter, ',
      'Jane Doe | ',
      'Jane & ',
      'share with ',
      'resume ',
      'schedule a call ',
      'a @ ',
      '@\n',
      'a\n@',
      'one ',
      'one-',
      '#LI-AB ',
      'join Jane Doe’s ',
      'application is reviewed by ',
      'a.b/c (',
      'a.b.c/',
      'email a.b at ',
      'a.b (a.',
      'Phone: 415\n',
      'zavinac ',
    ];
    for (const unit of units) {
      // Alone, and closed by what makes a pattern that ran to the end fail there.
      for (const [before, after] of [
        ['', ''],
        ['Contact: ', 'ā'],
      ] as const) {
        const grows = growth((n) => storedText(`${before}${fill(unit, n)}${after}`));
        expect(grows, JSON.stringify(before + unit + after)).toBeLessThan(LINEAR);
      }
    }
  }, 120_000);
});
