import { CATALOG_ADAPTER_IDS } from '@jobdeputy/shared';
import { describe, expect, it } from 'vitest';
import {
  ADAPTER_SITES,
  adapterOwning,
  OWNING_ADAPTERS,
  ownedByOtherAdapter,
} from '../src/owned-hosts.js';
import { hostHeld, linkTarget, PASTE_HELD_ADAPTERS, pasteHeld } from '../src/resolve.js';

/** Workday's hosts, as a redirect, an embed or a list could name them. */
const WORKDAY_HOSTS = [
  'acme.wd5.myworkdayjobs.com',
  'ACME.WD12.MYWORKDAYJOBS.COM.',
  'wd3.myworkdaysite.com',
  'www.myworkdayjobs.com',
  'myworkdaysite.com',
];
const OTHERS = [
  'jobs.example.com',
  'boards.greenhouse.io',
  'jobs.lever.co',
  'example.myworkday.com',
];

describe('hostHeld (#498: Workday held until #503)', () => {
  it('holds every Workday host while its adapter is off, and none once it is on', () => {
    for (const host of WORKDAY_HOSTS) {
      expect(hostHeld(host, []), host).toBe(true);
      expect(hostHeld(host, ['greenhouse']), host).toBe(true);
      expect(hostHeld(host, ['workday']), host).toBe(false);
    }
  });

  it('holds no other host', () => {
    for (const host of OTHERS) expect(hostHeld(host, []), host).toBe(false);
  });

  it('agrees with pasteHeld on a pasted Workday link', () => {
    const url = new URL('https://acme.wd5.myworkdayjobs.com/en-US/External/job/X_JR1');
    for (const on of [[], ['workday']]) {
      expect(hostHeld(url.hostname, on)).toBe(pasteHeld(linkTarget(url), on));
    }
  });

  it('guard: every held adapter is a catalog adapter that owns hosts', () => {
    const owners = new Set(OWNING_ADAPTERS.map((a) => a.id));
    for (const id of PASTE_HELD_ADAPTERS) {
      expect(CATALOG_ADAPTER_IDS).toContain(id);
      expect(owners.has(id), id).toBe(true);
    }
  });
});

describe('adapterOwning and ownedByOtherAdapter (#572)', () => {
  it('names the adapter that owns a host', () => {
    expect(adapterOwning('acme.wd5.myworkdayjobs.com')).toBe('workday');
    expect(adapterOwning('wd3.myworkdaysite.com')).toBe('workday');
    expect(adapterOwning('boards-api.greenhouse.io')).toBe('greenhouse');
    expect(adapterOwning('job-boards.greenhouse.io')).toBe('greenhouse');
    expect(adapterOwning('api.eu.lever.co')).toBe('lever');
    expect(adapterOwning('jobs.example.com')).toBeUndefined();
  });

  it('refuses a host another adapter owns, never the reading adapter’s own', () => {
    expect(ownedByOtherAdapter('acme.wd5.myworkdayjobs.com', 'sitemap')).toBe(true);
    expect(ownedByOtherAdapter('acme.wd5.myworkdayjobs.com', 'greenhouse')).toBe(true);
    expect(ownedByOtherAdapter('acme.wd5.myworkdayjobs.com', 'workday')).toBe(false);
    expect(ownedByOtherAdapter('boards-api.greenhouse.io', 'greenhouse')).toBe(false);
    expect(ownedByOtherAdapter('jobs.lever.co', 'greenhouse')).toBe(true);
    expect(ownedByOtherAdapter('jobs.example.com', 'sitemap')).toBe(false);
    // With no reader named (the sitemap adapter's own checks), any owner.
    expect(ownedByOtherAdapter('jobs.lever.co')).toBe(true);
  });

  it('guard: every site domain belongs to an owning adapter', () => {
    const owners = new Set(OWNING_ADAPTERS.map((a) => a.id));
    for (const site of ADAPTER_SITES) {
      const owner = adapterOwning(site);
      expect(owner !== undefined && owners.has(owner), site).toBe(true);
    }
  });

  it('guard: no adapter’s own hosts are owned by another (a visit never refuses its own)', () => {
    // Each adapter's host patterns, tried on the hosts every visit test names.
    const hosts = [
      ['greenhouse', 'boards-api.greenhouse.io'],
      ['lever', 'api.lever.co'],
      ['ashby', 'api.ashbyhq.com'],
      ['workable', 'apply.workable.com'],
      ['workday', 'acme.wd5.myworkdayjobs.com'],
      ['workday', 'wd3.myworkdaysite.com'],
    ] as const;
    for (const [id, host] of hosts) {
      expect(OWNING_ADAPTERS.find((a) => a.id === id)?.hosts.some((p) => p.test(host))).toBe(true);
      expect(ownedByOtherAdapter(host, id), host).toBe(false);
    }
  });
});
