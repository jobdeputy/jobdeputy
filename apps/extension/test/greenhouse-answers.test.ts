import { describe, expect, it } from 'vitest';
import {
  ABOUT_THIS_COMPANY,
  answerFor,
  NEVER_ANSWERED,
  type Question,
  savable,
  type Want,
} from '../src/greenhouse/answers.ts';
import { fillData } from './greenhouse-data.ts';

const text = (id: string, label = id): Question => ({ id, label, kind: 'text' });
const choice = (id: string, label = id): Question => ({ id, label, kind: 'choice' });

/** The option a choice picks among these, or null. */
function picked(want: Want | null, options: string[]): string | null {
  if (want?.kind !== 'choice') throw new Error(`not a choice: ${JSON.stringify(want)}`);
  const index = want.pick(options);
  return index === null ? null : (options[index] ?? null);
}
const value = (want: Want | null) => (want?.kind === 'text' ? want.value : want);

describe('answerFor (#54 PR C)', () => {
  const data = fillData();

  it("fills the form's own fields from the profile", () => {
    expect(value(answerFor(text('first_name', 'First Name'), data))).toBe('Sam');
    expect(value(answerFor(text('last_name'), data))).toBe('Example');
    expect(value(answerFor(text('email'), data))).toBe('sam@example.com');
    expect(value(answerFor(text('phone'), data))).toBe('+1 555 0100');
    expect(answerFor({ id: 'resume', label: 'Resume/CV', kind: 'file' }, data)).toEqual({
      kind: 'file',
      file: data.resume,
    });
    expect(answerFor({ id: 'cover_letter', label: 'Cover Letter', kind: 'file' }, data)).toBeNull();
    expect(picked(answerFor(choice('country'), data), ['Canada', 'United States +1'])).toBe(
      'United States +1',
    );
  });

  it("answers each company's questions by what they ask", () => {
    const ask = (label: string) => answerFor(text('question_1', label), data);
    expect(value(ask('LinkedIn Profile'))).toBe('https://www.linkedin.com/in/sam');
    expect(value(ask('GitHub URL'))).toBe('https://github.com/sam');
    expect(value(ask("What's the name you'd prefer us to use throughout the interview?"))).toBe(
      'Sammy',
    );
    expect(value(ask('Your pronouns'))).toBe('they/them');
    expect(value(ask('What are your salary expectations?'))).toBe('$150,000–$180,000 per year');
    expect(value(ask('What is your notice period?'))).toBe('2 weeks');
    expect(value(ask('When can you start?'))).toBe('January 4, 2027');
  });

  it('answers yes/no only with a plain Yes or No option', () => {
    const ask = (label: string, options: string[]) =>
      picked(answerFor(choice('question_2', label), data), options);
    expect(ask('Are you legally authorized to work in the United States?', ['Yes', 'No'])).toBe(
      'Yes',
    );
    expect(ask('Will you now or in the future require sponsorship?', ['No', 'Yes, H-1B'])).toBe(
      'No',
    );
    expect(ask('Are you at least 18 years of age?', ['Yes.', 'No.'])).toBe('Yes.');
    expect(ask('Are you willing to relocate?', ['Yes', 'No'])).toBe('No');
    // More than one option could be the answer, or none plainly is: left for the person.
    expect(ask('Are you willing to relocate?', ['No', 'No, but open to it'])).toBe('No');
    expect(ask('Are you willing to relocate?', ['Maybe', 'Not now'])).toBeNull();
  });

  it('never answers work authorization for a country with no saved answer', () => {
    const ask = (label: string) => answerFor(choice('question_3', label), data);
    expect(ask('Are you authorized to work in Germany?')).toBeNull();
    expect(ask('Do you need sponsorship to work in the United Kingdom?')).toBeNull();
    expect(
      picked(ask('Are you authorized to work in the country where this job is?'), ['Yes', 'No']),
    ).toBe('Yes');
    const sponsorshipNeeded = fillData({
      applicant: {
        workAuthorization: [{ country: 'US', authorized: true, needsSponsorship: true }],
        workSetups: [],
      },
    });
    const visa = answerFor(
      choice('question_4', 'Will you require visa sponsorship?'),
      sponsorshipNeeded,
    );
    // "Yes" plainly isn't among them: which visa is the person's to say.
    expect(picked(visa, ['No', 'Yes, Blue Card', 'Yes, H-1B'])).toBeNull();
  });

  it('reads "authorized without sponsorship" as both, never as the sponsorship question', () => {
    const ask = (label: string, d = data) =>
      picked(answerFor(choice('question_11', label), d), ['Yes', 'No']);
    expect(
      ask('Are you legally authorized to work in the United States without sponsorship?'),
    ).toBe('Yes');
    expect(ask('Are you eligible to work in the U.S. without the need for visa sponsorship?')).toBe(
      'Yes',
    );
    const needsVisa = fillData({
      applicant: {
        workAuthorization: [{ country: 'US', authorized: true, needsSponsorship: true }],
        workSetups: [],
      },
    });
    expect(ask('Are you authorized to work in the US without sponsorship?', needsVisa)).toBe('No');
    expect(ask('Will you require sponsorship?', needsVisa)).toBe('Yes');
    // Sponsorship asked, work authorization only named as its goal: the sponsorship answer.
    expect(
      ask(
        'Will you now or in the future require visa sponsorship to obtain or maintain work authorization?',
        needsVisa,
      ),
    ).toBe('Yes');
    expect(ask('What is your current work authorization status in the US?')).toBe('Yes');
    // Asks about sponsorship, with a hint mentioning "without sponsorship": still sponsorship.
    const hinted =
      'Will you now or in the future require sponsorship? (Select No if you can work without sponsorship)';
    expect(ask(hinted, needsVisa)).toBe('Yes');
    expect(ask(hinted)).toBe('No');
    // Both asked at once: which to answer is the person's call.
    expect(
      answerFor(
        choice('question_12', 'Are you authorized to work here, and will you need sponsorship?'),
        data,
      ),
    ).toBeNull();
  });

  it('knows short names for places, so a question about one never gets the US answer', () => {
    const ask = (label: string) => answerFor(choice('question_13', label), data);
    for (const label of [
      'Are you authorized to work in the UK?',
      'Do you have the right to work in the EU?',
      'Are you authorized to work in the UAE?',
      'Will you require sponsorship to work in Canada? Please let us know.',
    ]) {
      expect(ask(label), label).toBeNull();
    }
    // The saved country named wins over a US state or region named like a country.
    for (const label of [
      'Are you legally authorized to work in the United States? (Role based in New Jersey)',
      'Are you authorized to work in the United States? Office in Atlanta, Georgia',
      'Are you authorized to work in the U.S.? Remote within New England',
      // "US" in capitals names the country ("us" in lowercase is a word).
      'Are you legally authorized to work in the US? This role is in Atlanta, Georgia',
      // New England, New Jersey, New Mexico are US places, not Britain, Jersey or Mexico.
      'Are you authorized to work? Remote within New England',
      'Are you authorized to work? This role is in New Jersey or New Mexico',
    ]) {
      expect(picked(ask(label), ['Yes', 'No']), label).toBe('Yes');
    }
    expect(picked(ask('Are you authorized to work in the U.S.?'), ['Yes', 'No'])).toBe('Yes');
    expect(picked(ask('Are you authorized to work in the USA?'), ['Yes', 'No'])).toBe('Yes');
    // "us" is a word, not a country.
    expect(picked(ask('Are you legally authorized to work for us?'), ['Yes', 'No'])).toBe('Yes');
  });

  it('never types yes or no into a box that only mentions sponsorship in passing', () => {
    expect(
      answerFor(text('question_15', 'LinkedIn profile URL (note: no visa sponsorship)'), data),
    ).toEqual({ kind: 'text', value: 'https://www.linkedin.com/in/sam' });
    expect(
      answerFor(text('question_16', 'Why Acme? We do not offer sponsorship.'), data),
    ).toBeNull();
    expect(answerFor(text('question_17', 'Are you willing to relocate?'), data)).toEqual({
      kind: 'text',
      value: 'No',
    });
  });

  it('never puts a link into a question that only names a site as an example', () => {
    // #159: how they heard, in words (a text box): never their LinkedIn address.
    const heard = answerFor(
      text('question_14', 'How did you hear about this role (e.g. LinkedIn, referral)?'),
      data,
    );
    expect(value(heard)).toBe('LinkedIn');
    expect(JSON.stringify(heard)).not.toContain('linkedin.com');
  });

  it('chooses how they heard only when one option says it', () => {
    const heard = answerFor(choice('question_5', 'How did you hear about us?'), data);
    expect(picked(heard, ['Company website', 'LinkedIn', 'Referral'])).toBe('LinkedIn');
    expect(picked(heard, ['LinkedIn post', 'LinkedIn job ad'])).toBeNull();
  });

  it('fills self-ID only from saved answers, worded as US forms word them', () => {
    const options = {
      gender: ['Male', 'Female', 'Decline To Self Identify'],
      hispanic_ethnicity: ['Yes', 'No', 'Decline To Self Identify'],
      race: [
        'American Indian or Alaskan Native',
        'Asian',
        'Black or African American',
        'Hispanic or Latino',
        'White',
        'Native Hawaiian or Other Pacific Islander',
        'Two or More Races',
        'Decline To Self Identify',
      ],
      veteran_status: [
        'I am not a protected veteran',
        'I identify as one or more of the classifications of a protected veteran',
        "I don't wish to answer",
      ],
      disability_status: [
        'Yes, I have a disability, or have had one in the past',
        "No, I don't have a disability and have not had one in the past",
        "I don't wish to answer",
      ],
    };
    const pick = (id: keyof typeof options, d = data) =>
      picked(answerFor(choice(id), d), options[id]);
    expect(pick('gender')).toBe('Decline To Self Identify');
    expect(pick('hispanic_ethnicity')).toBe('No');
    expect(pick('race')).toBe('Asian');
    expect(pick('veteran_status')).toBe('I am not a protected veteran');
    expect(pick('disability_status')).toBe("I don't wish to answer");
    const notSaved = fillData({ voluntary: null });
    for (const id of Object.keys(options)) expect(answerFor(choice(id), notSaved)).toBeNull();
    const partly = fillData({ voluntary: { hispanicLatino: 'yes' } });
    expect(answerFor(choice('race'), partly)).toBeNull();
    expect(pick('hispanic_ethnicity', partly)).toBe('Yes');
  });

  it('leaves what no rule names, and what the person has no answer for', () => {
    expect(answerFor(text('question_6', 'Why do you want to work here?'), data)).toBeNull();
    expect(answerFor(choice('question_7', 'Have you previously worked at Acme?'), data)).toBeNull();
    const bare = fillData({ applicant: null, person: { links: {} } });
    expect(answerFor(text('first_name'), bare)).toBeNull();
    expect(answerFor(text('question_8', 'LinkedIn'), bare)).toBeNull();
    expect(answerFor(choice('question_9', 'Are you over 18?'), bare)).toBeNull();
    // A text answer never goes into a choice, and a file never into text.
    expect(answerFor(choice('question_10', 'LinkedIn'), data)).toBeNull();
  });
});

