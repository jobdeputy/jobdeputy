import type { SearchCounts } from '@jobdeputy/shared/search-counts';
import { SearchIcon } from '@/components/icons.tsx';
import { dayWords } from '@/components/jobs/job-text.ts';
import { SEARCH_TAB } from '@/components/jobs/tabs.ts';
import { listed, placeOf } from '@/components/profile/summary.ts';
import { Section } from '@/components/section.tsx';
import { copy, fill, plural } from '@/copy/index.ts';
import { followLink } from '@/lib/router.ts';

const text = copy.today.openJobs;

/** The jobs the card speaks of: all that match, or only the `addable` ones. Decided here alone. */
const HEADLINE = 'matching' satisfies keyof SearchCounts;
const MOST_SKILLS = 5;

/** A counted phrase whose number has its thousands separators ("1,240 open jobs"). */
const counted = (forms: { one: string; other: string }, jobs: number): string =>
  fill(plural(forms, jobs), { jobs: jobs.toLocaleString(copy.locale) });

/**
 * #1025: on Today, how many open jobs the saved search finds, and the skills most of them name.
 * An extra: with no counts, or no job counted, nothing shows. It says "match" and "name", never
 * "fit" or "require": no fit score is read here, and a posting may only mention a skill.
 */
export function OpenJobsCard({ counts }: { counts: SearchCounts | undefined }) {
  if (!counts || counts[HEADLINE].total === 0) return null;
  const { total, addedThisWeek, namingSkills, topSkills } = counts[HEADLINE];
  const countries = listed(
    counts.countries.map((country) => placeOf({ country })),
    'conjunction',
  );
  const addable = counts.addable.total;
  return (
    <Section id="today-open-jobs" icon={<SearchIcon className="size-[22px]" />} title={text.title}>
      <div className="mt-5 grid gap-1 [overflow-wrap:anywhere]">
        <p className="m-0 text-lg leading-snug text-ink">
          {fill(counted(counts.partial ? text.atLeast : text.total, total), { countries })}
        </p>
        {addedThisWeek > 0 && (
          <p className="m-0 text-base text-ink-soft">{counted(text.added, addedThisWeek)}</p>
        )}
      </div>
      {topSkills.length > 0 && (
        <div className="mt-5 border-t border-line pt-4">
          <h3 id="today-open-jobs-skills" className="m-0 text-base font-[650] text-ink">
            {text.skills}
          </h3>
          <p className="m-0 mt-1 text-sm text-muted-foreground">
            {counted(text.naming, namingSkills)}
          </p>
          <ul
            aria-labelledby="today-open-jobs-skills"
            className="m-0 mt-3 grid list-none gap-2 p-0 text-sm text-ink-soft"
          >
            {topSkills.slice(0, MOST_SKILLS).map(({ skill, jobs, inProfile }) => (
              <li key={skill} className="[overflow-wrap:anywhere]">
                <span className="font-[650] text-ink">{skill}</span>
                {/* Unknown (the profile couldn't be read) is not "no". */}
                {` · ${counted(text.jobs, jobs)}`}
                {inProfile === false && ` · ${text.notYet}`}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="mt-4 grid gap-1 border-t border-line pt-3 text-sm">
        {addable > 0 && <p className="m-0 text-ink-soft">{counted(text.addable, addable)}</p>}
        <p className="m-0 text-muted-foreground">
          {fill(text.countedOn, { date: dayWords(counts.countedOn) })}
          {counts.partial && ` ${copy.searchPage.role.partial}`}
        </p>
        <a
          href={SEARCH_TAB.path}
          className="inline-flex min-h-11 items-center justify-self-start font-[650] text-ink underline decoration-line-strong underline-offset-4"
          onClick={(event) => followLink(event, SEARCH_TAB.path)}
        >
          {copy.today.toSearch}
        </a>
      </div>
    </Section>
  );
}
