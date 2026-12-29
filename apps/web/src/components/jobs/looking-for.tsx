import { TargetIcon } from '@/components/icons.tsx';
import type { FactRow } from '@/components/profile/group.tsx';
import { leaveOutFacts } from '@/components/profile/search-facts.ts';
import { Button } from '@/components/ui/button.tsx';
import { copy } from '@/copy/index.ts';
import { type SavedAnswers, useSearchPreferences } from '@/lib/api/answers.ts';
import { type Profile, useProfile } from '@/lib/api/profile.ts';
import { useRoles } from '@/lib/api/roles.ts';
import { followLink } from '@/lib/router.ts';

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
 * The walk's fix: on an empty Jobs for you, what the deputy looks for as one line, changed in one
 * place (Profile's What you're looking for), instead of a second copy of that section here.
 */
export function LookingForLine() {
  const profile = useProfile();
  const search = useSearchPreferences();
  const roles = useRoles();
  const queries = [profile, search, roles];
  const failed = queries.some((query) => query.isError);
  // "No job titles yet" only once they are read: never while they load, nor when they failed.
  const read = Boolean(profile.data && search.data && roles.data);
  const titles = (roles.data ?? []).map((role) => role.title);
  const facts =
    profile.data && search.data
      ? lookingForFacts(profile.data, search.data).flatMap(([, value]) =>
          typeof value === 'string' && value ? [value] : [],
        )
      : [];
  const path = '/profile#preferences-roles';
  return (
    <section
      aria-label={text.lineName}
      aria-busy={!read && !failed}
      className="flex flex-wrap items-center gap-x-[13px] gap-y-2 rounded-[16px] border border-line bg-surface px-[17px] py-[13px]"
    >
      <span
        aria-hidden="true"
        className="grid size-9 place-items-center rounded-full bg-paper-deep text-ink-soft"
      >
        <TargetIcon className="size-[18px]" />
      </span>
      {failed ? (
        <p className="m-0 flex min-w-0 grow flex-wrap items-center gap-3 text-sm text-danger-ink">
          {text.loadFailed}
          <Button
            variant="outline"
            onClick={() => {
              for (const query of queries) if (query.isError) void query.refetch();
            }}
          >
            {text.retry}
          </Button>
        </p>
      ) : read ? (
        <p className="m-0 min-w-0 grow text-sm text-ink-soft">
          <span className="font-[700] text-ink">
            {titles.length > 0 ? titles.join(', ') : text.noTitles}
          </span>
          {facts.map((fact) => (
            <span key={fact}> · {fact}</span>
          ))}
        </p>
      ) : (
        <p className="m-0 min-w-0 grow text-sm text-muted-foreground">
          <span aria-hidden="true" className="inline-block h-3 w-48 rounded-full bg-paper-deep" />
          <span className="sr-only">{text.loading}</span>
        </p>
      )}
      <a
        href={path}
        onClick={(event) => followLink(event, path)}
        className="inline-flex min-h-10 items-center rounded-sm text-sm font-[650] text-ink underline underline-offset-4 outline-none hover:text-ink-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid"
      >
        {text.change}
      </a>
    </section>
  );
}