describe('your own saved answers (#119)', () => {
  const data = fillData({
    applicant: {},
    questions: [
      { question: 'What is your favourite programming language?', answer: 'TypeScript' },
      { question: 'Do you have a driving licence?', answer: 'Yes' },
      { question: 'Have you ever been convicted of a crime?', answer: 'No' },
      { question: 'Why do you want to work here?', answer: 'Acme’s mission.' },
      { question: 'What is your notice period?', answer: 'A month' },
    ],
  });
  const ask = (label: string) => answerFor(text('question_9', label), data);

  it('fills a question no rule names from the saved answer, however it is worded', () => {
    expect(value(ask('What is your favourite programming language? *'))).toBe('TypeScript');
    expect(value(ask('WHAT is your favourite programming language (optional)'))).toBe('TypeScript');
    expect(ask('What is your favourite programming framework?')).toBeNull();
  });

  it('chooses the one option that is the saved answer, else leaves it', () => {
    const licence = answerFor(choice('question_10', 'Do you have a driving licence?'), data);
    expect(picked(licence, ['No', 'Yes'])).toBe('Yes');
    expect(picked(licence, ['Yes, a full one', 'No'])).toBeNull();
  });

  it('uses a saved answer when the profile has none for a question its rules name', () => {
    expect(value(ask('What is your notice period?'))).toBe('A month');
    // With the profile's answer, the profile's.
    expect(
      value(
        answerFor(
          text('question_9', 'What is your notice period?'),
          fillData({ questions: data.questions }),
        ),
      ),
    ).toBe('2 weeks');
  });

  it('leaves work authorization for the person when the profile has no answer, saved or not', () => {
    const label = 'Will you now or in the future require sponsorship for this role?';
    const saved = fillData({ applicant: {}, questions: [{ question: label, answer: 'No' }] });
    expect(answerFor(text('question_11', label), saved)).toBeNull();
  });

  it('never answers what the deputy never answers, nor a question about this company, even when saved', () => {
    expect(ask('Have you ever been convicted of a crime?')).toBeNull();
    expect(ask('Why do you want to work here?')).toBeNull();
  });
});

