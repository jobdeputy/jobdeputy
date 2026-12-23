import { profileInput } from '@jobdeputy/shared/profile';
import { type Ref, useState } from 'react';
import { Field } from '@/components/auth/fields.tsx';
import type { GivenRoles } from '@/components/profile/roles-form.tsx';
import { ReportProblem } from '@/components/report-problem.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Skeleton } from '@/components/ui/skeleton.tsx';
import { copy, fill } from '@/copy/index.ts';
import type { Profile } from '@/lib/api/profile.ts';
import type { ResumeSuggestions } from '@/lib/api/resume-suggestions.ts';
import { COUNTRIES, type Country, homeCountry } from '@/lib/home-country.ts';
import { levelsWith, suggestedLevel, suggestedTitles } from '@/lib/suggested-roles.ts';
import { useLongWait } from '@/lib/use-delayed-pending.ts';
import { cn } from '@/lib/utils.ts';
import { LEVELS, type Level, RIGHTS, type SetUpAnswers } from './answers.ts';
import { ChoiceChips, Heading, Tick, ToggleChips } from './flow-fields.tsx';
import type { Given } from './read-details.ts';
import { ReadRest } from './read-rest.tsx';
import { StepRoles } from './step-roles.tsx';

const text = copy.getStarted.read;

/**
 * What the second screen starts from (#852), decided once so it never changes under the person:
 * the résumé as read; or nothing, because it couldn't be read (`unread`), or the person didn't wait for it (`waiting`).
 */
export type Started = { kind: 'read'; found: ResumeSuggestions } | { kind: 'unread' | 'waiting' };

/** #852: the résumé is being read: a wait of seconds, or a minute or two, that nobody has to sit out. */
export function StepReading({
  titleRef,
  onDontWait,
}: {
  titleRef: Ref<HTMLHeadingElement>;
  onDontWait: () => void;
}) {
  const long = useLongWait(true);
  return (
    <>
      <Heading titleRef={titleRef} title={text.readingTitle} line={text.readingLine} />
      <Skeleton kind="rows" rows={3} />
      <p role="status" className="m-0 text-sm text-muted-foreground">
        {long ? copy.loading.background : ''}
      </p>
      <div>
        <Button variant="outline" onClick={onDontWait}>
          {text.dontWait}
        </Button>
      </div>
    </>
  );
}

const nameValid = (key: 'firstName' | 'lastName', value: unknown): boolean =>
  typeof value === 'string' && profileInput.shape[key].safeParse(value.trim()).success;

/**
 * #852: the set-up's second and last screen: the job titles, the level and the country, read from
 * the résumé to confirm or change in place, or asked for when there is nothing read. Then what
 * can't be left for later: whether they can work there (a search without it shows jobs that say
 * they won't sponsor a visa as if they fit, and the Profile asks it for the US only), the name
 * when the résumé didn't give one (a profile can't be saved without it), and the news email
 * (asked nowhere else). Everything else the résumé gave is listed, closed (`ReadRest`), and saved
 * with it.
 */
