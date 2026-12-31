import { describe, expect, it, vi } from 'vitest';
import { ownWordsLoader } from '../src/ai-source.js';

// #1267: own words leave the Region only for a person who agreed to that with their key.
describe('ownWordsLoader', () => {
  const jobs = [{ id: '1', title: 'Clerk', employer: 'Shop', did: 'Tills.', at: 'then' }];
  const load = (key: object | undefined) => {
    const words = { get: vi.fn(async () => ({ version: 1, jobs })) };
    const keys = { get: vi.fn(async () => key) };
    const deps = { words, keys, allowTestProvider: false } as unknown as Parameters<
      typeof ownWordsLoader
    >[0];
    return { read: ownWordsLoader(deps), words };
  };

  it('gives them to our own model', async () => {
    expect(await load(undefined).read('u', 'platform')).toEqual(jobs);
  });

  it('gives them to a key’s provider only when agreed with that key', async () => {
    expect(await load({ ownWordsConsentAt: 'then' }).read('u', 'openai')).toEqual(jobs);
    for (const key of [{ consentAt: 'then' }, undefined]) {
      const { read, words } = load(key);
      expect(await read('u', 'openai')).toEqual([]);
      expect(words.get).not.toHaveBeenCalled();
    }
  });
});