describe('what the deputy never answers (#119)', () => {
  it.each([
    'Have you ever pleaded guilty to a misdemeanor?',
    'Do you have any pending charges against you?',
    'Have you previously been employed by Acme?',
    'Have you ever worked for us before?',
    'Have you worked for our company before?',
    'Signature',
    'I certify that the information above is true',
    'I agree to the terms and conditions',
    'Do you consent to a background check?',
    'Do you agree to receive text messages?',
    'Do you authorize Acme to contact your references?',
  ])('%s', (label) => {
    expect(NEVER_ANSWERED.test(label.toLowerCase())).toBe(true);
  });

  it.each([
    'Do you have offensive security experience?',
    'Are you eligible for a sign-on bonus?',
    'In terms of travel, how often can you be on site?',
    'Have you worked with Kubernetes?',
    'Have you worked at a startup?',
    'What was your previous employer?',
  ])('fills harmless questions: %s', (label) => {
    expect(NEVER_ANSWERED.test(label.toLowerCase())).toBe(false);
  });

  it('knows questions about this company itself', () => {
    for (const label of [
      'why do you want to work here?',
      'why do you want to join us?',
      'what interests you about this role?',
      'why are you interested in this opportunity?',
      'what interests you about working here?',
      'what excites you about working at our company?',
    ]) {
      expect(ABOUT_THIS_COMPANY.test(label), label).toBe(true);
    }
    for (const label of [
      'what interests you about the role?',
      'why are you interested in the position?',
      'what excites you about the company?',
      'why do you want this job?',
      'why are you interested in joining the team?',
      'who referred you?',
      'do you know anyone who works here?',
      'do you have relatives working for the company?',
      'have you applied to this company before?',
      'do you need a visa to work in this location?',
      'are you a citizen?',
      'do you hold a green card?',
    ]) {
      expect(ABOUT_THIS_COMPANY.test(label), label).toBe(true);
    }
    for (const label of [
      'why did you choose engineering?',
      'why did you leave your last role? tell us more',
      'why are you looking for a position in the us?',
    ]) {
      expect(ABOUT_THIS_COMPANY.test(label), label).toBe(false);
    }
  });

  it('never fills the boxes beside a file, nor a referral from a saved answer; a trailing stop is no difference', () => {
    const data = fillData({
      applicant: {},
      questions: [
        { question: 'Cover letter', answer: 'Dear Acme…' },
        { question: 'How did you hear about us?', answer: 'Referred by Jane at Acme' },
        { question: 'Do you have a driving licence?', answer: 'Yes' },
      ],
    });
    expect(answerFor(text('cover_letter_text', 'Cover letter'), data)).toBeNull();
    expect(answerFor(text('question_12', 'How did you hear about us?'), data)).toBeNull();
    expect(
      picked(answerFor(choice('question_13', 'Do you have a driving licence?'), data), [
        'Yes.',
        'No.',
      ]),
    ).toBe('Yes.');
  });
});

