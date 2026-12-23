import { SENIORITY, searchInput } from '@jobdeputy/shared/profile';
import { ChoicesField, Field, TextAreaField } from '@/components/auth/fields.tsx';
import { SearchIcon } from '@/components/icons.tsx';
import { LoadFailed } from '@/components/setup/parts.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy, fill } from '@/copy/index.ts';
import { type SavedAnswers, SEARCH_KEY, useSearchPreferences } from '@/lib/api/answers.ts';
import type { Profile } from '@/lib/api/profile.ts';
import type { AssistantSave } from '@/lib/api/saved-by.ts';
import { DailyEmailGroup } from './daily-email-group.tsx';
import { type Done, type FactRow, Facts, Group, GroupForm, isEmpty } from './group.tsx';
import type { FormSpec, Resource } from './profile-form.tsx';
import { ProfileSection, stateOf } from './profile-section.tsx';
import { SearchStatusGroup, statusFacts } from './search-status-group.tsx';
import { SourceNote } from './source-note.tsx';

const text = copy.profilePage.search;

const SEARCH_RESOURCE: Resource = {
  path: '/me/preferences/search',
  queryKey: SEARCH_KEY,
  schema: searchInput as unknown as Resource['schema'],
  inputKeys: searchInput.keyof().options,
};

const WORKPLACES = ['remote', 'hybrid', 'onsite'] as const;
const JOB_TYPES = ['full_time', 'part_time', 'contract', 'internship', 'temporary'] as const;

type Place = { city?: string; region?: string; country: string };
type Pay = { amount: number; currency: string; period: 'year' | 'month' | 'hour' };

const listOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

/**
 * #674: the set-up's answers about the search, and the search settings job matching reads
 * (`GET`/`PUT /me/preferences/search`, the same an assistant saves with save_search_settings):
 * how actively they look (#549's `SearchStatusGroup`, on the profile) and whether the day's picks
 * come by email (#546's `DailyEmailGroup`, on the profile too), the level, where and how they work, the places, the pay
 * floor and the words that rule a job out. Marked when an assistant saved the settings last.
 * The target roles and visa sponsorship stay in Job preferences.
 */
export function SearchSection({
  profile,
  say,
  assistant,
}: {
  profile: Profile;
  say: (w: string) => void;
  assistant?: AssistantSave | undefined;
}) {
  const search = useSearchPreferences();
  const region = (body: (saved: SavedAnswers) => React.ReactNode) => (
    <QueryRegion
      query={search}
      skeleton={{ kind: 'block', rows: 2 }}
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
      {body}
    </QueryRegion>
  );
  return (
    <ProfileSection
      id="search"
      icon={<SearchIcon className="size-[22px]" />}
      title={text.title}
      line={text.line}
      {...(search.data
        ? stateOf(statusFacts(profile), kindFacts(search.data), whereFacts(search.data))
        : {})}
    >
      <SearchStatusGroup profile={profile} say={say} />
      <DailyEmailGroup profile={profile} say={say} />
      <Group
        id="search-kind"
        title={text.kind.title}
        say={say}
        editable={search.data !== undefined}
        empty={search.data !== undefined && isEmpty(kindFacts(search.data))}
        note={<SourceNote assistant={assistant} />}
        view={region((saved) => <Facts facts={kindFacts(saved)} />)}
        editor={(done) => search.data && <KindForm saved={search.data} {...done} />}
      />
      <Group
        id="search-where"
        title={text.where.title}
        say={say}
        editable={search.data !== undefined}
        empty={search.data !== undefined && isEmpty(whereFacts(search.data))}
        note={<SourceNote assistant={assistant} />}
        view={region((saved) => <Facts facts={whereFacts(saved)} />)}
        editor={(done) => search.data && <WhereForm saved={search.data} {...done} />}
      />
    </ProfileSection>
  );
}

const names = (values: readonly string[], of: Record<string, string>) =>
  values.map((value) => of[value] ?? value).join(', ') || undefined;

export function kindFacts(saved: SavedAnswers): FactRow[] {
  return [
    [text.kind.levels, names(listOf(saved.seniority), text.levelNames)],
    [text.kind.workplace, names(listOf(saved.workplace), text.workplaceNames)],
    [text.kind.types, names(listOf(saved.employmentTypes), text.typeNames)],
  ];
}

