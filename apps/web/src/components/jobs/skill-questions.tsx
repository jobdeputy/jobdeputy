import type { FitLines } from '@jobdeputy/shared/fit-lines';
import type { SkillAnswerKind } from '@jobdeputy/shared/skill-answers';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useId, useReducer, useRef, useState } from 'react';
import type { Said } from '@/components/jobs/tailor-run.ts';
import { Alert } from '@/components/jobs/tailor-section.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';
import { type Job, skillsChanged } from '@/lib/api/jobs.ts';
import { useProfile } from '@/lib/api/profile.ts';
import {
  answerFor,
  answerSkill,
  SKILL_ANSWERS_KEY,
  useSkillAnswers,
} from '@/lib/api/skill-answers.ts';
import { addSkill, isTailoring, useTailorings } from '@/lib/api/tailorings.ts';

const text = copy.matchesPage.tailor;

/**
 * The skills this job asks for that the newest tailored résumé doesn't show, and the person's
 * answers to them, each asked once: I have this saves the skill to the profile (`POST
 * /me/profile/skills`), so the next run may use it; I'll learn it and Not for me are kept apart
 * (#614) and can be undone. #854: held by the fit box, so what an answer says stays seen and read
 * out even once Why? is closed. #1023: with no résumé scored for the job yet, the skills asked about
 * are those the posting names that aren't in the profile (`full`, the job as read).
 */
export function useSkillGaps(job: { jobId: string; companyKey: string }, full?: Job) {
  const { jobId } = job;
  const api = useApi();
  const queries = useQueryClient();
  const versions = useTailorings(job.companyKey).data?.tailorings;
  const working = isTailoring(versions?.[0]);
  const version = versions?.find((v) => v.status === 'ready');
  const score = version?.scores?.find((s) => s.jobId === jobId);
  // Only once the versions are read: never one list, then the other in its place.
  const named = versions && !score ? full?.fitLines?.skills : undefined;
  const words = named ? { ...text, ...text.before } : text;
  const profile = useProfile();
  const answers = useSkillAnswers();
  const entries = answers.data?.entries;
  const [addedHere, setAdded] = useState<ReadonlySet<string>>(new Set());
  const [answeredHere, setAnsweredHere] = useState<ReadonlySet<string>>(new Set());
  /** The answer on its way: whose skill. */
  const [saving, setSaving] = useState<string | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const [done, setDone] = useState<string | null>(null);
  /** The last answer given here that Undo takes back. */
  const [last, setLast] = useState<string | null>(null);
  const keywords = named
    ? namedNotHeld(full?.skills, named, addedHere)
    : (score?.missingUnproven ?? []);
  // A new version asks its own questions, from the start.
  const [asked, setAsked] = useState(version?.documentId);
  if (asked !== version?.documentId) {
    setAsked(version?.documentId);
    setAdded(new Set());
    setAnsweredHere(new Set());
    setSaid(null);
    setDone(null);
    setLast(null);
  }
  // Added here, or already on the profile (added before, in another pane or tab).
  const onProfile = new Set(
    ((profile.data?.skills as string[] | undefined) ?? []).map((s) => s.toLocaleLowerCase('en')),
  );
  const added = (skill: string) =>
    addedHere.has(skill) || onProfile.has(skill.toLocaleLowerCase('en'));
  // #614: one not for them is left out (but for one answered here, which stays with its Undo
  // until the pane is opened again).
  const known = keywords.filter(
    (k) => added(k) || answeredHere.has(k) || answerFor(entries, k) !== 'not_for_me',
  );
  // Asked once what was answered before is read (or can't be): never one already answered.
  const open =
    profile.isLoading || answers.isLoading
      ? []
      : keywords.filter((k) => !added(k) && answerFor(entries, k) === undefined);
  const doneHere = [...new Set([...addedHere, ...answeredHere])].filter(
    (k) => !open.includes(k),
  ).length;

  // Before a résumé, all of them answered on another day leaves nothing to ask or to undo here.
  const shown = named && open.length + doneHere === 0 ? [] : known;

  /** True once saved: the caller places the focus. */
  async function answer(skill: string, kind: SkillAnswerKind | undefined, saidOf: string) {
    if (saving !== null) return false;
    setSaving(skill);
    setSaid(null);
    try {
      const next = await answerSkill(api, skill, kind, kind === 'learning' ? jobId : undefined);
      setAnsweredHere((was) => new Set(was).add(skill));
      queries.setQueryData(SKILL_ANSWERS_KEY, next);
      skillsChanged(queries, jobId);
      setDone(fill(saidOf, { skill }));
      setLast(kind ? skill : null);
      return true;
    } catch {
      setDone(null);
      setSaid((was) => ({
        words: fill(text.answerFailed, { skill }),
        count: (was?.count ?? 0) + 1,
      }));
      return false;
    } finally {
      setSaving(null);
    }
  }
  async function have(skill: string) {
    if (saving !== null) return false;
    setSaving(skill);
    setSaid(null);
    try {
      await addSkill(api, skill);
      setAdded((was) => new Set(was).add(skill));
      setDone(fill(words.added, { skill }));
      setLast(null);
      void queries.invalidateQueries({ queryKey: ['profile'] });
      skillsChanged(queries, jobId);
      return true;
    } catch (error) {
      setDone(null);
      setSaid((was) => ({ ...skillRefusal(error, skill), count: (was?.count ?? 0) + 1 }));
      return false;
    } finally {
      setSaving(null);
    }
  }
  return {
    /** Keywords the résumé backs, that the draft couldn't fit in. */
    proven: score?.missingProven ?? [],
    /** #1023: asked before a résumé is scored for the job: its own words, not the résumé's. */
    before: named !== undefined,
    /**
     * #1023: the skills the posting names next to the profile: only known to have no scored résumé.
     * Once there is one, its own skills are the box's one story: the two lists can disagree.
     */
    named,
    shown,
    open,
    /** Which question this is, of how many: those answered here count. */
    at: doneHere + 1,
    of: doneHere + open.length,
    added,
    answered: (skill: string) => answerFor(entries, skill),
    saving,
    said,
    done: working ? null : done,
    last,
    learn: (skill: string) => answer(skill, 'learning', text.learnSaid),
    skip: (skill: string) => answer(skill, 'not_for_me', words.skipSaid),
    undo: (skill: string) => answer(skill, undefined, text.undoSaid),
    have,
  };
}

