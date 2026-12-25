import { useQuery } from '@tanstack/react-query';
import { type ApiClient, ApiError, useApi } from './index.ts';
import type { Profile } from './profile.ts';

/**
 * #53 (decision 0019): the answers application forms ask for (`GET /me/applicant`), and the
 * voluntary self-identification answers (`GET /me/voluntary`, every one `decline` until saved).
 * Each is one saved item with its own version, read and replaced whole, like the profile.
 */
export type SavedAnswers = Profile;

export const APPLICANT_KEY = ['applicant'] as const;
/** #408: the search preferences job matching reads (`GET /me/preferences/search`). */
export const SEARCH_KEY = ['search-preferences'] as const;
/** Where the search settings are read and saved. */
export const SEARCH_PATH = '/me/preferences/search';
export const VOLUNTARY_KEY = ['voluntary'] as const;

const retry = (failures: number, error: unknown) =>
  failures < 1 && error instanceof ApiError && error.kind === 'offline';

export function useApplicant() {
  const api = useApi();
  return useQuery({
    queryKey: APPLICANT_KEY,
    queryFn: () => api.request<SavedAnswers>('GET', '/me/applicant'),
    retry,
  });
}

/** `wanted`: false until the caller needs them (#1037: once a reason for putting a job aside is given). */
export function useSearchPreferences(wanted = true) {
  const api = useApi();
  return useQuery({ ...searchQuery(api), enabled: wanted, retry });
}

/** The search settings' query: its key and its read (also for reading them again on demand). */
export function searchQuery(api: ApiClient) {
  return {
    queryKey: SEARCH_KEY,
    queryFn: () => api.request<SavedAnswers>('GET', SEARCH_PATH),
  };
}

export function useVoluntary() {
  const api = useApi();
  return useQuery({
    queryKey: VOLUNTARY_KEY,
    queryFn: () => api.request<SavedAnswers>('GET', '/me/voluntary'),
    retry,
    // Read once: each read decrypts them (KMS), and a save checks its version anyway.
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
  });
}
