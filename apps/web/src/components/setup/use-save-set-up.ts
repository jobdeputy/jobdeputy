import { applicantInput } from '@jobdeputy/shared/applicant';
import { profileInput, searchInput } from '@jobdeputy/shared/profile';
import type { StructuredResume } from '@jobdeputy/shared/resume';
import { useQueryClient } from '@tanstack/react-query';
import { plan } from '@/components/profile/roles-form.tsx';
import { TERMS_VERSION } from '@/components/public/public-paths.ts';
import { APPLICANT_KEY, SEARCH_KEY } from '@/lib/api/answers.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';
import type { ResumeSuggestions } from '@/lib/api/resume-suggestions.ts';
import { type Role, rolesQuery } from '@/lib/api/roles.ts';
import { type Country, phoneCountry } from '@/lib/home-country.ts';
import { putResumeContact, putResumeWork } from '@/lib/resume-contact.ts';
import { withHistory } from '@/lib/resume-history.ts';
import { RIGHT_AUTHORIZATION, type SetUpAnswers } from './answers.ts';

type Saved = Record<string, unknown> & { version: number };
type Given = SetUpAnswers & { country: Country };

const PROFILE_KEYS = profileInput.keyof().options;
const SEARCH_KEYS = searchInput.keyof().options;
const APPLICANT_KEYS = applicantInput.keyof().options;

/**
 * #408, #852: saves the set-up's answers where they belong, through the APIs the app already has:
 * the job titles (`/me/roles`), the level to the search preferences job matching reads (`PUT
 * /me/preferences/search`), the right to work to the applicant answers (`PUT /me/applicant`), and
 * the rest to the profile (`PUT /me/profile`), in one save.
 *
 * The profile goes last, and only once the others are in: having one is what ends the set-up, so
 * a save that stops partway leaves the person in it, never in an app without their answers. Each
 * part reads what is saved fresh and changes only its own fields, so trying again is safe; a
 * conflict (saved elsewhere meanwhile) is read and tried once more.
 */
export function useSaveSetUp() {
  const api = useApi();
  const queries = useQueryClient();

  async function put(
    path: '/me/profile' | '/me/preferences/search' | '/me/applicant',
    key: readonly string[],
    keys: readonly string[],
    change: (body: Record<string, unknown>) => void,
  ) {
    for (let attempt = 0; ; attempt += 1) {
      const current = await queries.fetchQuery({
        queryKey: key,
        queryFn: () => api.request<Saved>('GET', path),
        staleTime: 0,
      });
      const body: Record<string, unknown> = Object.fromEntries(
        Object.entries(structuredClone(current)).filter(([name]) => keys.includes(name)),
      );
      change(body);
      body.version = current.version;
      try {
        queries.setQueryData(key, await api.request<Saved>('PUT', path, body));
        return;
      } catch (error) {
        if (attempt > 0 || !(error instanceof ApiError) || error.kind !== 'conflict') throw error;
      }
    }
  }

  async function saveRoles(titles: string[]) {
    await queries.cancelQueries({ queryKey: ['roles'] });
    let current = await queries.fetchQuery({ ...rolesQuery(api), staleTime: 0 });
    const changes = plan(current, titles);
    // #694: a read begun mid-save never lands on top of this.
    const saved = async (roles: Role[]) => {
      current = roles;
      await queries.cancelQueries({ queryKey: ['roles'] });
      queries.setQueryData(['roles'], current);
    };
    // Removed first, so the new ones fit under the limit.
    for (const role of changes.remove) {
      try {
        await api.request('DELETE', `/me/roles/${encodeURIComponent(role.roleId)}`);
      } catch (error) {
        // Already gone is what was wanted.
        if (!(error instanceof ApiError && error.kind === 'not-found')) throw error;
      }
      await saved(current.filter((kept) => kept.roleId !== role.roleId));
    }
    for (const title of changes.add) {
      const role = await api.request<Role>('POST', '/me/roles', { title });
      await saved([...current, role]);
    }
  }

  async function saveApplicant({ right, country, start }: Given) {
    if (!right && !start) return;
    await put('/me/applicant', APPLICANT_KEY, APPLICANT_KEYS, (body) => {
      if (right) {
        const others = ((body.workAuthorization as { country: string }[] | undefined) ?? []).filter(
          (entry) => entry.country !== country,
        );
        body.workAuthorization = [...others, { country, ...RIGHT_AUTHORIZATION[right] }];
      }
      if (start) body.noticePeriodDays = Number(start);
    });
  }

  /**
   * #479: experience and education changed on the old set-up's review: the résumé's structured
   * copy is where they live. That résumé may be gone since: then there is nothing to change.
   */
  async function saveHistory({ historyOf, experience, education }: Given) {
    if (!historyOf) return;
    const path = `/me/documents/${encodeURIComponent(historyOf)}/structured` as const;
    try {
      const read = await api.request<{ resume: StructuredResume; savedAt: string }>('GET', path);
      await api.request('PUT', path, {
        resume: withHistory(read.resume, experience ?? [], education ?? []),
        savedAt: read.savedAt,
      });
    } catch (error) {
      if (!(error instanceof ApiError && error.kind === 'not-found')) throw error;
    }
  }

  return async (given: Given, found: ResumeSuggestions | undefined) => {
    const parts = await Promise.allSettled([
      saveRoles(given.roles ?? []),
      put('/me/preferences/search', SEARCH_KEY, SEARCH_KEYS, (body) => {
        body.seniority = given.levels;
      }),
      saveApplicant(given),
      saveHistory(given),
    ]);
    const stopped = parts.find((part) => part.status === 'rejected');
    if (stopped) throw stopped.reason;
    const read = found?.status === 'ready' ? (found.profile ?? {}) : {};
    await put('/me/profile', ['profile'], PROFILE_KEYS, (body) => {
      body.firstName = given.firstName;
      body.lastName = given.lastName;
      const place = { ...((body.location ?? {}) as Record<string, unknown>) };
      // A new country: the city saved for the old one no longer applies.
      if (place.country !== given.country) delete place.city;
      body.location = { ...place, country: given.country };
      // What the person typed before (the old set-up's review) goes ahead of what the résumé says.
      putResumeContact(body, given);
      putResumeWork(body, given);
      // The résumé's city only for the country it is in: never "Seattle, United Kingdom".
      const { city, ...contact } = read;
      const at = read.country ?? phoneCountry(read.phone);
      const there = at === undefined || at === given.country;
      putResumeContact(body, { ...contact, ...(there ? { city } : {}) });
      putResumeWork(body, read);
      if (given.status) body.searchStatus = given.status;
      body.termsVersion = TERMS_VERSION;
      body.marketingEmails = given.marketing === true;
    });
  };
}
