import type { DynamoDBDocumentClient, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { VERSION_FACT_FIELDS } from '@jobdeputy/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  CompanyApplicationsRepository,
  ConcurrentUpdateError,
  GrantGuardError,
  grantGuard,
  type JobPosting,
  JobRepository,
  SAVE_CONCURRENCY,
  STAGE_GUARD_ATTEMPTS,
  type StageGuardCheck,
  SUMMARY_FIELDS,
} from '../src/index.js';
import { fakeTable } from './fake-ddb.js';

const NOW = new Date('2026-09-29T12:00:00.000Z');
const USER = '0f8fad5b-d9cb-469f-a165-70867728950e';
const CONTEXT = { sourceId: 'S1', crawlId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D' };

function posting(over: Partial<JobPosting> = {}): JobPosting {
  return {
    jobId: 'a'.repeat(32),
    dedupeKey: 'ats:greenhouse:acme:1',
    title: 'Backend Engineer',
    jobUrl: 'https://job-boards.greenhouse.io/acme/jobs/1',
    companyKey: 'greenhouse:acme',
    locations: [{ text: 'Dublin' }],
    contentHash: 'h1',
    ats: 'greenhouse',
    externalId: '1',
    extraction: { method: 'ats_feed', version: 1 },
    ...over,
  };
}

function client(handler: (cmd: unknown) => unknown = () => ({})) {
  const send = vi.fn(async (cmd: unknown) => handler(cmd));
  return { c: { send } as unknown as DynamoDBDocumentClient, send };
}

/** The update as DynamoDB would read it: placeholders replaced by names and values. */
function readable(cmd: UpdateCommand) {
  const {
    UpdateExpression = '',
    ExpressionAttributeNames = {},
    ExpressionAttributeValues = {},
  } = cmd.input;
  const byName = Object.fromEntries(
    [...UpdateExpression.matchAll(/(#\w+) = (if_not_exists\(#\w+, (:\w+)\)|(:\w+))/g)].map((m) => [
      ExpressionAttributeNames[m[1] as string],
      {
        value: ExpressionAttributeValues[(m[3] ?? m[4]) as string],
        onlyIfMissing: m[3] !== undefined,
      },
    ]),
  );
  return { expression: UpdateExpression, byName, names: ExpressionAttributeNames };
}

/** The first command sent (fails the test if there was none). */
function firstSent<T>(send: { mock: { calls: unknown[][] } }): T {
  const call = send.mock.calls[0];
  if (!call) throw new Error('Nothing was sent');
  return call[0] as T;
}

const repo = (c: DynamoDBDocumentClient) => new JobRepository(c, 'Jobs', () => NOW);

describe('JobRepository.save', () => {
  it('writes the posting, and first-seen and user fields only if missing', async () => {
    const { c, send } = client();
    await repo(c).save(USER, [posting({ description: 'Build.', descriptionHash: 'd1' })], CONTEXT);
    const cmd = firstSent<UpdateCommand>(send);
    expect(cmd.input.Key).toEqual({ userId: USER, jobId: 'a'.repeat(32) });
    const { byName, expression } = readable(cmd);
    for (const [field, value] of Object.entries({
      type: 'job',
      title: 'Backend Engineer',
      contentHash: 'h1',
      description: 'Build.',
      descriptionHash: 'd1',
      lastCrawlId: CONTEXT.crawlId,
      lastSeenAt: NOW.toISOString(),
    })) {
      expect(byName[field], field).toEqual({ value, onlyIfMissing: false });
    }
    // The user's own fields and first sightings: set once, never overwritten by a re-crawl.
    for (const [field, value] of Object.entries({
      status: 'new',
      starred: false,
      firstCrawlId: CONTEXT.crawlId,
      firstSeenAt: NOW.toISOString(),
      createdAt: NOW.toISOString(),
    })) {
      expect(byName[field], field).toEqual({ value, onlyIfMissing: true });
    }
    expect(byName).not.toHaveProperty('notes');
    expect(expression).toContain('ADD #sourceIds :source');
    expect(cmd.input.ExpressionAttributeValues?.[':source']).toEqual(new Set(['S1']));
    // Seen again: reopened.
    expect(expression).toContain('REMOVE #closedAt');
    expect(cmd.input.ReturnValues).toBe('UPDATED_OLD');
  });

  it('keeps how a job first reached the person, and its catalog job (#374)', async () => {
    const { c, send } = client();
    const ref = { boardKey: 'greenhouse:acme', jobId: 'c'.repeat(32) };
    await repo(c).save(USER, [posting({ origin: 'catalog', catalogRef: ref })], CONTEXT);
    const { byName } = readable(firstSent<UpdateCommand>(send));
    expect(byName).not.toHaveProperty('origin');
    expect(byName.catalogRef).toEqual({ value: ref, onlyIfMissing: false });
    // A new item (no old values): its origin, only where this crawl made it and none is set.
    const origin = send.mock.calls[1]?.[0] as UpdateCommand;
    expect(origin.input).toMatchObject({
      UpdateExpression: 'SET #origin = :origin',
      ConditionExpression: '#first = :crawl AND attribute_not_exists(#origin)',
      ExpressionAttributeValues: { ':origin': 'catalog', ':crawl': CONTEXT.crawlId },
    });
    // A job another crawl made first: no origin write.
    const older = client(() => ({ Attributes: { type: 'job', firstCrawlId: 'C0' } }));
    await repo(older.c).save(USER, [posting({ origin: 'catalog', catalogRef: ref })], CONTEXT);
    expect(older.send).toHaveBeenCalledTimes(1);
    // A crawl's job writes neither.
    const crawled = client();
    await repo(crawled.c).save(USER, [posting()], CONTEXT);
    const plain = readable(firstSent<UpdateCommand>(crawled.send)).byName;
    expect(plain).not.toHaveProperty('origin');
    expect(plain).not.toHaveProperty('catalogRef');
  });

  it('writes each sponsorship signal read; removes one only when it was read and silent (#399)', async () => {
    const employer = {
      source: 'uscis_h1b' as const,
      matchedName: 'ACME INC',
      asOf: '2026-12-11',
    };
    const sent = async (over: Partial<JobPosting>) => {
      const { c, send } = client();
      await repo(c).save(USER, [posting(over)], CONTEXT);
      return readable(firstSent<UpdateCommand>(send));
    };
    const both = await sent({
      sponsorshipText: 'not_offered',
      sponsorshipTextRead: true,
      employerSponsor: employer,
      employerSponsorRead: true,
    });
    expect(both.byName.sponsorshipText).toEqual({ value: 'not_offered', onlyIfMissing: false });
    expect(both.byName.employerSponsor).toEqual({ value: employer, onlyIfMissing: false });
    expect(both.byName).not.toHaveProperty('sponsorshipTextRead');
    expect(both.byName).not.toHaveProperty('employerSponsorRead');
    // The text read and silent: its word goes; the employer's record, not looked at, stays.
    const silent = await sent({ sponsorshipTextRead: true });
    expect(silent.expression).toMatch(/REMOVE .*#sponsorshipText/);
    expect(silent.expression).not.toMatch(/employerSponsor/);
    // The catalog looked, no record: the record goes; the text's word, not read, stays.
    const noRecord = await sent({ employerSponsorRead: true });
    expect(noRecord.expression).toMatch(/REMOVE .*#employerSponsor/);
    expect(noRecord.expression).not.toMatch(/sponsorshipText/);
    // Neither read: both stay.
    expect((await sent({})).expression).not.toMatch(/sponsor/i);
  });

  it('never removes or blanks a field this crawl did not read', async () => {
    const { c, send } = client();
    await repo(c).save(USER, [posting({ locations: [] })], CONTEXT);
    const { byName, expression } = readable(firstSent<UpdateCommand>(send));
    for (const field of ['description', 'descriptionHash', 'companyName', 'salary', 'postedAt']) {
      expect(byName, field).not.toHaveProperty(field);
    }
    expect(expression).not.toMatch(/REMOVE .*(description|salary)/);
    // No places in this list ("3 Locations"): keep the ones read before.
    expect(byName.locations).toEqual({ value: [], onlyIfMissing: true });
  });

  it('uses placeholders for every attribute name (several are reserved words)', async () => {
    const { c, send } = client();
    await repo(c).save(USER, [posting()], CONTEXT);
    const expression = firstSent<UpdateCommand>(send).input.UpdateExpression ?? '';
    const bare = expression
      .replace(/if_not_exists\(/g, '(')
      .replace(/\b(SET|ADD|REMOVE)\b/g, '')
      .match(/(^|[\s,(])[a-zA-Z]\w*/g);
    expect(bare).toBeNull();
  });

  it('counts created, updated, and unchanged jobs', async () => {
    const olds: (Record<string, unknown> | undefined)[] = [
      undefined, // new
      { type: 'job', contentHash: 'old' }, // changed
      { type: 'job', contentHash: 'h1' }, // same
      { type: 'job', contentHash: 'h1', descriptionHash: 'old' }, // description changed
      { type: 'job', contentHash: 'h1', descriptionHash: 'd1' }, // same description
    ];
    let call = 0;
    const { c } = client(() => ({ Attributes: olds[call++] }));
    const jobs = [
      posting({ jobId: '1' }),
      posting({ jobId: '2' }),
      posting({ jobId: '3' }),
      posting({ jobId: '4', description: 'x', descriptionHash: 'd1' }),
      posting({ jobId: '5', description: 'x', descriptionHash: 'd1' }),
    ];
    expect(await repo(c).save(USER, jobs, CONTEXT)).toEqual({
      found: 5,
      created: 1,
      updated: 2,
      madeHere: 1,
    });
  });

  it(`writes at most ${SAVE_CONCURRENCY} at a time, and every job once`, async () => {
    let inFlight = 0;
    let most = 0;
    const seen: string[] = [];
    const { c } = client(async (cmd) => {
      inFlight += 1;
      most = Math.max(most, inFlight);
      seen.push((cmd as UpdateCommand).input.Key?.jobId as string);
      await Promise.resolve();
      inFlight -= 1;
      return {};
    });
    const jobs = Array.from({ length: 45 }, (_, i) => posting({ jobId: String(i) }));
    await repo(c).save(USER, jobs, CONTEXT);
    expect(most).toBe(SAVE_CONCURRENCY);
    expect(seen.sort()).toEqual(jobs.map((j) => j.jobId).sort());
  });

  it('nothing to save sends nothing', async () => {
    const { c, send } = client();
    expect(await repo(c).save(USER, [], CONTEXT)).toEqual({ found: 0, created: 0, updated: 0 });
    expect(send).not.toHaveBeenCalled();
  });

  it('a failed write fails the save (the crawl retries; saving again is safe)', async () => {
    const { c } = client(() => {
      throw new Error('ProvisionedThroughputExceededException');
    });
    await expect(repo(c).save(USER, [posting()], CONTEXT)).rejects.toThrow();
  });
});

describe('JobRepository reads', () => {
  it('gets one job by its key', async () => {
    const { c, send } = client(() => ({ Item: { jobId: 'j1' } }));
    expect(await repo(c).get(USER, 'j1')).toEqual({ jobId: 'j1' });
    expect(firstSent<GetCommand>(send).input.Key).toEqual({
      userId: USER,
      jobId: 'j1',
    });
    expect(firstSent(send)).toBeInstanceOf(GetCommand);
  });

  it('lists one page and continues after a key', async () => {
    const { c, send } = client(() => ({
      Items: [{ jobId: 'j1' }],
      LastEvaluatedKey: { userId: USER, jobId: 'j1' },
    }));
    expect(await repo(c).list(USER, 20, 'j0')).toEqual({ items: [{ jobId: 'j1' }], next: 'j1' });
    const cmd = firstSent<QueryCommand>(send);
    expect(cmd).toBeInstanceOf(QueryCommand);
    expect(cmd.input).toMatchObject({
      Limit: 20,
      ExclusiveStartKey: { userId: USER, jobId: 'j0' },
      ExpressionAttributeValues: { ':u': USER },
    });
    expect(cmd.input).not.toHaveProperty('FilterExpression');
  });

  it('T08c: `shown` leaves out jobs the filter or the company limit hid', async () => {
    const { c, send } = client(() => ({ Items: [] }));
    await repo(c).list(USER, 20, undefined, 'shown');
    expect(firstSent<QueryCommand>(send).input).toMatchObject({
      FilterExpression:
        '(attribute_not_exists(#filter.#state) OR #filter.#state <> :dropped) AND (attribute_not_exists(#limitState) OR #limitState <> :over) AND attribute_not_exists(putAside)',
      ExpressionAttributeNames: {
        '#filter': 'filter',
        '#state': 'state',
        '#limitState': 'limitState',
      },
      ExpressionAttributeValues: { ':u': USER, ':dropped': 'not_relevant', ':over': 'over_limit' },
    });
  });
});

describe('JobRepository.save: an answer from the catalog (#374)', () => {
  it('writes only a job neither read nor closed after its read, and dates the content by it', async () => {
    const { c, send } = client();
    await repo(c).save(USER, [posting()], { ...CONTEXT, asOf: { readAt: '2026-09-29T09:00:00Z' } });
    const cmd = firstSent<UpdateCommand>(send);
    expect(cmd.input.ConditionExpression).toBe(
      'attribute_not_exists(userId) OR ((#lastReadAt <= :readAt OR (attribute_not_exists(#lastReadAt) AND #lastSeenAt <= :readAt)) AND (attribute_not_exists(#closedAt) OR #closedAt <= :readAt))',
    );
    expect(cmd.input.ExpressionAttributeValues?.[':readAt']).toBe('2026-09-29T09:00:00Z');
    expect(readable(cmd).byName.lastReadAt?.value).toBe('2026-09-29T09:00:00Z');
  });

  it('only creates with no read to weigh, and leaves a newer job as it is', async () => {
    const { c, send } = client(() => {
      throw Object.assign(new Error('newer'), { name: 'ConditionalCheckFailedException' });
    });
    const stats = await repo(c).save(USER, [posting()], { ...CONTEXT, asOf: {} });
    expect(stats).toEqual({ found: 1, created: 0, updated: 0 });
    const cmd = firstSent<UpdateCommand>(send);
    expect(cmd.input.ConditionExpression).toBe('attribute_not_exists(userId)');
    expect(readable(cmd).byName.lastReadAt).toBeUndefined();
    // No other write: not the expiry (a job with no origin has none to mark).
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('still marks its origin when a retry of the crawl that made it is refused', async () => {
    const { c, send } = client((cmd) => {
      if ((cmd as UpdateCommand).input.ConditionExpression === 'attribute_not_exists(userId)') {
        throw Object.assign(new Error('exists'), { name: 'ConditionalCheckFailedException' });
      }
      return {};
    });
    await repo(c).save(USER, [posting({ origin: 'catalog' })], { ...CONTEXT, asOf: {} });
    const origin = (send.mock.calls[1]?.[0] as UpdateCommand | undefined)?.input;
    expect(origin?.UpdateExpression).toBe('SET #origin = :origin');
    expect(origin?.ExpressionAttributeValues).toMatchObject({ ':crawl': CONTEXT.crawlId });
  });

  it('asks nothing of a crawl of the site, whose content is read now', async () => {
    const { c, send } = client();
    await repo(c).save(USER, [posting()], CONTEXT);
    const cmd = firstSent<UpdateCommand>(send);
    expect(cmd.input.ConditionExpression).toBeUndefined();
    expect(readable(cmd).byName.lastReadAt?.value).toBe(NOW.toISOString());
  });
});

describe('JobRepository.closeMissing: dated by a catalog read (#374)', () => {
  it("closes as of the catalog's read, and updates as of now", async () => {
    const { c, send } = client((cmd) => {
      const input = (cmd as UpdateCommand).input;
      if (input.UpdateExpression?.startsWith('DELETE')) {
        return { Attributes: { userId: USER, jobId: 'j', status: 'acted', companyKey: 'k' } };
      }
      return {};
    });
    const closed = await repo(c).closeMissing(USER, 'S1', ['j'], undefined, '2026-09-29T09:00:00Z');
    expect(closed).toEqual([{ jobId: 'j', companyKey: 'k' }]);
    const close = (send.mock.calls[1]?.[0] as UpdateCommand | undefined)?.input;
    expect(close?.ExpressionAttributeValues).toMatchObject({
      ':closedAt': '2026-09-29T09:00:00Z',
      ':now': NOW.toISOString(),
    });
  });
});

describe('JobRepository.sightings (#374)', () => {
  it('gives when each job was read (lastSeenAt before #374) and closed', async () => {
    const { c } = client(() => ({
      Responses: {
        Jobs: [
          { jobId: 'a', lastSeenAt: 's', lastReadAt: 'r', closedAt: 'c' },
          { jobId: 'b', lastSeenAt: 's' },
        ],
      },
    }));
    const found = await repo(c).sightings(USER, ['a', 'b', 'x']);
    expect(found).toEqual(
      new Map([
        ['a', { readAt: 'r', closedAt: 'c' }],
        ['b', { readAt: 's' }],
      ]),
    );
  });
});

describe('JobRepository.closeMissing (T07c)', () => {
  const named = (name: string) => Object.assign(new Error(name), { name });

  it('removes the source; closes a job no page lists any more', async () => {
    const { c, send } = client((cmd) => {
      const input = (cmd as UpdateCommand).input;
      // After removing the source: j1 has none left; j2 is still listed by another page.
      if (input.UpdateExpression?.startsWith('DELETE')) {
        return {
          Attributes:
            input.Key?.jobId === 'j1'
              ? { jobId: 'j1', companyKey: 'greenhouse:acme', status: 'new' }
              : { jobId: 'j2', sourceIds: new Set(['S2']) },
        };
      }
      return {};
    });
    expect(await repo(c).closeMissing(USER, 'S1', ['j1', 'j2'])).toEqual([
      { jobId: 'j1', companyKey: 'greenhouse:acme' },
    ]);
    const commands = send.mock.calls.map(([cmd]) => (cmd as UpdateCommand).input);
    const drops = commands.filter((i) => i.UpdateExpression?.startsWith('DELETE'));
    expect(drops.map((i) => i.Key?.jobId).sort()).toEqual(['j1', 'j2']);
    expect(drops[0]).toMatchObject({
      UpdateExpression: 'DELETE #sourceIds :source SET updatedAt = :now',
      ConditionExpression: 'attribute_exists(userId)',
      ExpressionAttributeValues: { ':source': new Set(['S1']) },
    });
    const closes = commands.filter((i) => i.UpdateExpression?.startsWith('SET #closedAt'));
    expect(closes).toHaveLength(1);
    expect(closes[0]).toMatchObject({
      Key: { userId: USER, jobId: 'j1' },
      // Not if another page listed it again meanwhile, or it is already closed.
      ConditionExpression: 'attribute_not_exists(#sourceIds) AND attribute_not_exists(#closedAt)',
      ExpressionAttributeValues: { ':now': NOW.toISOString() },
    });
  });

  it('a job already closed, gone, or listed again meanwhile is not counted', async () => {
    let n = 0;
    const { c } = client((cmd) => {
      const input = (cmd as UpdateCommand).input;
      n += 1;
      if (input.Key?.jobId === 'gone') throw named('ConditionalCheckFailedException');
      if (input.UpdateExpression?.startsWith('DELETE')) {
        return { Attributes: input.Key?.jobId === 'closed' ? { closedAt: 'x' } : {} };
      }
      // The close of `raced`: another crawl added a source back first.
      throw named('ConditionalCheckFailedException');
    });
    expect(await repo(c).closeMissing(USER, 'S1', ['gone', 'closed', 'raced'])).toEqual([]);
    expect(n).toBe(4);
  });

  it('other failures are not hidden', async () => {
    const { c } = client(() => {
      throw new Error('InternalServerError');
    });
    await expect(repo(c).closeMissing(USER, 'S1', ['j1'])).rejects.toThrow('InternalServerError');
  });

  it('nothing to close sends nothing', async () => {
    const { c, send } = client();
    expect(await repo(c).closeMissing(USER, 'S1', [])).toEqual([]);
    expect(send).not.toHaveBeenCalled();
  });

  it('T08c: a closed job the user never acted on expires; one they acted on is kept', async () => {
    const { c, send } = client((cmd) => {
      const input = (cmd as UpdateCommand).input;
      if (input.UpdateExpression?.startsWith('DELETE')) {
        const status = input.Key?.jobId === 'untouched' ? 'new' : 'applied';
        return { Attributes: { companyKey: 'greenhouse:acme', status } };
      }
      return {};
    });
    await repo(c).closeMissing(USER, 'S1', ['untouched', 'acted'], 1_800_000_000);
    const closes = send.mock.calls
      .map(([cmd]) => (cmd as UpdateCommand).input)
      .filter((i) => i.UpdateExpression?.startsWith('SET #closedAt'));
    const byJob = Object.fromEntries(closes.map((i) => [i.Key?.jobId, i]));
    expect(byJob.untouched).toMatchObject({
      // Kept sooner if it was already hidden.
      UpdateExpression:
        'SET #closedAt = :closedAt, updatedAt = :now, #ttl = if_not_exists(#ttl, :ttl)',
      ExpressionAttributeNames: { '#ttl': 'ttl' },
      ExpressionAttributeValues: { ':ttl': 1_800_000_000 },
    });
    expect(byJob.untouched?.ConditionExpression).toBe(
      'attribute_not_exists(#sourceIds) AND attribute_not_exists(#closedAt) AND #status = :new',
    );
    expect(byJob.acted?.UpdateExpression).toBe('SET #closedAt = :closedAt, updatedAt = :now');
    expect(byJob.acted?.ExpressionAttributeNames).not.toHaveProperty('#ttl');
  });
  it('#52: listed again or closed meanwhile: no second try', async () => {
    for (const old of [{ sourceIds: { SS: ['S2'] } }, { closedAt: { S: 'x' } }, undefined]) {
      const { c, send } = client((cmd) => {
        const input = (cmd as UpdateCommand).input;
        if (input.UpdateExpression?.startsWith('DELETE')) {
          return { Attributes: { companyKey: 'greenhouse:acme', status: 'new' } };
        }
        throw Object.assign(new Error('c'), {
          name: 'ConditionalCheckFailedException',
          ...(old ? { Item: old } : {}),
        });
      });
      expect(await repo(c).closeMissing(USER, 'S1', ['j1'], 1_800_000_000)).toEqual([]);
      expect(send).toHaveBeenCalledTimes(2);
    }
  });

  it('#52: applied between the two writes, it is closed without an expiry', async () => {
    const { c, send } = client((cmd) => {
      const input = (cmd as UpdateCommand).input;
      if (input.UpdateExpression?.startsWith('DELETE')) {
        return { Attributes: { companyKey: 'greenhouse:acme', status: 'new' } };
      }
      // The user applied meanwhile: the close with an expiry fails on `#status = :new`.
      if (input.ExpressionAttributeValues?.[':new'] === 'new') {
        expect(input.ReturnValuesOnConditionCheckFailure).toBe('ALL_OLD');
        throw Object.assign(new Error('c'), {
          name: 'ConditionalCheckFailedException',
          Item: { status: { S: 'applied' } },
        });
      }
      return {};
    });
    expect(await repo(c).closeMissing(USER, 'S1', ['j1'], 1_800_000_000)).toEqual([
      { jobId: 'j1', companyKey: 'greenhouse:acme' },
    ]);
    const closes = send.mock.calls
      .map(([cmd]) => (cmd as UpdateCommand).input)
      .filter((i) => i.UpdateExpression?.startsWith('SET #closedAt'));
    expect(closes.map((i) => i.UpdateExpression)).toEqual([
      'SET #closedAt = :closedAt, updatedAt = :now, #ttl = if_not_exists(#ttl, :ttl)',
      'SET #closedAt = :closedAt, updatedAt = :now',
    ]);
  });
});

describe('JobRepository.save: fit (T08c)', () => {
  const EXPIRES = 1_800_000_000;
  const filter = (state: 'candidate' | 'not_relevant') => ({
    state,
    roleIds: state === 'candidate' ? ['R1'] : [],
    reasons: [state === 'candidate' ? 'title_match' : 'title_no_match'],
    priority: 50,
    version: 1,
  });
  const saveOne = async (
    fit: NonNullable<JobPosting['fit']>,
    old: Record<string, unknown> = {},
  ) => {
    const { c, send } = client((cmd) =>
      (cmd as UpdateCommand).input.UpdateExpression?.startsWith('SET') ? { Attributes: old } : {},
    );
    await repo(c).save(USER, [posting({ fit })], { ...CONTEXT, expiresAt: EXPIRES });
    return { first: readable(firstSent<UpdateCommand>(send)), send };
  };

  it('a shown job stores the verdict and never expires', async () => {
    const { first } = await saveOne({ filter: filter('candidate'), limitState: 'counted' });
    expect(first.byName.filter?.value).toEqual(filter('candidate'));
    expect(first.byName.limitState?.value).toBe('counted');
    expect(first.byName).not.toHaveProperty('ttl');
    expect(first.expression).toMatch(/REMOVE #closedAt, #ttl$/);
  });

  it('a dropped job expires 7 days after it was first hidden (not after every crawl)', async () => {
    const { first } = await saveOne({ filter: filter('not_relevant') });
    expect(first.byName.ttl).toEqual({ value: EXPIRES, onlyIfMissing: true });
    // Not a candidate: not ranked for its company.
    expect(first.expression).toMatch(/REMOVE #closedAt, #limitState$/);
  });

  it('a job over its company limit is hidden and expires too', async () => {
    const { first } = await saveOne({ filter: filter('candidate'), limitState: 'over_limit' });
    expect(first.byName.limitState?.value).toBe('over_limit');
    expect(first.byName.ttl).toEqual({ value: EXPIRES, onlyIfMissing: true });
  });

  it('a hidden job the user acted on keeps no expiry (their history)', async () => {
    const { send } = await saveOne(
      { filter: filter('not_relevant') },
      { type: 'job', status: 'applied' },
    );
    expect(send).toHaveBeenCalledTimes(2);
    const fix = (send.mock.calls[1]?.[0] as UpdateCommand | undefined)?.input;
    expect(fix).toMatchObject({
      UpdateExpression: 'REMOVE #ttl',
      ConditionExpression:
        'attribute_exists(userId) AND (#status <> :new OR (attribute_exists(putAside) AND attribute_not_exists(closedAt)))',
    });
  });

  it('an untouched hidden job needs no second write', async () => {
    const { send } = await saveOne(
      { filter: filter('not_relevant') },
      { type: 'job', status: 'new' },
    );
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('JobRepository.markOverLimit (T08c)', () => {
  const named = (name: string) => Object.assign(new Error(name), { name });

  it('hides and expires untouched jobs; acted-on ones are hidden without expiry; gone ones skipped', async () => {
    const { c, send } = client((cmd) => {
      const input = (cmd as UpdateCommand).input;
      const withTtl = input.UpdateExpression?.includes('#ttl');
      if (input.Key?.jobId === 'acted' && withTtl) throw named('ConditionalCheckFailedException');
      if (input.Key?.jobId === 'gone') throw named('ConditionalCheckFailedException');
      return {};
    });
    await repo(c).markOverLimit(USER, ['untouched', 'acted', 'gone'], 1_800_000_000);
    const inputs = send.mock.calls.map(([cmd]) => (cmd as UpdateCommand).input);
    expect(inputs.filter((i) => i.Key?.jobId === 'untouched')).toEqual([
      expect.objectContaining({
        UpdateExpression:
          'SET #limitState = :v0, updatedAt = :now, #ttl = if_not_exists(#ttl, :ttl)',
        ConditionExpression:
          'attribute_exists(userId) AND #status = :new AND attribute_not_exists(putAside)',
        ExpressionAttributeValues: expect.objectContaining({ ':v0': 'over_limit' }),
      }),
    ]);
    expect(inputs.filter((i) => i.Key?.jobId === 'acted').map((i) => i.UpdateExpression)).toEqual([
      'SET #limitState = :v0, updatedAt = :now, #ttl = if_not_exists(#ttl, :ttl)',
      'SET #limitState = :v0, updatedAt = :now',
    ]);
    expect(inputs.filter((i) => i.Key?.jobId === 'gone')).toHaveLength(2);
  });

  it('other failures are not hidden', async () => {
    const { c } = client(() => {
      throw new Error('InternalServerError');
    });
    await expect(repo(c).markOverLimit(USER, ['j1'], 1)).rejects.toThrow('InternalServerError');
  });
});

describe('JobRepository.applyRelevance (T08d)', () => {
  it('hides low scores as not relevant, ranks the rest, and expires only hidden untouched jobs', async () => {
    const { c, send } = client();
    await repo(c).applyRelevance(
      USER,
      [
        { jobId: 'low', hide: { reasons: ['title_match', 'llm_low_score'] } },
        { jobId: 'shown', limitState: 'counted' },
        { jobId: 'over', limitState: 'over_limit' },
      ],
      1_800_000_000,
    );
    const byJob = new Map(
      send.mock.calls.map(([cmd]) => [
        (cmd as UpdateCommand).input.Key?.jobId,
        (cmd as UpdateCommand).input,
      ]),
    );
    expect(byJob.get('low')).toMatchObject({
      UpdateExpression:
        'SET #filter.#state = :v0, #filter.#reasons = :v1, updatedAt = :now, #ttl = if_not_exists(#ttl, :ttl) REMOVE #limitState',
      ConditionExpression:
        'attribute_exists(userId) AND #status = :new AND attribute_not_exists(putAside)',
      ExpressionAttributeValues: expect.objectContaining({
        ':v0': 'not_relevant',
        ':v1': ['title_match', 'llm_low_score'],
        ':ttl': 1_800_000_000,
      }),
    });
    expect(byJob.get('shown')).toMatchObject({
      UpdateExpression: 'SET #limitState = :v0, updatedAt = :now REMOVE #ttl',
      ConditionExpression: 'attribute_exists(userId)',
      ExpressionAttributeValues: expect.objectContaining({ ':v0': 'counted' }),
    });
    expect(byJob.get('over')?.UpdateExpression).toBe(
      'SET #limitState = :v0, updatedAt = :now, #ttl = if_not_exists(#ttl, :ttl)',
    );
    expect(send).toHaveBeenCalledTimes(3);
  });
});

describe('JobRepository.getMany (T08d)', () => {
  it('reads consistently in chunks of 100 and reads unprocessed keys again', async () => {
    let first = true;
    const { c, send } = client((cmd) => {
      const req = (
        cmd as { input: { RequestItems: Record<string, { Keys: { jobId: string }[] }> } }
      ).input.RequestItems.Jobs as { Keys: { jobId: string }[]; ConsistentRead: boolean };
      expect(req.ConsistentRead).toBe(true);
      const keys = req.Keys;
      if (first) {
        first = false;
        // Throttled: the last key comes back unprocessed.
        return {
          Responses: { Jobs: keys.slice(0, -1).map((k) => ({ jobId: k.jobId })) },
          UnprocessedKeys: { Jobs: { Keys: keys.slice(-1) } },
        };
      }
      // `missing` does not exist.
      return {
        Responses: {
          Jobs: keys.filter((k) => k.jobId !== 'missing').map((k) => ({ jobId: k.jobId })),
        },
      };
    });
    const ids = [...Array.from({ length: 101 }, (_, i) => `j${i}`), 'missing'];
    const jobs = await repo(c).getMany(USER, ids);
    expect(jobs.map((j) => j.jobId).sort()).toEqual(ids.filter((id) => id !== 'missing').sort());
    expect(send).toHaveBeenCalledTimes(3);
  });
});

describe('JobRepository.withDescription (T08d3)', () => {
  it('reads only the ID and the description hash, and returns the jobs that have one', async () => {
    const { c, send } = client(() => ({
      Responses: { Jobs: [{ jobId: 'a', descriptionHash: 'h' }, { jobId: 'b' }] },
    }));
    expect([...(await repo(c).withDescription(USER, ['a', 'b', 'missing']))]).toEqual(['a']);
    const sent = send.mock.calls[0]?.[0] as
      | { input: { RequestItems: Record<string, unknown> } }
      | undefined;
    const req = sent?.input.RequestItems.Jobs;
    expect(req).toMatchObject({ ProjectionExpression: 'jobId, descriptionHash' });
    expect(req).not.toHaveProperty('ConsistentRead');
  });
});

describe('JobRepository.getSummaries (#49)', () => {
  it('reads only the summary fields, every name aliased, strongly consistent', async () => {
    const { c, send } = client(() => ({
      Responses: { Jobs: [{ jobId: 'a', title: 'A', status: 'new', ttl: 1 }] },
    }));
    expect(await repo(c).getSummaries(USER, ['a', 'missing'])).toEqual([
      { jobId: 'a', title: 'A', status: 'new', ttl: 1 },
    ]);
    const sent = send.mock.calls[0]?.[0] as
      | { input: { RequestItems: Record<string, Record<string, unknown>> } }
      | undefined;
    const req = sent?.input.RequestItems.Jobs ?? {};
    expect(req).toMatchObject({ ConsistentRead: true });
    const names = req.ExpressionAttributeNames as Record<string, string>;
    // Reserved words (status, ttl, filter) are safe only through names; never the description.
    expect(Object.values(names).sort()).toEqual([...SUMMARY_FIELDS].sort());
    expect(Object.values(names)).not.toContain('description');
    expect(String(req.ProjectionExpression).split(', ').sort()).toEqual(Object.keys(names).sort());
  });
});

describe('JobRepository.closeGone (T08d3)', () => {
  const failed = () => Object.assign(new Error('c'), { name: 'ConditionalCheckFailedException' });

  it('closes an open job, and an untouched one expires', async () => {
    const { c, send } = client((cmd) =>
      (cmd as UpdateCommand).input.ReturnValues
        ? { Attributes: { jobId: 'a', companyKey: 'greenhouse:acme', status: 'new' } }
        : {},
    );
    expect(await repo(c).closeGone(USER, ['a'], 123)).toEqual([
      { jobId: 'a', companyKey: 'greenhouse:acme' },
    ]);
    const [close, expire] = send.mock.calls.map((call) => (call[0] as UpdateCommand).input);
    expect(close).toMatchObject({
      UpdateExpression: 'SET #closedAt = :now, updatedAt = :now',
      ConditionExpression: 'attribute_exists(userId) AND attribute_not_exists(#closedAt)',
    });
    expect(expire).toMatchObject({
      UpdateExpression: 'SET #ttl = if_not_exists(#ttl, :ttl)',
      ExpressionAttributeValues: expect.objectContaining({ ':ttl': 123 }),
    });
  });

  it('a job the user acted on is kept; a missing or closed one is skipped', async () => {
    const { c, send } = client((cmd) => {
      const key = (cmd as UpdateCommand).input.Key?.jobId;
      if (key === 'missing') throw failed();
      return { Attributes: { jobId: key, companyKey: 'k', status: 'shortlisted' } };
    });
    expect(await repo(c).closeGone(USER, ['kept', 'missing'], 123)).toEqual([
      { jobId: 'kept', companyKey: 'k' },
    ]);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('other errors are thrown', async () => {
    const { c } = client(() => {
      throw new Error('throttled');
    });
    await expect(repo(c).closeGone(USER, ['a'], 123)).rejects.toThrow('throttled');
  });
});

describe('JobRepository.setStage (#52)', () => {
  const J = 'a'.repeat(32);
  const audit = {
    table: 'Audit',
    entry: {
      auditId: 'A1',
      name: 'job.stage_changed',
      entity: { type: 'job', id: J },
      actor: 'user' as const,
      summary: 's',
    },
  };
  const cancelled = (code: string) =>
    Object.assign(new Error('cancelled'), {
      name: 'TransactionCanceledException',
      CancellationReasons: [{ Code: code }, { Code: 'None' }],
    });
  /** Answers reads from `items` in turn; the transaction with `write`. */
  function store(
    items: (Record<string, unknown> | undefined)[],
    write: () => unknown = () => ({}),
  ) {
    let read = 0;
    return client((cmd) => {
      if (cmd instanceof GetCommand) {
        expect(cmd.input.ConsistentRead).toBe(true);
        return { Item: items[Math.min(read++, items.length - 1)] };
      }
      if (cmd instanceof TransactWriteCommand) return write();
      throw new Error('unexpected command');
    });
  }
  const update = (send: ReturnType<typeof client>['send']) => {
    const tx = send.mock.calls.map((c) => c[0]).find((c) => c instanceof TransactWriteCommand) as
      | TransactWriteCommand
      | undefined;
    return tx?.input.TransactItems?.[0]?.Update;
  };

  it('applying records when, the tailored résumé it had, and never expires the job', async () => {
    const { c, send } = store([
      { jobId: J, status: 'new', ttl: 5, materials: { resumeDocumentId: 'R1' } },
    ]);
    const r = await repo(c).setStage(
      USER,
      J,
      { stage: 'applied', from: 'new' },
      audit,
      async () => 999,
    );
    // The saved job is the one read plus this change: no read back.
    const at = NOW.toISOString();
    expect(r).toEqual({
      kind: 'ok',
      job: {
        jobId: J,
        status: 'applied',
        materials: { resumeDocumentId: 'R1' },
        stageAt: at,
        updatedAt: at,
        appliedAt: at,
        appliedResumeId: 'R1',
      },
    });
    expect(send.mock.calls.filter((c) => c[0] instanceof GetCommand)).toHaveLength(1);
    const u = update(send);
    expect(u?.UpdateExpression).toBe(
      'SET #status = :stage, stageAt = :now, updatedAt = :now, appliedAt = :now, appliedResumeId = :resume REMOVE #ttl, putAside',
    );
    expect(u?.ConditionExpression).toBe(
      'attribute_exists(userId) AND #status = :from AND attribute_not_exists(appliedResumeId) AND attribute_not_exists(appliedCoverLetterId) AND attribute_not_exists(followUp) AND attribute_not_exists(note)',
    );
    expect(u?.ExpressionAttributeValues).toEqual({
      ':stage': 'applied',
      ':from': 'new',
      ':now': NOW.toISOString(),
      ':resume': 'R1',
    });
    const tx = send.mock.calls
      .map((c) => c[0])
      .find((c) => c instanceof TransactWriteCommand) as TransactWriteCommand;
    expect(tx.input.TransactItems?.[1]?.Put?.Item).toMatchObject({
      userId: USER,
      name: 'job.stage_changed',
    });
  });

  it('#236: an agent’s change puts its grant guard last; a failed guard is GrantGuardError', async () => {
    const guard = grantGuard('Grants', {
      userId: USER,
      platform: 'claude',
      grantId: 'G',
      version: 1,
    });
    const job = { jobId: J, status: 'new' };
    const ok = store([job]);
    await repo(ok.c).setStage(
      USER,
      J,
      { stage: 'applied', from: 'new' },
      audit,
      async () => 9,
      undefined,
      guard,
    );
    const tx = ok.send.mock.calls
      .map((c) => c[0])
      .find((c) => c instanceof TransactWriteCommand) as TransactWriteCommand;
    expect(tx.input.TransactItems?.at(-1)).toBe(guard);
    expect(tx.input.TransactItems?.[0]?.Update?.TableName).toBeDefined();

    const revoked = store([job], () => {
      throw Object.assign(new Error('cancelled'), {
        name: 'TransactionCanceledException',
        CancellationReasons: [
          { Code: 'None' },
          { Code: 'None' },
          { Code: 'ConditionalCheckFailed' },
        ],
      });
    });
    await expect(
      repo(revoked.c).setStage(
        USER,
        J,
        { stage: 'applied', from: 'new' },
        audit,
        async () => 9,
        undefined,
        guard,
      ),
    ).rejects.toBeInstanceOf(GrantGuardError);
  });

  it('#248: a side item (the streak) goes before the guard; its failed condition reads again', async () => {
    const guard = grantGuard('Grants', {
      userId: USER,
      platform: 'claude',
      grantId: 'G',
      version: 1,
    });
    const job = { jobId: J, status: 'new', materials: { resumeDocumentId: 'R1' } };
    let tries = 0;
    const { c, send } = store([job], () => {
      if (tries++ > 0) return {};
      throw Object.assign(new Error('cancelled'), {
        name: 'TransactionCanceledException',
        CancellationReasons: [
          { Code: 'None' },
          { Code: 'None' },
          { Code: 'ConditionalCheckFailed' },
          { Code: 'None' },
        ],
      });
    });
    const side = vi.fn(async (_before: unknown, after: { appliedResumeId?: string }) => ({
      Put: { TableName: 'Usage', Item: { resume: after.appliedResumeId } },
    }));
    const r = await repo(c).setStage(
      USER,
      J,
      { stage: 'applied', from: 'new' },
      audit,
      async () => 9,
      undefined,
      guard,
      undefined,
      side,
    );
    expect(r.kind).toBe('ok');
    expect(side).toHaveBeenCalledTimes(2);
    // Built from the job as it will be saved.
    expect(side.mock.calls[0]?.[1]).toMatchObject({ status: 'applied', appliedResumeId: 'R1' });
    const txs = send.mock.calls.map((x) => x[0]).filter((x) => x instanceof TransactWriteCommand);
    const items = (txs[1] as TransactWriteCommand).input.TransactItems;
    expect(items?.at(-2)?.Put?.TableName).toBe('Usage');
    expect(items?.at(-1)).toBe(guard);
  });

  it('#555: a follow-up saved between the read and the write is read again, never lost unseen', async () => {
    const job = { jobId: J, status: 'applied', appliedAt: NOW.toISOString() };
    const followUp = { contact: { name: 'Robin' }, savedAt: '2026-10-10T11:59:59.000Z' };
    let writes = 0;
    const { c, send } = client((cmd) => {
      if (cmd instanceof GetCommand) return { Item: writes === 0 ? job : { ...job, followUp } };
      if (cmd instanceof TransactWriteCommand) {
        writes += 1;
        // As DynamoDB answers: only a write that checks the follow-up as read is refused.
        const condition = cmd.input.TransactItems?.[0]?.Update?.ConditionExpression ?? '';
        if (writes === 1 && condition.includes('attribute_not_exists(followUp)')) {
          throw Object.assign(new Error('cancelled'), {
            name: 'TransactionCanceledException',
            CancellationReasons: [{ Code: 'ConditionalCheckFailed' }, { Code: 'None' }],
          });
        }
        return {};
      }
      throw new Error('unexpected command');
    });
    const change = { stage: 'interviewing', from: 'applied' } as const;
    const r = await repo(c).setStage(USER, J, change, audit, async () => 999);
    expect(r).toMatchObject({ kind: 'ok', job: { status: 'interviewing', followUp } });
    const last = send.mock.calls.map((x) => x[0]).filter((x) => x instanceof TransactWriteCommand);
    expect(last).toHaveLength(2);
    expect(
      (last[1] as TransactWriteCommand).input.TransactItems?.[0]?.Update?.ExpressionAttributeValues,
    ).toMatchObject({ ':wasFollowUp': followUp.savedAt });
  });

  it('#1021: nor is a note saved meanwhile lost, and an undo removes the one it read', async () => {
    const job = { jobId: J, status: 'applied', appliedAt: NOW.toISOString() };
    const note = { text: 'Two more rounds', savedAt: '2026-10-10T11:59:59.000Z' };
    let writes = 0;
    const { c, send } = client((cmd) => {
      if (cmd instanceof GetCommand) return { Item: writes === 0 ? job : { ...job, note } };
      if (cmd instanceof TransactWriteCommand) {
        writes += 1;
        const condition = cmd.input.TransactItems?.[0]?.Update?.ConditionExpression ?? '';
        if (writes === 1 && condition.includes('attribute_not_exists(note)')) {
          throw Object.assign(new Error('cancelled'), {
            name: 'TransactionCanceledException',
            CancellationReasons: [{ Code: 'ConditionalCheckFailed' }, { Code: 'None' }],
          });
        }
        return {};
      }
      throw new Error('unexpected command');
    });
    const r = await repo(c).setStage(
      USER,
      J,
      { stage: 'interviewing', from: 'applied' },
      audit,
      async () => 999,
    );
    expect(r).toMatchObject({ kind: 'ok', job: { status: 'interviewing', note } });
    const updates = () =>
      send.mock.calls
        .map((x) => x[0])
        .filter((x) => x instanceof TransactWriteCommand)
        .map((x) => (x as TransactWriteCommand).input.TransactItems?.[0]?.Update);
    expect(updates()).toHaveLength(2);
    expect(updates()[1]?.ExpressionAttributeValues).toMatchObject({ ':wasNote': note.savedAt });

    const undone = await repo(c).setStage(
      USER,
      J,
      { stage: 'new', from: 'applied' },
      audit,
      async () => 999,
    );
    expect(undone).toMatchObject({ kind: 'ok', job: { status: 'new' } });
    expect(undone.kind === 'ok' && undone.job).not.toHaveProperty('note');
    expect(updates()[2]?.ConditionExpression).toContain('note.savedAt = :wasNote');
    expect(updates()[2]?.UpdateExpression).toMatch(/REMOVE .*, note\b/);
  });

  it('tries again when something but the stage changed meanwhile (#125: what it was sent with)', async () => {
    let tries = 0;
    const { c, send } = store(
      [
        { jobId: J, status: 'applied', appliedResumeId: 'R1' },
        { jobId: J, status: 'applied', appliedResumeId: 'R2' },
      ],
      () => {
        if (tries++ > 0) return {};
        throw cancelled('ConditionalCheckFailed');
      },
    );
    const r = await repo(c).setStage(
      USER,
      J,
      { stage: 'interviewing', from: 'applied' },
      audit,
      async () => 9,
    );
    // Written on the job as it is now: never a 409 for a stage that didn't move.
    expect(r).toMatchObject({ kind: 'ok', job: { status: 'interviewing', appliedResumeId: 'R2' } });
    expect(send.mock.calls.filter((x) => x[0] instanceof TransactWriteCommand)).toHaveLength(2);
  });

  describe('marking the versions it records (#125)', () => {
    const marked = (c: DynamoDBDocumentClient) =>
      new JobRepository(c, 'Jobs', () => NOW, { documentsTable: 'Documents' });
    const transactions = (send: ReturnType<typeof client>['send']) =>
      send.mock.calls
        .map((x) => x[0])
        .filter((x): x is TransactWriteCommand => x instanceof TransactWriteCommand);
    const mark = (documentId: string, op: 'ADD' | 'DELETE') => ({
      Update: {
        TableName: 'Documents',
        Key: { userId: USER, documentId },
        UpdateExpression: `${op} appliedJobIds :job`,
        ConditionExpression: 'attribute_exists(documentId) AND attribute_not_exists(pruningAt)',
        ExpressionAttributeValues: { ':job': new Set([J]) },
      },
    });
    const job = {
      jobId: J,
      status: 'new',
      companyKey: 'greenhouse:acme',
      materials: { resumeDocumentId: 'R1', coverLetterDocumentId: 'L1' },
    };

    it('applying records the résumé and cover letter and marks both, after the guard', async () => {
      const { c, send } = store([job]);
      const guardItem = { Put: { TableName: 'Usage', Item: { sk: 'APPLIED#greenhouse:acme' } } };
      const r = await marked(c).setStage(
        USER,
        J,
        { stage: 'applied', from: 'new' },
        audit,
        async () => 9,
        { check: async () => ({ items: [guardItem] }) },
      );
      expect(r).toMatchObject({
        kind: 'ok',
        job: { appliedResumeId: 'R1', appliedCoverLetterId: 'L1' },
      });
      const [tx] = transactions(send);
      const items = tx?.input.TransactItems ?? [];
      expect(items[0]?.Update?.UpdateExpression).toBe(
        'SET #status = :stage, stageAt = :now, updatedAt = :now, appliedAt = :now, appliedResumeId = :resume, appliedCoverLetterId = :letter REMOVE #ttl, putAside',
      );
      expect(items[0]?.Update?.ExpressionAttributeValues).toMatchObject({
        ':resume': 'R1',
        ':letter': 'L1',
      });
      expect(items[2]).toEqual(guardItem);
      expect(items.slice(3)).toEqual([mark('R1', 'ADD'), mark('L1', 'ADD')]);
    });

    it('a version pruned between the read and the write is left out on the next try', async () => {
      let tries = 0;
      const { c, send } = store([job], () => {
        if (tries++ > 0) return {};
        // Job, audit, then the two marks (no guard): the résumé's mark found no version.
        throw Object.assign(new Error('cancelled'), {
          name: 'TransactionCanceledException',
          CancellationReasons: [
            { Code: 'None' },
            { Code: 'None' },
            { Code: 'ConditionalCheckFailed' },
            { Code: 'None' },
          ],
        });
      });
      const r = await marked(c).setStage(
        USER,
        J,
        { stage: 'applied', from: 'new' },
        audit,
        async () => 9,
      );
      expect(r.kind).toBe('ok');
      if (r.kind !== 'ok') return;
      expect(r.job.appliedResumeId).toBeUndefined();
      expect(r.job.appliedCoverLetterId).toBe('L1');
      const [, second] = transactions(send);
      const items = second?.input.TransactItems ?? [];
      expect(items[0]?.Update?.UpdateExpression).not.toContain('appliedResumeId');
      expect(items.slice(2)).toEqual([mark('L1', 'ADD')]);
    });

    it('a version gone does not use up a cooldown try', async () => {
      const reasons = (...codes: string[]) =>
        Object.assign(new Error('cancelled'), {
          name: 'TransactionCanceledException',
          CancellationReasons: codes.map((Code) => ({ Code })),
        });
      const guardItem = { Put: { TableName: 'Usage', Item: { sk: 'APPLIED#greenhouse:acme' } } };
      const C = 'ConditionalCheckFailed';
      // Job, audit, guard, résumé mark, letter mark.
      const answers = [
        reasons('None', 'None', C, 'None', 'None'),
        reasons('None', 'None', 'None', C, 'None'),
        reasons('None', 'None', C, 'None'),
        reasons('None', 'None', 'None', C),
      ];
      const { c, send } = store([job], () => {
        const next = answers.shift();
        if (next) throw next;
        return {};
      });
      const r = await marked(c).setStage(
        USER,
        J,
        { stage: 'applied', from: 'new' },
        audit,
        async () => 9,
        { check: async () => ({ items: [guardItem] }) },
      );
      // 2 cooldown races (under the 3 tries) and both versions pruned meanwhile: still applied.
      expect(r).toMatchObject({ kind: 'ok', job: { status: 'applied' } });
      if (r.kind !== 'ok') return;
      expect(r.job).not.toHaveProperty('appliedResumeId');
      expect(r.job).not.toHaveProperty('appliedCoverLetterId');
      expect(transactions(send)).toHaveLength(5);
      expect(transactions(send)[4]?.input.TransactItems).toHaveLength(3);
    });

    it('gives up (busy) when the versions keep changing and going', async () => {
      // Each read finds a new résumé (another run linked it), pruned before the write.
      const reads = Array.from({ length: 10 }, (_, i) => ({
        jobId: J,
        status: 'new',
        materials: { resumeDocumentId: `R${i}` },
      }));
      const { c, send } = store(reads, () => {
        throw Object.assign(new Error('cancelled'), {
          name: 'TransactionCanceledException',
          CancellationReasons: [
            { Code: 'None' },
            { Code: 'None' },
            { Code: 'ConditionalCheckFailed' },
          ],
        });
      });
      await expect(
        marked(c).setStage(USER, J, { stage: 'applied', from: 'new' }, audit, async () => 9),
      ).rejects.toThrow(ConcurrentUpdateError);
      expect(transactions(send)).toHaveLength(STAGE_GUARD_ATTEMPTS + 2);
    });

    it('undoing an apply removes both and lets the versions go', async () => {
      const { c, send } = store([
        { ...job, status: 'applied', appliedResumeId: 'R1', appliedCoverLetterId: 'L1' },
      ]);
      const r = await marked(c).setStage(
        USER,
        J,
        { stage: 'new', from: 'applied' },
        audit,
        async () => 9,
      );
      expect(r.kind).toBe('ok');
      if (r.kind !== 'ok') return;
      expect(r.job).not.toHaveProperty('appliedResumeId');
      expect(r.job).not.toHaveProperty('appliedCoverLetterId');
      const [tx] = transactions(send);
      const items = tx?.input.TransactItems ?? [];
      expect(items[0]?.Update?.UpdateExpression).toBe(
        'SET #status = :stage, stageAt = :now, updatedAt = :now REMOVE appliedAt, appliedResumeId, appliedCoverLetterId, appliedPacket, followUp, note',
      );
      expect(items.slice(2)).toEqual([mark('R1', 'DELETE'), mark('L1', 'DELETE')]);
      // Only the versions as read: a change to what it was sent with meanwhile is a conflict.
      expect(items[0]?.Update?.ConditionExpression).toContain(
        'appliedResumeId = :wasResume AND appliedCoverLetterId = :wasLetter',
      );
      expect(items[0]?.Update?.ExpressionAttributeValues).toMatchObject({
        ':wasResume': 'R1',
        ':wasLetter': 'L1',
      });
    });

    it('a later stage marks nothing; a job with no versions marks nothing', async () => {
      const later = store([{ ...job, status: 'applied', appliedResumeId: 'R1' }]);
      await marked(later.c).setStage(
        USER,
        J,
        { stage: 'interviewing', from: 'applied' },
        audit,
        async () => 9,
      );
      expect(transactions(later.send)[0]?.input.TransactItems).toHaveLength(2);
      const bare = store([{ jobId: J, status: 'new' }]);
      await marked(bare.c).setStage(
        USER,
        J,
        { stage: 'applied', from: 'new' },
        audit,
        async () => 9,
      );
      expect(transactions(bare.send)[0]?.input.TransactItems).toHaveLength(2);
    });
  });

  describe('with the company cooldown (PR E)', () => {
    const guardItem = { Put: { TableName: 'Usage', Item: { sk: 'APPLIED#greenhouse:acme' } } };
    const guard = (checks: StageGuardCheck[]) => {
      let n = 0;
      return {
        check: vi.fn(async () => checks[Math.min(n++, checks.length - 1)] as StageGuardCheck),
      };
    };
    const job = { jobId: J, status: 'new', companyKey: 'greenhouse:acme' };
    const codes = (...c: string[]) =>
      Object.assign(new Error('cancelled'), {
        name: 'TransactionCanceledException',
        CancellationReasons: c.map((Code) => ({ Code })),
      });

    it('writes the guard item last in the same transaction, with the time it records', async () => {
      const { c, send } = store([job]);
      const g = guard([{ items: [guardItem] }]);
      const r = await repo(c).setStage(
        USER,
        J,
        { stage: 'applied', from: 'new' },
        audit,
        async () => 9,
        g,
      );
      expect(r.kind).toBe('ok');
      expect(g.check).toHaveBeenCalledWith(job, { stage: 'applied', from: 'new' }, NOW);
      const tx = send.mock.calls
        .map((x) => x[0])
        .find((x) => x instanceof TransactWriteCommand) as TransactWriteCommand;
      expect(tx.input.TransactItems?.map((i) => Object.keys(i)[0])).toEqual([
        'Update',
        'Put',
        'Put',
      ]);
      expect(tx.input.TransactItems?.[2]).toBe(guardItem);
      // A crawled job's match is not part of the condition.
      const update = tx.input.TransactItems?.[0]?.Update;
      expect(update?.ConditionExpression).not.toContain('#catalogRef');
    });

    it('#518: a brought job’s two items, written while its match is as read', async () => {
      const transactions = (send: ReturnType<typeof client>['send']) =>
        send.mock.calls
          .map((x) => x[0])
          .filter((x): x is TransactWriteCommand => x instanceof TransactWriteCommand);
      const ref = { boardKey: 'greenhouse:acme', jobId: 'catalog-1' };
      const brought = { jobId: J, status: 'new', companyKey: 'name:acme', origin: 'pasted' };
      const board = { Put: { TableName: 'Usage', Item: { sk: 'APPLIED#name:acme' } } };
      const apply = { stage: 'applied', from: 'new' } as const;
      const matched = store([{ ...brought, catalogRef: ref }]);
      await repo(matched.c).setStage(
        USER,
        J,
        apply,
        audit,
        async () => 9,
        guard([{ items: [guardItem, board] }]),
      );
      const tx = transactions(matched.send)[0];
      expect(tx?.input.TransactItems?.slice(2)).toEqual([guardItem, board]);
      const update = tx?.input.TransactItems?.[0]?.Update;
      expect(update?.ConditionExpression).toContain(
        '#catalogRef.#refBoard = :wasBoard AND #catalogRef.#refJob = :wasJob',
      );
      expect(update?.ExpressionAttributeValues).toMatchObject({
        ':wasBoard': 'greenhouse:acme',
        ':wasJob': 'catalog-1',
      });
      // Not matched when read: no board item, so no condition on the match.
      const bare = store([brought]);
      await repo(bare.c).setStage(
        USER,
        J,
        apply,
        audit,
        async () => 9,
        guard([{ items: [guardItem] }]),
      );
      expect(
        transactions(bare.send)[0]?.input.TransactItems?.[0]?.Update?.ConditionExpression,
      ).not.toContain('#catalogRef');
    });

    /**
     * #518: the stage change with the real cooldown guard, its items in a fake `usage` table (each
     * Put checked at its version), and the job's own condition failed on demand.
     */
    function withUsage(jobs: Record<string, unknown>[], jobFails = 0) {
      const usage = fakeTable();
      const cooldown = new CompanyApplicationsRepository(usage.client, 'Usage');
      let read = 0;
      let failing = jobFails;
      const { c, send } = client(async (cmd) => {
        if (cmd instanceof GetCommand && cmd.input.TableName === 'Jobs') {
          return { Item: jobs[Math.min(read++, jobs.length - 1)] };
        }
        if (cmd instanceof GetCommand) return usage.client.send(cmd);
        if (cmd instanceof TransactWriteCommand) {
          const all = cmd.input.TransactItems ?? [];
          if (failing-- > 0)
            throw codes('ConditionalCheckFailed', ...all.slice(1).map(() => 'None'));
          const own = all.filter((item) => item.Put?.TableName === 'Usage');
          try {
            await usage.client.send(new TransactWriteCommand({ TransactItems: own }));
          } catch (error) {
            const reasons = (error as { CancellationReasons: { Code: string }[] })
              .CancellationReasons;
            let k = 0;
            throw codes(
              ...all.map((item) =>
                item.Put?.TableName === 'Usage' ? String(reasons[k++]?.Code) : 'None',
              ),
            );
          }
          return {};
        }
        throw new Error('unexpected command');
      });
      return { c, send, usage, guard: cooldown.guard(USER, async () => ({ limit: 3, days: 30 })) };
    }
    const matchedTo = (boardKey: string) => ({
      jobId: J,
      status: 'new',
      companyKey: 'name:acme',
      origin: 'pasted',
      catalogRef: { boardKey, jobId: 'catalog-1' },
    });

    it('#518: a board item changed meanwhile: guard-changed, read again, then written', async () => {
      const { c, usage, guard: g } = withUsage([matchedTo('greenhouse:acme')]);
      // Another apply at the board lands between this one's read and its write.
      usage.hooks.beforePut = () => {
        delete usage.hooks.beforePut;
        usage.items.set(`${USER}|APPLIED#greenhouse:acme`, {
          userId: USER,
          sk: 'APPLIED#greenhouse:acme',
          applied: { crawled: NOW.toISOString() },
          version: 1,
        });
      };
      const r = await repo(c).setStage(
        USER,
        J,
        { stage: 'applied', from: 'new' },
        audit,
        async () => 9,
        g,
      );
      expect(r.kind).toBe('ok');
      expect(usage.items.get(`${USER}|APPLIED#greenhouse:acme`)).toMatchObject({
        applied: { crawled: NOW.toISOString(), [J]: NOW.toISOString() },
        version: 2,
      });
      expect(usage.items.get(`${USER}|APPLIED#name:acme`)?.applied).toEqual({
        [J]: NOW.toISOString(),
      });
    });

    it('#518: a match changed between the read and the write: read again, the new board written', async () => {
      // The first write fails on the job's own condition (its match moved); read again, it is
      // matched to Lever now, and that board's item is the one written.
      const {
        c,
        usage,
        guard: g,
      } = withUsage(
        [matchedTo('greenhouse:acme'), matchedTo('lever:acme'), matchedTo('lever:acme')],
        1,
      );
      const r = await repo(c).setStage(
        USER,
        J,
        { stage: 'applied', from: 'new' },
        audit,
        async () => 9,
        g,
      );
      expect(r.kind).toBe('ok');
      expect(usage.items.get(`${USER}|APPLIED#lever:acme`)?.applied).toEqual({
        [J]: NOW.toISOString(),
      });
      expect(usage.items.has(`${USER}|APPLIED#greenhouse:acme`)).toBe(false);
    });

    it('a cooling-down company: refused with when it ends, and nothing written', async () => {
      const { c, send } = store([job]);
      const r = await repo(c).setStage(
        USER,
        J,
        { stage: 'applied', from: 'new' },
        audit,
        async () => 9,
        guard([{ refuse: { until: '2026-10-20T00:00:00.000Z', limit: 3, days: 30 } }]),
      );
      expect(r).toEqual({
        kind: 'cooling-down',
        job,
        until: '2026-10-20T00:00:00.000Z',
        limit: 3,
        days: 30,
      });
      expect(send.mock.calls.some((x) => x[0] instanceof TransactWriteCommand)).toBe(false);
    });

    it("tries again from a fresh read when only the guard's condition failed", async () => {
      let tries = 0;
      const { c, send } = store([job], () => {
        if (++tries === 1) throw codes('None', 'None', 'ConditionalCheckFailed');
        return {};
      });
      const g = guard([{ items: [guardItem] }, { refuse: { until: 'U', limit: 3, days: 30 } }]);
      // The second read sees the other apply: now the company cools down.
      const r = await repo(c).setStage(
        USER,
        J,
        { stage: 'applied', from: 'new' },
        audit,
        async () => 9,
        g,
      );
      expect(r).toMatchObject({ kind: 'cooling-down', until: 'U' });
      expect(g.check).toHaveBeenCalledTimes(2);
      expect(send.mock.calls.filter((x) => x[0] instanceof GetCommand)).toHaveLength(2);
    });

    it("gives up after 3 tries (409 try again); the job's own condition is still a conflict", async () => {
      const busy = store([job], () => {
        throw codes('None', 'None', 'ConditionalCheckFailed');
      });
      await expect(
        repo(busy.c).setStage(
          USER,
          J,
          { stage: 'applied', from: 'new' },
          audit,
          async () => 9,
          guard([{ items: [guardItem] }]),
        ),
      ).rejects.toBeInstanceOf(ConcurrentUpdateError);
      expect(busy.send.mock.calls.filter((x) => x[0] instanceof TransactWriteCommand)).toHaveLength(
        3,
      );

      const moved = store([job, { ...job, status: 'applied' }], () => {
        throw codes('ConditionalCheckFailed', 'None', 'ConditionalCheckFailed');
      });
      const r = await repo(moved.c).setStage(
        USER,
        J,
        { stage: 'applied', from: 'new' },
        audit,
        async () => 9,
        guard([{ items: [guardItem] }]),
      );
      expect(r).toMatchObject({ kind: 'conflict', job: { status: 'applied' } });
    });

    it('without a guard item, a failed third reason is not a retry', async () => {
      const { c } = store([job], () => {
        throw codes('None', 'ConditionalCheckFailed');
      });
      await expect(
        repo(c).setStage(
          USER,
          J,
          { stage: 'applied', from: 'new' },
          audit,
          async () => 9,
          guard([{}]),
        ),
      ).rejects.toMatchObject({ name: 'TransactionCanceledException' });
    });
  });

  it('#273: an apply with a packet keeps its evidence on the job; without one, none', async () => {
    const packet = {
      packetId: 'P1',
      issuedAt: 'i',
      grantId: 'G1',
      platform: 'claude',
      resumeDocumentId: 'R1',
      resumeReady: true,
      confirmedBy: 'person' as const,
      recordedAt: 'r',
      recordedGrantId: 'G1',
      recordedPlatform: 'claude',
    };
    const withPacket = store([{ jobId: J, status: 'new', materials: { resumeDocumentId: 'R1' } }]);
    const r = await repo(withPacket.c).setStage(
      USER,
      J,
      { stage: 'applied', from: 'new' },
      audit,
      async () => 999,
      undefined,
      undefined,
      packet,
    );
    const u = update(withPacket.send);
    expect(u?.UpdateExpression).toBe(
      'SET #status = :stage, stageAt = :now, updatedAt = :now, appliedAt = :now, appliedPacket = :packet, appliedResumeId = :resume REMOVE #ttl, putAside',
    );
    expect(u?.ExpressionAttributeValues?.[':packet']).toEqual(packet);
    expect(r).toMatchObject({ kind: 'ok', job: { appliedPacket: packet, appliedResumeId: 'R1' } });

    const without = store([{ jobId: J, status: 'new' }]);
    await repo(without.c).setStage(
      USER,
      J,
      { stage: 'applied', from: 'new' },
      audit,
      async () => 999,
    );
    expect(update(without.send)?.UpdateExpression).not.toContain('appliedPacket');
    expect(update(without.send)?.ExpressionAttributeValues).not.toHaveProperty(':packet');

    // Only an apply carries one: new → interviewing with a packet sets none.
    const skipped = store([{ jobId: J, status: 'new' }]);
    const moved = await repo(skipped.c).setStage(
      USER,
      J,
      { stage: 'interviewing', from: 'new' },
      audit,
      async () => 999,
      undefined,
      undefined,
      packet,
    );
    expect(update(skipped.send)?.UpdateExpression).not.toContain('appliedPacket');
    expect(moved).toMatchObject({ kind: 'ok' });
    expect((moved as unknown as { job: Record<string, unknown> }).job).not.toHaveProperty(
      'appliedPacket',
    );
  });

  it('a later stage keeps appliedAt; back to new removes it and the résumé', async () => {
    const later = store([
      { jobId: J, status: 'applied' },
      { jobId: J, status: 'offer' },
    ]);
    await repo(later.c).setStage(
      USER,
      J,
      { stage: 'offer', from: 'applied' },
      audit,
      async () => 999,
    );
    expect(update(later.send)?.UpdateExpression).toBe(
      'SET #status = :stage, stageAt = :now, updatedAt = :now REMOVE #ttl',
    );
    const undo = store([
      { jobId: J, status: 'applied' },
      { jobId: J, status: 'new' },
    ]);
    await repo(undo.c).setStage(USER, J, { stage: 'new', from: 'applied' }, audit, async () => 999);
    const u = update(undo.send);
    expect(u?.UpdateExpression).toBe(
      'SET #status = :stage, stageAt = :now, updatedAt = :now REMOVE appliedAt, appliedResumeId, appliedCoverLetterId, appliedPacket, followUp, note',
    );
    // An undo is refused if a crawl closed, opened, hid, or showed the job since the read.
    expect(u?.ConditionExpression).toBe(
      'attribute_exists(userId) AND #status = :from AND attribute_not_exists(appliedResumeId) AND attribute_not_exists(appliedCoverLetterId) AND attribute_not_exists(followUp) AND attribute_not_exists(note) AND attribute_not_exists(#closedAt) AND attribute_not_exists(#filter.#state) AND attribute_not_exists(#limitState)',
    );
    expect(u?.ExpressionAttributeNames).not.toHaveProperty('#ttl');
  });

  it('an undone apply on a closed or hidden job expires again, as one never acted on', async () => {
    for (const job of [
      { jobId: J, status: 'applied', closedAt: '2026-09-01T00:00:00.000Z' },
      { jobId: J, status: 'applied', limitState: 'over_limit' },
      { jobId: J, status: 'applied', filter: { state: 'not_relevant' } },
    ]) {
      const undo = store([job]);
      const r = await repo(undo.c).setStage(
        USER,
        J,
        { stage: 'new', from: 'applied' },
        audit,
        async () => 999,
      );
      const u = update(undo.send);
      expect(u?.UpdateExpression).toBe(
        'SET #status = :stage, stageAt = :now, updatedAt = :now, #ttl = if_not_exists(#ttl, :expires) REMOVE appliedAt, appliedResumeId, appliedCoverLetterId, appliedPacket, followUp, note',
      );
      expect(u?.ExpressionAttributeNames).toMatchObject({ '#status': 'status', '#ttl': 'ttl' });
      expect(u?.ConditionExpression).toMatch(
        /attribute_exists\(#closedAt\)|#filter\.#state = :filterState|#limitState = :limitState/,
      );
      expect(u?.ExpressionAttributeValues?.[':expires']).toBe(999);
      expect(r.kind === 'ok' && r.job.ttl).toBe(999);
    }
  });

  it('not found, a stale `from`, or the same stage: no write', async () => {
    const gone = store([undefined]);
    expect(
      await repo(gone.c).setStage(
        USER,
        J,
        { stage: 'applied', from: 'new' },
        audit,
        async () => 999,
      ),
    ).toEqual({
      kind: 'not-found',
    });
    const stale = store([{ jobId: J, status: 'applied' }]);
    expect(
      await repo(stale.c).setStage(
        USER,
        J,
        { stage: 'applied', from: 'new' },
        audit,
        async () => 999,
      ),
    ).toEqual({
      kind: 'conflict',
      job: { jobId: J, status: 'applied' },
    });
    const same = store([{ jobId: J, status: 'offer' }]);
    expect(
      (
        await repo(same.c).setStage(
          USER,
          J,
          { stage: 'offer', from: 'offer' },
          audit,
          async () => 999,
        )
      ).kind,
    ).toBe('ok');
    for (const s of [gone, stale, same]) expect(update(s.send)).toBeUndefined();
  });

  it('a change between the read and the write is a conflict (or not-found if it expired)', async () => {
    const moved = store(
      [
        { jobId: J, status: 'new' },
        { jobId: J, status: 'withdrawn' },
      ],
      () => {
        throw cancelled('ConditionalCheckFailed');
      },
    );
    expect(
      await repo(moved.c).setStage(
        USER,
        J,
        { stage: 'applied', from: 'new' },
        audit,
        async () => 999,
      ),
    ).toEqual({
      kind: 'conflict',
      job: { jobId: J, status: 'withdrawn' },
    });
    const expired = store([{ jobId: J, status: 'new' }, undefined], () => {
      throw cancelled('ConditionalCheckFailed');
    });
    expect(
      (
        await repo(expired.c).setStage(
          USER,
          J,
          { stage: 'applied', from: 'new' },
          audit,
          async () => 999,
        )
      ).kind,
    ).toBe('not-found');
  });

  it("the audit entry's own failed condition is thrown, not called a conflict", async () => {
    const auditFailed = store([{ jobId: J, status: 'new' }], () => {
      throw Object.assign(new Error('cancelled'), {
        name: 'TransactionCanceledException',
        CancellationReasons: [{ Code: 'None' }, { Code: 'ConditionalCheckFailed' }],
      });
    });
    await expect(
      repo(auditFailed.c).setStage(
        USER,
        J,
        { stage: 'applied', from: 'new' },
        audit,
        async () => 999,
      ),
    ).rejects.toThrow('cancelled');
  });

  it('reads the expiry only for an undone apply on a closed or hidden job', async () => {
    const expiry = vi.fn(async () => 999);
    await repo(store([{ jobId: J, status: 'new' }]).c).setStage(
      USER,
      J,
      { stage: 'applied', from: 'new' },
      audit,
      expiry,
    );
    await repo(store([{ jobId: J, status: 'applied' }]).c).setStage(
      USER,
      J,
      { stage: 'new', from: 'applied' },
      audit,
      expiry,
    );
    expect(expiry).not.toHaveBeenCalled();
  });

  it('other errors are thrown', async () => {
    const broken = store([{ jobId: J, status: 'new' }], () => {
      throw new Error('boom');
    });
    await expect(
      repo(broken.c).setStage(USER, J, { stage: 'applied', from: 'new' }, audit, async () => 999),
    ).rejects.toThrow('boom');
  });
});

describe('JobRepository.setFollowUp (#555)', () => {
  const J = 'c'.repeat(32);
  const audit = {
    table: 'Audit',
    entry: {
      auditId: 'A1',
      name: 'job.follow_up_changed',
      entity: { type: 'job', id: J },
      actor: 'user' as const,
      summary: 's',
    },
  };
  const applied = { jobId: J, status: 'applied', appliedAt: NOW.toISOString() };
  const refused = () => {
    throw Object.assign(new Error('cancelled'), {
      name: 'TransactionCanceledException',
      CancellationReasons: [{ Code: 'ConditionalCheckFailed' }, { Code: 'None' }],
    });
  };
  const store = (job: Record<string, unknown> | undefined, write: () => unknown = () => ({})) =>
    client((cmd) => {
      if (cmd instanceof GetCommand) return { Item: job };
      if (cmd instanceof TransactWriteCommand) return write();
      throw new Error('unexpected command');
    });
  const written = (send: ReturnType<typeof client>['send']) =>
    (
      send.mock.calls.map((x) => x[0]).find((x) => x instanceof TransactWriteCommand) as
        | TransactWriteCommand
        | undefined
    )?.input.TransactItems ?? [];

  it('replaces both whole, only over the one the person saw, with its audit entry', async () => {
    const first = store(applied);
    const contact = { name: 'Robin' };
    await new JobRepository(first.c, 'Jobs', () => NOW).setFollowUp(
      USER,
      J,
      { on: '2026-10-20', contact, savedAt: null },
      audit,
    );
    const [job, entry] = written(first.send);
    expect(job?.Update?.ConditionExpression).toBe(
      'attribute_exists(userId) AND #status <> :new AND attribute_not_exists(followUp)',
    );
    expect(job?.Update?.ExpressionAttributeValues?.[':followUp']).toEqual({
      on: '2026-10-20',
      contact,
      savedAt: NOW.toISOString(),
    });
    expect(entry?.Put?.Item).toMatchObject({ name: 'job.follow_up_changed' });

    // The date left to the default and the contact emptied: neither is kept.
    const later = store(applied);
    const savedAt = '2026-10-01T00:00:00.000Z';
    await new JobRepository(later.c, 'Jobs', () => NOW).setFollowUp(
      USER,
      J,
      { on: null, contact: {}, savedAt },
      audit,
    );
    const [again] = written(later.send);
    expect(again?.Update?.ConditionExpression).toContain('followUp.savedAt = :savedAt');
    expect(again?.Update?.ExpressionAttributeValues).toMatchObject({
      ':savedAt': savedAt,
      ':followUp': { savedAt: NOW.toISOString() },
    });
  });

  it('#1021: the note the same way, on its own attribute; cleared, only its time is kept', async () => {
    const first = store(applied);
    const jobs = (c: typeof first.c) => new JobRepository(c, 'Jobs', () => NOW);
    await jobs(first.c).setNote(USER, J, { note: 'Two more rounds', savedAt: null }, audit);
    const [job, entry] = written(first.send);
    expect(job?.Update).toMatchObject({
      UpdateExpression: 'SET note = :note, updatedAt = :now',
      ConditionExpression:
        'attribute_exists(userId) AND #status <> :new AND attribute_not_exists(note)',
      ExpressionAttributeValues: {
        ':note': { text: 'Two more rounds', savedAt: NOW.toISOString() },
      },
    });
    expect(entry?.Put).toBeDefined();

    const later = store(applied);
    const savedAt = '2026-10-01T00:00:00.000Z';
    await jobs(later.c).setNote(USER, J, { note: '', savedAt }, audit);
    const [cleared] = written(later.send);
    expect(cleared?.Update?.ConditionExpression).toContain('note.savedAt = :savedAt');
    expect(cleared?.Update?.ExpressionAttributeValues).toMatchObject({
      ':savedAt': savedAt,
      ':note': { savedAt: NOW.toISOString() },
    });
    expect(cleared?.Update?.ExpressionAttributeValues?.[':note']).not.toHaveProperty('text');
  });

  it('refused: says whether it is gone, not applied to, or changed meanwhile', async () => {
    for (const [job, kind] of [
      [undefined, 'not-found'],
      [{ ...applied, status: 'new' }, 'not-applied'],
      [applied, 'conflict'],
    ] as const) {
      const { c } = store(job, refused);
      const change = { on: null, contact: null, savedAt: null };
      const r = await new JobRepository(c, 'Jobs', () => NOW).setFollowUp(USER, J, change, audit);
      expect(r.kind).toBe(kind);
      const noted = store(job, refused);
      const note = await new JobRepository(noted.c, 'Jobs', () => NOW).setNote(
        USER,
        J,
        { note: 'x', savedAt: null },
        audit,
      );
      expect(note.kind).toBe(kind);
    }
  });
});

describe('JobRepository.setSentWith (#125)', () => {
  const J = 'b'.repeat(32);
  const audit = {
    table: 'Audit',
    entry: {
      auditId: 'A1',
      name: 'job.sent_changed',
      entity: { type: 'job', id: J },
      actor: 'user' as const,
      summary: 's',
    },
  };
  const applied = {
    jobId: J,
    status: 'interviewing',
    companyKey: 'greenhouse:acme',
    appliedResumeId: 'R1',
  };
  const version = (documentId: string, over: Record<string, unknown> = {}) => ({
    documentId,
    origin: 'generated',
    kind: 'resume',
    status: 'ready',
    companyKey: 'greenhouse:acme',
    jobIds: [J],
    ...over,
  });
  /** The job (and as read back after a write, `after`), the versions by ID, the write's answer. */
  function store(
    job: Record<string, unknown> | undefined,
    versions: Record<string, Record<string, unknown>>,
    write: () => unknown = () => ({}),
    after?: Record<string, unknown>,
  ) {
    let written = false;
    return client((cmd) => {
      if (cmd instanceof GetCommand) {
        expect(cmd.input.ConsistentRead).toBe(true);
        if (cmd.input.TableName === 'Jobs') return { Item: written ? (after ?? job) : job };
        // Only the facts IAM allows: a projection, every time.
        expect(Object.values(cmd.input.ExpressionAttributeNames ?? {})).toEqual([
          ...VERSION_FACT_FIELDS,
        ]);
        return { Item: versions[String(cmd.input.Key?.documentId)] };
      }
      if (cmd instanceof TransactWriteCommand) {
        const answer = write();
        written = true;
        return answer;
      }
      throw new Error('unexpected command');
    });
  }
  const repoWith = (c: DynamoDBDocumentClient) =>
    new JobRepository(c, 'Jobs', () => NOW, { documentsTable: 'Documents' });
  const items = (send: ReturnType<typeof client>['send']) =>
    (
      send.mock.calls.map((x) => x[0]).find((x) => x instanceof TransactWriteCommand) as
        | TransactWriteCommand
        | undefined
    )?.input.TransactItems ?? [];
  const mark = (documentId: string, op: 'ADD' | 'DELETE') => ({
    Update: {
      TableName: 'Documents',
      Key: { userId: USER, documentId },
      UpdateExpression: `${op} appliedJobIds :job`,
      ConditionExpression: 'attribute_exists(documentId) AND attribute_not_exists(pruningAt)',
      ExpressionAttributeValues: { ':job': new Set([J]) },
    },
  });

  it('moves the résumé recorded to another of the company’s, and the marks with it', async () => {
    // Read back after the write: its stage moved meanwhile too, and that is what is returned.
    const after = { ...applied, status: 'offer', appliedResumeId: 'R2' };
    const { c, send } = store(
      applied,
      { R1: version('R1'), R2: version('R2', { jobIds: [] }) },
      () => ({}),
      after,
    );
    const r = await repoWith(c).setSentWith(USER, J, { resume: 'R2' }, audit);
    expect(r).toEqual({ kind: 'ok', job: after });
    const [job, entry, ...marks] = items(send);
    expect(job?.Update?.UpdateExpression).toBe('SET appliedResumeId = :resume, updatedAt = :now');
    // Still applied, and both versions as read (a stage move meanwhile is no conflict).
    expect(job?.Update?.ConditionExpression).toBe(
      'attribute_exists(userId) AND #status <> :new AND appliedResumeId = :wasresume AND attribute_not_exists(appliedCoverLetterId)',
    );
    expect(job?.Update?.ExpressionAttributeValues).toMatchObject({
      ':new': 'new',
      ':wasresume': 'R1',
      ':resume': 'R2',
    });
    expect(entry?.Put?.Item).toMatchObject({ name: 'job.sent_changed' });
    expect(marks).toEqual([mark('R2', 'ADD'), mark('R1', 'DELETE')]);
  });

  it('records a letter where there was none, and none where there was one', async () => {
    const letter = version('L1', { kind: 'cover_letter', companyKey: 'x' });
    const add = store(applied, { L1: letter }, () => ({}), {
      ...applied,
      appliedCoverLetterId: 'L1',
    });
    expect(await repoWith(add.c).setSentWith(USER, J, { letter: 'L1' }, audit)).toMatchObject({
      kind: 'ok',
      job: { appliedCoverLetterId: 'L1' },
    });
    expect(items(add.send)[0]?.Update?.ConditionExpression).toContain(
      'attribute_not_exists(appliedCoverLetterId)',
    );
    expect(items(add.send).slice(2)).toEqual([mark('L1', 'ADD')]);

    const { appliedResumeId: _was, ...cleared } = applied;
    const none = store(applied, { R1: version('R1') }, () => ({}), cleared);
    const r = await repoWith(none.c).setSentWith(USER, J, { resume: null }, audit);
    expect(r.kind).toBe('ok');
    if (r.kind === 'ok') expect(r.job).not.toHaveProperty('appliedResumeId');
    expect(items(none.send)[0]?.Update?.UpdateExpression).toBe(
      'SET updatedAt = :now REMOVE appliedResumeId',
    );
    expect(items(none.send).slice(2)).toEqual([mark('R1', 'DELETE')]);
  });

  it('lets go of nothing for an old version gone or being pruned (never marked)', async () => {
    const gone = store(applied, { R2: version('R2') });
    await repoWith(gone.c).setSentWith(USER, J, { resume: 'R2' }, audit);
    expect(items(gone.send).slice(2)).toEqual([mark('R2', 'ADD')]);
    const pruning = store(applied, { R1: version('R1', { pruningAt: 'x' }), R2: version('R2') });
    await repoWith(pruning.c).setSentWith(USER, J, { resume: 'R2' }, audit);
    expect(items(pruning.send).slice(2)).toEqual([mark('R2', 'ADD')]);
  });

  it('refuses a version that is not the job’s to record, writing nothing', async () => {
    const refused: [string, Record<string, unknown> | undefined][] = [
      ['missing', undefined],
      ['another company', version('R2', { companyKey: 'greenhouse:other' })],
      ['not ready', version('R2', { status: 'processing' })],
      ['being pruned', version('R2', { pruningAt: 'x' })],
      ['a letter as a résumé', version('R2', { kind: 'cover_letter' })],
      ['an upload', version('R2', { origin: undefined })],
    ];
    for (const [why, facts] of refused) {
      const { c, send } = store(applied, facts ? { R2: facts } : {});
      expect(await repoWith(c).setSentWith(USER, J, { resume: 'R2' }, audit), why).toEqual({
        kind: 'invalid',
        field: 'resume',
      });
      expect(items(send), why).toEqual([]);
    }
    // A letter written for another job.
    const other = store(applied, { L1: version('L1', { kind: 'cover_letter', jobIds: ['x'] }) });
    expect(await repoWith(other.c).setSentWith(USER, J, { letter: 'L1' }, audit)).toEqual({
      kind: 'invalid',
      field: 'letter',
    });
  });

  it('a job not applied to, missing, or unchanged writes nothing', async () => {
    const fresh = store({ ...applied, status: 'new' }, {});
    expect(await repoWith(fresh.c).setSentWith(USER, J, { resume: 'R2' }, audit)).toMatchObject({
      kind: 'not-applied',
    });
    const missing = store(undefined, {});
    expect(await repoWith(missing.c).setSentWith(USER, J, { resume: null }, audit)).toEqual({
      kind: 'not-found',
    });
    const same = store(applied, {});
    expect(
      await repoWith(same.c).setSentWith(USER, J, { resume: 'R1', letter: null }, audit),
    ).toMatchObject({
      kind: 'ok',
      job: applied,
    });
    for (const { send } of [fresh, missing, same]) expect(items(send)).toEqual([]);
  });

  it('a change to the job meanwhile is a conflict with the job as it is now', async () => {
    let reads = 0;
    const now = { ...applied, appliedResumeId: 'R3' };
    const { c } = client((cmd) => {
      if (cmd instanceof GetCommand) {
        if (cmd.input.TableName === 'Jobs') return { Item: reads++ === 0 ? applied : now };
        return { Item: version(String(cmd.input.Key?.documentId)) };
      }
      throw Object.assign(new Error('cancelled'), {
        name: 'TransactionCanceledException',
        CancellationReasons: [
          { Code: 'ConditionalCheckFailed' },
          { Code: 'None' },
          { Code: 'None' },
          { Code: 'None' },
        ],
      });
    });
    // The job's own condition failed (changed meanwhile): the job as it is now.
    expect(await repoWith(c).setSentWith(USER, J, { resume: 'R2' }, audit)).toMatchObject({
      kind: 'conflict',
    });
  });

  it('an old version claimed by pruning at the write is let go of without a mark, once', async () => {
    let tries = 0;
    const { c, send } = client((cmd) => {
      if (cmd instanceof GetCommand) {
        if (cmd.input.TableName === 'Jobs') return { Item: applied };
        return { Item: version(String(cmd.input.Key?.documentId)) };
      }
      if (tries++ > 0) return {};
      // Job, audit, the new résumé's mark, then the old one's: claimed meanwhile.
      throw Object.assign(new Error('cancelled'), {
        name: 'TransactionCanceledException',
        CancellationReasons: [
          { Code: 'None' },
          { Code: 'None' },
          { Code: 'None' },
          { Code: 'ConditionalCheckFailed' },
        ],
      });
    });
    expect(await repoWith(c).setSentWith(USER, J, { resume: 'R2' }, audit)).toMatchObject({
      kind: 'ok',
    });
    const writes = send.mock.calls
      .map((x) => x[0])
      .filter((x): x is TransactWriteCommand => x instanceof TransactWriteCommand);
    expect(writes).toHaveLength(2);
    expect(writes[1]?.input.TransactItems?.slice(2)).toEqual([mark('R2', 'ADD')]);
  });

  it('an audit entry refused is thrown, never said as a change elsewhere', async () => {
    const { c } = store(applied, { R1: version('R1'), R2: version('R2') }, () => {
      throw Object.assign(new Error('cancelled'), {
        name: 'TransactionCanceledException',
        CancellationReasons: [{ Code: 'None' }, { Code: 'ConditionalCheckFailed' }],
      });
    });
    await expect(repoWith(c).setSentWith(USER, J, { resume: 'R2' }, audit)).rejects.toThrow(
      'cancelled',
    );
  });

  it('gives up (busy) when old versions keep being claimed and the job keeps changing', async () => {
    let reads = 0;
    const { c } = client((cmd) => {
      if (cmd instanceof GetCommand) {
        // Each read finds another old résumé recorded (another tab), claimed at the write.
        if (cmd.input.TableName === 'Jobs')
          return { Item: { ...applied, appliedResumeId: `R${++reads + 10}` } };
        return { Item: version(String(cmd.input.Key?.documentId)) };
      }
      throw Object.assign(new Error('cancelled'), {
        name: 'TransactionCanceledException',
        CancellationReasons: [
          { Code: 'None' },
          { Code: 'None' },
          { Code: 'None' },
          { Code: 'ConditionalCheckFailed' },
        ],
      });
    });
    await expect(repoWith(c).setSentWith(USER, J, { resume: 'R2' }, audit)).rejects.toThrow(
      ConcurrentUpdateError,
    );
  });

  it('a version chosen and pruned since its read is refused as not the job’s', async () => {
    const { c } = client((cmd) => {
      if (cmd instanceof GetCommand) {
        if (cmd.input.TableName === 'Jobs')
          return { Item: { ...applied, appliedResumeId: undefined } };
        return { Item: version(String(cmd.input.Key?.documentId)) };
      }
      // Job, audit, then the new résumé's mark.
      throw Object.assign(new Error('cancelled'), {
        name: 'TransactionCanceledException',
        CancellationReasons: [
          { Code: 'None' },
          { Code: 'None' },
          { Code: 'ConditionalCheckFailed' },
        ],
      });
    });
    expect(await repoWith(c).setSentWith(USER, J, { resume: 'R2' }, audit)).toEqual({
      kind: 'invalid',
      field: 'resume',
    });
  });
});

describe('JobRepository.listApplied (#52)', () => {
  const [A, B, C] = ['a'.repeat(32), 'b'.repeat(32), 'c'.repeat(32)] as const;
  /** The index answers keys; the batch read answers the jobs as they are now. */
  function applied(keys: string[], now: Record<string, unknown>[], last?: Record<string, unknown>) {
    return client((cmd) =>
      cmd instanceof QueryCommand
        ? {
            Items: keys.map((jobId) => ({ userId: USER, jobId, appliedAt: 'x' })),
            ...(last ? { LastEvaluatedKey: last } : {}),
          }
        : { Responses: { Jobs: now } },
    );
  }

  it('reads the keys-only index newest first, then the page in one consistent batch, in order', async () => {
    const last = { userId: USER, jobId: B, appliedAt: '2026-10-01T00:00:00.000Z' };
    const { c, send } = applied(
      [A, B],
      [
        { jobId: B, status: 'offer' },
        { jobId: A, status: 'applied' },
      ],
      last,
    );
    const page = await repo(c).listApplied(USER, 50, {
      jobId: C,
      appliedAt: '2026-10-02T00:00:00.000Z',
    });
    expect(page).toEqual({
      items: [
        { jobId: A, status: 'applied' },
        { jobId: B, status: 'offer' },
      ],
      next: { jobId: B, appliedAt: last.appliedAt },
    });
    const q = send.mock.calls[0]?.[0] as QueryCommand;
    expect(q.input).toMatchObject({
      IndexName: 'applied',
      ScanIndexForward: false,
      Limit: 50,
      ExclusiveStartKey: { userId: USER, jobId: C, appliedAt: '2026-10-02T00:00:00.000Z' },
    });
    const batch = send.mock.calls[1]?.[0] as {
      input: { RequestItems: Record<string, Record<string, unknown>> };
    };
    expect(batch.input.RequestItems.Jobs).toMatchObject({
      ConsistentRead: true,
      Keys: [
        { userId: USER, jobId: A },
        { userId: USER, jobId: B },
      ],
    });
  });

  it('drops a job undone meanwhile (back at new) or gone, which the index still lists', async () => {
    const { c } = applied(
      [A, B, C],
      [
        { jobId: A, status: 'new' },
        { jobId: C, status: 'rejected' },
      ],
    );
    expect((await repo(c).listApplied(USER, 50)).items).toEqual([{ jobId: C, status: 'rejected' }]);
  });

  it('an empty page reads nothing more and has no next', async () => {
    const { c, send } = applied([], []);
    expect(await repo(c).listApplied(USER, 50)).toEqual({ items: [] });
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('JobRepository.removeCatalogRef (#385)', () => {
  const J = 'b'.repeat(32);
  const audit = {
    table: 'Audit',
    entry: {
      auditId: 'A2',
      name: 'job.match_removed',
      entity: { type: 'job', id: J },
      actor: 'user' as const,
      summary: 's',
    },
  };
  const cancelled = (code: string) =>
    Object.assign(new Error('cancelled'), {
      name: 'TransactionCanceledException',
      CancellationReasons: [{ Code: code }, { Code: 'None' }],
    });
  function store(item: Record<string, unknown> | undefined, write: () => unknown = () => ({})) {
    return client((cmd) => {
      if (cmd instanceof GetCommand) return { Item: item };
      if (cmd instanceof TransactWriteCommand) return write();
      throw new Error('unexpected command');
    });
  }

  const REF = { boardKey: 'greenhouse:acme', jobId: '11' };
  const transactions = (send: ReturnType<typeof client>['send']) =>
    send.mock.calls
      .map((x) => x[0])
      .filter((x): x is TransactWriteCommand => x instanceof TransactWriteCommand);

  it('removes the match and the posting it gave, only on a brought job, with its audit entry', async () => {
    const { c, send } = store({ userId: USER, jobId: J, origin: 'pasted', catalogRef: REF });
    await expect(repo(c).removeCatalogRef(USER, J, audit)).resolves.toMatchObject({ kind: 'ok' });
    const tx = transactions(send)[0]?.input.TransactItems ?? [];
    expect(tx[0]?.Update).toMatchObject({
      Key: { userId: USER, jobId: J },
      // #399: the match's employer record goes with it.
      UpdateExpression: 'SET updatedAt = :now, #removed = :true REMOVE #ref, #apply, #sponsor',
      // #518: while its match (and whether it was applied to) is as read.
      ConditionExpression:
        '#origin IN (:pasted, :agent) AND #ref.#refBoard = :board AND #ref.#refJob = :refJob AND attribute_not_exists(#appliedAt)',
      ExpressionAttributeValues: expect.objectContaining({
        ':board': REF.boardKey,
        ':refJob': '11',
      }),
    });
    expect(tx[1]?.Put?.Item).toMatchObject({ name: 'job.match_removed', userId: USER });
    expect(tx).toHaveLength(2);
  });

  it('#518: applied to under the match, its entry leaves the board’s cooldown item too', async () => {
    const AT = '2026-10-01T00:00:00.000Z';
    const usage = fakeTable();
    usage.items.set(`${USER}|APPLIED#greenhouse:acme`, {
      userId: USER,
      sk: 'APPLIED#greenhouse:acme',
      applied: { [J]: AT, other: '2026-10-02T00:00:00.000Z' },
      version: 4,
    });
    const cooldown = new CompanyApplicationsRepository(usage.client, 'Usage');
    const job = {
      userId: USER,
      jobId: J,
      origin: 'pasted',
      companyKey: 'name:acme',
      catalogRef: REF,
      status: 'applied',
      appliedAt: AT,
    };
    // The first write finds the board's item changed meanwhile: read again, then written.
    let tries = 0;
    const { c, send } = store(job, () => {
      if (++tries === 1) throw cancelled('None');
      return {};
    });
    const release = vi.spyOn(cooldown, 'release');
    await expect(repo(c).removeCatalogRef(USER, J, audit, cooldown)).resolves.toMatchObject({
      kind: 'ok',
    });
    expect(release).toHaveBeenCalledTimes(2);
    const tx = transactions(send)[1]?.input.TransactItems ?? [];
    expect(tx[0]?.Update?.ConditionExpression).toContain('#appliedAt = :appliedAt');
    expect(tx[0]?.Update?.ExpressionAttributeValues?.[':appliedAt']).toBe(AT);
    expect(tx[2]?.Put).toMatchObject({
      TableName: 'Usage',
      Item: { sk: 'APPLIED#greenhouse:acme', applied: { other: '2026-10-02T00:00:00.000Z' } },
      ConditionExpression: 'version = :expected',
      ExpressionAttributeValues: { ':expected': 4 },
    });
    // Its own employer's item is never touched: the apply still counts there.
    expect(tx).toHaveLength(3);
    // An entry at another time (an earlier application) is not this apply's: left alone.
    usage.items.set(`${USER}|APPLIED#greenhouse:acme`, {
      userId: USER,
      sk: 'APPLIED#greenhouse:acme',
      applied: { [J]: '2026-09-01T00:00:00.000Z' },
      version: 5,
    });
    expect(await cooldown.release(USER, job, NOW)).toEqual([]);
  });

  it('answers no-match for a job with none, and not-found for no job', async () => {
    const fail = () => {
      throw cancelled('ConditionalCheckFailed');
    };
    const unmatched = store({ userId: USER, jobId: J, origin: 'catalog' }, fail);
    await expect(repo(unmatched.c).removeCatalogRef(USER, J, audit)).resolves.toMatchObject({
      kind: 'no-match',
      job: { origin: 'catalog' },
    });
    const none = store(undefined, fail);
    await expect(repo(none.c).removeCatalogRef(USER, J, audit)).resolves.toEqual({
      kind: 'not-found',
    });
    // Nothing written for either: the job as read answers.
    expect(transactions(unmatched.send)).toHaveLength(0);
    // A failure that is not a cancelled transaction is thrown; changed every time, it gives up.
    const matched = { userId: USER, jobId: J, origin: 'pasted', catalogRef: REF };
    const other = store(matched, () => {
      throw new Error('boom');
    });
    await expect(repo(other.c).removeCatalogRef(USER, J, audit)).rejects.toThrow('boom');
    const busy = store(matched, fail);
    await expect(repo(busy.c).removeCatalogRef(USER, J, audit)).rejects.toThrow(
      ConcurrentUpdateError,
    );
    expect(transactions(busy.send)).toHaveLength(3);
  });
});

describe('JobRepository.save: a brought job’s match (#385)', () => {
  const brought = (over: Partial<JobPosting> = {}) =>
    posting({ origin: 'pasted', jobUrl: undefined, ...over } as Partial<JobPosting>);

  it('writes a match on its own, never over one the person removed', async () => {
    const { c, send } = client(() => ({ Attributes: {} }));
    const ref = { boardKey: 'greenhouse:acme', jobId: '11' };
    await repo(c).save(
      USER,
      [brought({ catalogRef: ref, applyUrl: 'https://x.example/apply' })],
      CONTEXT,
    );
    const updates = send.mock.calls.map((call) => (call[0] as UpdateCommand).input);
    expect(Object.values(updates[0]?.ExpressionAttributeNames ?? {})).not.toContain('catalogRef');
    // No link given now: none is kept from before (removed, never set).
    expect(updates[0]?.UpdateExpression).toContain('#jobUrl');
    expect(updates[0]?.UpdateExpression).not.toMatch(/#jobUrl = /);
    const match = updates.find((u) => u.UpdateExpression?.includes('#ref'));
    expect(match).toMatchObject({
      // #399: no employer record with this match: a stored one goes.
      UpdateExpression: 'SET #ref = :ref, #apply = :apply REMOVE #sponsor',
      // #518: never once it was applied to (it keeps the match it was applied under).
      ConditionExpression:
        'attribute_exists(userId) AND attribute_not_exists(#removed) AND attribute_not_exists(#appliedAt)',
      ExpressionAttributeValues: { ':ref': ref, ':apply': 'https://x.example/apply' },
    });
  });

  it('#399: writes a brought job’s employer record only with its match, never in the save', async () => {
    const { c, send } = client(() => ({ Attributes: {} }));
    const ref = { boardKey: 'greenhouse:acme', jobId: '11' };
    const employer = { source: 'uscis_h1b' as const, matchedName: 'ACME INC', asOf: '2026-12-11' };
    await repo(c).save(
      USER,
      [brought({ catalogRef: ref, employerSponsor: employer, employerSponsorRead: true })],
      CONTEXT,
    );
    const updates = send.mock.calls.map((call) => (call[0] as UpdateCommand).input);
    // The save itself neither writes nor removes it: a removed match must not bring it back.
    expect(Object.values(updates[0]?.ExpressionAttributeNames ?? {})).not.toContain(
      'employerSponsor',
    );
    const match = updates.find((u) => u.UpdateExpression?.includes('#ref'));
    expect(match).toMatchObject({
      UpdateExpression: 'SET #ref = :ref, #sponsor = :sponsor REMOVE #apply',
      ConditionExpression: expect.stringContaining('attribute_not_exists(#removed)'),
      ExpressionAttributeValues: { ':ref': ref, ':sponsor': employer },
    });
  });

  it('saved without looking in the catalog, a match it has is kept, and the flag never stored', async () => {
    const { c, send } = client(() => ({ Attributes: {} }));
    await repo(c).save(USER, [brought({ matchUnchecked: true })], CONTEXT);
    const first = firstSent<UpdateCommand>(send).input;
    expect(first.UpdateExpression).not.toContain('#catalogRef');
    expect(Object.values(first.ExpressionAttributeNames ?? {})).not.toContain('matchUnchecked');
  });

  it('brought again with no match now, its old match and apply page go (not once applied)', async () => {
    const { c, send } = client(() => ({ Attributes: {} }));
    await repo(c).save(USER, [brought()], CONTEXT);
    const first = firstSent<UpdateCommand>(send).input;
    expect(first.UpdateExpression).toContain('REMOVE #closedAt, #jobUrl');
    expect(first.UpdateExpression).not.toContain('#catalogRef');
    // #518: on its own, and only while it was never applied to.
    const drop = send.mock.calls
      .map((call) => (call[0] as UpdateCommand).input)
      .find((u) => u.UpdateExpression === 'REMOVE #ref, #apply, #sponsor');
    expect(drop).toMatchObject({
      ConditionExpression: 'attribute_exists(#ref) AND attribute_not_exists(#appliedAt)',
      ExpressionAttributeNames: {
        '#ref': 'catalogRef',
        '#apply': 'applyUrl',
        '#sponsor': 'employerSponsor',
        '#appliedAt': 'appliedAt',
      },
    });
    expect(
      send.mock.calls.some((call) =>
        String((call[0] as UpdateCommand).input.UpdateExpression).startsWith('SET #ref'),
      ),
    ).toBe(false);
  });

  /**
   * #518: one job as DynamoDB holds it, for the match writes: each condition on `appliedAt`
   * (and `matchRemoved`) is checked against it, as DynamoDB would.
   */
  function oneJob(start: Record<string, unknown>) {
    const job: Record<string, unknown> = { ...start };
    const refused = () =>
      Object.assign(new Error('refused'), { name: 'ConditionalCheckFailedException' });
    const { c, send } = client((cmd) => {
      const input = (cmd as UpdateCommand).input;
      const update = String(input.UpdateExpression);
      if (update.startsWith('SET #ref')) {
        if (job.appliedAt !== undefined || job.matchRemoved !== undefined) throw refused();
        job.catalogRef = input.ExpressionAttributeValues?.[':ref'];
        return {};
      }
      if (update === 'REMOVE #ref, #apply') {
        if (job.catalogRef === undefined || job.appliedAt !== undefined) throw refused();
        delete job.catalogRef;
        return {};
      }
      // The posting's own update: its fields saved whatever the match does.
      job.title = input.ExpressionAttributeValues?.[':title'] ?? job.title;
      job.saved = true;
      return { Attributes: { type: 'job' } };
    });
    return { c, send, job };
  }

  it('#518: applied, its match stays when brought again with another, or none; the rest saves', async () => {
    const OLD = { boardKey: 'greenhouse:acme', jobId: '11' };
    const NEW = { boardKey: 'lever:acme', jobId: '22' };
    const applied = oneJob({ catalogRef: OLD, appliedAt: '2026-10-01T00:00:00.000Z' });
    // The save resolves (a refused match is no error) with the job counted.
    const stats = await repo(applied.c).save(USER, [brought({ catalogRef: NEW })], CONTEXT);
    expect(stats.found).toBe(1);
    expect(applied.job).toMatchObject({ catalogRef: OLD, saved: true });
    const none = oneJob({ catalogRef: OLD, appliedAt: '2026-10-01T00:00:00.000Z' });
    await repo(none.c).save(USER, [brought()], CONTEXT);
    expect(none.job).toMatchObject({ catalogRef: OLD, saved: true });
  });

  it('#518: applied, undone, then brought again with another match: the match updates', async () => {
    // Undoing removes appliedAt (and the guard takes the entries out of the cooldown items).
    const undone = { jobId: 'u'.repeat(32), status: 'applied', companyKey: 'name:acme' };
    const tx: TransactWriteCommand[] = [];
    const stage = client((cmd) => {
      if (cmd instanceof GetCommand) {
        return { Item: { ...undone, appliedAt: NOW.toISOString(), stageAt: NOW.toISOString() } };
      }
      if (cmd instanceof TransactWriteCommand) tx.push(cmd);
      return {};
    });
    await repo(stage.c).setStage(
      USER,
      undone.jobId,
      { stage: 'new', from: 'applied' },
      {
        table: 'Audit',
        entry: {
          auditId: 'A9',
          name: 'job.stage_changed',
          entity: { type: 'job', id: undone.jobId },
          actor: 'user' as const,
          summary: 's',
        },
      },
      async () => 0,
    );
    expect(String(tx[0]?.input.TransactItems?.[0]?.Update?.UpdateExpression)).toMatch(
      /REMOVE .*appliedAt/,
    );
    // As the job then is: no appliedAt. Brought again with another match, it takes it.
    const NEW = { boardKey: 'lever:acme', jobId: '22' };
    const after = oneJob({ catalogRef: { boardKey: 'greenhouse:acme', jobId: '11' } });
    await repo(after.c).save(USER, [brought({ catalogRef: NEW })], CONTEXT);
    expect(after.job.catalogRef).toEqual(NEW);
  });
});

describe('JobRepository.save: jobs this crawl made (#385)', () => {
  it('counts a job a retry of the crawl that made it saves again as made here, not new', async () => {
    const same = posting();
    const { c } = client(() => ({
      Attributes: { type: 'job', firstCrawlId: CONTEXT.crawlId, contentHash: same.contentHash },
    }));
    const stats = await repo(c).save(USER, [same], CONTEXT);
    expect(stats).toMatchObject({ created: 0, updated: 0, madeHere: 1 });
    // A retry that reads changed content still counts it updated.
    const changed = client(() => ({
      Attributes: { type: 'job', firstCrawlId: CONTEXT.crawlId, contentHash: 'old' },
    }));
    expect(await repo(changed.c).save(USER, [same], CONTEXT)).toMatchObject({
      updated: 1,
      madeHere: 1,
    });
    const fresh = client(() => ({}));
    expect(await repo(fresh.c).save(USER, [posting()], CONTEXT)).toMatchObject({
      created: 1,
      madeHere: 1,
    });
  });
});

describe('JobRepository.dropMatchedApply (#385)', () => {
  it('removes the apply page only while the job still has that match', async () => {
    const { c, send } = client(() => ({}));
    const ref = { boardKey: 'greenhouse:acme', jobId: '11' };
    expect(await repo(c).dropMatchedApply(USER, 'J1', ref)).toBe(true);
    const input = (send.mock.calls[0] as unknown as [UpdateCommand])[0].input;
    expect(input.UpdateExpression).toBe('REMOVE #apply');
    expect(input.ConditionExpression).toContain('#ref.#board = :board AND #ref.#job = :job');
    expect(input.ExpressionAttributeValues).toMatchObject({
      ':board': 'greenhouse:acme',
      ':job': '11',
    });
  });
});
