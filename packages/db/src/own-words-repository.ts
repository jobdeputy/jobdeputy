import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { OwnWordsJob } from '@jobdeputy/shared';
import type { AuditWrite } from './audit-repository.js';
import { getItem, putVersioned, type Versioned } from './versioned.js';

/** #1267: `users` → `OWN_WORDS` (docs/data-model.md): the person's jobs in their own words. */
export interface OwnWordsFields {
  jobs: OwnWordsJob[];
}
export type OwnWordsItem = Versioned<OwnWordsFields>;

const SK = 'OWN_WORDS';

export class OwnWordsRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly tableName: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  get(userId: string): Promise<OwnWordsItem | undefined> {
    return getItem<OwnWordsFields>(this.client, this.tableName, userId, SK);
  }

  /** Every job as it is to be, at the version read, with its audit entry in one transaction. */
  save(
    userId: string,
    fields: OwnWordsFields,
    expectedVersion: number,
    audit: AuditWrite,
  ): Promise<OwnWordsItem> {
    return putVersioned(
      this.client,
      this.tableName,
      { userId, sk: SK, type: 'own_words' },
      fields,
      expectedVersion,
      this.now(),
      audit,
    );
  }
}
