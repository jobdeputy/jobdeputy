import { openAnswers } from '@jobdeputy/shared/skill-answers';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useId, useRef, useState } from 'react';
import { SparkIcon } from '@/components/icons.tsx';
import { LoadFailed } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy, fill } from '@/copy/index.ts';
import { useApi } from '@/lib/api/index.ts';
import { skillsChanged } from '@/lib/api/jobs.ts';
import type { Profile } from '@/lib/api/profile.ts';
import { useResumeSuggestions } from '@/lib/api/resume-suggestions.ts';
import type { AssistantSave } from '@/lib/api/saved-by.ts';
import { answerSkill, SKILL_ANSWERS_KEY, useSkillAnswers } from '@/lib/api/skill-answers.ts';
import { addSkill } from '@/lib/api/tailorings.ts';
import { LanguagesGroup } from './languages-group.tsx';
import { saveBody } from './profile-form.tsx';
import { ProfileSection } from './profile-section.tsx';
import { SourceNote } from './source-note.tsx';

const text = copy.profilePage.skills;

/**
 * #614: the skills the person has, and their answers to skills jobs asked for that they don't
 * (will learn, not for me), each with a way to undo it. The two answers are never skills they
 * have: only the first list is used in drafts. #674: each list says where it came from: the
 * résumé's reading (skills it found that are still saved), or an assistant that saved it last.
 */
export function SkillsSection({
  profile,
  say,
  marks = {},
  bare = false,
}: {
  profile: Profile;
  say: (w: string) => void;
  marks?: { skills?: AssistantSave | undefined; skillAnswers?: AssistantSave | undefined };
  bare?: boolean;
}) {
  const api = useApi();
  const queries = useQueryClient();
  const answers = useSkillAnswers();
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const held = (profile.skills as string[] | undefined) ?? [];
  const read = useResumeSuggestions();
  const found = new Set(
    (read.data?.status === 'ready' ? (read.data.profile?.skills ?? []) : []).map((s) =>
      s.toLowerCase(),
    ),
  );
  const fromResume = held.some((skill) => found.has(skill.toLowerCase()));

  /** One change at a time; `done` is said once saved, and why not is shown. */
  async function change(skill: string, save: () => Promise<void>, done: string) {
    if (busy !== null) return;
    setBusy(skill);
    setFailed(null);
    try {
      await save();
      skillsChanged(queries);
      say(fill(done, { skill }));
    } catch {
      setFailed(fill(text.failed, { skill }));
    } finally {
      setBusy(null);
    }
  }
  const undo = (skill: string) =>
    change(
      skill,
      async () => {
        queries.setQueryData(SKILL_ANSWERS_KEY, await answerSkill(api, skill, undefined));
      },
      text.removed,
    );
  const have = (skill: string) =>
    change(
      skill,
      async () => {
        queries.setQueryData(['profile'], await addSkill(api, skill));
      },
      text.haveSaid,
    );
  // On the profile as it is saved now, so nothing saved meanwhile is put back.
  const drop = (skill: string) =>
    change(
      skill,
      async () => {
        const fresh = await api.request<Profile>('GET', '/me/profile');
        const body = saveBody(
          {
            fields: {},
            ...copy.profilePage.errors,
            apply: (b) => {
              b.skills = ((b.skills as string[] | undefined) ?? []).filter((s) => s !== skill);
            },
          },
          fresh,
          {},
        );
        queries.setQueryData(['profile'], await api.request<Profile>('PUT', '/me/profile', body));
      },
      text.removed,
    );

  return (
    <ProfileSection
      id="skills"
      icon={<SparkIcon className="size-[22px]" />}
      title={text.title}
      line={text.line}
      state={
        held.length === 0
          ? text.noneState
          : held.length === 1
            ? text.oneState
            : fill(text.state, { count: String(held.length) })
      }
      bare={bare}
    >
      <SkillList
        title={text.have.title}
        line={text.have.line}
        none={text.have.none}
        skills={held}
        busy={busy}
        onRemove={drop}
        note={
          marks.skills ? (
            <SourceNote assistant={marks.skills} />
          ) : (
            fromResume && <SourceNote from="resume" />
          )
        }
      />
      <QueryRegion
        query={answers}
        skeleton={{ kind: 'block', rows: 1 }}
        label={text.loading}
        error={
          <LoadFailed
            error={answers.error}
            message={text.loadFailed}
            retry={text.retry}
            onRetry={() => answers.refetch()}
          />
        }
      >
        {({ entries }) => {
          const open = openAnswers(entries, held);
          const of = (kind: string) => open.filter((e) => e.answer === kind).map((e) => e.skill);
          return (
            <>
              <SkillList
                title={text.learning.title}
                line={text.learning.line}
                none={text.learning.none}
                skills={of('learning')}
                busy={busy}
                onRemove={undo}
                note={<SourceNote assistant={marks.skillAnswers} />}
                more={(skill) => (
                  <Button
                    variant="outline"
                    aria-label={fill(text.haveNowName, { skill })}
                    aria-disabled={busy !== null || undefined}
                    onClick={() => void have(skill)}
                  >
                    {text.haveNow}
                  </Button>
                )}
              />
              <SkillList
                title={text.notForMe.title}
                line={text.notForMe.line}
                none={text.notForMe.none}
                skills={of('not_for_me')}
                busy={busy}
                onRemove={undo}
                note={<SourceNote assistant={marks.skillAnswers} />}
              />
            </>
          );
        }}
      </QueryRegion>
      {failed && (
        <p role="alert" className="m-0 mt-[13px] text-sm font-[650] text-danger-ink">
          {failed}
        </p>
      )}
      <LanguagesGroup profile={profile} say={say} />
    </ProfileSection>
  );
}

function SkillList({
  title,
  line,
  none,
  skills,
  busy,
  onRemove,
  more,
  note,
}: {
  title: string;
  line: string;
  none: string;
  skills: readonly string[];
  busy: string | null;
  onRemove: (skill: string) => Promise<void>;
  more?: (skill: string) => ReactNode;
  /** #674: where the list came from (the résumé, an assistant). */
  note?: ReactNode;
}) {
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  return (
    <div className="mt-[34px] grid min-w-0 gap-[13px] border-t border-line pt-[34px]">
      {/* Focused once a skill is removed (its button is gone with it). */}
      <h3 ref={heading} id={id} tabIndex={-1} className="m-0 text-base font-[700] outline-none">
        {title}
      </h3>
      <p className="m-0 text-sm text-muted-foreground">{line}</p>
      {skills.length > 0 && note}
      {skills.length === 0 ? (
        <p className="m-0 text-[0.9375rem] text-muted-foreground">{none}</p>
      ) : (
        <ul aria-labelledby={id} className="m-0 flex list-none flex-wrap gap-2 p-0">
          {skills.map((skill) => (
            <li
              key={skill}
              className="inline-flex max-w-full flex-wrap items-center gap-2 rounded-[22px] border border-line bg-paper py-1 ps-3 pe-1 text-sm font-[650] text-ink"
            >
              <span className="min-w-0 wrap-anywhere">{skill}</span>
              {more?.(skill)}
              <Button
                variant="outline"
                pending={busy === skill}
                pendingLabel={text.removing}
                aria-label={fill(text.removeName, { skill })}
                aria-disabled={(busy !== null && busy !== skill) || undefined}
                onClick={() => void onRemove(skill).then(() => heading.current?.focus())}
              >
                {text.remove}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
