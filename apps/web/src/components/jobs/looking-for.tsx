import { TargetIcon } from '@/components/icons.tsx';
import { type FactRow, Facts } from '@/components/profile/group.tsx';
import { RolesGroup } from '@/components/profile/roles-group.tsx';
import { leaveOutFacts } from '@/components/profile/search-facts.ts';
import { Section } from '@/components/section.tsx';
import { LoadFailed, useSaying } from '@/components/setup/parts.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy } from '@/copy/index.ts';
import { type SavedAnswers, useSearchPreferences } from '@/lib/api/answers.ts';
import { type Profile, useProfile } from '@/lib/api/profile.ts';

const text = copy.matchesPage.lookingFor;
const LEVELS = copy.getStarted.level.options;
const COUNTRIES = copy.getStarted.name.countries;

/**
 * #548: the level and country the set-up saved, as facts. The level is the search settings'
 * `seniority` (named as the set-up names it; none is Any level), the country the profile's.
 */
export function lookingForFacts(profile: Profile, search: SavedAnswers): FactRow[] {
  const seniority = Array.isArray(search.seniority) ? (search.seniority as unknown[]) : [];
  const levels = seniority.flatMap((level) =>
    typeof level === 'string' && level in LEVELS ? [LEVELS[level as keyof typeof LEVELS]] : [],
  );
  const country = (profile.location as { country?: unknown } | undefined)?.country;
  return [
    [text.level, levels.length > 0 ? levels.join(', ') : text.anyLevel],
    [
      text.country,
      typeof country === 'string' && country in COUNTRIES
        ? COUNTRIES[country as keyof typeof COUNTRIES]
        : undefined,
    ],
    // #1036: a filter that is on is never out of sight where the list may be empty for it.
    ...leaveOutFacts(search).filter(([, value]) => value?.length),
  ];
}

/**
 * #548: "What you are looking for", on an empty Matches tab (as after the
 * set-up): the job titles, editable in place (`RolesGroup`, as in Profile), the level and the
 * country, so the first screen shows what was chosen instead of only an empty table. When the
 * shared catalog's matching is built (catalog.md, build step 3), this card is where "Searching…"
 * goes.
 */
export function LookingFor() {
  const profile = useProfile();
  const search = useSearchPreferences();
  // "Job titles saved.": said once its form closes (focus is back on its Edit).
  const { spoken, say } = useSaying();
  const both = {
    data: profile.data && search.data ? { profile: profile.data, search: search.data } : undefined,
    isLoading: profile.isLoading || search.isLoading,
    isFetching: profile.isFetching || search.isFetching,
    isPending: profile.isPending || search.isPending,
    isPaused: profile.isPaused || search.isPaused,
    isError: profile.isError || search.isError,
  };
  return (
    <Section
      id="looking-for"
      icon={<TargetIcon className="size-[22px]" />}
      title={text.title}
      line={text.line}
    >
      <div className="mt-[21px]">
        <QueryRegion
          query={both}
          skeleton={{ kind: 'block', rows: 2 }}
          label={text.loading}
          error={
            <LoadFailed
              error={profile.error ?? search.error}
              message={text.loadFailed}
              retry={text.retry}
              onRetry={() => {
                if (profile.isError) void profile.refetch();
                if (search.isError) void search.refetch();
              }}
            />
          }
        >
          {({ profile: saved, search: settings }) => (
            <Facts facts={lookingForFacts(saved, settings)} />
          )}
        </QueryRegion>
      </div>
      <RolesGroup id="looking-for-roles" title={text.roles} say={say} />
      <p role="status" className="sr-only">
        {spoken}
      </p>
    </Section>
  );
}
