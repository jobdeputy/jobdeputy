import { useQuery } from '@tanstack/react-query';
import { ApiError, useApi } from './index.ts';

/** #473: a job in the résumé's work history, as read from it. */
export interface SuggestedJob {
  company: string;
  title: string;
  /** yyyy-mm */
  start?: string | undefined;
  /** yyyy-mm; absent while current. */
  end?: string | undefined;
  /** What the résumé says about the role. */
  description?: string | undefined;
}

/** #473: a school in the résumé's education, as read from it. */
export interface SuggestedSchool {
  school: string;
  degree?: string | undefined;
  /** yyyy */
  end?: string | undefined;
}

/**
 * #473: what the résumé gave, for the person to check before it goes into their profile.
 * `reading` while the résumé is still being read; `none` when there is nothing (no résumé, a
 * file with no text, or the reading failed): the set-up then asks for the name.
 */
export interface ResumeSuggestions {
  status: 'reading' | 'ready' | 'none';
  profile?: {
    firstName?: string;
    lastName?: string;
    email?: string;
    phone?: string;
    city?: string;
    country?: string;
    headline?: string;
    yearsExperience?: number;
    skills?: string[];
    links?: { linkedin?: string; github?: string; portfolio?: string };
  };
  experience?: SuggestedJob[];
  education?: SuggestedSchool[];
  /** #479: the résumé these came from, where experience and education edits are saved. */
  documentId?: string;
}

export const RESUME_SUGGESTIONS_PATH = '/me/profile/suggestions';

/**
 * #473: the résumé's suggestions, asked again every 2 s while it is being read. An API without
 * the route yet (404) is read as `none`, so the set-up asks for what it needs.
 */
export function useResumeSuggestions({ enabled = true }: { enabled?: boolean } = {}) {
  const api = useApi();
  return useQuery({
    queryKey: ['resume-suggestions'],
    enabled,
    queryFn: async (): Promise<ResumeSuggestions> => {
      try {
        return await api.request<ResumeSuggestions>('GET', RESUME_SUGGESTIONS_PATH);
      } catch (error) {
        if (error instanceof ApiError && error.kind === 'not-found') return { status: 'none' };
        throw error;
      }
    },
    refetchInterval: (query) => (query.state.data?.status === 'reading' ? 2_000 : false),
  });
}
