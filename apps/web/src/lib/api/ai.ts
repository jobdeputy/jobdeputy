import type { AiKeyError, AiKeyStatus, AiSource } from '@jobdeputy/shared/ai';
import { useQuery } from '@tanstack/react-query';
import { type ApiClient, ApiError, useApi } from './index.ts';

/** #197: the providers a person may bring a key for, in the page's order. */
export const OWN_KEY_PROVIDERS = ['openai', 'anthropic'] as const;
export type OwnKeyProvider = (typeof OWN_KEY_PROVIDERS)[number];

/**
 * The model a new key is saved with unless the person names another: the one each provider's
 * smaller, cheaper model, as the round 7 prototype recommends. OpenAI shut down gpt-5-mini on
 * 2026-12-11 (#979). A new name needs a look at `packages/llm/src/models.ts` too: every task answers
 * by a tool call, and a provider's newer models may need other request settings for one.
 */
export const RECOMMENDED_MODEL: Record<OwnKeyProvider, string> = {
  openai: 'gpt-6-luna',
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
  /** #857: since when the in-app chat may use this key. Absent: the person hasn't agreed to it. */
  chatConsentAt?: string;
  /** #1213: the same for interview practice, an agreement of its own. */
  practiceConsentAt?: string;
  ownWordsConsentAt?: string;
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
 * A check takes seconds (one test request to the provider), but its worker is retried: up to 3
 * attempts, each after the queue's 3-minute visibility timeout (infra: workerTimeout 30 s × 6,
 * MAX_RECEIVES 3), so about 9 minutes at worst. One still going after this has stopped, so the
 * page stops asking and offers Check again.
 */
export const KEY_CHECK_STALLED_MS = 10 * 60 * 1000;

/**
 * When this page first saw each check running, by its own clock (never the device's against the
 * server's: a fast clock would call a new check stalled). A check is its key and `updatedAt`.
 */
const checkSeen = new Map<string, number>();

/** Whether a key's check has stopped without an answer, timed from when this page saw it start. */
export function isStalledCheck(key: AiKey, now: number): boolean {
  if (key.status !== 'checking') return false;
  const id = `${key.provider}:${key.updatedAt}`;
  const seen = checkSeen.get(id) ?? now;
  checkSeen.set(id, seen);
  // Or, once long past even a clock a few minutes off, by the key's own time: a page opened (or
  // reloaded) on a check stuck long ago needn't watch it for another 10 minutes.
  return (
    now - seen >= KEY_CHECK_STALLED_MS ||
    now - Date.parse(key.updatedAt) >= 2 * KEY_CHECK_STALLED_MS
  );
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

/**
 * #857 (0036): gives the person's agreement that the in-app chat may use a saved key, or withdraws
 * it; the key as it is then. Without it the chat refuses a message (422 `chat-needs-agreement`).
 * 409 `ai-key-checking` while the key is being checked, 404 when it is gone.
 */
export function setChatConsent(
  api: ApiClient,
  provider: OwnKeyProvider,
  chatConsent: boolean,
): Promise<AiKey> {
  return api.request<AiKey>('PUT', `/me/ai-keys/${provider}`, { chatConsent });
}

/** #1213 (0038): the same for interview practice, by the same rules. */
export function setPracticeConsent(
  api: ApiClient,
  provider: OwnKeyProvider,
  practiceConsent: boolean,
): Promise<AiKey> {
  return api.request<AiKey>('PUT', `/me/ai-keys/${provider}`, { practiceConsent });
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