describe('where the person is (#159, Discord’s Greenhouse form)', () => {
  const yesNo = ['Yes', 'No'];
  const ask = (label: string, d = fillData()) => answerFor(choice('question_1', label), d);
  const at = (
    location: { city?: string; region?: string; country: string } | undefined,
    willingToRelocate?: boolean,
  ) =>
    fillData({
      person: { ...fillData().person, location },
      applicant: { ...fillData().applicant, willingToRelocate },
    });

  it('answers the exact wording of the form the maintainer tested', () => {
    // Sam: Austin, TX, US; not willing to relocate; authorized in the US.
    expect(
      picked(
        ask('Are you legally authorized to work in the United States for our Company?'),
        yesNo,
      ),
    ).toBe('Yes');
    expect(picked(ask('Are you currently located in the US?'), yesNo)).toBe('Yes');
    expect(
      picked(
        ask('Are you currently based in the SF Bay Area? If not, would you be open to relocate?'),
        yesNo,
      ),
    ).toBe('No');
    expect(
      picked(
        ask('Are you currently based in or willing to relocate to the Bay Area for this role?'),
        yesNo,
      ),
    ).toBe('No');
    expect(
      value(answerFor(text('question_2', 'How did you hear about this job?'), fillData())),
    ).toBe('LinkedIn');
  });

  it('says yes to "based in the Bay Area? If not, relocate?" for someone there, even unwilling to move', () => {
    const there = at({ city: 'Sunnyvale', region: 'CA', country: 'US' }, false);
    expect(
      picked(
        ask(
          'Are you currently based in the SF Bay Area? If not, would you be open to relocate?',
          there,
        ),
        yesNo,
      ),
    ).toBe('Yes');
    expect(picked(ask('Are you based in the San Francisco Bay Area?', there), yesNo)).toBe('Yes');
  });

  it('says yes to relocation questions for someone willing to move, wherever they are', () => {
    const willing = at({ city: 'Austin', region: 'TX', country: 'US' }, true);
    expect(
      picked(
        ask(
          'Are you currently based in the SF Bay Area? If not, would you be open to relocate?',
          willing,
        ),
        yesNo,
      ),
    ).toBe('Yes');
  });

  it('leaves what the profile can’t show', () => {
    // No location saved.
    expect(ask('Are you currently located in the US?', at(undefined, false))).toBeNull();
    // A Bay Area town the table doesn't know, in California: unknown, unless willing to move.
    const nearby = at({ city: 'Half Moon Bay', region: 'CA', country: 'US' }, undefined);
    expect(
      ask(
        'Are you currently based in the SF Bay Area? If not, would you be open to relocate?',
        nearby,
      ),
    ).toBeNull();
    // A place it doesn't know at all.
    expect(ask('Are you based in Narnia?')).toBeNull();
  });

  it('reads countries, states and the person’s own city', () => {
    const london = at({ city: 'London', country: 'GB' }, false);
    expect(picked(ask('Are you currently located in the United States?', london), yesNo)).toBe(
      'No',
    );
    expect(picked(ask('Are you based in the UK?', london), yesNo)).toBe('Yes');
    expect(picked(ask('Do you live in Texas?'), yesNo)).toBe('Yes');
    expect(picked(ask('Are you located in California?'), yesNo)).toBe('No');
    // A city alone: the same name is in other states (review round 2).
    expect(ask('Are you based in Austin?')).toBeNull();
  });

  it('still answers plain willingness to relocate', () => {
    expect(picked(ask('Are you willing to relocate?'), yesNo)).toBe('No');
  });

  it('leaves questions that only mention working or moving somewhere to their own rules (review)', () => {
    const d = fillData();
    // Salary still answered, not swallowed by the place rule.
    expect(
      value(
        answerFor(text('question_3', 'What is your expected salary for working in New York?'), d),
      ),
    ).toBe(value(answerFor(text('question_3', 'What is your expected salary?'), d)));
    // Not where they are: never answered from the profile's location.
    expect(ask('Do you have experience working in Python?')).toBeNull();
    expect(ask('Can you legally work in the United States?')).not.toEqual(
      ask('Are you located in the US?') ?? 0,
    );
    expect(ask('Are you willing to work in New York?')).toBeNull();
  });

  it('reads a city only in its own state, and a state written in full (review)', () => {
    const newark = at({ city: 'Newark', region: 'NJ', country: 'US' }, false);
    expect(picked(ask('Are you based in the SF Bay Area?', newark), yesNo)).toBe('No');
    const richmond = at({ city: 'Richmond', region: 'Virginia', country: 'US' }, false);
    expect(picked(ask('Are you based in the SF Bay Area?', richmond), yesNo)).toBe('No');
    const halfMoon = at({ city: 'Half Moon Bay', region: 'California', country: 'US' }, false);
    expect(
      ask(
        'Are you currently based in the SF Bay Area? If not, would you be open to relocate?',
        halfMoon,
      ),
    ).toBeNull();
    const sunnyvale = at({ city: 'Sunnyvale', region: 'California', country: 'US' }, false);
    expect(picked(ask('Are you based in the SF Bay Area?', sunnyvale), yesNo)).toBe('Yes');
    // A region it can't read: unknown, never no.
    expect(
      ask('Are you located in Texas?', at({ city: 'Austin', region: 'Tex', country: 'US' })),
    ).toBeNull();
  });

  it('leaves a list of places, and a city written with its state (review)', () => {
    const toronto = at({ city: 'Toronto', region: 'ON', country: 'CA' }, false);
    expect(ask('Are you located in the US or Canada?', toronto)).toBeNull();
    // "Washington, DC" is one place, the city and its state (#159 follow-up round 3).
    expect(
      picked(
        ask(
          'Are you based in Washington, DC?',
          at({ city: 'Washington', region: 'DC', country: 'US' }),
        ),
        ['Yes', 'No'],
      ),
    ).toBe('Yes');
  });

  it('asks about relocation only when relocation is asked (review)', () => {
    const london = at({ city: 'London', country: 'GB' }, true);
    expect(
      picked(
        ask(
          'Are you currently located in the US? Note: this role does not offer relocation.',
          london,
        ),
        yesNo,
      ),
    ).toBe('No');
  });

  it('still says no to "relocate to <place>" for someone unwilling to move (review)', () => {
    const unwilling = at({ city: 'Austin', region: 'TX', country: 'US' }, false);
    expect(picked(ask('Are you open to relocating to one of our offices?', unwilling), yesNo)).toBe(
      'No',
    );
    expect(picked(ask('Would you relocate to Seattle?', unwilling), yesNo)).toBe('No');
    // Already there: yes.
    // A city alone is never placed: unwilling is a no.
    expect(picked(ask('Would you relocate to Austin?', unwilling), yesNo)).toBe('No');
  });

  it('never fills a follow-up box with how they heard (review)', () => {
    expect(
      answerFor(
        text('question_9', 'If you selected Other for how did you hear about us, please specify'),
        fillData(),
      ),
    ).toBeNull();
  });

  it('review round 2: moving to things, second conditions, metros, names, aliases', () => {
    const willing = at({ city: 'Hoboken', region: 'NJ', country: 'US' }, true);
    expect(ask('Are you willing to move to night shifts?', willing)).toBeNull();
    expect(ask('Would you be willing to move to a different team?', willing)).toBeNull();
    const ny = at({ city: 'New York', region: 'NY', country: 'US' }, false);
    expect(
      ask('Are you located in New York and able to work onsite 5 days a week?', ny),
    ).toBeNull();
    expect(ask('Are you based in the US and able to commute to our Austin office?')).toBeNull();
    expect(picked(ask('Are you based in the New York area?', willing), yesNo)).toBe('Yes');
    expect(picked(ask('Are you based in New York?', ny), yesNo)).toBe('Yes');
    expect(ask('Are you located in England?', at({ city: 'Edinburgh', country: 'GB' }))).toBeNull();
    expect(
      answerFor(
        text(
          'question_9',
          'How did you hear about us? If you were referred by an employee, please list their name.',
        ),
        fillData(),
      ),
    ).toBeNull();
  });
});

