import { describe, expect, it, vi } from 'vitest';
import { type AiKey, setChatConsent } from '../src/lib/api/ai.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import type { ApiClient } from '../src/lib/api/index.ts';

/**
 * #857: the agreement that the in-app chat may use a key, as the web app asks for it and as the
 * fake API answers (apps/api/src/ai.ts). The chat's panel asks for it (Chat.test.tsx) and the key's card takes it
 * back (AiPage.test.tsx).
 */
// Built from repeated letters, so no secret scanner mistakes it for a real key.
const KEY = { apiKey: `sk-test-${'x'.repeat(24)}1234`, modelId: 'gpt-6-luna', consent: true };
const saved = async (api: ApiClient) =>
  (await api.request<{ keys: AiKey[] }>('GET', '/me/ai-keys')).keys[0];

describe('the chat agreement for a key (#857)', () => {
  it('asks the API’s own route', async () => {
    const request = vi.fn(async () => undefined);
    const api = { request } as unknown as ApiClient;
    await setChatConsent(api, 'openai', true);
    await setChatConsent(api, 'anthropic', false);
    expect(request.mock.calls).toEqual([
      ['PUT', '/me/ai-keys/openai', { chatConsent: true }],
      ['PUT', '/me/ai-keys/anthropic', { chatConsent: false }],
    ]);
  });

  it('is given for a saved key, keeps its first time, and is withdrawn', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await api.request('PUT', '/me/ai-keys/openai', KEY);
    expect(await saved(api)).not.toHaveProperty('chatConsentAt');
    const agreed = await setChatConsent(api, 'openai', true);
    expect(agreed.chatConsentAt).toEqual(expect.any(String));
    expect(agreed).not.toHaveProperty('apiKey');
    expect(await setChatConsent(api, 'openai', true)).toEqual(agreed);
    expect(await saved(api)).toEqual(agreed);
    await setChatConsent(api, 'openai', false);
    expect(await saved(api)).not.toHaveProperty('chatConsentAt');
  });

  it('comes with a save that says so, and goes when the key is replaced or removed', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    const withChat = { ...KEY, chatConsent: true };
    await api.request('PUT', '/me/ai-keys/openai', withChat);
    expect((await saved(api))?.chatConsentAt).toEqual(expect.any(String));
    await api.request('PUT', '/me/ai-keys/openai', KEY);
    expect(await saved(api)).not.toHaveProperty('chatConsentAt');
    await api.request('PUT', '/me/ai-keys/openai', withChat);
    await api.request('DELETE', '/me/ai-keys/openai');
    await api.request('PUT', '/me/ai-keys/openai', KEY);
    expect(await saved(api)).not.toHaveProperty('chatConsentAt');
  });

  it('is refused without a key, and while the key is being checked', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 60_000 });
    await expect(setChatConsent(api, 'openai', true)).rejects.toMatchObject({ kind: 'not-found' });
    await api.request('PUT', '/me/ai-keys/openai', KEY);
    await expect(setChatConsent(api, 'openai', true)).rejects.toMatchObject({
      kind: 'conflict',
      code: 'ai-key-checking',
    });
  });

  it('takes only a yes or a no', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await api.request('PUT', '/me/ai-keys/openai', KEY);
    await expect(
      api.request('PUT', '/me/ai-keys/openai', { chatConsent: 'yes' }),
    ).rejects.toMatchObject({ kind: 'invalid' });
  });
});
