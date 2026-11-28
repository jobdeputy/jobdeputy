import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { VERSION_FACT_FIELDS } from '@jobdeputy/shared';
import type { Job } from './job-repository.js';

/**
 * #125: the tailored versions an applied job records it was sent with (`appliedResumeId`,
 * `appliedCoverLetterId`): their marks, which keep pruning off them, and what the jobs API may
 * read of one to record it. Used by the jobs repository's stage change and sent-with change.
 */

/** #125: what may be read of a tailored version to record it (`VERSION_FACT_FIELDS`). */
export interface VersionFacts {
  documentId: string;
  origin?: string;
  kind?: string;
  status?: string;
  companyKey?: string;
  jobIds?: string[];
  pruningAt?: string;
}

/** #125: the result of changing what an applied job was sent with. */
export type SentResult =
  | { kind: 'ok'; job: Job }
  | { kind: 'not-found' }
  /** Not applied to (stage `new`): nothing was sent. */
  | { kind: 'not-applied'; job: Job }
  /** That version can't be recorded for this job: not the user's, not ready, another company's. */
  | { kind: 'invalid'; field: 'resume' | 'letter' }
  /** Changed meanwhile (the job, or a version pruned): the job as it is now. */
  | { kind: 'conflict'; job: Job };

/** #125: what may be read of a version to record it (a projection IAM enforces). */
export async function versionFacts(
  client: DynamoDBDocumentClient,
  table: string,
  userId: string,
  documentId: string,
): Promise<VersionFacts | undefined> {
  const names = Object.fromEntries(VERSION_FACT_FIELDS.map((field, i) => [`#v${i}`, field]));
  const res = await client.send(
    new GetCommand({
      TableName: table,
      Key: { userId, documentId },
      ProjectionExpression: Object.keys(names).join(', '),
      ExpressionAttributeNames: names,
      ConsistentRead: true,
    }),
  );
  if (!res.Item) return undefined;
  const item = res.Item as VersionFacts & { jobIds?: string[] | Set<string> };
  return { ...item, jobIds: item.jobIds ? [...item.jobIds] : [] };
}

/**
 * #125: adds the job to (or removes it from) a version's `appliedJobIds`, a string set that
 * DynamoDB drops when it empties. Only on a version that still exists (an update would
 * otherwise create a stub item) and is not being pruned.
 */
export function versionMark(
  table: string,
  userId: string,
  documentId: string,
  jobId: string,
  op: 'ADD' | 'DELETE',
) {
  return {
    Update: {
      TableName: table,
      Key: { userId, documentId },
      UpdateExpression: `${op} appliedJobIds :job`,
      // Not one being pruned (its files may be gone already, #125).
      ConditionExpression: 'attribute_exists(documentId) AND attribute_not_exists(pruningAt)',
      ExpressionAttributeValues: { ':job': new Set([jobId]) },
    },
  };
}