/**
 * #1023: the skills the posting names that the profile didn't have when the pane opened, in the
 * posting's order: one just added stays, as Added, so the questions keep their count and place.
 */
function namedNotHeld(
  inOrder: readonly string[] | undefined,
  { have, notInProfile, learning, notForMe }: NonNullable<FitLines['skills']>,
  addedHere: ReadonlySet<string>,
): string[] {
  const names = new Set([
    ...notInProfile,
    ...learning,
    ...notForMe,
    ...have.filter((skill) => addedHere.has(skill)),
  ]);
  return [...new Set([...(inOrder ?? []), ...names])].filter((skill) => names.has(skill));
}

type SkillGaps = ReturnType<typeof useSkillGaps>;

/** What the last answer did (saved, or why not): outside the part that closes. */
export function SkillsSaid({ gaps }: { gaps: SkillGaps }) {
  return (
    <>
      {/* One element, its words changed: a status region mounted with its words is often not read. */}
      <p role="status" className={gaps.done ? 'm-0 text-sm text-green-ink' : 'sr-only'}>
        {gaps.done ?? ''}
      </p>
      <Alert said={gaps.said} />
    </>
  );
}

/** Raise your score: the keywords the résumé backs, then the ones to ask about. */
export function RaiseScore({ gaps }: { gaps: SkillGaps }) {
  const { proven, shown } = gaps;
  const title = useId();
  if (proven.length + shown.length === 0) return null;
  return (
    <section aria-labelledby={title} className="grid gap-3">
      <div className="grid gap-1">
        <h4 id={title} className="m-0 text-sm font-[700]">
          {gaps.before ? text.before.title : text.raise}
        </h4>
        <p className="m-0 text-sm text-muted-foreground">
          {gaps.before ? text.before.line : shown.length > 0 ? text.gapsLine : text.gapsLineProven}
        </p>
      </div>
      {shown.length > 0 && <SkillQuestions gaps={gaps} />}
      {proven.length > 0 && (
        <div className="grid gap-2">
          <h5 className="m-0 text-sm font-[700]">{text.missingProven}</h5>
          <Chips items={proven}>
            {(keyword) => (
              <li key={keyword} className={CHIP_CLASS}>
                {keyword}
              </li>
            )}
          </Chips>
        </div>
      )}
    </section>
  );
}

/**
 * #854: the skills asked about one at a time, in the deputy's words, with the three answers of
 * #614; See all shows every one with its answer, and Undo.
 */
