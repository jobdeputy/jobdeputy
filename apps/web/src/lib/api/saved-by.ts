import { AGENT_PLATFORMS, isAgentPlatform } from '@jobdeputy/shared/grants';
import { useQuery } from '@tanstack/react-query';
import { ApiError, useApi } from './index.ts';

/** `GET /me/audit`'s entries, as the API gives them (apps/api/src/audit.ts), newest first. */
export interface AuditEntry {
  auditId: string;
  name: string;
  entity: { type: string; id: string };
  actor: 'user' | 'system';
  summary: string;
  detail?: Record<string, unknown>;
  at: string;
}

/**
 * #674: the saved things the Profile marks when an assistant saved them last, each by the names
 * of the audit entries that change it (apps/api: profile.ts, skill-answers.ts, questions.ts).
 */
export const SAVED_THINGS = {
  search: ['search.saved'],
  skills: ['profile.skillAdded', 'profile.saved'],
  skillAnswers: ['skill_answers.saved'],
  questions: ['questions.saved', 'questions.added'],
} as const;
export type SavedThing = keyof typeof SAVED_THINGS;

/** Who saved a thing last, when an assistant did: its name, and when. */
export interface AssistantSave {
  name: string;
  at: string;
}

export const AUDIT_KEY = ['audit'] as const;
/** The API's largest page: the marks read the newest 50 changes only. */
const AUDIT_PAGE = 50;

/**
 * #674: for each saved thing, the assistant that saved it last (an audit entry with
 * `detail.client` `mcp`), or nothing when the person did, or no change is in the newest 50.
 */
export function assistantSaves(
  entries: readonly AuditEntry[],
  fallbackName: string,
): Partial<Record<SavedThing, AssistantSave>> {
  const marks: Partial<Record<SavedThing, AssistantSave>> = {};
  for (const thing of Object.keys(SAVED_THINGS) as SavedThing[]) {
    const names: readonly string[] = SAVED_THINGS[thing];
    const last = entries.find((entry) => names.includes(entry.name));
    if (last?.detail?.client !== 'mcp') continue;
    const platform = typeof last.detail.platform === 'string' ? last.detail.platform : '';
    const known = isAgentPlatform(platform) && !AGENT_PLATFORMS[platform].shared;
    marks[thing] = { name: known ? AGENT_PLATFORMS[platform].name : fallbackName, at: last.at };
  }
  return marks;
}

/**
 * The newest changes to the person's things (`GET /me/audit`), for the Profile's "saved through
 * Claude" marks. Read when the page opens and after a save elsewhere invalidates it; a failure
 * shows no marks (the marks are a note, never what is saved).
 */
export function useAuditEntries() {
  const api = useApi();
  return useQuery({
    queryKey: AUDIT_KEY,
    queryFn: async () => {
      try {
        const page = await api.request<{ entries: AuditEntry[] }>(
          'GET',
          `/me/audit?limit=${AUDIT_PAGE}`,
        );
        return page.entries;
      } catch (error) {
        if (error instanceof ApiError && error.kind === 'not-found') return [];
        throw error;
      }
    },
    retry: false,
  });
}

/** #674: the Profile's marks: which saved things an assistant saved last (none while unread). */
export function useAssistantSaves(fallbackName: string) {
  const audit = useAuditEntries();
  return assistantSaves(audit.data ?? [], fallbackName);
}
