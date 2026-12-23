import { SEARCH_STATUSES, type SearchStatus } from '@jobdeputy/shared/profile';
import { SelectField } from '@/components/auth/fields.tsx';
import { copy } from '@/copy/index.ts';
import type { Profile } from '@/lib/api/profile.ts';
import { useTier } from '@/lib/auth/use-tier.ts';
import { putText } from './fields.ts';
import { type Done, type FactRow, Facts, Group, GroupForm, isEmpty } from './group.tsx';
import type { FormSpec } from './profile-form.tsx';

const text = copy.profilePage.search.status;

/** Each answer in words. */
export const STATUS_WORDS: Record<SearchStatus, string> = {
  ...copy.getStarted.status.options,
  not_looking: text.notLooking,
};

export const statusSpec: FormSpec<'searchStatus'> = {
  fields: {
    searchStatus: {
      read: (saved) => (typeof saved.searchStatus === 'string' ? saved.searchStatus : ''),
      paths: ['searchStatus'],
      invalid: copy.profilePage.answers.errors.choiceInvalid,
    },
  },
  apply: (body, answers) => putText(body, 'searchStatus', answers.searchStatus),
  savedMeanwhile: text.savedMeanwhile,
  changedElsewhere: text.changedElsewhere,
};

export const STATUS_OPTIONS = SEARCH_STATUSES.map((value) => ({
  value,
  label: STATUS_WORDS[value],
}));
const OPTIONS = [{ value: '', label: copy.profilePage.answers.notAnswered }, ...STATUS_OPTIONS];

export function statusFacts(profile: Profile): FactRow[] {
  const saved = profile.searchStatus;
  return [
    [text.label, typeof saved === 'string' ? STATUS_WORDS[saved as SearchStatus] : undefined],
  ];
}

/**
 * #549: Your search → Search status (#674's `SearchSection`): the answer to "How actively are you
 * looking?" (`searchStatus` on the profile, `PUT /me/profile`), shown and changed; asked by the
 * page's questions (#852, `help-questions.tsx`), which the set-up did before. Not looking right now
 * pauses the daily top 3 (docs/flows/daily-picks.md). #551: the picks are premium only, so only the
 * premium tier is told so. #700: and that they pause after 30 days away (the worker's `inactive`).
 */
export function SearchStatusGroup({
  profile,
  say,
}: {
  profile: Profile;
  say: (words: string) => void;
}) {
  const facts = statusFacts(profile);
  const tier = useTier(typeof profile.email === 'string' ? profile.email : '');
  return (
    <Group
      id="search-status"
      title={text.title}
      say={say}
      empty={isEmpty(facts)}
      view={
        <>
          <Facts empty={copy.profilePage.answers.notAnswered} facts={facts} />
          {tier === 'premium' ? (
            <p className="m-0 mt-[13px] text-[0.8125rem] text-muted-foreground">{text.awayPause}</p>
          ) : null}
        </>
      }
      editor={(done) => <StatusForm profile={profile} {...done} />}
    />
  );
}

function StatusForm({ profile, ...done }: Done & { profile: Profile }) {
  const tier = useTier(typeof profile.email === 'string' ? profile.email : '');
  return (
    <GroupForm spec={statusSpec} profile={profile} {...done}>
      {(bind) => (
        <SelectField
          label={text.label}
          {...(tier === 'premium' ? { hint: text.hint } : {})}
          options={OPTIONS}
          className="col-span-full"
          {...bind('searchStatus')}
        />
      )}
    </GroupForm>
  );
}
