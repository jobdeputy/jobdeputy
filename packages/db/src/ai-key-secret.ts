import { DecryptCommand, type KMSClient } from '@aws-sdk/client-kms';
import type { AiKey } from './ai-key-repository.js';

/**
 * A saved key as its provider takes it (decision 0009), for the functions that may decrypt: the
 * workers that call providers, and the in-app chat (0036). KMS refuses unless the context matches
 * the one used to encrypt: this user, this provider. Never log, store or return what it gives.
 */
export async function decryptAiKey(
  kms: Pick<KMSClient, 'send'>,
  { userId, provider, ciphertext }: Pick<AiKey, 'userId' | 'provider' | 'ciphertext'>,
): Promise<string> {
  const res = await kms.send(
    new DecryptCommand({ CiphertextBlob: ciphertext, EncryptionContext: { userId, provider } }),
  );
  if (!res.Plaintext) throw new Error('KMS returned no plaintext');
  return new TextDecoder().decode(res.Plaintext);
}
