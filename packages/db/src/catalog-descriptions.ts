import { gunzipSync, gzipSync } from 'node:zlib';
import { GetObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { isBoardKey } from './catalog-board-repository.js';

/**
 * #381 (data-model, "S3"; docs/flows/catalog.md, "Descriptions"): a catalog job's description,
 * `catalog/descriptions/<boardKey>/<jobId>.txt.gz`. Plain text (never HTML), at most 32,000
 * characters, with recruiters' personal data already removed (`scrubPersonalData` in
 * `@jobdeputy/catalog`), gzipped. No user data.
 *
 * Writing the same text again is harmless: the visit worker may write a file twice when its
 * message is delivered again. A posting that is listed again reuses the same path. The file is
 * removed by the publisher once its job has expired from `catalog-jobs` (#382 and later).
 */
export const CATALOG_DESCRIPTIONS_PREFIX = 'catalog/descriptions/';

/** A catalog job's ID: `hashId`'s 32 hex characters. */
const JOB_ID = /^[0-9a-f]{32}$/;

/** At most this many characters are stored (0008, `JOB_LIMITS.descriptionChars`). */
export const DESCRIPTION_MAX_CHARS = 32_000;

export function descriptionKey(boardKey: string, jobId: string): string {
  if (!isBoardKey(boardKey)) throw new RangeError(`Not a board key: ${boardKey}`);
  if (!JOB_ID.test(jobId)) throw new RangeError(`Not a catalog job ID: ${jobId}`);
  return `${CATALOG_DESCRIPTIONS_PREFIX}${boardKey}/${jobId}.txt.gz`;
}

export class CatalogDescriptions {
  constructor(
    private readonly s3: Pick<S3Client, 'send'>,
    private readonly bucket: string,
  ) {}

  /** Stores a job's (scrubbed) description, in place of any earlier one. */
  async save(boardKey: string, jobId: string, text: string): Promise<void> {
    if (text.length > DESCRIPTION_MAX_CHARS) {
      throw new RangeError(`A description of ${text.length} characters is too long`);
    }
    await this.s3.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: descriptionKey(boardKey, jobId),
        Body: gzipSync(Buffer.from(text, 'utf8')),
        ContentType: 'application/gzip',
      }),
    );
  }

  /** A job's description, or `undefined` when there is none. */
  async read(boardKey: string, jobId: string): Promise<string | undefined> {
    try {
      const res = await this.s3.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: descriptionKey(boardKey, jobId) }),
      );
      const bytes = await res.Body?.transformToByteArray();
      return bytes === undefined
        ? undefined
        : gunzipSync(bytes, { maxOutputLength: DESCRIPTION_MAX_CHARS * 4 }).toString('utf8');
    } catch (error) {
      if (error instanceof Error && error.name === 'NoSuchKey') return undefined;
      throw error;
    }
  }
}
