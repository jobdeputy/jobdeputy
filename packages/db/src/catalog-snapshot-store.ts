import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';

const zip = promisify(gzip);
const unzip = promisify(gunzip);

const named = (error: unknown, ...names: string[]) =>
  error instanceof Error && names.includes(error.name);
const status = (error: unknown): number | undefined =>
  (error as { $metadata?: { httpStatusCode?: number } } | undefined)?.$metadata?.httpStatusCode;

/**
 * The name of the error for a stored file that cannot be read as one (the same name as the
 * rules' `SnapshotDamagedError` in `@jobdeputy/catalog`, which this package does not import):
 * no retry mends such a file.
 */
export const SNAPSHOT_DAMAGED = 'SnapshotDamagedError';

class NotGzipError extends Error {
  constructor(readonly version: string) {
    super('Not gzip');
  }
}

/** What a read gives: the object's text and the version a later write is conditional on. */
export interface StoredSnapshot {
  text: string;
  version: string;
}

/**
 * #382: the catalog's published files in S3 (`catalog/snapshots/`, `catalog/archive/`), for
 * the publisher's rules (`SnapshotStore` of `@jobdeputy/catalog`). A key that ends in `.gz` is
 * stored compressed. A version is the object's ETag, and a write is conditional on it (S3
 * `If-Match`; `If-None-Match: *` for an object that must not be there yet), so of two writers
 * of one object one is refused.
 *
 * A role that may list the bucket only under a prefix is told "access denied" for an object
 * that is not there, not "no such key" (as `CatalogVisitFiles`): a listing of the key alone
 * then tells the two apart.
 */
export class CatalogSnapshotStore {
  constructor(
    private readonly s3: Pick<S3Client, 'send'>,
    private readonly bucket: string,
  ) {}

  /**
   * The object, or `undefined` when there is none. Read at most twice: again after an "access
   * denied" for a key that a listing then holds (it was written in between), and again after
   * compressed bytes that do not open (a download cut short). The two reads are all there
   * are, whichever cause used the first: bytes that do not open on the last one are a damaged
   * file (were it only a download cut short, the stream's next try reads the file whole).
   * That error carries the `version` of the object that was read, for `removeIf`.
   */
  async get(key: string): Promise<StoredSnapshot | undefined> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await this.read(key);
      } catch (error) {
        if (named(error, 'NoSuchKey')) return undefined;
        if (named(error, 'AccessDenied')) {
          if (await this.gone(key)) return undefined;
          if (attempt === 0) continue;
        }
        if (error instanceof NotGzipError) {
          if (attempt === 0) continue;
          throw Object.assign(new Error(`Not a snapshot file: ${key} is not gzip`), {
            name: SNAPSHOT_DAMAGED,
            version: error.version,
          });
        }
        throw error;
      }
    }
  }

  private async read(key: string): Promise<StoredSnapshot> {
    const res = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    const bytes = Buffer.from((await res.Body?.transformToByteArray()) ?? []);
    if (res.ETag === undefined) throw new Error(`S3 gave no ETag for ${key}`);
    if (!key.endsWith('.gz')) return { text: bytes.toString(), version: res.ETag };
    let text: string;
    try {
      text = (await unzip(bytes)).toString('utf8');
    } catch {
      throw new NotGzipError(res.ETag);
    }
    return { text, version: res.ETag };
  }

  /**
   * The key is not in the bucket, by a listing of that key alone. `false` if the role may not
   * list (the caller then reads once more and throws that read's refusal); any other failure
   * is thrown.
   */
  private async gone(key: string): Promise<boolean> {
    try {
      const listed = await this.s3.send(
        new ListObjectsV2Command({ Bucket: this.bucket, Prefix: key, MaxKeys: 1 }),
      );
      return !(listed.Contents ?? []).some((object) => object.Key === key);
    } catch (error) {
      if (named(error, 'AccessDenied')) return false;
      throw error;
    }
  }

  /**
   * Writes the object if it is still at `version` (`undefined`: if there is none). `false`
   * when it is not, or when another conditional write of it was under way: the caller reads
   * again. Any other failure is thrown.
   */
  async put(key: string, text: string, version: string | undefined): Promise<boolean> {
    const gz = key.endsWith('.gz');
    try {
      await this.s3.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: gz ? await zip(Buffer.from(text, 'utf8')) : text,
          ContentType: gz ? 'application/gzip' : 'application/json',
          ...(version === undefined ? { IfNoneMatch: '*' } : { IfMatch: version }),
        }),
      );
      return true;
    } catch (error) {
      // 412: the condition failed. 409: a conditional write of the same key was in flight.
      // 404 with If-Match: the object was removed since it was read.
      if (named(error, 'PreconditionFailed', 'ConditionalRequestConflict')) return false;
      if (status(error) === 412 || status(error) === 409) return false;
      if (version !== undefined && named(error, 'NoSuchKey')) return false;
      if (version !== undefined && named(error, 'AccessDenied') && (await this.gone(key))) {
        return false;
      }
      throw error;
    }
  }

  /** Writes an object whatever is there (the archive: a batch's retry writes the same again). */
  async write(key: string, text: string): Promise<void> {
    const gz = key.endsWith('.gz');
    await this.s3.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: gz ? await zip(Buffer.from(text, 'utf8')) : text,
        ContentType: gz ? 'application/gzip' : 'application/json',
      }),
    );
  }

  /**
   * #382 (the weekly repair): every object under the prefix, a thousand a request, each with
   * the version `removeIf` takes (its ETag, as `get` gives it) and the time of its last write.
   */
  async list(prefix: string): Promise<{ key: string; version?: string; modifiedAt?: Date }[]> {
    const keys: { key: string; version?: string; modifiedAt?: Date }[] = [];
    for await (const page of this.listPages(prefix)) keys.push(...page);
    return keys;
  }

  /** Every object under the prefix, a page (up to 1,000) at a time. */
  async *listPages(
    prefix: string,
  ): AsyncGenerator<{ key: string; version?: string; modifiedAt?: Date }[]> {
    let token: string | undefined;
    do {
      const keys: { key: string; version?: string; modifiedAt?: Date }[] = [];
      const page = await this.s3.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: prefix,
          ...(token ? { ContinuationToken: token } : {}),
        }),
      );
      for (const object of page.Contents ?? []) {
        if (!object.Key) continue;
        keys.push({
          key: object.Key,
          ...(object.ETag ? { version: object.ETag } : {}),
          ...(object.LastModified ? { modifiedAt: object.LastModified } : {}),
        });
      }
      yield keys;
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token !== undefined);
  }

  /** Removes an object; one that is not there is no failure. */
  async remove(key: string): Promise<void> {
    await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  /**
   * Removes the object if it is still at `version` (S3 `If-Match` on the delete). `false`
   * when it is another object by now, or is not there: the caller's view of it is out of
   * date. Any other failure is thrown.
   */
  async removeIf(key: string, version: string): Promise<boolean> {
    try {
      await this.s3.send(
        new DeleteObjectCommand({ Bucket: this.bucket, Key: key, IfMatch: version }),
      );
      return true;
    } catch (error) {
      if (named(error, 'PreconditionFailed', 'ConditionalRequestConflict', 'NoSuchKey')) {
        return false;
      }
      if ([404, 409, 412].includes(status(error) ?? 0)) return false;
      if (named(error, 'AccessDenied') && (await this.gone(key))) return false;
      throw error;
    }
  }
}