describe('where the person is: review round 3 (#159)', () => {
  const yesNo = ['Yes', 'No'];
  const ask = (label: string, d = fillData()) => answerFor(choice('question_1', label), d);
  const at = (
    location: { city?: string; region?: string; country: string } | undefined,
    willingToRelocate?: boolean,
  ) =>
    fillData({
      person: { ...fillData().person, location },
      applicant: { ...fillData().applicant, willingToRelocate },
    });

  it('reads past an abbreviation’s dot: a list or a second condition is left', () => {
    expect(
      ask(
        'Are you located in the U.S. or Canada?',
        at({ city: 'Toronto', region: 'ON', country: 'CA' }),
      ),
    ).toBeNull();
    expect(ask('Are you located in the U.S. and able to work onsite?')).toBeNull();
    expect(picked(ask('Are you located in the U.S.?'), yesNo)).toBe('Yes');
  });

  it('never types the source into a referrer’s name box', () => {
    for (const label of [
      'How did you hear about us? Referrer name if applicable',
      'How did you hear about this job? Referral source (employee name)',
    ]) {
      expect(answerFor(text('question_9', label), fillData())).toBeNull();
    }
  });

  it('leaves "move to" in other questions to their own rules', () => {
    const start = answerFor(
      text('question_4', 'What is your earliest start date? Include any time to move to the area.'),
      fillData(),
    );
    expect(value(start)).toBe('January 4, 2027');
  });

  it('keeps unknown places the person’s to answer and save, and willingness its own', () => {
    for (const label of ['Are you located in London?', 'Would you be willing to move to Austin?']) {
      expect(ask(label)).toBeNull();
      expect(savable(choice('question_5', label))).toBe(true);
    }
    // "relocating to one of our offices": the relocation rule, with its profile detail (#118).
    expect(
      picked(ask('Are you open to relocating to one of our offices?', at(undefined, false)), yesNo),
    ).toBe('No');
  });

  it('never answers relocation help from willingness to move', () => {
    const willing = at({ city: 'Austin', region: 'TX', country: 'US' }, true);
    expect(ask('Will you require relocation assistance to move to New York?', willing)).toBeNull();
    expect(ask('Do you require relocation assistance?', willing)).toBeNull();
  });

  it('counts a bare city name as a metro only with "area"; never Georgia or Washington', () => {
    const tacoma = at({ city: 'Tacoma', region: 'WA', country: 'US' }, false);
    expect(ask('Are you based in Seattle?', tacoma)).toBeNull();
    expect(picked(ask('Are you based in the Seattle area?', tacoma), yesNo)).toBe('Yes');
    expect(
      ask('Are you located in LA?', at({ city: 'New Orleans', region: 'LA', country: 'US' })),
    ).toBeNull();
    expect(ask('Are you located in Georgia?', at({ city: 'Tbilisi', country: 'GE' }))).toBeNull();
    expect(
      ask('Are you based in Washington?', at({ city: 'Washington', region: 'DC', country: 'US' })),
    ).toBeNull();
    // "New York" alone is the city's metro: Buffalo, NY isn't one of its cities, so it's left.
    expect(
      ask('Are you based in New York?', at({ city: 'Buffalo', region: 'NY', country: 'US' })),
    ).toBeNull();
  });
});

describe('where the person is: follow-up review (#159)', () => {
  const yesNo = ['Yes', 'No'];
  const ask = (label: string, d = fillData()) => answerFor(choice('question_1', label), d);
  const at = (
    location: { city?: string; region?: string; country: string } | undefined,
    willingToRelocate?: boolean,
  ) =>
    fillData({
      person: { ...fillData().person, location },
      applicant: { ...fillData().applicant, willingToRelocate },
    });

  it('reads the place the person is asked about, never one a sentence before names', () => {
    // Sam is in Austin, TX.
    expect(picked(ask('This role is based in the US. Are you located in California?'), yesNo)).toBe(
      'No',
    );
    expect(picked(ask('Our office is located in the US. Do you live in New York?'), yesNo)).toBe(
      'No',
    );
  });

  it('leaves an "are you there?" it can’t read, never judged against where they’d move', () => {
    const tx = at({ city: 'Austin', region: 'TX', country: 'US' }, false);
    expect(
      ask(
        'Are you based in a state where we operate? If not, are you willing to move to California?',
        tx,
      ),
    ).toBeNull();
  });

  it('counts only New York state for "New York" alone; New Jersey with "the New York area"', () => {
    const jc = at({ city: 'Jersey City', region: 'NJ', country: 'US' });
    expect(picked(ask('Are you located in New York?', jc), yesNo)).toBe('No');
    expect(picked(ask('Are you based in the New York area?', jc), yesNo)).toBe('Yes');
  });

  it('answers willingness when help is only mentioned, and leaves it when help is asked for', () => {
    const willing = at({ city: 'Austin', region: 'TX', country: 'US' }, true);
    expect(
      picked(
        ask('Are you willing to relocate? Relocation assistance is available.', willing),
        yesNo,
      ),
    ).toBe('Yes');
    expect(ask('Will you require relocation assistance?', willing)).toBeNull();
  });

  it('reads "at this time", "right now" and "currently" as nothing more', () => {
    for (const label of [
      'Are you located in the US at this time?',
      'Are you based in the US right now?',
      'Are you located in the United States currently?',
    ]) {
      expect(picked(ask(label), yesNo), label).toBe('Yes');
    }
  });

  it('knows every country by its name', () => {
    const berlin = at({ city: 'Berlin', country: 'DE' });
    expect(picked(ask('Are you based in Germany?', berlin), yesNo)).toBe('Yes');
    expect(
      picked(ask('Are you located in Britain?', at({ city: 'London', country: 'GB' })), yesNo),
    ).toBe('Yes');
    expect(picked(ask('Are you located in France?', berlin), yesNo)).toBe('No');
  });

  it('leaves a "how did you hear" box that asks for a link or details', () => {
    expect(
      answerFor(
        text(
          'question_9',
          'How did you hear about this job? Please provide the URL of the posting',
        ),
        fillData(),
      ),
    ).toBeNull();
  });

  it('answers a location question that mentions sponsorship in passing by location', () => {
    const london = at({ city: 'London', country: 'GB' });
    expect(
      picked(
        ask('Are you currently located in the US? (We are unable to sponsor visas)', london),
        yesNo,
      ),
    ).toBe('No');
    // Sam, in the US, needs no sponsorship: still answered by location.
    expect(
      picked(ask('Are you currently located in the US? (We are unable to sponsor visas)'), yesNo),
    ).toBe('Yes');
  });
});

