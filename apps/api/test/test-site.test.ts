import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { handler, LOAD_COMPANIES, LOAD_ROLES } from '../src/test-site.js';

const event = (page: string) =>
  ({
    pathParameters: { page },
    requestContext: { domainName: 'abc.execute-api.us-east-1.amazonaws.com' },
  }) as unknown as APIGatewayProxyEventV2;

describe('the dev test site (#168 load pages)', () => {
  const stage = process.env.STAGE;
  beforeEach(() => {
    process.env.STAGE = 'dev';
  });
  afterEach(() => {
    process.env.STAGE = stage;
  });

  it('lists every load company’s roles, each linking to its own careers page', async () => {
    const res = await handler(event('list-load'));
    expect(res.statusCode).toBe(200);
    const rows = JSON.parse(String(res.body)) as { company_name: string; url: string }[];
    expect(rows).toHaveLength(LOAD_COMPANIES * LOAD_ROLES);
    expect(new Set(rows.map((r) => r.company_name)).size).toBe(LOAD_COMPANIES);
    expect(rows[0]?.url).toBe('https://abc.execute-api.us-east-1.amazonaws.com/test-site/load-1');
  });

  it('serves each load company’s postings as schema.org data, and nothing past the last', async () => {
    const page = await handler(event(`load-${LOAD_COMPANIES}`));
    expect(page.statusCode).toBe(200);
    const json = /<script type="application\/ld\+json">(.*?)<\/script>/s.exec(String(page.body));
    const postings = JSON.parse(json?.[1] ?? '[]') as { hiringOrganization: { name: string } }[];
    expect(postings).toHaveLength(LOAD_ROLES);
    expect(postings[0]?.hiringOrganization.name).toBe(`Load Test Co ${LOAD_COMPANIES}`);
    for (const name of [`load-${LOAD_COMPANIES + 1}`, 'load-0', 'load-01', 'load-x']) {
      expect((await handler(event(name))).statusCode, name).toBe(404);
    }
  });

  it('serves nothing outside dev', async () => {
    process.env.STAGE = 'prod';
    expect((await handler(event('list-load'))).statusCode).toBe(404);
    expect((await handler(event('load-1'))).statusCode).toBe(404);
  });
});
