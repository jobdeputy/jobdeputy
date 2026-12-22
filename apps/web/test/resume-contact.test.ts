import { describe, expect, it } from 'vitest';
import { putResumeContact } from '../src/lib/resume-contact.ts';

describe('putResumeContact (#674)', () => {
  it('fills the phone, city and links the profile has none of', () => {
    const body: Record<string, unknown> = { location: { country: 'GB' } };
    putResumeContact(body, {
      phone: '+44 20 7946 0958',
      city: 'London',
      links: { linkedin: 'linkedin.com/in/sam' },
    });
    expect(body).toEqual({
      location: { country: 'GB', city: 'London' },
      phone: { countryCode: '+44', number: '20 7946 0958' },
      links: { other: [], linkedin: 'https://linkedin.com/in/sam' },
    });
  });

  it('never replaces what is saved, and leaves out what the API would refuse', () => {
    const body: Record<string, unknown> = {
      location: { country: 'US', city: 'Austin' },
      phone: { countryCode: '+1', number: '512 555 0100' },
      links: { other: [], github: 'https://github.com/mine' },
    };
    putResumeContact(body, {
      phone: '+1 206 555 0100',
      city: 'Seattle',
      links: { github: 'github.com/other', linkedin: 'not a link' },
    });
    expect(body).toEqual({
      location: { country: 'US', city: 'Austin' },
      phone: { countryCode: '+1', number: '512 555 0100' },
      links: { other: [], github: 'https://github.com/mine' },
    });
    // A phone without its country code is left for the person.
    const bare: Record<string, unknown> = {};
    putResumeContact(bare, { phone: '206 555 0100' });
    expect(bare).toEqual({});
  });
});
