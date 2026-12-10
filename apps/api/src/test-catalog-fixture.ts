import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { TEST_BOARD_PREFIX, TEST_FIXTURES_PREFIX } from '@jobdeputy/shared';

/**
 * #373, personal and PR stacks only: the fake board the visit worker's end-to-end test reads. The test route
 * writes a test board's list, in Greenhouse's feed format, to `test-fixtures/<slug>.json` in the
 * documents bucket; the test site serves it at `/test-site/catalog/<slug>`, where the fixture
 * adapter reads it. Only test boards' slugs are ever a key.
 */
export const FIXTURE_PREFIX = TEST_FIXTURES_PREFIX;

const SLUG = new RegExp(`^${TEST_BOARD_PREFIX.slice('greenhouse:'.length)}[0-9a-f-]{36}$`);

/** The fixture's key for a test board's slug, or undefined for any other slug. */
export function fixtureKey(slug: string): string | undefined {
  return SLUG.test(slug) ? `${FIXTURE_PREFIX}${slug}.json` : undefined;
}

/** One job of the fake board, as Greenhouse's feed lists it. */
export interface FixtureJob {
  id: number;
  title: string;
  location: string;
  updatedAt: string;
}

/** The board's list in Greenhouse's feed format (`GET /v1/boards/<slug>/jobs`). */
export function fixtureFeed(slug: string, jobs: FixtureJob[]): string {
  return JSON.stringify({
    jobs: jobs.map((job) => ({
      id: job.id,
      company_name: 'Example Test Co',
      title: job.title,
      location: { name: job.location },
      updated_at: job.updatedAt,
      absolute_url: `https://job-boards.greenhouse.io/${slug}/jobs/${job.id}`,
    })),
    meta: { total: jobs.length },
  });
}

export async function writeFixture(
  s3: S3Client,
  bucket: string,
  slug: string,
  jobs: FixtureJob[],
): Promise<void> {
  const key = fixtureKey(slug);
  if (key === undefined) throw new RangeError(`Not a test board: ${slug}`);
  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: fixtureFeed(slug, jobs),
      ContentType: 'application/json',
    }),
  );
}

export async function deleteFixture(s3: S3Client, bucket: string, slug: string): Promise<void> {
  const key = fixtureKey(slug);
  if (key !== undefined) await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}

/** The fixture's list, or undefined when the slug is not a test board's or has none. */
export async function readFixture(
  s3: S3Client,
  bucket: string,
  slug: string,
): Promise<string | undefined> {
  const key = fixtureKey(slug);
  if (key === undefined) return undefined;
  try {
    const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    return await res.Body?.transformToString();
  } catch (error) {
    if ((error as { name?: string }).name === 'NoSuchKey') return undefined;
    throw error;
  }
}
