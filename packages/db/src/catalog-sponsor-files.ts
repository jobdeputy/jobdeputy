import { gunzipSync, gzipSync } from 'node:zlib';
import {
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';

/**
 * #399 (data-model, "S3"; docs/flows/catalog.md, "Sponsor records"): a source of employers'
 * records on work visas, `catalog/sponsors/<source>.json.gz`: gzipped JSON, a `SponsorMap` of
 * `@jobdeputy/catalog` (built from open government data by `catalog-sponsors`, the maintainer's
 * script). No user data. This file only moves the bytes; what the JSON must be is checked by its
 * reader (`isSponsorMap`).
 */
export const CATALOG_SPONSORS_PREFIX = 'catalog/sponsors/';

export const SPONSOR_FILE_SOURCES = ['uscis_h1b', 'uk_sponsor_register'] as const;
export type SponsorFileSource = (typeof SPONSOR_FILE_SOURCES)[number];

/** A file unzipped to more than this is not read (the US source is about 10 MB). */
export const SPONSOR_FILE_MAX_BYTES = 200 * 1024 * 1024;

export const sponsorFileKey = (source: SponsorFileSource) =>
  `${CATALOG_SPONSORS_PREFIX}${source}.json.gz`;

/** The file is there, but is not gzipped JSON: a bad upload, never an outage. */
export class SponsorFileError extends Error {
  override name = 'SponsorFileError';
}

export class CatalogSponsorFiles {
  constructor(
    private readonly s3: Pick<S3Client, 'send'>,
    private readonly bucket: string,
  ) {}

  /** Stores a source's map, in place of the one before (the script's `--write`). */
  async save(source: SponsorFileSource, map: unknown): Promise<void> {
    await this.s3.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: sponsorFileKey(source),
        Body: gzipSync(Buffer.from(JSON.stringify(map), 'utf8')),
        ContentType: 'application/gzip',
      }),
    );
  }

  /**
   * A source's map as parsed JSON, or `undefined` when there is no file (`NoSuchKey`; for the
   * visit worker's role, which may list the prefix only under a condition on it, "access denied"
   * and a listing of that key alone that does not find it, as `CatalogDescriptions.read`). A file
   * that is not gzipped JSON throws `SponsorFileError`; any other failure (the bucket not
   * answering) is thrown as it is.
   */
  async read(source: SponsorFileSource): Promise<unknown> {
    const key = sponsorFileKey(source);
    let bytes: Uint8Array | undefined;
    try {
      const res = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      bytes = await res.Body?.transformToByteArray();
    } catch (error) {
      if (error instanceof Error && error.name === 'NoSuchKey') return undefined;
      if (error instanceof Error && error.name === 'AccessDenied' && (await this.gone(key))) {
        return undefined;
      }
      throw error;
    }
    if (bytes === undefined) return undefined;
    try {
      return JSON.parse(
        gunzipSync(bytes, { maxOutputLength: SPONSOR_FILE_MAX_BYTES }).toString('utf8'),
      );
    } catch (error) {
      throw new SponsorFileError(
        `${key} is not gzipped JSON: ${error instanceof Error ? error.message : String(error)}`,
      );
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