describe('where the person is: follow-up review round 2 (#159)', () => {
  const yesNo = ['Yes', 'No'];
  const ask = (label: string, d = fillData()) => answerFor(choice('question_1', label), d);
  const at = (
    location: { city?: string; region?: string; country: string } | undefined,
    willingToRelocate?: boolean,
  ) =>
    fillData({
      person: { ...fillData().person, location },
      applicant: { ...fillData().applicant, willingToRelocate },
    });

  it('leaves every way of asking for relocation help', () => {
    const willing = at({ city: 'Austin', region: 'TX', country: 'US' }, true);
    for (const label of [
      'Is relocation assistance required?',
      'Will you be seeking relocation assistance?',
      'Do you anticipate needing relocation support?',
      'Would you like a relocation package?',
    ]) {
      expect(ask(label, willing), label).toBeNull();
    }
  });

  it('never reads the EU or other groupings as a country', () => {
    expect(
      ask(
        'Are you currently located in the European Union?',
        at({ city: 'Berlin', country: 'DE' }),
      ),
    ).toBeNull();
  });

  it('never answers a location-and-sponsorship question from an answer saved elsewhere', () => {
    const saved = fillData({
      person: { ...fillData().person, location: undefined },
      questions: [
        {
          question: 'Are you located in the US? We are unable to sponsor at this time.',
          answer: 'Yes',
        },
        { question: 'Are you based in the US and require sponsorship?', answer: 'Yes' },
      ],
    });
    expect(
      ask('Are you located in the US? We are unable to sponsor at this time.', saved),
    ).toBeNull();
    // Two questions in one (where, and sponsorship): left, never the saved Yes.
    expect(ask('Are you based in the US and require sponsorship?', saved)).toBeNull();
  });

  it('reads "located in, or willing to relocate to, X?" as X', () => {
    const willing = at({ city: 'Austin', region: 'TX', country: 'US' }, true);
    expect(
      picked(ask('Are you located in, or willing to relocate to, the Bay Area?', willing), yesNo),
    ).toBe('Yes');
  });

  it('reads "at the present time" as nothing more, and fills "please provide details"', () => {
    expect(picked(ask('Are you located in the US at the present time?'), yesNo)).toBe('Yes');
    expect(
      value(
        answerFor(
          text('question_9', 'How did you hear about us? Please provide details.'),
          fillData(),
        ),
      ),
    ).toBe('LinkedIn');
  });
});

describe('where the person is: follow-up review round 3 (#159)', () => {
  const yesNo = ['Yes', 'No'];
  const ask = (label: string, d = fillData()) => answerFor(choice('question_1', label), d);
  const at = (
    location: { city?: string; region?: string; country: string } | undefined,
    willingToRelocate?: boolean,
  ) =>
    fillData({
      person: { ...fillData().person, location },
      applicant: { ...fillData().applicant, willingToRelocate },
    });

  it('reads current countries, never a retired code Intl still names', () => {
    expect(
      picked(
        ask('Are you located in the United Kingdom?', at({ city: 'London', country: 'GB' })),
        yesNo,
      ),
    ).toBe('Yes');
    expect(
      picked(ask('Are you located in Russia?', at({ city: 'Moscow', country: 'RU' })), yesNo),
    ).toBe('Yes');
    expect(
      picked(ask('Are you located in Serbia?', at({ city: 'Belgrade', country: 'RS' })), yesNo),
    ).toBe('Yes');
    expect(
      picked(ask('Are you located in France?', at({ city: 'Paris', country: 'FR' })), yesNo),
    ).toBe('Yes');
    expect(
      picked(ask('Are you located in Zimbabwe?', at({ city: 'Harare', country: 'ZW' })), yesNo),
    ).toBe('Yes');
    expect(
      picked(ask('Are you located in Turkey?', at({ city: 'Istanbul', country: 'TR' })), yesNo),
    ).toBe('Yes');
  });

  it('leaves territories and parts of a country', () => {
    expect(
      ask('Are you located in Puerto Rico?', at({ city: 'San Juan', region: 'PR', country: 'US' })),
    ).toBeNull();
    expect(
      ask('Are you located in the Canary Islands?', at({ city: 'Las Palmas', country: 'ES' })),
    ).toBeNull();
  });

  it('leaves relocation help however it is asked, and answers when it is only offered', () => {
    const willing = at({ city: 'Austin', region: 'TX', country: 'US' }, true);
    for (const label of [
      'Relocation assistance?',
      'Would relocation assistance be necessary?',
      'Is relocation assistance something you would need?',
    ]) {
      expect(ask(label, willing), label).toBeNull();
    }
    expect(
      picked(
        ask('Are you willing to relocate? Relocation assistance is available.', willing),
        yesNo,
      ),
    ).toBe('Yes');
  });

  it('reads "located in, or willing to relocate to, X?" for someone there who won’t move', () => {
    const sf = at({ city: 'San Francisco', region: 'CA', country: 'US' }, false);
    expect(
      picked(ask('Are you located in, or willing to relocate to, the Bay Area?', sf), yesNo),
    ).toBe('Yes');
  });

  it('still sees a second question after a time phrase', () => {
    for (const label of [
      'Are you located in the US right now and able to work onsite?',
      'Are you located in the US at this time and able to work onsite?',
    ]) {
      expect(ask(label), label).toBeNull();
    }
    expect(
      ask(
        'Are you located in the US right now or Canada?',
        at({ city: 'Toronto', region: 'ON', country: 'CA' }),
      ),
    ).toBeNull();
  });

  it('reads "City, ST" as one place', () => {
    const austin = at({ city: 'Austin', region: 'TX', country: 'US' }, false);
    expect(picked(ask('Are you willing to relocate to Austin, TX?', austin), yesNo)).toBe('Yes');
    expect(picked(ask('Are you located in New York, NY?', austin), yesNo)).toBe('No');
    expect(picked(ask('Are you located in Austin, Texas?', austin), yesNo)).toBe('Yes');
  });

  it('answers a location question with a sponsorship aside by location, or leaves it', () => {
    const portland = at({ city: 'Portland', region: 'OR', country: 'US' });
    expect(
      ask('Are you located in Portland? (We are unable to sponsor visas)', portland),
    ).toBeNull();
  });

  it('fills "how did you hear" when a link is only an example', () => {
    expect(
      value(
        answerFor(
          text('question_9', 'Where did you find this job (board, link, etc.)?'),
          fillData(),
        ),
      ),
    ).toBe('LinkedIn');
  });
});

