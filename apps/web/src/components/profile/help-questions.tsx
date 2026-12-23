import { useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { ChoicesField, Field, SelectField } from '@/components/auth/fields.tsx';
import { ChoiceChips } from '@/components/setup/flow-fields.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy } from '@/copy/index.ts';
import type { SavedAnswers } from '@/lib/api/answers.ts';
import type { Profile } from '@/lib/api/profile.ts';
import type { Role } from '@/lib/api/roles.ts';
import { contactSpec, linksSpec, nameSpec } from './about-section.tsx';
import { availabilitySpec, usOf, workSpec, yesNoOptions } from './answers-section.tsx';
import { type FormSpec, only, useProfileForm } from './profile-form.tsx';
import { yearsSpec } from './resume-section.tsx';
import { RolesForm } from './roles-form.tsx';
import { kindSpec, LEVEL_OPTIONS } from './search-section.tsx';
import { STATUS_OPTIONS, statusSpec } from './search-status-group.tsx';

/** What the questions read; a part that couldn't be read is left out, and not asked about. */
export interface Saved {
  profile: Profile;
  roles?: Role[] | undefined;
  search?: SavedAnswers | undefined;
  applicant?: SavedAnswers | undefined;
}

export interface Asked {
  labelledBy: string;
  onSaved: () => void;
  onSkip: () => void;
}

export interface Question {
  id: keyof typeof copy.profilePage.help.questions;
  /** Whether it has no answer yet. */
  missing: (saved: Saved) => boolean;
  form: (saved: Saved, asked: Asked) => ReactNode;
}

const text = copy.profilePage;
const required = text.help.required;

const levelsSpec = only(kindSpec, ['levels'], required);
const workAsked = only(workSpec, ['authorized', 'sponsorship'], required);
const headlineSpec = only(nameSpec, ['headline'], required);
// The code is +1 unless another is typed; only the number is the answer.
const phoneSpec = only(contactSpec, ['phoneCode', 'phoneNumber'], required, ['phoneNumber']);
const citySpec = only(contactSpec, ['city'], required);
const linkedinSpec = only(linksSpec, ['linkedin'], required);
const startSpec = only(availabilitySpec, ['start'], required);
const yearsAsked = only(yearsSpec, ['years'], required);
const statusAsked = only(statusSpec, ['searchStatus'], required);

const none = (value: unknown) => !Array.isArray(value) || value.length === 0;
const partOf = (value: unknown) => (value ?? {}) as Record<string, unknown>;

/**
 * #856: what the deputy asks about, the most useful first, each only while it has no answer.
 *
 * 1. What decides which jobs it finds: the titles it searches for, the level it keeps to, and the
 *    right to work, which also rules jobs out and which nearly every form asks
 *    (`catalog/src/job-filter.ts`, `worker/src/relevance/fit.ts`).
 * 2. What it scores jobs by: the headline, in the words the AI is given of the person.
 * 3. What nearly every form asks: phone, city, LinkedIn; then what many do: a start date, years
 *    (`extension/src/greenhouse/answers.ts`).
 * 4. #852, asked by the set-up before: how actively they look, which only stops the daily picks
 *    (`worker/src/daily-picks.ts`).
 *
 * Never the voluntary self-identification: those answers are asked for only in their own group,
 * under their own words. Nothing here reads or saves them.
 */
export const QUESTIONS: readonly Question[] = [
  {
    id: 'roles',
    missing: ({ roles }) => roles?.length === 0,
    form: ({ roles }, asked) => <RolesAsked saved={roles ?? []} {...asked} />,
  },
  {
    id: 'levels',
    missing: ({ search }) => search !== undefined && none(search.seniority),
    form: ({ search }, asked) =>
      search && (
        <Ask spec={levelsSpec} saved={search} {...asked}>
          {(bind) => (
            <ChoicesField
              label={text.search.kind.levels}
              hint={text.search.kind.levelsHint}
              options={LEVEL_OPTIONS}
              {...bind('levels')}
            />
          )}
        </Ask>
      ),
  },
  {
    id: 'work',
    missing: ({ applicant }) => applicant !== undefined && !usOf(applicant),
    form: ({ applicant }, asked) =>
      applicant && (
        <Ask spec={workAsked} saved={applicant} {...asked}>
          {(bind) => (
            <>
              <SelectField
                label={text.answers.work.authorized}
                options={yesNoOptions()}
                {...bind('authorized')}
              />
              <SelectField
                label={text.answers.work.sponsorship}
                options={yesNoOptions()}
                {...bind('sponsorship')}
              />
            </>
          )}
        </Ask>
      ),
  },
  {
    id: 'headline',
    missing: ({ profile }) => !profile.headline,
    form: ({ profile }, asked) => (
      <Ask spec={headlineSpec} saved={profile} {...asked}>
        {(bind) => (
          <Field
            label={text.about.name.headline}
            hint={text.about.name.headlineHint}
            {...bind('headline')}
          />
        )}
      </Ask>
    ),
  },
  {
    id: 'phone',
    missing: ({ profile }) => !partOf(profile.phone).number,
    form: ({ profile }, asked) => (
      <Ask spec={phoneSpec} saved={profile} {...asked}>
        {(bind) => (
          <div className="grid items-start gap-[13px] @[440px]:grid-cols-[minmax(89px,0.35fr)_minmax(0,1fr)]">
            <Field
              label={text.about.contact.phoneCode}
              autoComplete="tel-country-code"
              inputMode="tel"
              {...bind('phoneCode')}
            />
            <Field
              label={text.about.contact.phoneNumber}
              type="tel"
              autoComplete="tel-national"
              {...bind('phoneNumber')}
            />
          </div>
        )}
      </Ask>
    ),
  },
  {
    id: 'city',
    missing: ({ profile }) => !partOf(profile.location).city,
    form: ({ profile }, asked) => (
      <Ask spec={citySpec} saved={profile} {...asked}>
        {(bind) => (
          <Field label={text.about.contact.city} autoComplete="address-level2" {...bind('city')} />
        )}
      </Ask>
    ),
  },
  {
    id: 'linkedin',
    missing: ({ profile }) => !partOf(profile.links).linkedin,
    form: ({ profile }, asked) => (
      <Ask spec={linkedinSpec} saved={profile} {...asked}>
        {(bind) => (
          <Field
            label={text.about.links.linkedin}
            hint={text.about.links.linkHint}
            type="url"
            inputMode="url"
            autoCapitalize="none"
            spellCheck={false}
            {...bind('linkedin')}
          />
        )}
      </Ask>
    ),
  },
  {
    id: 'start',
    // A notice period answers it as well.
    missing: ({ applicant }) =>
      applicant !== undefined &&
      !applicant.earliestStartDate &&
      typeof applicant.noticePeriodDays !== 'number',
    form: ({ applicant }, asked) =>
      applicant && (
        <Ask spec={startSpec} saved={applicant} {...asked}>
          {(bind) => (
            <Field label={text.answers.availability.start} type="date" {...bind('start')} />
          )}
        </Ask>
      ),
  },
  {
    id: 'years',
    missing: ({ profile }) => typeof profile.yearsExperience !== 'number',
    form: ({ profile }, asked) => (
      <Ask spec={yearsAsked} saved={profile} {...asked}>
        {(bind) => (
          <Field
            label={text.resume.years.label}
            inputMode="numeric"
            hint={text.resume.years.hint}
            {...bind('years')}
          />
        )}
      </Ask>
    ),
  },
  {
    id: 'status',
    missing: ({ profile }) => !profile.searchStatus,
    form: ({ profile }, asked) => (
      <Ask spec={statusAsked} saved={profile} {...asked}>
        {(bind) => (
          <ChoiceChips
            label={text.search.status.label}
            options={STATUS_OPTIONS}
            {...bind('searchStatus')}
          />
        )}
      </Ask>
    ),
  },
];

/** A question's field or two, with the row's own checks and save (`useProfileForm`); Skip. */
function Ask<N extends string>({
  spec,
  saved,
  labelledBy,
  onSaved,
  onSkip,
  children,
}: Asked & {
  spec: FormSpec<N>;
  saved: Profile;
  children: (bind: ReturnType<typeof useProfileForm<N>>['bind']) => ReactNode;
}) {
  const { bind, pending, form, messages } = useProfileForm({ spec, profile: saved, onSaved });
  return (
    <form
      {...form}
      aria-labelledby={labelledBy}
      className={`grid gap-[21px] ${form.className ?? ''}`}
    >
      <div className="grid min-w-0 gap-[13px]">{children(bind)}</div>
      {messages}
      <div className="flex flex-wrap items-center gap-x-[13px] gap-y-2">
        <Button type="submit" pending={pending} pendingLabel={copy.setUp.saving}>
          {text.help.save}
        </Button>
        <Button type="button" variant="outline" onClick={onSkip} disabled={pending}>
          {text.help.skip}
        </Button>
      </div>
    </form>
  );
}

/** The target roles, asked with their own editor. */
function RolesAsked({ saved, labelledBy, onSaved, onSkip }: Asked & { saved: Role[] }) {
  const queries = useQueryClient();
  return (
    <RolesForm
      saved={saved}
      place={{
        labelledBy,
        submit: text.help.save,
        cancel: text.help.skip,
        size: 'default',
        tooMany: text.preferences.roles.tooMany,
        changedElsewhere: text.preferences.roles.changedElsewhere,
      }}
      onSaved={onSaved}
      onCancel={() => {
        // As Cancel in Job preferences: a save that failed partway may have saved some of it.
        void queries.invalidateQueries({ queryKey: ['roles'] });
        onSkip();
      }}
    />
  );
}
