import type { AiKeyError, AiKeyStatus, AiSource } from '@jobdeputy/shared/ai';
import { useQuery } from '@tanstack/react-query';
import { type ApiClient, ApiError, useApi } from './index.ts';

/** #197: the providers a person may bring a key for, in the page's order. */
export const OWN_KEY_PROVIDERS = ['openai', 'anthropic'] as const;
export type OwnKeyProvider = (typeof OWN_KEY_PROVIDERS)[number];

/**
 * The model a new key is saved with unless the person names another: the one each provider's
 * smaller, cheaper model, as the round 7 prototype recommends.
 */
export const RECOMMENDED_MODEL: Record<OwnKeyProvider, string> = {
  openai: 'gpt-5-mini',
  anthropic: 'claude-haiku-4-5',
};

/** A saved key as the API shows it (`GET /me/ai-keys`): never the key, only its last 4. */
export interface AiKey {
  provider: string;
  last4: string;
  modelId: string;
  status: AiKeyStatus;
  /** Why it is `invalid`. */
  reason?: AiKeyError;
  checkedAt?: string;
  consentAt: string;
  updatedAt: string;
}

/** The person's default model source (`GET /me/ai-settings`), versioned. */
export interface AiSettings {
  defaultSource: AiSource;
  version: number;
}

export interface AiModel {
  keys: AiKey[];
  /** How many times a day a key may be saved or checked (the API's limit). */
  checksPerDay: number;
  settings: AiSettings;
}

/** While a key is being checked, the page asks again this often. */
export const KEY_CHECK_EVERY_MS = 2000;

/**
 * A check takes seconds (one test request to the provider); one still going after this has
 * stopped (its worker failed), so the page stops asking and offers Check again.
 */
export const KEY_CHECK_STALLED_MS = 2 * 60 * 1000;

/** Whether a key's check has stopped without an answer (by when it was asked for). */
export function isStalledCheck(key: AiKey, now: number): boolean {
  const asked = Date.parse(key.updatedAt);
  return key.status === 'checking' && !(now - asked < KEY_CHECK_STALLED_MS);
}

export const AI_QUERY_KEY = ['ai-model'] as const;

/** Both reads the page needs, together: the keys and the default. */
export function aiModelQuery(api: ApiClient) {
  return {
    queryKey: AI_QUERY_KEY,
    queryFn: async (): Promise<AiModel> => {
      const [keys, settings] = await Promise.all([
        api.request<{ keys: AiKey[]; checksPerDay: number }>('GET', '/me/ai-keys'),
        api.request<AiSettings>('GET', '/me/ai-settings'),
      ]);
      return { keys: keys.keys, checksPerDay: keys.checksPerDay, settings };
    },
  };
}

/**
 * The person's keys and default model. While a key is being checked it is read again every
 * `checkEvery` (the check runs in a worker), until the check is done. A failed read is retried
 * once when it was the connection, then shown.
 */
export function useAiModel(checkEvery = KEY_CHECK_EVERY_MS) {
  const api = useApi();
  return useQuery({
    ...aiModelQuery(api),
    // Until every check has an answer, or has stalled.
    refetchInterval: (query) =>
      query.state.data?.keys.some(
        (key) => key.status === 'checking' && !isStalledCheck(key, Date.now()),
      )
        ? checkEvery
        : false,
    retry: (failures, error) =>
      failures < 1 && error instanceof ApiError && error.kind === 'offline',
  });
}

/** The saved key for a provider, if any. */
export function keyOf(model: AiModel, provider: OwnKeyProvider): AiKey | undefined {
  return model.keys.find((key) => key.provider === provider);
}

/** Whether a source can be the default now: the free model, no AI, or a key that isn't invalid. */
export function canChoose(model: AiModel, source: AiSource): boolean {
  if (source === 'platform' || source === 'none') return true;
  const key = model.keys.find((k) => k.provider === source);
  return key !== undefined && key.status !== 'invalid';
}