describe('savable and places (#159 review round 2)', () => {
  it('keeps "What city do you live in?" the person’s own to save', () => {
    expect(savable(text('question_1', 'What city do you currently live in?'))).toBe(true);
    expect(savable(choice('question_2', 'Are you currently located in the US?'))).toBe(false);
  });
});

describe("Greenhouse's demographic survey (numeric IDs, job-boards.greenhouse.io)", () => {
  const RACE = [
    'American Indian or Alaska Native',
    "I don't wish to answer",
    'Asian',
    'Hispanic or Latino',
    'White',
  ];
  const race = choice('4033065002', 'Race and Ethnicity');
  const withSelfId = (voluntary: NonNullable<ReturnType<typeof fillData>['voluntary']>) =>
    fillData({ voluntary });

  it('answers its self-ID questions by their exact labels', () => {
    const data = fillData();
    expect(
      picked(answerFor(choice('4033064002', 'Gender'), data), [
        'Male',
        'Female',
        "I don't wish to answer",
      ]),
    ).toBe("I don't wish to answer");
    expect(
      picked(answerFor(choice('4033066002', 'Veteran Status'), data), [
        'I am not a protected veteran',
        'I identify as one or more of the classifications of a protected veteran',
      ]),
    ).toBe('I am not a protected veteran');
    expect(picked(answerFor(race, data), RACE)).toBe('Asian');
  });

  it('never answers its optional questions', () => {
    const data = fillData();
    expect(answerFor(choice('4033068002', 'Gender Identity (optional)'), data)).toBeNull();
    expect(answerFor(choice('4033069002', 'Race or Ethnicity (optional)'), data)).toBeNull();
    expect(
      answerFor(
        choice('4033070002', 'I consider myself a member of the LGBTQ+ community. (optional)'),
        data,
      ),
    ).toBeNull();
  });

  it('race and ethnicity as one question: Hispanic or Latino first, and both answers needed', () => {
    expect(
      picked(answerFor(race, withSelfId({ hispanicLatino: 'yes', race: 'white' })), RACE),
    ).toBe('Hispanic or Latino');
    expect(picked(answerFor(race, withSelfId({ hispanicLatino: 'no', race: 'white' })), RACE)).toBe(
      'White',
    );
    // Whether they're Hispanic or Latino unknown: the race alone may be the wrong answer here.
    expect(picked(answerFor(race, withSelfId({ race: 'asian' })), RACE)).toBeNull();
    expect(
      picked(answerFor(race, withSelfId({ hispanicLatino: 'decline', race: 'decline' })), RACE),
    ).toBe("I don't wish to answer");
    // Asked alone (after "Hispanic or Latino?"), the race is enough, as before.
    expect(
      picked(answerFor(choice('race', 'Race'), withSelfId({ race: 'asian' })), ['Asian', 'White']),
    ).toBe('Asian');
  });
});