export function StepRead({
  titleRef,
  profile,
  answers,
  started,
  read,
  given,
  saving,
  failed,
  onAnswer,
  onTitles,
  onDone,
  onBack,
}: {
  titleRef: Ref<HTMLHeadingElement>;
  profile: Profile;
  answers: SetUpAnswers;
  started: Started;
  /** What is read by now: with `waiting`, it can come in while they type. */
  read: ResumeSuggestions | undefined;
  /** The titles changed here before going Back (never those kept in the tab, #694). */
  given: GivenRoles | undefined;
  saving: boolean;
  /** The last save didn't go through: said beside the button, which tries again. */
  failed: boolean;
  onAnswer: (change: Partial<SetUpAnswers>) => void;
  onTitles: (titles: string[], seen: string[]) => void;
  onDone: (answers: Given) => void;
  onBack: () => void;
}) {
  const errors = copy.setUp.errors;
  const found = started.kind === 'read' ? started.found : undefined;
  const country = answers.country ?? homeCountry(profile, found?.profile);
  // #547: the résumé's level until the person picks one ("Any level" too).
  const own = answers.levelPicked || (answers.levels.length > 0 && !answers.levelGuessed);
  const guess = own ? undefined : suggestedLevel(found);
  const level = own ? answers.levels[0] : guess;
  const titles = suggestedTitles(found);
  // Decided as the screen opens: the fields stay while the name is typed.
  const [names] = useState(() => {
    const from = (key: 'firstName' | 'lastName') =>
      [profile[key], found?.profile?.[key]].find((name) => nameValid(key, name)) as
        | string
        | undefined;
    const read = { firstName: from('firstName'), lastName: from('lastName') };
    return { ...read, asked: !read.firstName || !read.lastName };
  });
  const nameOf = (key: 'firstName' | 'lastName') => answers[key] ?? names[key] ?? '';
  const [problems, setProblems] = useState<{
    firstName?: string | undefined;
    lastName?: string | undefined;
  }>({});
  const problemOf = (key: 'firstName' | 'lastName') => {
    const name = nameOf(key);
    if (nameValid(key, name)) return undefined;
    const missing = !name.trim();
    if (key === 'firstName') return missing ? errors.firstNameMissing : errors.firstNameInvalid;
    return missing ? errors.lastNameMissing : errors.lastNameInvalid;
  };

  // What is saved, but for the titles and the level.
  const giving: Given = {
    ...answers,
    country,
    firstName: nameOf('firstName').trim(),
    lastName: nameOf('lastName').trim(),
  };

  function done(roles: string[]) {
    const wrong = { firstName: problemOf('firstName'), lastName: problemOf('lastName') };
    setProblems(wrong);
    if (wrong.firstName || wrong.lastName) {
      document
        .querySelector<HTMLInputElement>(
          `input[name="${wrong.firstName ? 'firstName' : 'lastName'}"]`,
        )
        ?.focus();
      return;
    }
    onDone({
      ...giving,
      roles,
      levels: guess ? levelsWith(guess, roles) : own ? answers.levels : [],
    });
  }

  return (
    <>
      <Heading
        titleRef={titleRef}
        title={found ? text.title : text.askTitle}
        line={found ? text.line : text.askLine[started.kind === 'waiting' ? 'waiting' : 'unread']}
      />
      <StepRoles
        flow={{
          labelledBy: 'get-started-title',
          submit: text.submit,
          ...(found && titles.length > 0
            ? { listFirst: { name: text.titles, add: text.addTitle } }
            : {}),
        }}
        suggested={titles}
        start={answers.roles ?? titles}
        given={given}
        saving={saving}
        onTitles={onTitles}
        onSaved={() => {}}
        onChosen={done}
        onBack={onBack}
      >
        <ChoiceChips
          name="level"
          label={text.level}
          closed={found !== undefined}
          options={[
            { value: '', label: text.anyLevel },
            ...LEVELS.map((value) => ({
              value,
              label: copy.getStarted.level.options[value],
            })),
          ]}
          value={level ?? ''}
          readOnly={saving}
          onChange={({ target }) =>
            onAnswer({
              levelPicked: true,
              levelGuessed: false,
              levels: target.value ? [target.value as Level] : [],
            })
          }
        />
        <ChoiceChips
          name="country"
          label={text.country}
          closed={found !== undefined}
          options={COUNTRIES.map((value) => ({
            value,
            label: copy.getStarted.name.countries[value],
          }))}
          value={country}
          readOnly={saving}
          // The answer below is about one country: another's is asked afresh.
          onChange={({ target }) =>
            onAnswer({ country: target.value as Country, right: undefined })
          }
        />
        <ToggleChips
          label={fill(copy.getStarted.rights.title, {
            country: copy.getStarted.rights.countriesIn[country],
          })}
          hint={copy.getStarted.rights.line}
          options={RIGHTS.map((value) => ({
            value,
            label: copy.getStarted.rights.options[country][value],
          }))}
          value={answers.right}
          onChange={(right) => !saving && onAnswer({ right })}
        />
        {names.asked && (
          <fieldset className="m-0 grid min-w-0 gap-x-4 gap-y-3 border-0 p-0 sm:grid-cols-2">
            <legend className="mb-2 p-0 text-[0.8125rem] font-[680] tracking-[0.01em]">
              {text.callYou}
            </legend>
            {(['firstName', 'lastName'] as const).map((key) => (
              <Field
                key={key}
                name={key}
                label={copy.getStarted.name[key]}
                autoComplete={key === 'firstName' ? 'given-name' : 'family-name'}
                value={nameOf(key)}
                readOnly={saving}
                error={problems[key] ?? null}
                onChange={(event) => {
                  onAnswer({ [key]: event.target.value });
                  setProblems((now) => ({ ...now, [key]: undefined }));
                }}
              />
            ))}
          </fieldset>
        )}
        <Tick
          id="get-started-news"
          checked={answers.marketing === true}
          onChange={(on) => !saving && onAnswer({ marketing: on })}
          className="min-h-11 py-3 sm:text-sm"
        >
          {copy.getStarted.account.news}
        </Tick>
        {read?.status === 'ready' && (
          <ReadRest profile={profile} given={giving} found={read} nameRead={!names.asked} />
        )}
        <p className="m-0 text-sm text-pretty text-muted-foreground">
          {found ? text.underYou : text.underYouAsked}
        </p>
        <p
          role="alert"
          className={cn('m-0 text-sm font-semibold text-danger-ink', !failed && 'sr-only')}
        >
          {failed && (
            <>
              {copy.getStarted.saveFailed} <ReportProblem asLink />
            </>
          )}
        </p>
      </StepRoles>
    </>
  );
}
