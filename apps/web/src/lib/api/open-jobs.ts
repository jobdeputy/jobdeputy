import type { PostedWithin } from '@jobdeputy/shared/profile';
import { useInfiniteQuery } from '@tanstack/react-query';
import type { FirstJob } from './first-jobs.ts';
import { useApi } from './index.ts';

/** The most the API takes (`GET /me/open-jobs`' `query`). */
export const OPEN_JOBS_MAX_CHARS = 200;

/** The lowest pay wanted: `period` is `year`, `month` or `hour`. */
export interface MinPay {
  amount: number;
  currency: string;
  period: string;
}

/** The saved filters a search used (apps/api/src/saved-search.ts `SavedFilters`). */
export interface SavedFilters {
  /** #916: the saved target roles, when the words typed name no kind of work ("remote jobs"). */
  roles?: {
    title: string;
    altTitles?: string[];
    places?: string[];
    levels?: string[];
    excludeWords?: string[];
  }[];
  countries?: string[];
  /** As the API writes them: "Austin, TX, US", or a country's code alone. */
  places?: string[];
  workplace?: string[];
  employmentTypes?: string[];
  minPay?: MinPay;
  levels?: string[];
  excludeWords?: string[];
  sponsorsOnly?: true;
  /** #1036: companies left out, how recently posted, and only jobs that state pay. */
  excludeCompanies?: string[];
  postedWithin?: PostedWithin;
  payStatedOnly?: true;
}

/** #1036: how many jobs fit all else and only this filter left out; a filter that left out none is absent. */
export type LeftOut = Partial<
  Record<'excludeCompanies' | 'postedWithin' | 'payStatedOnly' | 'minPay' | 'excludeWords', number>
>;

/** #890, #900: what the API read out of the words typed (apps/api/src/typed-wish.ts `Understood`). */
export interface Understood {
  remote?: true;
  /** Never with `remote`. */
  workplace?: string;
  employmentType?: string;
  /** #921: jobs that state no pay are still listed, after those that state enough. */
  minPay?: MinPay;
  /** #1035: more than one: "senior or staff". */
  level?: string | string[];
  sponsor?: string;
  /** Ready to show: "Seattle", "Bay Area", "WA". Searched in place of the saved places. */
  place?: string;
  /** #902: the words searched, when those typed found nothing and a misspelled one was put right. */
  query?: string;
}

export interface OpenJobs {
  jobs: FirstJob[];
  /** How many there are in all. */
  total: number;
  /** Where the next ones start; absent: no more. */
  nextOffset?: number;
  /** Some of what JobDeputy holds couldn't be read: there may be more. */
  partial?: true;
  savedFilters?: SavedFilters;
  leftOut?: LeftOut;
  /** Absent when the words are all searched as words. */
  understood?: Understood;
}

/** The words asked for, and which press asked (`ask`): the same words pressed again search again. */
export interface RoleAsked {
  words: string;
  ask: number;
}

/**
 * #875: the open jobs JobDeputy holds, searched by the words typed (`GET /me/open-jobs`), a page at
 * a time. Each page counts towards the person's searches a minute and a day, so nothing is read
 * again by itself: not tried again, not on focus or reconnect, and not kept once off the page.
 */
export function useOpenJobs(asked: RoleAsked | null) {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: ['open-jobs', asked?.words, asked?.ask],
    queryFn: ({ pageParam }) => {
      const query = new URLSearchParams({ query: asked?.words ?? '' });
      if (pageParam > 0) query.set('offset', String(pageParam));
      return api.request<OpenJobs>('GET', `/me/open-jobs?${query}`);
    },
    initialPageParam: 0,
    getNextPageParam: (last: OpenJobs) => last.nextOffset,
    enabled: asked !== null,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    // Offline it fails and is said, rather than waiting without a word.
    networkMode: 'always',
    retry: false,
  });
}
