import { DeleteObjectsCommand, ListObjectsV2Command, type S3Client } from '@aws-sdk/client-s3';
import { DERIVED_PREFIX, SCANNED_PREFIX } from '@jobdeputy/shared';

/**
 * Deletes every file under the user's two prefixes (uploads and derived files), page by
 * page (S3 lists at most 1,000 keys at a time). A partial delete fails loudly, so the
 * message is retried rather than the account being reported erased. Returns the count.
 */
export async function eraseUserFiles(
  s3: Pick<S3Client, 'send'>,
  bucket: string,
  userId: string,
): Promise<number> {
  let deleted = 0;
  for (const prefix of [`${SCANNED_PREFIX}${userId}/`, `${DERIVED_PREFIX}${userId}/`]) {
    let token: string | undefined;
    do {
      const page = await s3.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: prefix,
          ...(token ? { ContinuationToken: token } : {}),
        }),
      );
      const keys = (page.Contents ?? []).flatMap((o) => (o.Key ? [{ Key: o.Key }] : []));
      if (keys.length > 0) {
        const res = await s3.send(
          new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: keys, Quiet: true } }),
        );
        if (res.Errors?.length) throw new Error(`Could not delete ${res.Errors.length} files`);
        deleted += keys.length;
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
  }
  return deleted;
}
