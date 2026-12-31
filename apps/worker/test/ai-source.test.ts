import { describe, expect, it } from 'vitest';
import { modelLoader } from '../src/ai-source.js';

const loader = (region: string) =>
  modelLoader({
    keys: { get: async () => undefined },
    kms: { send: async () => ({}) } as never,
    region,
    allowTestProvider: false,
    stub: () => {
      throw new Error('not asked for');
    },
  });

describe('the platform model by Region (decisions 0004, 0037)', () => {
  it.each(['us-east-1', 'ap-south-1', 'eu-west-2'])('is there in %s', async (region) => {
    expect(await loader(region)('user', 'platform')).toMatchObject({ keySource: 'platform' });
  });

  it('is unavailable, not an error, on a contributor’s stack elsewhere', async () => {
    expect(await loader('us-east-2')('user', 'platform')).toBe('model_unavailable');
  });
});
