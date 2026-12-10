import { describe, expect, it } from 'vitest';
import { CATALOG_OFF, catalogSwitches } from '../src/index.js';

describe('the catalog switches (#370)', () => {
  it('reads as all off when nothing is set, and starts off', () => {
    expect(catalogSwitches.parse({})).toEqual(CATALOG_OFF);
    // The parameter's first value, as the stack writes it.
    expect(catalogSwitches.parse(JSON.parse('{"enabled":false}'))).toEqual(CATALOG_OFF);
    expect(catalogSwitches.parse({ adapters: { greenhouse: {} } }).adapters.greenhouse).toEqual({
      enabled: false,
    });
  });

  it('keeps the shared all-off value from being changed', () => {
    expect(Object.isFrozen(CATALOG_OFF.adapters)).toBe(true);
    expect(Object.isFrozen(CATALOG_OFF.launched.countries)).toBe(true);
    expect(() => {
      (CATALOG_OFF.launched.countries as string[]).push('US');
    }).toThrow();
  });

  it('reads a setting stored before answers existed as answers off (#374)', () => {
    const old = catalogSwitches.parse(
      JSON.parse('{"enabled":true,"adapters":{"greenhouse":{"enabled":true}},"maxBoards":500}'),
    );
    expect(old.answers).toBe(false);
    expect(old.enabled).toBe(true);
  });

  it('takes a full setting', () => {
    const value = {
      enabled: true,
      adapters: { greenhouse: { enabled: true, minGapMs: 2000 }, workday: { enabled: false } },
      answers: true,
      maxBoards: 2000,
      launched: { fields: ['it'], countries: ['US', 'GB', 'IN'] },
    };
    expect(catalogSwitches.parse(value)).toEqual(value);
  });

  it('refuses a typo or an out-of-range value rather than guess', () => {
    for (const bad of [
      { enable: true },
      { enabled: 'yes' },
      { adapters: { Greenhouse: { enabled: true } } },
      { adapters: { greenhose: { enabled: true } } },
      { adapters: { greenhouse: { enabled: true, gap: 1 } } },
      { adapters: { greenhouse: { minGapMs: -1 } } },
      { maxBoards: 1.5 },
      { maxBoards: 1_000_000 },
      { launched: { fields: ['law'] } },
      { launched: { countries: ['us'] } },
    ]) {
      expect(catalogSwitches.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});
