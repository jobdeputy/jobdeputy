import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { isBoardKey, isVisitId } from './catalog-board-repository.js';

/**
 * #372 (data-model, "S3"; docs/flows/catalog.md, "Guards"): the two files a visit keeps in S3,
 * both lists of job IDs too long for a board's item. They hold no user data.
 *
 * - `catalog/visits/<boardKey>/<visitId>.json`: a long visit's place, kept across its runs. S3
 *   deletes it 2 days after it is written (the bucket's lifecycle rule).
 * - `catalog/pending/<boardKey>.json`: the job IDs the mass-close guard holds back, kept until
 *   the next full read settles the close.
 *
 * A file that is gone or cannot be read answers `undefined`, never an empty list: the worker
 * then starts the list again, or starts the guard again from the current read.
 *
 * S3 answers a missing file with "no such key" only to a role that may list the whole bucket;
 * to any other it answers "access denied". The reader's role may list these prefixes only (the
 * bucket also holds people's files), so on "access denied" the file's own key is listed: when
 * the listing succeeds and the file is not in it, the file is gone. Anything else is thrown, so
 * a role that really lacks access never reads as "gone".
 */
export const CATALOG_VISITS_PREFIX = 'catalog/visits/';
export const CATALOG_PENDING_PREFIX = 'catalog/pending/';

/** A long visit's place: what its earlier runs learned. */
export interface VisitPlace {
  /** The visit's one time, from its first run: every run compares and writes with it. */
  at: string;
  /** The IDs of the jobs listed so far. */
  seen: string[];
  /** An earlier run wrote a job. */
  changed: boolean;
  /**
   * #380: the readers' version every earlier run read every listed job with, throwing on none
   * and leaving no classifier rewrite over its cap. Absent: not so (or a place saved before
   * #380), and a list whose jobs carry their text then saves no validator at the visit's end.
   */
  readers?: number;
  /**
   * #380: the jobs the readers threw on in the earlier runs, and the jobs those runs' pages named
   * (kept ones too): the visit's end weighs the unread over the whole list.
   */
  unread?: number;
  listed?: number;
  /** #380: an earlier run left unread a job the catalog does not hold open. */
  lostUnread?: true;
}

/** A close the mass-close guard holds back. */
export interface PendingCloseFile {
  /** The visit that held it back, as in the board's `pendingClose`. */
  visitId: string;
  at: string;
  jobIds: string[];
}

// A board key is at most 500 bytes (`isBoardKey`), so both keys fit S3's 1,024 bytes.

export function visitPlaceKey(boardKey: string, visitId: string): string {
  if (!isBoardKey(boardKey)) throw new RangeError(`Not a board key: ${boardKey}`);
  if (!isVisitId(visitId)) throw new RangeError(`Not a visit ID: ${visitId}`);
  return `${CATALOG_VISITS_PREFIX}${boardKey}/${visitId}.json`;
}

export function pendingCloseKey(boardKey: string): string {
  if (!isBoardKey(boardKey)) throw new RangeError(`Not a board key: ${boardKey}`);
  return `${CATALOG_PENDING_PREFIX}${boardKey}.json`;
}

const isIds = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((id) => typeof id === 'string' && id !== '');
const count = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;
const isTime = (value: unknown): value is string =>
  typeof value === 'string' && !Number.isNaN(Date.parse(value));

function asPlace(value: unknown): VisitPlace | undefined {
  const place = value as Partial<VisitPlace> | null;
  if (typeof place !== 'object' || place === null) return undefined;
  if (!isTime(place.at) || !isIds(place.seen) || typeof place.changed !== 'boolean') {
    return undefined;
  }
  return {
    at: place.at,
    seen: place.seen,
    changed: place.changed,
    ...(Number.isInteger(place.readers) ? { readers: place.readers as number } : {}),
    ...(count(place.unread) ? { unread: place.unread } : {}),
    ...(count(place.listed) ? { listed: place.listed } : {}),
    ...(place.lostUnread === true ? { lostUnread: true as const } : {}),
  };
}

function asPending(value: unknown): PendingCloseFile | undefined {
  const pending = value as Partial<PendingCloseFile> | null;
  if (typeof pending !== 'object' || pending === null) return undefined;
  if (typeof pending.visitId !== 'string' || !isTime(pending.at) || !isIds(pending.jobIds)) {
    return undefined;
  }
  return { visitId: pending.visitId, at: pending.at, jobIds: pending.jobIds };
}

export class CatalogVisitFiles {
  constructor(
    private readonly s3: Pick<S3Client, 'send'>,
    private readonly bucket: string,
  ) {}

  private async put(key: string, value: unknown): Promise<void> {
    await this.s3.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: JSON.stringify(value),
        ContentType: 'application/json',
      }),
    );
  }

  /** The file's JSON, or `undefined` when it is gone or is not JSON. */
  private async get(key: string): Promise<unknown> {
    let text: string | undefined;
    try {
      const res = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      text = await res.Body?.transformToString();
    } catch (error) {
      if (error instanceof Error && error.name === 'NoSuchKey') return undefined;
      if (error instanceof Error && error.name === 'AccessDenied' && (await this.gone(key))) {
        return undefined;
      }
      throw error;
    }
    try {
      return JSON.parse(text ?? '');
    } catch {
      return undefined;
    }
  }

  /**
   * The key is not in the bucket, by a listing of that key alone. `false` if it may not list
   * (the caller then throws the first "access denied"); any other failure is thrown as it is.
   */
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

  private async delete(key: string): Promise<void> {
    // Deleting a file that is not there succeeds, so a repeated delete is harmless.
    await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  /** Saves a long visit's place, before the visit is queued again. */
  async savePlace(boardKey: string, visitId: string, place: VisitPlace): Promise<void> {
    await this.put(visitPlaceKey(boardKey, visitId), place);
  }

  /** The place, or `undefined` when S3 has deleted it: the visit then starts its list again. */
  async readPlace(boardKey: string, visitId: string): Promise<VisitPlace | undefined> {
    return asPlace(await this.get(visitPlaceKey(boardKey, visitId)));
  }

  async deletePlace(boardKey: string, visitId: string): Promise<void> {
    await this.delete(visitPlaceKey(boardKey, visitId));
  }

  /** Saves the held-back job IDs, before the board records the pending close. */
  async savePending(boardKey: string, pending: PendingCloseFile): Promise<void> {
    await this.put(pendingCloseKey(boardKey), pending);
  }

  /** The held-back IDs, or `undefined` when the file is gone: the guard then starts again. */
  async readPending(boardKey: string): Promise<PendingCloseFile | undefined> {
    return asPending(await this.get(pendingCloseKey(boardKey)));
  }

  async deletePending(boardKey: string): Promise<void> {
    await this.delete(pendingCloseKey(boardKey));
  }
}
