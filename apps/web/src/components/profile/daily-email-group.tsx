import { SelectField } from '@/components/auth/fields.tsx';
import { copy } from '@/copy/index.ts';
import type { Profile } from '@/lib/api/profile.ts';
import { useTier } from '@/lib/auth/use-tier.ts';
import { type Done, Facts, Group, GroupForm } from './group.tsx';
import type { FormSpec } from './profile-form.tsx';

const text = copy.profilePage.search.dailyEmail;

const dailyEmailSpec: FormSpec<'picksEmail'> = {
  fields: {
    // Off until chosen, so never "not answered".
    picksEmail: {
      read: (saved) => (saved.picksEmail === true ? 'yes' : 'no'),
      paths: ['picksEmail'],
      invalid: copy.profilePage.answers.errors.choiceInvalid,
    },
  },
  apply: (body, answers) => {
    body.picksEmail = answers.picksEmail === 'yes';
  },
  savedMeanwhile: copy.profilePage.errors.savedMeanwhile,
  changedElsewhere: copy.profilePage.errors.changedElsewhere,
};

const OPTIONS = [
  { value: 'no', label: text.no },
  { value: 'yes', label: text.yes },
];

/**
 * #546: whether the day's picks (#551) come by email, in Your search after Search status (#549): the profile's
 * `picksEmail`, saved with `PUT /me/profile` (the rest of the profile sent along unchanged).
 * The email's own unsubscribe link turns it off too.
 *
 * #551: the daily top 3 and its email are for premium accounts only (decision 0035, amended
 * 2026-12-22), so the group shows only to the premium tier: nothing for the free tier, while the
 * tier is read, or when it can't be. Only for showing: the worker makes picks, and so sends the
 * email, only for those its switch's `audience` allows.
 */
export function DailyEmailGroup({
  profile,
  say,
}: {
  profile: Profile;
  say: (words: string) => void;
}) {
  const tier = useTier(typeof profile.email === 'string' ? profile.email : '');
  if (tier !== 'premium') return null;
  return (
    <Group
      id="search-daily-email"
      title={text.title}
      say={say}
      view={<Facts facts={[[text.label, profile.picksEmail === true ? text.yes : text.no]]} />}
      editor={(done) => <DailyEmailForm profile={profile} {...done} />}
    />
  );
}

function DailyEmailForm({ profile, ...done }: Done & { profile: Profile }) {
  return (
    <GroupForm spec={dailyEmailSpec} profile={profile} {...done}>
      {(bind) => (
        <SelectField
          label={text.label}
          hint={text.hint}
          options={OPTIONS}
          className="col-span-full"
          {...bind('picksEmail')}
        />
      )}
    </GroupForm>
  );
}
