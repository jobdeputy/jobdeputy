import { searchInput } from '@jobdeputy/shared/profile';
import { SelectField } from '@/components/auth/fields.tsx';
import { LoadFailed } from '@/components/setup/parts.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy } from '@/copy/index.ts';
import {
  type SavedAnswers,
  SEARCH_KEY,
  SEARCH_PATH,
  useSearchPreferences,
} from '@/lib/api/answers.ts';
import { type Done, Facts, Group, GroupForm } from './group.tsx';
import type { FormSpec, Resource } from './profile-form.tsx';

const SEARCH_RESOURCE: Resource = {
  path: SEARCH_PATH,
  queryKey: SEARCH_KEY,
  schema: searchInput as unknown as Resource['schema'],
  inputKeys: searchInput.keyof().options,
};

const text = copy.profilePage.preferences.sponsors;

const sponsorSpec: FormSpec<'sponsorsOnly'> = {
  fields: {
    // Off until chosen, so never "not answered".
    sponsorsOnly: {
      read: (saved) => (saved.sponsorsOnly === true ? 'yes' : 'no'),
      paths: ['sponsorsOnly'],
      invalid: copy.profilePage.answers.errors.choiceInvalid,
    },
  },
  apply: (body, answers) => {
    body.sponsorsOnly = answers.sponsorsOnly === 'yes';
  },
  resource: SEARCH_RESOURCE,
  savedMeanwhile: text.savedMeanwhile,
  changedElsewhere: text.changedElsewhere,
};

const OPTIONS = [
  { value: 'no', label: text.no },
  { value: 'yes', label: text.yes },
];

/**
 * #615: "only employers known to sponsor", in Job preferences: one of the search settings
 * (`PUT /me/preferences/search`, the rest of them sent along unchanged), the same one an
 * assistant saves with save_search_settings.
 */
export function SponsorGroup({ say }: { say: (words: string) => void }) {
  const search = useSearchPreferences();
  return (
    <Group
      id="preferences-sponsors"
      title={text.title}
      say={say}
      editable={search.data !== undefined}
      view={
        <QueryRegion
          query={search}
          skeleton={{ kind: 'block', rows: 1 }}
          label={text.loading}
          error={
            <LoadFailed
              error={search.error}
              message={text.loadFailed}
              retry={copy.setUp.roles.retry}
              onRetry={() => search.refetch()}
            />
          }
        >
          {(saved) => (
            <Facts facts={[[text.label, saved.sponsorsOnly === true ? text.yes : text.no]]} />
          )}
        </QueryRegion>
      }
      editor={(done) => search.data && <SponsorForm saved={search.data} {...done} />}
    />
  );
}

function SponsorForm({ saved, ...done }: Done & { saved: SavedAnswers }) {
  return (
    <GroupForm spec={sponsorSpec} profile={saved} {...done}>
      {(bind) => (
        <SelectField
          label={text.label}
          hint={text.hint}
          options={OPTIONS}
          className="col-span-full"
          {...bind('sponsorsOnly')}
        />
      )}
    </GroupForm>
  );
}