function SkillQuestions({ gaps }: { gaps: SkillGaps }) {
  const { shown, open, saving, last } = gaps;
  const words = gaps.before ? text.before : text;
  const [all, setAll] = useState(false);
  const ids = { question: useId(), line: useId() };
  const box = useRef<HTMLDivElement>(null);
  const question = useRef<HTMLParagraphElement>(null);
  /** What takes the pressed button's place, focused once it shows. */
  const focusOn = useRef<string | null>(null);
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const focusNext = (to: string) => {
    focusOn.current = to;
    draw();
  };
  useEffect(() => {
    if (focusOn.current === null) return;
    const next =
      focusOn.current === 'question'
        ? question.current
        : Array.from(box.current?.querySelectorAll<HTMLElement>('[data-answer]') ?? []).find(
            (el) => el.dataset.answer === focusOn.current,
          );
    if (!next) return;
    focusOn.current = null;
    next.focus();
  });
  const answers = (skill: string, then: (kind: string) => string) => (
    <>
      <Button
        variant="outline"
        data-answer={`${skill}:`}
        pending={saving === skill}
        pendingLabel={text.adding}
        aria-disabled={(saving !== null && saving !== skill) || undefined}
        aria-describedby={ids.line}
        aria-label={fill(text.haveName, { skill })}
        onClick={async () => {
          if ((await gaps.have(skill)) && !all) focusNext('question');
        }}
      >
        {text.have}
      </Button>
      <Button
        variant="outline"
        aria-disabled={saving !== null || undefined}
        aria-label={fill(text.learnName, { skill })}
        onClick={async () => {
          if (await gaps.learn(skill)) focusNext(then('learning'));
        }}
      >
        {text.learn}
      </Button>
      <Button
        variant="outline"
        aria-disabled={saving !== null || undefined}
        aria-label={fill(text.skipName, { skill })}
        onClick={async () => {
          if (await gaps.skip(skill)) focusNext(then('not_for_me'));
        }}
      >
        {text.skip}
      </Button>
    </>
  );
  const undo = (skill: string, then: string) => (
    <Button
      variant="outline"
      data-answer={`${skill}:${gaps.answered(skill)}`}
      aria-disabled={saving !== null || undefined}
      aria-label={fill(text.undoName, { skill })}
      onClick={async () => {
        if (await gaps.undo(skill)) focusNext(then);
      }}
    >
      {text.undo}
    </Button>
  );
  const skill = open[0];
  return (
    <div ref={box} className="grid gap-3">
      {all ? (
        <ul
          aria-label={gaps.before ? text.before.title : text.missingUnproven}
          className="m-0 grid list-none gap-2 p-0"
        >
          {shown.map((each) => (
            <li
              key={each}
              className="flex flex-wrap items-center gap-2 border-t border-line-soft pt-2 first:border-t-0 first:pt-0"
            >
              <span className="me-auto min-w-0 text-sm font-[650] [overflow-wrap:anywhere]">
                {each}
              </span>
              {gaps.added(each) ? (
                <span className="text-sm font-[650] text-green-ink">{text.addedShort}</span>
              ) : gaps.answered(each) ? (
                <>
                  <span className="text-sm text-ink-soft">
                    {gaps.answered(each) === 'learning' ? text.learning : text.skipped}
                  </span>
                  {undo(each, `${each}:`)}
                </>
              ) : (
                <span className="flex flex-wrap gap-2">
                  {answers(each, (kind) => `${each}:${kind}`)}
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        // biome-ignore lint/a11y/useSemanticElements: a question and its answers, not form fields.
        <div role="group" aria-labelledby={ids.question} className="grid gap-2">
          {skill !== undefined && (
            <p className="m-0 text-xs text-muted-foreground tabular-nums">
              {fill(text.questionCount, { at: String(gaps.at), of: String(gaps.of) })}
            </p>
          )}
          {/* One element, its words changed: the focus stays on it from question to question. */}
          <p
            id={ids.question}
            ref={question}
            tabIndex={-1}
            className="m-0 font-[650] text-ink outline-none [overflow-wrap:anywhere]"
          >
            {skill !== undefined ? fill(words.question, { skill }) : words.questionsDone}
          </p>
          {skill !== undefined && (
            <div className="flex flex-wrap gap-2">{answers(skill, () => 'question')}</div>
          )}
        </div>
      )}
      <p id={ids.line} className="m-0 text-sm text-muted-foreground">
        {text.missingUnprovenLine}
      </p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {!all && last !== null && undo(last, 'question')}
        {(all || shown.length > 1 || skill === undefined) && (
          <button
            type="button"
            aria-expanded={all}
            onClick={() => setAll((was) => !was)}
            className={LINK_BUTTON}
          >
            {all ? text.oneAtATime : fill(text.seeAll, { count: String(shown.length) })}
          </button>
        )}
      </div>
    </div>
  );
}

const LINK_BUTTON =
  'min-h-10 cursor-pointer text-sm font-[650] text-green-ink underline-offset-3 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

export const CHIP_CLASS =
  'rounded-full border border-line bg-paper px-3 py-1 text-[0.8125rem] font-[620] text-ink-soft [overflow-wrap:anywhere]';

/** At most this many chips show before "Show all" (#121: a long posting's list stays short). */
const CHIPS_SHOWN = 8;

/** A wrapped row of chips: the first `CHIPS_SHOWN`, then Show all (and Show fewer) for the rest. */
export function Chips({
  items,
  children,
}: {
  items: string[];
  children: (item: string) => ReactNode;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, CHIPS_SHOWN);
  return (
    <div className="grid justify-items-start gap-2">
      <ul className="m-0 flex list-none flex-wrap gap-2 p-0">{shown.map(children)}</ul>
      {/* Kept (its words change), so the focus stays on it. */}
      {items.length > CHIPS_SHOWN && (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll((was) => !was)}
          className="cursor-pointer text-sm font-[650] text-green-ink underline-offset-3 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {all ? text.showFewer : fill(text.showAll, { count: String(items.length) })}
        </button>
      )}
    </div>
  );
}

function skillRefusal(error: unknown, skill: string): Omit<Said, 'count'> {
  if (error instanceof ApiError && error.code === 'profile-needed') {
    return { words: text.profileNeeded, link: { label: text.toProfile, path: '/profile' } };
  }
  if (error instanceof ApiError && error.code === 'skills-full') {
    return { words: text.skillsFull, link: { label: text.toProfile, path: '/profile' } };
  }
  return { words: fill(text.addFailed, { skill }) };
}
