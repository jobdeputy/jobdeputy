import type { JobSponsorship } from '@jobdeputy/shared/catalog-job';
import type { SearchCounts } from '@jobdeputy/shared/search-counts';
import { useQuery } from '@tanstack/react-query';
import { useSearchPreferences } from './answers.ts';
import { useApi } from './index.ts';
import { useProfile } from './profile.ts';
import { useRoles } from './roles.ts';

/** #548: an open job the shared catalog holds (`GET /me/first-jobs`; not the person's yet). */
export interface FirstJob {
  title: string;
  companyName: string;
  /** The employer's own page for it. */
  jobUrl: string;
  locations: string[];
  workplace?: string;
  postedAt?: string;
  sponsorship?: JobSponsorship;
  /** A credit the job's source requires shown. */
  credit?: string;
}

/** What `GET /me/first-jobs` answers. */
export interface FirstJobsReply {
  jobs: FirstJob[];
  /**
   * #1025: how many open jobs the saved search finds. Absent when nobody can say (the catalog is
   * off, or there is no job title or country to search by): say nothing then, never "0".
   */
  counts?: SearchCounts;
}

/**
 * The first jobs, for the job titles, settings and profile as they are now: another list once one
 * of them changes, and read again each time the page opens (the right-to-work answers count too).
 * No titles, no read. An extra: a read that fails is not tried again, nor shown.
 */
export function useFirstJobs(wanted: boolean) {
  const api = useApi();
  const roles = useRoles().data;
  const search = useSearchPreferences().data;
  const profile = useProfile().data;
  const titles = roles?.map((role) => `${role.roleId}:${role.version}`);
  return useQuery({
    queryKey: ['first-jobs', titles, search?.version, profile?.version],
    queryFn: async () => (await api.request<FirstJobsReply>('GET', '/me/first-jobs')).jobs,
    enabled: wanted && titles !== undefined && titles.length > 0 && !!search && !!profile,
    staleTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  });
}
