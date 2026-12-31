import type { KMSClient } from '@aws-sdk/client-kms';
import { type AiKeyRepository, decryptAiKey, type OwnWordsRepository } from '@jobdeputy/db';
import { CELL_REGIONS, type ModelSource, resolveModel } from '@jobdeputy/llm';
import { type AiSource, aiProvider, type OwnWordsJob } from '@jobdeputy/shared';

/** Why an AI source has no model now (shown to the user by the caller). */
export type ModelProblem = 'key_missing' | 'key_invalid' | 'model_unavailable';

export interface ModelLoaderDeps {
  keys: Pick<AiKeyRepository, 'get'>;
  kms: Pick<KMSClient, 'send'>;
  region: string;
  /** Dev stacks only: the pretend `stub` provider (T08b2). */
  allowTestProvider: boolean;
  /** The stub provider's model for this worker's tasks (dev stacks only, no outside call). */
  stub: (modelId: string) => ModelSource;
}

/**
 * The model for a run's AI source (T08d, #51): the platform model in this Region, or the
 * user's own key, decrypted only with this user and provider as its KMS context.
 */
export function modelLoader(deps: ModelLoaderDeps) {
  return async (userId: string, source: AiSource): Promise<ModelSource | ModelProblem> => {
    if (source === 'platform') {
      // #1228: a contributor's own test stack may be where the platform model is never called
      // (decision 0037). The run ends and says so, rather than failing on every delivery.
      const here = (CELL_REGIONS as readonly string[]).includes(deps.region);
      return here ? resolveModel({ source, region: deps.region }) : 'model_unavailable';
    }
    const provider = aiProvider(source, deps.allowTestProvider);
    if (!provider) return 'key_missing';
    const key = await deps.keys.get(userId, provider);
    if (!key) return 'key_missing';
    if (key.status !== 'valid') return 'key_invalid';
    if (provider === 'stub') return deps.stub(key.modelId);
    const apiKey = await decryptAiKey(deps.kms, { ...key, userId, provider });
    return resolveModel({ source: 'own', provider, modelId: key.modelId, apiKey });
  };
}

/**
 * #1267: what the person wrote about their jobs, for a run with this source. Our own model stays
 * in the Region; a key's provider gets them only if the person agreed to it with that key.
 */
export function ownWordsLoader(deps: {
  keys: Pick<AiKeyRepository, 'get'>;
  words: Pick<OwnWordsRepository, 'get'>;
  allowTestProvider: boolean;
}) {
  return async (userId: string, source: AiSource): Promise<readonly OwnWordsJob[]> => {
    if (source !== 'platform') {
      const provider = aiProvider(source, deps.allowTestProvider);
      const key = provider && (await deps.keys.get(userId, provider));
      if (!key?.ownWordsConsentAt) return [];
    }
    return (await deps.words.get(userId))?.jobs ?? [];
  };
}
