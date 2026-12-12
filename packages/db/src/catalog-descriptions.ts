import { gunzipSync, gzipSync } from 'node:zlib';
import {
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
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

/**
 * #517: a key our own rules refuse: a bug of ours, never the storage's (a reader stops on it,
 * where a file that cannot be read, or unzipped, is an outage of the bucket).
 */
export class DescriptionKeyError extends RangeError {
  override name = 'DescriptionKeyError';
}

export function descriptionKey(boardKey: string, jobId: string): string {
  if (!isBoardKey(boardKey)) throw new DescriptionKeyError(`Not a board key: ${boardKey}`);
  if (!JOB_ID.test(jobId)) throw new DescriptionKeyError(`Not a catalog job ID: ${jobId}`);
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

  /**
   * A job's description, or `undefined` when there is none. A role that may list the prefix only
   * under a condition on it (the visit worker's, #517) is answered "access denied", not "no such
   * key", for a file that is not there: a listing of that key alone then says whether it is gone.
   * Any other failure is thrown: a file that cannot be reached is not a file that is gone.
   */
  async read(boardKey: string, jobId: string): Promise<string | undefined> {
    const key = descriptionKey(boardKey, jobId);
    try {
      const res = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      const bytes = await res.Body?.transformToByteArray();
      return bytes === undefined
        ? undefined
        : gunzipSync(bytes, { maxOutputLength: DESCRIPTION_MAX_CHARS * 4 }).toString('utf8');
    } catch (error) {
      if (error instanceof Error && error.name === 'NoSuchKey') return undefined;
      if (error instanceof Error && error.name === 'AccessDenied' && (await this.gone(key))) {
        return undefined;
      }
      throw error;
    }
  }

  /** The key is not in the bucket, by a listing of that key alone; `false` if it may not list. */
  private async gone(key: string): Promise<boolean> {
    try {
      const listed = await this.s3.send(
        new ListObjectsV2Command({ Bucket: this.bucket, Prefix: key, MaxKeys: 1 }),
      );
      return !(listed.Contents ?? []).some((object) => object.Key === key);
    } catch (error) {
      if (error instanceof Error && error.name === 'AccessDenied') return false;
      throw error;
    }
  }
}