describe('answers worded as companies word them (live forms, 2026-11-29)', () => {
  const data = fillData();

  it("a company's own self-ID questions: the saved answers, choices only", () => {
    const GENDER = ['Male', 'Female', "I don't wish to answer"];
    expect(picked(answerFor(choice('question_1', 'Gender'), data), GENDER)).toBe(
      "I don't wish to answer",
    );
    expect(picked(answerFor(choice('106', 'I identify my gender as'), data), GENDER)).toBe(
      "I don't wish to answer",
    );
    expect(
      picked(
        answerFor(choice('question_2', 'Voluntary Self-Identification of Gender'), data),
        GENDER,
      ),
    ).toBe("I don't wish to answer");
    // Another question: gender identity, sexual orientation.
    expect(
      answerFor(choice('question_3', 'How do you identify? (gender identity)'), data),
    ).toBeNull();
    expect(answerFor(choice('question_4', 'Do you identify as transgender?'), data)).toBeNull();
    // A text box is never given a self-ID answer.
    expect(answerFor(text('question_5', 'Gender'), data)).toBeNull();
    // "Asian" is one of several here (East, South, Southeast): the person's.
    expect(
      picked(answerFor(choice('1258', 'What is your race or ethnicity?'), data), [
        'East Asian',
        'Hispanic or Latino',
        'South Asian',
        'Southeast Asian',
        "I don't wish to answer",
      ]),
    ).toBeNull();
  });

  it('"not a protected veteran", never the veteran who is not a protected one', () => {
    expect(
      picked(answerFor(choice('75377', 'Protected Veteran Status'), data), [
        'I am not a protected veteran',
        'I identify as one or more of the classifications of a protected veteran',
        'I identify as a veteran but not a protected veteran',
        "I don't wish to answer",
      ]),
    ).toBe('I am not a protected veteran');
  });

  it('pronouns in a list, however the list spells them', () => {
    const they = fillData();
    for (const options of [
      ['He/him/his', 'She/her/hers', 'They/them/theirs', 'I prefer not to say'],
      ['She / Her / Hers', 'He / Him / His', 'They / Them / Their', 'Please use my name'],
    ]) {
      expect(picked(answerFor(choice('question_1', 'Pronouns'), they), options)).toMatch(/^they/i);
    }
    // Two sets in one option is not the saved answer.
    expect(
      picked(answerFor(choice('question_1', 'Pronouns'), they), [
        'They/them and she/her',
        'He/him',
      ]),
    ).toBeNull();
  });

  it('how did you FIRST hear, and the one option that is the source', () => {
    expect(
      picked(answerFor(choice('question_1', 'How did you first hear about Flexport?'), data), [
        'LinkedIn',
        'Indeed',
      ]),
    ).toBe('LinkedIn');
    // Three LinkedIn options: which one is the person's to say.
    expect(
      picked(answerFor(choice('question_1', 'How did you hear about this opportunity?'), data), [
        'LinkedIn Jobs',
        'LinkedIn Post',
        'LinkedIn InMail',
      ]),
    ).toBeNull();
  });

  it('the country of residence, by any of its names in the list', () => {
    const label = 'Please select the country where you currently reside.';
    expect(
      picked(answerFor(choice('question_1', label), data), ['Canada', 'UK', 'US', 'Other']),
    ).toBe('US');
    expect(
      picked(answerFor(choice('question_1', 'What is your current country of residence?'), data), [
        'India',
        'United States',
      ]),
    ).toBe('United States');
    expect(value(answerFor(text('question_1', 'Country of residence'), data))).toBe(
      'United States',
    );
  });

  it('a preferred name, else the first name the person goes by', () => {
    expect(value(answerFor(text('question_1', 'Preferred First Name'), data))).toBe('Sammy');
    const none = fillData({ person: { ...data.person, preferredName: undefined } });
    expect(value(answerFor(text('question_1', 'Preferred First Name'), none))).toBe('Sam');
    expect(value(answerFor(text('preferred_name', 'Preferred name'), none))).toBe('Sam');
    // Only a plain "preferred first name": never one to answer only if it differs, or one asking
    // for a last or full name too (Lever's "preferred first name and last name").
    for (const label of [
      'Preferred Name (if applicable)',
      'Your preferred name:',
      'What is your preferred first name and last name? If your legal first and last name is your preferred name, you do not need to respond.',
    ]) {
      expect(answerFor(text('question_2', label), none), label).toBeNull();
    }
    expect(answerFor(text('question_3', 'Preferred first and last name'), data)).toBeNull();
  });

  it("legal first and last names are the profile's", () => {
    expect(value(answerFor(text('question_1', 'Legal First Name'), data))).toBe('Sam');
    expect(value(answerFor(text('question_2', 'Legal Last Name'), data))).toBe('Example');
    expect(answerFor(text('question_3', 'Legal name (if different than above)'), data)).toBeNull();
  });

  it('authorization answered in statements: the one that says what the profile does', () => {
    const label = 'Are you legally authorized to work in the United States?';
    const SPACEX = [
      'I am authorized to work in the United States for any employer',
      'I am authorized to work in the United States for my present employer only',
      'I require sponsorship to work in the United States',
      'I am not authorized to work in the United States',
      'My status to work in the United States is unknown',
    ];
    expect(picked(answerFor(choice('question_1', label), data), SPACEX)).toBe(SPACEX[0]);
    const needs = fillData({
      applicant: {
        workAuthorization: [{ country: 'US', authorized: true, needsSponsorship: true }],
      },
    });
    expect(picked(answerFor(choice('question_1', label), needs), SPACEX)).toBe(SPACEX[2]);
    // Statements naming a nationality or a permit: more than the profile knows.
    expect(
      picked(
        answerFor(
          choice('question_1', 'Your authorization to work in the country where you live.'),
          data,
        ),
        [
          'I am authorized to work in the country due to my nationality',
          'I am authorized to work in the country based on a valid work permit and do not need a company to sponsor my visa',
          'Other',
        ],
      ),
    ).toBeNull();
  });

  it('Yes and No said in words, on the authorization and sponsorship questions', () => {
    const authorized =
      'Are you legally authorised to work full-time in the country where this job is based?';
    expect(
      picked(answerFor(choice('question_1', authorized), data), [
        'Yes, no restriction.',
        'Yes, but I will need sponsorship in the future.',
        'No, I need sponsorship now.',
      ]),
    ).toBe('Yes, no restriction.');
    const sponsor = 'Will you now or in the future require employment sponsorship?';
    expect(
      picked(answerFor(choice('question_2', sponsor), data), [
        'Yes, I will require sponsorship',
        'No, I will not require sponsorship',
      ]),
    ).toBe('No, I will not require sponsorship');
    const needs = fillData({
      applicant: {
        workAuthorization: [{ country: 'US', authorized: true, needsSponsorship: true }],
      },
    });
    // Now or in the future: which is the person's to say.
    expect(
      picked(answerFor(choice('question_2', sponsor), needs), [
        'Yes, I will require immigration sponsorship now.',
        'Yes, I will require immigration sponsorship in the future.',
        'No, I do not and will not require immigration sponsorship.',
      ]),
    ).toBeNull();
    // Any other question keeps to a plain Yes or No.
    expect(
      picked(answerFor(choice('question_3', 'Are you at least 18 years of age?'), data), [
        'Yes, with a guardian',
        'No',
      ]),
    ).toBeNull();
  });

  it("Greenhouse's Location (City): a search by the city, then the one place that is the profile's", () => {
    const want = answerFor(choice('candidate-location', 'Location (City)'), data);
    if (want?.kind !== 'search') throw new Error('not a search');
    expect(want.term).toBe('Austin');
    const AUSTIN = [
      'Austin, Texas, United States',
      'Austintown, Ohio, United States',
      'Austin, Minnesota, United States',
    ];
    expect(AUSTIN[want.pick(AUSTIN) ?? -1]).toBe('Austin, Texas, United States');
    const noRegion = fillData({
      person: { ...data.person, location: { city: 'Hyderabad', country: 'IN' } },
    });
    const hyd = answerFor(choice('candidate-location', 'Location (City)'), noRegion);
    if (hyd?.kind !== 'search') throw new Error('not a search');
    // In two Indian states, and no region saved: the person's.
    expect(
      hyd.pick([
        'Hyderabad, Andhra Pradesh, India',
        'Hyderabad, Sindh, Pakistan',
        'Hyderabad, Telangana, India',
      ]),
    ).toBeNull();
    const telangana = fillData({
      person: {
        ...data.person,
        location: { city: 'Hyderabad', region: 'Telangana', country: 'IN' },
      },
    });
    const one = answerFor(choice('candidate-location', 'Location (City)'), telangana);
    if (one?.kind !== 'search') throw new Error('not a search');
    expect(one.pick(['Hyderabad, Andhra Pradesh, India', 'Hyderabad, Telangana, India'])).toBe(1);
    // No city saved: left.
    expect(
      answerFor(
        choice('candidate-location', 'Location (City)'),
        fillData({ person: { ...data.person, location: { country: 'US' } } }),
      ),
    ).toBeNull();
  });
});
