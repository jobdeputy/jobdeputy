import { GetObjectCommand, NoSuchKey, PutObjectTaggingCommand, S3Client } from '@aws-sdk/client-s3';
import { SendMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
import { createLogger } from '@jobdeputy/shared';
import { z } from 'zod';

/**
 * #1228 (decision 0037): stands in for GuardDuty in a contributor's test stack, since AWS's free
 * plan has no GuardDuty. It knows one "virus", the harmless EICAR test file, so it protects no one:
 * the stack refuses it anywhere but in a contributor's or pull request's own stack.
 *
 * It does what GuardDuty does for the rest of the app: tags the upload, then reports the result in
 * GuardDuty's own event shape.
 */
const logger = createLogger('scan-stand-in');

// Its two halves, so this file is not itself taken for the test virus.
const EICAR = ['EICAR-STANDARD-', 'ANTIVIRUS-TEST-FILE'].join('');

/** S3's own notification. Its keys are URL-encoded. */
const uploads = z.object({
  Records: z.array(
    z.object({
      s3: z.object({
        bucket: z.object({ name: z.string() }),
        object: z.object({ key: z.string(), eTag: z.string() }),
      }),
    }),
  ),
});
type Upload = z.infer<typeof uploads>['Records'][number]['s3'];

export interface ScanDeps {
  /** The file, or undefined if it is already gone. */
  read(bucket: string, key: string): Promise<Uint8Array | undefined>;
  tag(bucket: string, key: string, status: string): Promise<void>;
  report(event: unknown): Promise<void>;
}

export async function scan(event: unknown, deps: ScanDeps): Promise<void> {
  for (const { s3 } of uploads.parse(event).Records) await scanOne(s3, deps);
}

async function scanOne({ bucket, object }: Upload, deps: ScanDeps): Promise<void> {
  const key = decodeURIComponent(object.key.replaceAll('+', ' '));
  const bytes = await deps.read(bucket.name, key);
  if (!bytes) return;
  const status = Buffer.from(bytes).includes(EICAR) ? 'THREATS_FOUND' : 'NO_THREATS_FOUND';
  // The tag first, as GuardDuty does: the download rule reads it.
  await deps.tag(bucket.name, key, status);
  await deps.report({
    'detail-type': 'GuardDuty Malware Protection Object Scan Result',
    detail: {
      s3ObjectDetails: { bucketName: bucket.name, objectKey: key, eTag: object.eTag },
      scanResultDetails: { scanResultStatus: status },
    },
  });
  logger.info('Stand-in scan', { status });
}

const s3 = new S3Client({});
const sqs = new SQSClient({});

export const handler = (event: unknown): Promise<void> =>
  scan(event, {
    async read(Bucket, Key) {
      try {
        const res = await s3.send(new GetObjectCommand({ Bucket, Key }));
        return await res.Body?.transformToByteArray();
      } catch (error) {
        if (error instanceof NoSuchKey) return undefined;
        // Without list rights, S3 answers AccessDenied for a file that is gone (#227).
        if ((error as Error).name !== 'AccessDenied') throw error;
        logger.warn('Upload gone, or not readable');
        return undefined;
      }
    },
    async tag(Bucket, Key, status) {
      const TagSet = [{ Key: 'GuardDutyMalwareScanStatus', Value: status }];
      await s3.send(new PutObjectTaggingCommand({ Bucket, Key, Tagging: { TagSet } }));
    },
    async report(body) {
      await sqs.send(
        new SendMessageCommand({
          QueueUrl: process.env.SCAN_RESULTS_QUEUE_URL,
          MessageBody: JSON.stringify(body),
        }),
      );
    },
  });
