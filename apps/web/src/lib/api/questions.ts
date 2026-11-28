import type { SavedQuestion } from '@jobdeputy/shared/questions';
import { useQuery } from '@tanstack/react-query';
import type { ApiClient } from './client.ts';
import { ApiError, useApi } from './index.ts';

/**
 * #119: your questions, the person's own answers to questions application forms ask beyond the
 * profile (`GET /me/questions`), one saved list with its version, replaced whole by the Profile
 * page (`PUT`). The extension only adds to it (`POST /me/questions/answers`).
 */
export interface SavedQuestions {
  version: number;
  entries: SavedQuestion[];
}

export const QUESTIONS_KEY = ['questions'] as const;

export function useQuestions() {
  const api = useApi();
  return useQuery({
    queryKey: QUESTIONS_KEY,
    queryFn: () => api.request<SavedQuestions>('GET', '/me/questions'),
    retry: (failures, error) =>
      failures < 1 && error instanceof ApiError && error.kind === 'offline',
  });
}

/** Every entry as it is now (an `id` for one kept), at the version read. */
export function saveQuestions(
  api: ApiClient,
  body: { version: number; entries: { id?: string; question: string; answer: string }[] },
): Promise<SavedQuestions> {
  return api.request<SavedQuestions>('PUT', '/me/questions', body);
}
