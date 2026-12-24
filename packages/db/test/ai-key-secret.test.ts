import type { DecryptCommand } from '@aws-sdk/client-kms';
import { describe, expect, it, vi } from 'vitest';
import { decryptAiKey } from '../src/index.js';

const saved = { userId: 'u1', provider: 'openai', ciphertext: new Uint8Array([1, 2]) } as const;

describe('decryptAiKey (0009)', () => {
  it('asks for this user’s and provider’s key alone', async () => {
    const send = vi.fn(async (_: DecryptCommand) => ({
      Plaintext: new TextEncoder().encode('plain'),
    }));
    expect(await decryptAiKey({ send } as never, saved)).toBe('plain');
    expect(send.mock.calls[0]?.[0].input).toEqual({
      CiphertextBlob: saved.ciphertext,
      EncryptionContext: { userId: 'u1', provider: 'openai' },
    });
  });

  it('fails when KMS gives nothing', async () => {
    await expect(decryptAiKey({ send: async () => ({}) } as never, saved)).rejects.toThrow();
  });
});
