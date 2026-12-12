import { describe, expect, it } from 'vitest';
import { homeCountry, phoneCountry } from '../src/components/setup/get-started';
import type { Profile } from '../src/lib/api/profile';

/** Synthetic details only (never a real person's). */
const profile = (country?: string) =>
  ({ ...(country ? { location: { city: 'Somewhere', country } } : {}) }) as unknown as Profile;

describe('phoneCountry (#417)', () => {
  it.each([
    ['+1 (512) 555-0100', 'US'],
    ['+44 20 7946 0000', 'GB'],
    ['+91 98765 43210', 'IN'],
    ['0091-98765-43210', 'IN'],
    ['00 44 20 7946 0000', 'GB'],
  ])('%s is %s', (phone, country) => {
    expect(phoneCountry(phone)).toBe(country);
  });

  it('reads nothing without a country code, or a code it doesn’t serve', () => {
    expect(phoneCountry('020 7946 0000')).toBeUndefined();
    expect(phoneCountry('+33 1 23 45 67 89')).toBeUndefined();
    expect(phoneCountry(undefined)).toBeUndefined();
  });
});

describe('homeCountry (#417)', () => {
  it('takes the saved location first', () => {
    expect(homeCountry(profile('IN'), { country: 'GB', phone: '+1 512 555 0100' })).toBe('IN');
  });

  it('then the résumé’s location', () => {
    expect(homeCountry(profile(), { country: 'GB', phone: '+91 98765 43210' })).toBe('GB');
  });

  it('then the résumé’s phone number', () => {
    expect(homeCountry(profile(), { phone: '+91 98765 43210' })).toBe('IN');
  });

  it('then a country it serves from the browser, whatever the résumé says otherwise', () => {
    expect(['US', 'GB', 'IN']).toContain(homeCountry(profile(), { country: 'FR' }));
  });
});
