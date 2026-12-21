import { describe, expect, it } from 'vitest';
import { scrubPersonalData } from '../src/scrub.js';
import { htmlToText } from '../src/text.js';
import { fill, growth, LINEAR } from './scaling.js';

// #517, the second review's probes (review A of the scrubber branch), as committed tests. Every
// name, address and number here is made up (example.com, 555-01xx and the like).

const gone = (cases: readonly (readonly [string, RegExp])[]) => {
  for (const [input, data] of cases) {
    expect(scrubPersonalData(input), JSON.stringify(input)).not.toMatch(data);
  }
};
const stays = (cases: readonly (readonly [string, RegExp])[]) => {
  for (const [input, data] of cases) {
    expect(scrubPersonalData(input), JSON.stringify(input)).toMatch(data);
  }
};

describe('scrubPersonalData, the second review of #517', () => {
  it('1: a bare "Best," and other sign-offs take the name under them', () => {
    gone([
      ['Best,\nJane', /Jane/],
      ['Best,\nJane Doe', /Jane/],
      ['Greetings,\nJane Doe\nRecruiter', /Jane/],
      ['Talk soon,\nJane Doe', /Jane/],
      ['Warmly,\nJane Doe', /Jane/],
      ['Viele Grüße,\nAnna Müller', /Anna/],
      ['Un saludo,\nAna López', /Ana/],
      ['Bien à vous,\nMarie Dupont', /Marie/],
    ]);
  });

  it('2: a signature with no email or phone goes', () => {
    gone([
      ['Jane Doe\nSenior Recruiter', /Jane/],
      ['Jane Doe | Senior Recruiter', /Jane/],
      ['— Jane Doe, Talent Acquisition', /Jane/],
      ['Jane Doe\nTalent Acquisition Partner\nExample Corp', /Jane/],
    ]);
    expect(scrubPersonalData('Apply today.\nJane Doe\nSenior Recruiter\nAbout us')).toBe(
      'Apply today.\nAbout us',
    );
    // A heading over a process step, and a recruiting job's own title and place, are no
    // signature.
    stays([
      ['Hiring Manager Interview\nRecruiter Screen', /Recruiter Screen/],
      ['Senior Technical Recruiter, Austin', /Austin/],
      ['Senior Recruiter | Greater Boston', /Boston/],
    ]);
  });

  it('3: reporting phrasings name the person reported to', () => {
    gone([
      ['You will be reporting directly to Jane Doe.', /Jane/],
      ['This role reports directly to the CEO, Jane Doe.', /Jane/],
      ['Reports to: Jane Doe, CTO', /Jane/],
      ['Reporting line: Jane Doe', /Jane/],
      ['Your manager will be Jane Doe.', /Jane/],
    ]);
  });

  it('4: names with lowercase particles', () => {
    gone([
      ['Recruiter: Jane van der Berg', /Berg/],
      ['Recruiter: Ludwig van Beethoven', /Beethoven/],
      ['Contactpersoon: Jan de Vries', /Vries/],
      ['Hiring manager: Maria de la Cruz', /Cruz/],
    ]);
  });

  it('6: a no-break space (U+00A0) between phone digit groups hides nothing', () => {
    const nbsp = String.fromCharCode(0xa0);
    gone([
      [`Phone: 415${nbsp}555${nbsp}0100`, /555/],
      [`Mobile: 98765${nbsp}43210`, /43210/],
      [`Call 415${nbsp}555${nbsp}0100 today.`, /555/],
    ]);
  });

  it('5, 6: invisible characters, no-break spaces and look-alike signs hide nothing', () => {
    gone([
      ['Email: jane​@example.com', /jane|example\.com/],
      ['Email: jane@​example.com', /jane/],
      ['Email: jane­.doe@example.com', /jane/],
      ['Email: jane﹫example.com', /jane/],
      ['Email: jane＠example。com', /jane/],
      ['+1 415 555 0100', /555/],
      ['Call 415‐ 555‐ 0100 (Jane)', /555/],
      ['Phone: 415 555 0100', /555/],
    ]);
    // A Japanese full stop between Japanese sentences stays one.
    expect(scrubPersonalData('募集中です。応募してください。')).toBe(
      '募集中です。応募してください。',
    );
  });

  it('1, 5: more spelled and bracketed emails', () => {
    gone([
      ['Email: jane [at] example.com', /jane/],
      ['Email: jane[@]example.com', /jane/],
      ['Email: jane@example[.]com', /jane/],
      ['Email: jane@example(dot)com', /jane/],
      ['Mail: jane AT example DOT com', /jane/],
      ['jane at example dot co dot uk', /jane/],
      ['Applications: jane at example.com', /jane/],
      ['CV an jane.doe@example.de senden', /jane/],
      ['Email: jane.doe(at)example.de', /jane/],
      ['E-Mail: jane.doe(ät)example.de', /jane/],
      ['Courriel : jane.doe [arobase] example.fr', /jane/],
      ['Email jane-doe at example-corp dot io', /jane/],
      ['Send it to jane at example dot com please', /jane/],
      ['Email: j.doe at example.com', /doe/],
    ]);
  });

  it('7: phone labels and shapes in other languages', () => {
    gone([
      ['Appelez le 01 23 45 67 89', /45 67/],
      ['Tél. : 01 23 45 67 89', /45 67/],
      ['Llámanos al 612 345 678', /345 678/],
      ['Teléfono: 612 345 678', /345 678/],
      ['Rufen Sie an: 030 12345678', /12345678/],
      ['Mobil: 0151 23456789', /23456789/],
      ['Handy: 0151 23456789', /23456789/],
      ['Questions: 03-1234-5678', /1234-5678/],
      ['電話: 03-1234-5678', /1234-5678/],
      ['Reach me at 98765-43210', /43210/],
      ['Ph 415 555 0100', /555/],
      ['Call/text: 415.555.0100', /555/],
      ['Phone: 4 1 5 5 5 5 0 1 0 0', /5 5 0 1/],
      ['Phone: 415 555 01 00', /555/],
      ['Phone: +31 6 12345678', /12345678/],
      ['Contact: 0412 345 678', /345 678/],
      ['Tel +86 138 0013 8000', /0013/],
      ['Call 138 0013 8000', /0013/],
    ]);
  });

  it('8, 9: more contact verbs and labels, and a name before its role', () => {
    gone([
      ['Please direct inquiries to Jane Doe.', /Jane/],
      ['Get in touch with Jane Doe for details.', /Jane/],
      ['Speak to Jane Doe in HR.', /Jane/],
      ['Talk to Jane Doe about the role.', /Jane/],
      ['Attn: Jane Doe', /Jane/],
      ['Attention: Jane Doe, Talent', /Jane/],
      ['Supervisor: Jane Doe', /Jane/],
      ['Line manager: Jane Doe', /Jane/],
      ['Manager: Jane Doe', /Jane/],
      ['Contato: João Silva', /João/],
      ['Recrutadora: Ana Souza', /Souza/],
      ['Ansprechpartnerin: Frau Dr. Anna Müller', /Müller/],
      ['Our recruiter Jane Doe will be in touch.', /Jane/],
      ['Jane Doe, our recruiter, will be in touch.', /Jane/],
      ['Jane Doe (Recruiter) will review.', /Jane/],
      ['Recruiter - Jane Doe', /Jane/],
      ['Hiring Manager | Jane Doe', /Jane/],
      ['Contact Jane Doe (jane@example.com) with questions.', /Jane/],
      ['Questions? Ping Jane Doe on Slack.', /Jane/],
      ['Questions? Text Jane Doe.', /Jane/],
      ['Questions? Call Jane Doe.', /Jane/],
      ['Send your resume to Ms. Jane Doe.', /Jane/],
      ['Applications should be addressed to Jane Doe.', /Jane/],
      ['Recruiter:\n\n\nJane Doe', /Jane/],
    ]);
    // "Call", "Text" and "Ping" start nouns too; a label may address no one.
    stays([
      ['Supervisor: Night Shift', /Night Shift/],
      ['Attention: Recent Graduates', /Recent Graduates/],
      ['Attention: Veterans', /Veterans/],
      ['Manager: Field Service', /Field Service/],
      ['Manager: Inventory Control', /Inventory Control/],
      ['Manager: Quality Assurance', /Quality Assurance/],
      ['Skills: Text Analytics.', /Text Analytics/],
      ['Experience: Call Routing.', /Call Routing/],
      ['Get in touch with Nature on our retreats.', /Nature/],
      ['Please call Reception.', /Reception/],
      ['Attention: All Applicants', /All Applicants/],
      ['Speak to Customers daily.', /Customers/],
      ['Ping Identity experience', /Identity/],
      ['Text Classification Models', /Classification/],
      ['Call Routing Design', /Routing/],
    ]);
  });

  it('14: personal links, and a handle before its network', () => {
    gone([
      ['@jane.doe on Instagram', /jane/],
      ['Find our recruiter on LinkedIn: linkedin.com/pub/jane-doe/1/2/3', /jane/],
      ['Book time: calendly.com/jane-doe', /jane/],
      ['Telegram: t.me/janedoe', /janedoe/],
      ['WhatsApp: wa.me/14155550100', /4155550100/],
      ['https://de.linkedin.com/in/jane-doe', /jane/],
      ['www.linkedin.com/in/jane-doe', /jane/],
      ['linkedin.com/in/jane-doe', /jane/],
    ]);
  });

  it('10 to 13: keeps roles, tools, places and company names', () => {
    stays([
      ['Reports to: Plant Superintendent', /Superintendent/],
      ['Reports To: Executive Chef', /Chef/],
      ['Reports to: Controller', /Controller/],
      ['Reports to: Superintendent', /Superintendent/],
      ['Reports to: Director of Nursing', /Nursing/],
      ['Reports to: Area Manager', /Area/],
      ['Reports To: Store Manager', /Store/],
      ['Reports to: Charge Nurse', /Nurse/],
      ['Reports to: Practice Lead', /Practice/],
      ['Reports to: Engineering Lead', /Engineering/],
      ['Reports to: Managing Partner', /Managing/],
      ['Reports to: Program Director', /Program/],
      ['Reporting to the Board of Directors', /Board/],
      ['You will report to the Data Platform team.', /Data Platform/],
      ['You will report to Platform Engineering.', /Platform/],
      ['Automate weekly pulls and report to Power BI.', /Power BI/],
      ['Build dashboards and report to Tableau.', /Tableau/],
      ['Responsibilities: Email Automation.', /Automation/],
      ['Skills: Email Marketing, Klaviyo.', /Klaviyo/],
      ['Experience with Contact Center Anywhere.', /Anywhere/],
      ['Contact Center experience is a plus.', /Contact Center/],
      ['Contact: Buenos Aires, Argentina', /Buenos/],
      ['Contact: Hong Kong', /Hong Kong/],
      ['Contact: Paris, France', /Paris/],
      ['Contact: Salt Lake City, UT', /Salt/],
      ['Contact: London Office', /London/],
      ['Please contact Johnson Controls for details.', /Johnson Controls/],
      ['Posted by Accenture.', /Accenture/],
      ['Founded by Steve Jobs and Steve Wozniak in 1976.', /Wozniak/],
      ['Inspired by Ada Lovelace, our platform...', /Lovelace/],
      ['Message from our CEO, Jane Doe: welcome!', /CEO/],
      ['Acme Robotics\nPhone: 415-555-0100', /Acme Robotics/],
      ['Customer Care\nCall 1-800-555-0199', /Customer Care/],
      ['Our Office\n1 Market St, San Francisco, CA 94105\nPhone: 415-555-0100', /Market St/],
      ['Office: 123 Main Street, Springfield, IL 62701', /Main/],
      ['Headquarters: 1600 Example Parkway, Mountain View, CA 94043', /Example Parkway/],
      ['Salary: $120,000 - $150,000 per year', /120,000/],
      ['Salary range 1200000-1500000 INR', /1200000/],
      ['Req ID: 4155550100', /4155550100/],
      ['Founded in 2010, 1500 employees, 25 offices.', /1500/],
      ['Experience with Twitter API and @angular/core', /angular/],
      ['React 18.2 and node@20.1', /node@20/],
      ['Compliance with Sarbanes Oxley.', /Oxley/],
      ['Ask Questions, Get Answers', /Answers/],
      ['Report to Work Program participants', /Work Program/],
      ['Report to work by 7:00 AM each day.', /7:00/],
      ['Coordinates: 37.7749, -122.4194', /122/],
      ['ISBN 978-3-16-148410-0', /148410/],
      ['Contact Lens fitting experience', /Lens/],
      ['Message Queue experience (Kafka, RabbitMQ).', /Kafka/],
      ['Email Jane Austen fans in our book club newsletter', /Austen/],
      ['Martin Luther King Jr. Day is a paid holiday.', /Martin/],
      ['Report to Martin Luther King Jr. Blvd location.', /Blvd/],
    ]);
    // A person's name above a phone goes when a title or a person's email says it is one.
    expect(scrubPersonalData('Jane Doe\nSenior Recruiter\nPhone: 415-555-0100')).toBe('');
    expect(scrubPersonalData('Jane Doe\njane.doe@example.com')).toBe('');
  });

  it('16: a phone after an IBAN on the same line goes, the IBAN stays', () => {
    const out = scrubPersonalData('IBAN DE89 3704 0044 0532 0130 00, phone 415-555-0100');
    expect(out).toContain('DE89 3704 0044 0532 0130 00');
    expect(out).not.toMatch(/555/);
  });

  it('17: names in capitals, with initials, in other scripts, and digits of other scripts go', () => {
    gone([
      ['Recruiter: JANE DOE', /JANE/],
      ['Contact: J. Doe', /Doe/],
      ['Recruiter: Dr. J. Smith', /Smith/],
      ['Recruiter: 山田 太郎', /山田/],
      ['担当者: 山田太郎', /山田/],
      ['Контакт: Иван Петров', /Иван/],
      ['Рекрутер: Иван Петров', /Иван/],
      ['Tel: ٠١٢٣٤٥٦٧٨٩٠', /٤٥٦|456/],
      ['Phone: ९८७६५४३२१०', /५४३|543/],
    ]);
    // A company named like a person, and a city one reports to, are no people.
    stays([
      ['Reach out to Morgan Stanley.', /Morgan Stanley/],
      ['You will report to Boston.', /Boston/],
    ]);
  });

  it('scrubs the review’s HTML shapes', () => {
    for (const html of [
      '<p>jane<span>@</span>example.com</p>',
      '<p>jane<!-- x -->@example.com</p>',
      '<p>jane&#8203;@example.com</p>',
      '<p>Recruiter: <span>Jane</span> <span>Doe</span></p>',
      '<dl><dt>Recruiter</dt><dd>Jane Doe</dd></dl>',
      '<p>Tel: <span>415</span>-<span>555</span>-<span>0100</span></p>',
      '<p>Recruiter</p><p></p><p></p><p>Jane Doe</p>',
      '<a href="https://www.linkedin.com/in/jane-doe">Jane Doe</a>, Recruiter',
      '<p>jane&#x0040;example.com</p>',
      '<p>jane&#00064;example.com</p>',
    ]) {
      expect(scrubPersonalData(htmlToText(html)), html).not.toMatch(/jane|Jane|555/);
    }
  });

  // Slowness is judged by how the time grows with the input (`scaling.ts`), never by the clock:
  // a limit in milliseconds failed whenever the machine was loaded.
  const slowest = (cases: readonly ((n: number) => string)[]) => {
    for (const make of cases) {
      const grows = growth((n) => scrubPersonalData(make(n)));
      expect(grows, JSON.stringify(make(40))).toBeLessThan(LINEAR);
    }
  };

  it('tells a pattern that reads a run again from each character from one that does not', () => {
    // What test 15 is for: the email pattern once started at every character of a run.
    const fromEach = /[a-z]{1,}@/u;
    const fromTheStart = /(?<![a-z])[a-z]{1,}@/u;
    expect(growth((n) => fromEach.test('a'.repeat(n)))).toBeGreaterThan(LINEAR);
    expect(growth((n) => fromTheStart.test('a'.repeat(n)))).toBeLessThan(LINEAR);
  }, 60_000);

  it('15: takes time in step with a long run of letters ending in a two-byte character', () => {
    slowest([(n) => `${'A'.repeat(n)}ā`, (n) => `${'1'.repeat(n)}ā`, (n) => 'ā'.repeat(n)]);
  }, 60_000);

  it('does on "x" and "andm" over and over (CodeQL: a label-only line backtracked)', () => {
    // Label words could split "andm" two ways (and+m, an+dm): each repeat doubled the work.
    slowest([
      (n) => `x${fill('andm', n)}`,
      (n) => `Email: x${fill('andm', n)} jane.doe@example.com`,
      (n) => `Recruiter, x${fill('andm', n)}`,
    ]);
  }, 60_000);

  it('does on the worst inputs of every pattern that ends a line (no overlapping repeats)', () => {
    const nul = String.fromCharCode(0);
    slowest([
      (n) => `Ticket no-${'\t'.repeat(n)}s 415-555-0100`,
      (n) => `${'!'.repeat(n)}i contact Jane Doe`,
      (n) => `${'!'.repeat(n)} please contact Jane Doe.`,
      (n) => `Recruiter: Jane Doe${'\t'.repeat(n)}${nul},`,
      (n) => `${'A'.repeat(n)} A Contact Jane Doe`,
      (n) => `Recruiter: Jane Doe (jane.doe@example.com)${' '.repeat(n)}${nul} !`,
      (n) => `Jane Doe |${' '.repeat(n)}x`,
    ]);
  }, 60_000);
});
