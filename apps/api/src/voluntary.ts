import { DecryptCommand, EncryptCommand, type KMSClient } from '@aws-sdk/client-kms';
import { type AuditWrite, VersionConflictError, type VoluntaryRepository } from '@jobdeputy/db';
import {
  createLogger,
  DECLINED_VOLUNTARY,
  type VoluntaryAnswers,
  voluntaryAnswers,
  voluntaryEncryptionContext,
} from '@jobdeputy/shared';

const logger = createLogger('api-voluntary');

/** KMS errors meaning this ciphertext will never decrypt with this key and context. */
const UNDECRYPTABLE = new Set(['InvalidCiphertextException', 'IncorrectKeyException']);

/** The voluntary answers as the user sees them, with the version a save must send back. */
export interface VoluntaryView extends VoluntaryAnswers {
  version: number;
  /**
   * #54 PR C: saved answers that could not be read back and so read as `decline` (all of them
   * when the stored item can't be decrypted or parsed). Not the person's choice: the extension
   * leaves those questions empty. Only present when there are any.
   */
  unreadable?: (keyof VoluntaryAnswers)[];
  /**
   * #118: made from forms only (never saved by the person here): an answer it holds as
   * `decline` may still be filled from a form. Only present when so.
   */
  fromForm?: true;
}

const ALL_UNREADABLE = Object.keys(DECLINED_VOLUNTARY) as (keyof VoluntaryAnswers)[];

/**
 * #53 (decision 0019): the voluntary self-identification answers, encrypted with the cell's KMS
 * key before they are stored and decrypted only here. The encryption context ties each
 * ciphertext to its user and to this purpose; the IAM grant requires that context, so no
 * other function can decrypt them. The answers are never logged or audited.
 */
export interface VoluntaryStore {
  /** Every answer `decline` (version 0) until the user saves. */
  get(userId: string): Promise<VoluntaryView>;
  /**
   * #118: the saved version (0: never saved) and whether only forms made it (`fromForm`), read
   * without decrypting anything.
   */
  state(userId: string): Promise<{ version: number; fromForm: boolean }>;
  save(
    userId: string,
    answers: VoluntaryAnswers,
    expectedVersion: number,
    audit: AuditWrite,
    /** #118: saved from a form's answers (the Profile page's own save leaves this out). */
    fromForm?: boolean,
  ): Promise<VoluntaryView>;
}

export function kmsVoluntaryStore(
  repo: Pick<VoluntaryRepository, 'get' | 'save'>,
  kms: Pick<KMSClient, 'send'>,
  keyArn: string,
): VoluntaryStore {
  return {
    async state(userId) {
      const item = await repo.get(userId);
      return { version: item?.version ?? 0, fromForm: item?.fromForm === true };
    },
    async get(userId) {
      const item = await repo.get(userId);
      if (!item) return { version: 0, ...DECLINED_VOLUNTARY };
      let plaintext: Uint8Array | undefined;
      try {
        plaintext = (
          await kms.send(
            new DecryptCommand({
              KeyId: keyArn,
              CiphertextBlob: item.ciphertext,
              EncryptionContext: voluntaryEncryptionContext(userId),
            }),
          )
        ).Plaintext;
      } catch (error) {
        // A ciphertext this key can never open (corrupt, or made under another key) must not
        // lock the user out: it reads as decline, and their next save replaces it. Anything
        // else (throttling, an outage) is a real error.
        if (!UNDECRYPTABLE.has((error as Error).name)) throw error;
        logger.warn('Stored voluntary answers cannot be decrypted; reading them as decline', {
          reason: (error as Error).name,
        });
        return {
          version: item.version,
          ...DECLINED_VOLUNTARY,
          unreadable: [...ALL_UNREADABLE],
          ...(item.fromForm ? { fromForm: true as const } : {}),
        };
      }
      if (!plaintext) throw new Error('KMS returned no plaintext');
      const { answers, unreadable } = readable(parsed(plaintext));
      return {
        version: item.version,
        ...answers,
        ...(unreadable.length > 0 ? { unreadable } : {}),
        ...(item.fromForm ? { fromForm: true as const } : {}),
      };
    },
    async save(userId, answers, expectedVersion, audit, fromForm = false) {
      // A stale save is refused before KMS is asked (the write checks again).
      const current = (await repo.get(userId))?.version ?? 0;
      if (current !== expectedVersion) throw new VersionConflictError(current);
      const res = await kms.send(
        new EncryptCommand({
          KeyId: keyArn,
          Plaintext: new TextEncoder().encode(JSON.stringify(voluntaryAnswers.parse(answers))),
          EncryptionContext: voluntaryEncryptionContext(userId),
        }),
      );
      if (!res.CiphertextBlob) throw new Error('KMS returned no ciphertext');
      const saved = await repo.save(userId, res.CiphertextBlob, expectedVersion, audit, fromForm);
      return { version: saved.version, ...answers };
    },
  };
}

/**
 * The decrypted JSON, or `undefined` when it isn't JSON. Never throws: a parse error quotes
 * its input, and the answers must never reach a log (decision 0019).
 */
function parsed(plaintext: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(plaintext));
  } catch {
    logger.warn('Stored voluntary answers are unreadable; reading them as decline');
    return undefined;
  }
}

/**
 * Stored answers as today's schema allows: one no longer allowed (a value renamed or dropped
 * since it was saved), or all of them when unreadable, reads as `decline`, so the user still gets a version to save over
 * instead of an error.
 */
function readable(stored: unknown): {
  answers: VoluntaryAnswers;
  unreadable: (keyof VoluntaryAnswers)[];
} {
  const fields = (typeof stored === 'object' && stored !== null ? stored : {}) as Record<
    string,
    unknown
  >;
  const answers = { ...DECLINED_VOLUNTARY };
  const unreadable: (keyof VoluntaryAnswers)[] = [];
  for (const key of ALL_UNREADABLE) {
    const ok = voluntaryAnswers.shape[key].safeParse(fields[key]);
    if (ok.success) (answers as Record<string, string>)[key] = ok.data;
    else unreadable.push(key);
  }
  return { answers, unreadable };
}
