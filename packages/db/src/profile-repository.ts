import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { ApplicantAnswers, ProfileInput, SavedQuestion } from '@jobdeputy/shared';
import { type AuditWrite, auditPut } from './audit-repository.js';
import { cancelledAt } from './client.js';
import { type GrantGuardItem, withGrantGuard } from './grant-repository.js';
import { transactWrite } from './transact.js';
import { getItem, putVersioned, VersionConflictError, type Versioned } from './versioned.js';

/**
 * `users` → `PROFILE` (docs/data-model.md). `email`, `homeCell` and `termsAcceptedAt` (#408: when
 * `termsVersion` was agreed to, ISO time) are set by the server.
 */
export type ProfileFields = Omit<ProfileInput, 'version'> & {
  email?: string;
  homeCell: string;
  termsAcceptedAt?: string;
};
export type Profile = Versioned<ProfileFields>;

export class ProfileRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly tableName: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  get(userId: string): Promise<Profile | undefined> {
    return getItem<ProfileFields>(this.client, this.tableName, userId, 'PROFILE');
  }

  save(
    userId: string,
    fields: ProfileFields,
    expectedVersion: number,
    audit: AuditWrite,
  ): Promise<Profile> {
    return putVersioned(
      this.client,
      this.tableName,
      { userId, sk: 'PROFILE', type: 'profile' },
      fields,
      expectedVersion,
      this.now(),
      audit,
    );
  }

  /**
   * #273 (0027): an agent's skills change (save_skills). An update of `skills` alone (with
   * `version` and `updatedAt`), only on the profile item at `expectedVersion`, so nothing else
   * on any item can be written or erased; its audit entry, then the grant's guard last. A
   * changed version is VersionConflictError; a failed guard, GrantGuardError.
   */
  async setSkills(
    profile: Profile,
    skills: string[],
    audit: AuditWrite,
    guard: GrantGuardItem,
  ): Promise<Profile> {
    const at = this.now();
    const next = { ...profile, skills, version: profile.version + 1, updatedAt: at.toISOString() };
    const items: GrantGuardItem[] = [
      {
        Update: {
          TableName: this.tableName,
          Key: { userId: profile.userId, sk: 'PROFILE' },
          UpdateExpression: 'SET skills = :skills, version = :next, updatedAt = :at',
          ConditionExpression: 'version = :expected AND #type = :profile',
          ExpressionAttributeNames: { '#type': 'type' },
          ExpressionAttributeValues: {
            ':skills': skills,
            ':next': next.version,
            ':at': next.updatedAt,
            ':expected': profile.version,
            ':profile': 'profile',
          },
        },
      },
      auditPut(audit, profile.userId, at),
    ];
    try {
      await withGrantGuard(items, guard, (all) =>
        transactWrite(this.client, { TransactItems: all }),
      );
    } catch (error) {
      if (cancelledAt(error, 0)) throw new VersionConflictError(-1);
      throw error;
    }
    return next;
  }
}

/** `users` → `APPLICANT` (#53, decision 0019): the everyday answers application forms ask for. */
export type ApplicantFields = ApplicantAnswers;
export type Applicant = Versioned<ApplicantFields>;

export class ApplicantRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly tableName: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  get(userId: string): Promise<Applicant | undefined> {
    return getItem<ApplicantFields>(this.client, this.tableName, userId, 'APPLICANT');
  }

  save(
    userId: string,
    fields: ApplicantFields,
    expectedVersion: number,
    audit: AuditWrite,
  ): Promise<Applicant> {
    return putVersioned(
      this.client,
      this.tableName,
      { userId, sk: 'APPLICANT', type: 'applicant' },
      fields,
      expectedVersion,
      this.now(),
      audit,
    );
  }
}

/** `users` → `QUESTIONS` (#119): the person's own answers to questions beyond the profile. */
export interface QuestionsFields {
  entries: SavedQuestion[];
}
export type Questions = Versioned<QuestionsFields>;

export class QuestionsRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly tableName: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  get(userId: string): Promise<Questions | undefined> {
    return getItem<QuestionsFields>(this.client, this.tableName, userId, 'QUESTIONS');
  }

  save(
    userId: string,
    fields: QuestionsFields,
    expectedVersion: number,
    audit: AuditWrite,
  ): Promise<Questions> {
    return putVersioned(
      this.client,
      this.tableName,
      { userId, sk: 'QUESTIONS', type: 'questions' },
      fields,
      expectedVersion,
      this.now(),
      audit,
    );
  }
}

/**
 * `users` → `VOLUNTARY` (#53, decision 0019): the voluntary self-identification answers, only
 * as `ciphertext` (KMS, encryption context `voluntaryEncryptionContext(userId)`). This
 * repository never sees them in the clear; the profile API encrypts and decrypts.
 */
export interface VoluntaryFields {
  ciphertext: Uint8Array;
  /**
   * #118: made from forms' answers, never saved by the person on the Profile page (their save
   * removes it): later forms may still fill an answer it holds as `decline`. Says nothing of
   * which answers, nor their values.
   */
  fromForm?: boolean;
}
export type Voluntary = Versioned<VoluntaryFields>;

export class VoluntaryRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly tableName: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  get(userId: string): Promise<Voluntary | undefined> {
    return getItem<VoluntaryFields>(this.client, this.tableName, userId, 'VOLUNTARY');
  }

  save(
    userId: string,
    ciphertext: Uint8Array,
    expectedVersion: number,
    audit: AuditWrite,
    fromForm = false,
  ): Promise<Voluntary> {
    return putVersioned(
      this.client,
      this.tableName,
      { userId, sk: 'VOLUNTARY', type: 'voluntary' },
      { ciphertext, ...(fromForm ? { fromForm: true } : {}) },
      expectedVersion,
      this.now(),
      audit,
    );
  }
}