export function whereFacts(saved: SavedAnswers): FactRow[] {
  const places = (Array.isArray(saved.locations) ? (saved.locations as Place[]) : []).map((p) =>
    [p.city, p.region, copy.profilePage.countries[p.country] ?? p.country]
      .filter(Boolean)
      .join(', '),
  );
  const pay = saved.minSalary as Pay | undefined;
  return [
    [text.where.places, places],
    [
      text.where.pay,
      pay
        ? fill(text.where.payValue, {
            amount: new Intl.NumberFormat(copy.locale).format(pay.amount),
            currency: pay.currency,
            period: text.periods[pay.period] ?? pay.period,
          })
        : undefined,
    ],
    [text.where.exclude, listOf(saved.excludeKeywords).join(', ') || undefined],
  ];
}

// ---- Level, where and how (the search settings) --------------------------------------------

const choice = (path: string) => ({
  read: (saved: SavedAnswers) => listOf(saved[path]).join(','),
  paths: [path],
  invalid: copy.profilePage.answers.errors.choiceInvalid,
});

export const kindSpec: FormSpec<'levels' | 'workplace' | 'types'> = {
  fields: {
    levels: choice('seniority'),
    workplace: choice('workplace'),
    types: choice('employmentTypes'),
  },
  apply(body, answers) {
    const split = (value: string) => (value ? value.split(',') : []);
    body.seniority = split(answers.levels);
    body.workplace = split(answers.workplace);
    body.employmentTypes = split(answers.types);
  },
  resource: SEARCH_RESOURCE,
  savedMeanwhile: text.savedMeanwhile,
  changedElsewhere: text.changedElsewhere,
};

const options = (values: readonly string[], of: Record<string, string>) =>
  values.map((value) => ({ value, label: of[value] ?? value }));
export const LEVEL_OPTIONS = options(SENIORITY, text.levelNames);

function KindForm({ saved, ...done }: Done & { saved: SavedAnswers }) {
  return (
    <GroupForm spec={kindSpec} profile={saved} {...done}>
      {(bind) => (
        <>
          <ChoicesField
            label={text.kind.levels}
            hint={text.kind.levelsHint}
            options={LEVEL_OPTIONS}
            className="col-span-full"
            {...bind('levels')}
          />
          <ChoicesField
            label={text.kind.workplace}
            options={options(WORKPLACES, text.workplaceNames)}
            {...bind('workplace')}
          />
          <ChoicesField
            label={text.kind.types}
            options={options(JOB_TYPES, text.typeNames)}
            {...bind('types')}
          />
        </>
      )}
    </GroupForm>
  );
}

// ---- Places, pay and words to leave out (the search settings) ------------------------------

const whereSpec: FormSpec<'pay' | 'exclude'> = {
  fields: {
    pay: {
      read: (saved) => {
        const pay = saved.minSalary as Pay | undefined;
        return pay ? String(pay.amount) : '';
      },
      norm: (typed) => typed.replace(/[\s,]/g, ''),
      paths: ['minSalary'],
      invalid: text.where.payInvalid,
    },
    exclude: {
      read: (saved) => listOf(saved.excludeKeywords).join('\n'),
      norm: (typed) =>
        typed
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean)
          .join('\n'),
      paths: ['excludeKeywords'],
      invalid: text.where.excludeInvalid,
    },
  },
  apply(body, answers) {
    const before = body.minSalary as Pay | undefined;
    if (!answers.pay) delete body.minSalary;
    else {
      const amount = Number(answers.pay);
      body.minSalary = {
        // Not a number: sent as typed, so the API's check names the field.
        amount: Number.isFinite(amount) ? amount : answers.pay,
        currency: before?.currency ?? text.where.defaultCurrency,
        period: before?.period ?? 'year',
      };
    }
    body.excludeKeywords = answers.exclude ? answers.exclude.split('\n') : [];
  },
  resource: SEARCH_RESOURCE,
  savedMeanwhile: text.savedMeanwhile,
  changedElsewhere: text.changedElsewhere,
};

function WhereForm({ saved, ...done }: Done & { saved: SavedAnswers }) {
  const pay = saved.minSalary as Pay | undefined;
  return (
    <GroupForm spec={whereSpec} profile={saved} {...done}>
      {(bind) => (
        <>
          <Field
            label={fill(text.where.payLabel, {
              currency: pay?.currency ?? text.where.defaultCurrency,
              period: text.periods[pay?.period ?? 'year'] ?? '',
            })}
            inputMode="numeric"
            hint={text.where.payHint}
            {...bind('pay')}
          />
          <TextAreaField
            label={text.where.exclude}
            hint={text.where.excludeHint}
            className="col-span-full"
            {...bind('exclude')}
          />
        </>
      )}
    </GroupForm>
  );
}
