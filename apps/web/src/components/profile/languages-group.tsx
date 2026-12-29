import { useState } from 'react';
import { Field, SelectField } from '@/components/auth/fields.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import type { Profile } from '@/lib/api/profile.ts';
import { type Done, type FactRow, Facts, Group, GroupForm } from './group.tsx';
import type { FieldSpec, FormSpec } from './profile-form.tsx';

const text = copy.profilePage.languages;
/** How many languages the form edits; more saved ones are kept as they are. */
const ROWS = 6;
const LEVELS = ['basic', 'conversational', 'professional', 'native'] as const;

type Language = { name?: string; level?: string };
const languagesOf = (profile: Profile): Language[] =>
  Array.isArray(profile.languages) ? (profile.languages as Language[]) : [];

/** #1241: the languages the person speaks, as forms ask (the profile's `languages`). */
export function LanguagesGroup({ profile, say }: { profile: Profile; say: (w: string) => void }) {
  return (
    <Group
      id="skills-languages"
      title={text.title}
      view={<Facts facts={languageFacts(profile)} />}
      say={say}
      editor={(done) => <LanguagesForm profile={profile} {...done} />}
    />
  );
}

export function languageFacts(profile: Profile): FactRow[] {
  const said = languagesOf(profile)
    .filter((each) => each.name)
    .map((each) =>
      each.level && each.level in text.levels
        ? fill(text.value, {
            name: each.name ?? '',
            level: text.levels[each.level as (typeof LEVELS)[number]],
          })
        : (each.name ?? ''),
    );
  return [[text.title, said]];
}

type Name = `name${number}` | `level${number}`;
const fields = Object.fromEntries(
  Array.from({ length: ROWS }, (_, at) => [
    [
      `name${at}`,
      {
        read: (profile) => languagesOf(profile)[at]?.name ?? '',
        paths: [`languages.${at}.name`, `languages.${at}`],
        invalid: copy.profilePage.errors.languageInvalid,
      } satisfies FieldSpec,
    ],
    [
      `level${at}`,
      {
        read: (profile) => languagesOf(profile)[at]?.level ?? 'professional',
        paths: [`languages.${at}.level`],
        invalid: copy.profilePage.errors.languageInvalid,
      } satisfies FieldSpec,
    ],
  ]).flat(),
) as Record<Name, FieldSpec>;

const languagesSpec: FormSpec<Name> = {
  fields,
  apply(body, answers) {
    const kept = languagesOf(body as Profile).slice(ROWS);
    const typed: Language[] = [];
    for (let at = 0; at < ROWS; at++) {
      const name = (answers[`name${at}`] ?? '').trim();
      if (name) typed.push({ name, level: answers[`level${at}`] || 'professional' });
    }
    body.languages = [...typed, ...kept];
  },
  savedMeanwhile: copy.profilePage.errors.savedMeanwhile,
  changedElsewhere: copy.profilePage.errors.changedElsewhere,
};

function LanguagesForm({ profile, ...done }: Done & { profile: Profile }) {
  const saved = Math.min(languagesOf(profile).length, ROWS);
  const [rows, setRows] = useState(Math.max(saved, 1));
  const levels = LEVELS.map((value) => ({ value, label: text.levels[value] }));
  return (
    <GroupForm spec={languagesSpec} profile={profile} {...done}>
      {(bind) => (
        <>
          {Array.from({ length: rows }, (_, at) => {
            const n = String(at + 1);
            return (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: rows by their place
                key={at}
                className="col-span-full grid items-start gap-[13px] @[440px]:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)]"
              >
                <Field label={fill(text.nameN, { n })} {...bind(`name${at}`)} />
                <SelectField
                  label={fill(text.levelN, { n })}
                  options={levels}
                  {...bind(`level${at}`)}
                />
              </div>
            );
          })}
          {rows < ROWS && (
            <Button
              type="button"
              variant="outline"
              className="col-span-full w-fit"
              onClick={() => setRows(rows + 1)}
            >
              {text.add}
            </Button>
          )}
        </>
      )}
    </GroupForm>
  );
}
