import { describe, expect, it } from 'vitest';
import { boardCompany, boardCompanyName, knownCompanyName } from '../src/board-name.js';

describe('the company a board names (#1173)', () => {
  it.each([
    ['ashby:openai', 'OpenAI'],
    ['ashby:OpenAI', 'OpenAI'],
    ['ashby:applied', 'Applied Intuition'],
    ['ashby:trm-labs', 'TRM Labs'],
    ['lever:palantir', 'Palantir'],
    // Another platform's board of the same address may be another company.
    ['greenhouse:applied', 'Applied'],
    ['greenhouse:acme-robotics', 'Acme Robotics'],
    ['lever:acme_labs', 'Acme Labs'],
    ['lever:eu:acme-robotics', 'Acme Robotics'],
    ['workday:cadence.wd1.myworkdayjobs.com/site', 'Cadence'],
    ['ashby:acme.io', 'acme.io'],
    ['acme', 'Acme'],
  ])('writes %s as %s', (key, name) => {
    expect(boardCompanyName(key)).toBe(name);
  });

  it('knows only checked names, never one made from an address (#1175)', () => {
    expect(knownCompanyName('ashby:openai')).toBe('OpenAI');
    expect(knownCompanyName('ashby:Ramp')).toBe('Ramp');
    expect(knownCompanyName('lever:palantir')).toBe('Palantir');
    expect(knownCompanyName('greenhouse:ramp')).toBeUndefined();
    expect(knownCompanyName('ashby:acme-robotics')).toBeUndefined();
    expect(knownCompanyName('workday:cadence.wd1.myworkdayjobs.com/site')).toBeUndefined();
  });

  it('gives no company for an address that is not plain words', () => {
    expect(boardCompany('oracle:acme.example.com/cx_1')).toBeUndefined();
    expect(boardCompany('site:careers.example.com')).toBeUndefined();
    expect(boardCompany('ashby:checkout.com')).toBe('Checkout.com');
    expect(boardCompany('lever:acme-robotics')).toBe('Acme Robotics');
  });
});
