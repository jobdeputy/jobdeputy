import { gzipSync } from 'node:zlib';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { buildUkMap, buildUscisMap, employerSponsor } from '@jobdeputy/catalog';
import { CatalogSponsorFiles, sponsorFileKey } from '@jobdeputy/db';
import { describe, expect, it, vi } from 'vitest';
import { SPONSOR_MAPS_CACHE_MS, SPONSOR_RETRY_MS, SponsorMaps } from '../src/catalog-sponsors.js';

const US_CSV = [
  '"Fiscal Year",Employer,"Initial Approval","Initial Denial","Continuing Approval","Continuing Denial",NAICS,"Tax ID",State,City,ZIP',
  '2025,"ACME INC",2,0,3,0,54,1,NY,NEW YORK,10001',
].join('\n');
const UK_CSV =
  'Organisation Name,Town/City,County,Type & Rating,Route\nAcme Ltd,London,,Worker (A rating),Skilled Worker';
const US = buildUscisMap(US_CSV, '2026-12-13');
const UK = buildUkMap(UK_CSV, '2026-12-11');
const gz = (value: unknown) => gzipSync(Buffer.from(JSON.stringify(value)));

/** A bucket in memory, with a switch to make every read fail. */
function world(objects: Record<string, Uint8Array> = {}) {
  const stored = new Map(Object.entries(objects));
  let failing = false;
  const send = vi.fn(async (cmd: GetObjectCommand) => {
    if (!(cmd instanceof GetObjectCommand)) throw new Error('unexpected');
    if (failing) throw Object.assign(new Error('S3 is not answering'), { name: 'InternalError' });
    const body = stored.get(cmd.input.Key as string);
    if (body === undefined) throw Object.assign(new Error('missing'), { name: 'NoSuchKey' });
    return { Body: { transformToByteArray: async () => body } };
  });
  let clock = 1_000_000;
  const logs: [string, string][] = [];
  const maps = new SponsorMaps(
    new CatalogSponsorFiles({ send } as never, 'B'),
    (level, message) => logs.push([level, message]),
    () => clock,
  );
  return {
    maps,
    send,
    stored,
    logs,
    fail: (on: boolean) => {
      failing = on;
    },
    tick: (ms: number) => {
      clock += ms;
    },
  };
}

const both = () => ({
  [sponsorFileKey('uscis_h1b')]: gz(US),
  [sponsorFileKey('uk_sponsor_register')]: gz(UK),
});

describe('the sponsor maps a visit matches with (#399)', () => {
  it('loads both sources, indexed with the aliases, for the readers', async () => {
    const w = world(both());
    expect(w.maps.current()).toBeUndefined();
    const lookup = await w.maps.refresh();
    expect(lookup).toBe(w.maps.current());
    expect(employerSponsor(lookup, 'Acme', ['US'])).toMatchObject({ matchedName: 'ACME INC' });
    expect(employerSponsor(lookup, 'Acme', ['GB'])).toMatchObject({ matchedName: 'Acme Ltd' });
    expect(w.logs).toEqual([]);
  });

  it('indexes the reviewed boards too (#623)', async () => {
    const w = world(both());
    const lookup = await w.maps.refresh();
    expect(lookup?.us?.boards.has('ashby:snowflake')).toBe(true);
    expect(lookup?.gb?.boards.has('ashby:openai')).toBe(true);
  });

  it('takes a missing file as an absent source, with one info line a load', async () => {
    const w = world({ [sponsorFileKey('uscis_h1b')]: gz(US) });
    const lookup = await w.maps.refresh();
    expect(lookup?.us).toBeDefined();
    expect(lookup).not.toHaveProperty('gb');
    expect(w.logs).toEqual([
      ['info', 'No sponsor file for these sources; their jobs get no sponsor record'],
    ]);
  });

  it('takes a file that is not JSON as unread at first, logged as an error', async () => {
    const w = world({ ...both(), [sponsorFileKey('uscis_h1b')]: gzipSync(Buffer.from('{oops')) });
    const lookup = await w.maps.refresh();
    expect(lookup).not.toHaveProperty('us');
    expect(lookup?.unread).toEqual(['us']);
    expect(lookup?.gb).toBeDefined();
    expect(w.logs.map(([level]) => level)).toEqual(['error']);
  });

  it('keeps the last good map through a bad upload, and reads it again only at the hour', async () => {
    const w = world(both());
    const first = await w.maps.refresh();
    w.stored.set(sponsorFileKey('uscis_h1b'), gzipSync(Buffer.from('{oops')));
    w.tick(SPONSOR_MAPS_CACHE_MS);
    const kept = await w.maps.refresh();
    expect(kept?.us).toBe(first?.us);
    expect(kept).not.toHaveProperty('unread');
    const reads = w.send.mock.calls.length;
    w.tick(SPONSOR_RETRY_MS);
    await w.maps.refresh();
    expect(w.send.mock.calls.length).toBe(reads);
    w.tick(SPONSOR_MAPS_CACHE_MS);
    await w.maps.refresh();
    expect(w.send.mock.calls.length).toBe(reads + 2);
  });

  it('takes another source’s map, or a wrong country, as unread at first, logged as an error', async () => {
    const w = world({
      [sponsorFileKey('uscis_h1b')]: gz(UK),
      [sponsorFileKey('uk_sponsor_register')]: gz({ ...UK, country: 'US' }),
    });
    expect(await w.maps.refresh()).toEqual({ unread: ['gb', 'us'] });
    expect(w.logs.map(([level]) => level)).toEqual(['error', 'error']);
  });

  it('keeps the last maps through a failed read, warns, and tries again a minute later', async () => {
    const w = world(both());
    const first = await w.maps.refresh();
    w.tick(SPONSOR_MAPS_CACHE_MS);
    w.fail(true);
    const kept = await w.maps.refresh();
    expect(kept?.us).toBe(first?.us);
    expect(kept?.gb).toBe(first?.gb);
    expect(w.logs.map(([level]) => level)).toEqual(['warn', 'warn']);
    // Within the minute: no read.
    const reads = w.send.mock.calls.length;
    w.tick(SPONSOR_RETRY_MS - 1);
    await w.maps.refresh();
    expect(w.send.mock.calls.length).toBe(reads);
    // After it, read again.
    w.fail(false);
    w.tick(1);
    await w.maps.refresh();
    expect(w.send.mock.calls.length).toBe(reads + 2);
  });

  it('marks both sources unread through a failed first read, and never throws', async () => {
    const w = world(both());
    w.fail(true);
    // Unread, not absent: their jobs keep what they have stored (#399).
    await expect(w.maps.refresh()).resolves.toEqual({ unread: ['gb', 'us'] });
    expect(w.logs.map(([level]) => level)).toEqual(['warn', 'warn']);
  });

  it('reads S3 at most once an hour', async () => {
    const w = world(both());
    await w.maps.refresh();
    expect(w.send).toHaveBeenCalledTimes(2);
    w.tick(SPONSOR_MAPS_CACHE_MS - 1);
    await w.maps.refresh();
    expect(w.send).toHaveBeenCalledTimes(2);
    // A new file, taken at the hour.
    w.stored.set(sponsorFileKey('uscis_h1b'), gz({ ...US, fiscalYear: 2026 }));
    w.tick(1);
    const lookup = await w.maps.refresh();
    expect(w.send).toHaveBeenCalledTimes(4);
    expect(employerSponsor(lookup, 'Acme', ['US'])).toMatchObject({ fiscalYear: 2026 });
  });
});
