import { z } from 'zod';
import { MIN_WORD_LIST_SKILLS } from './match-score.js';
import { SENIORITY } from './profile.js';
import { holdsSkill, type SkillAnswer, skillKey } from './skill-answers.js';

// #1023: why a job fits, in lines we can back: what the posting says next to what the person
// saved. Rules only: no AI, nothing stored, and the fit score is neither read nor changed. A line
// that either side has nothing for is left out, never guessed.

/** At most this many of a posting's skills are used: as many as the catalog keeps of one job. */
export const MAX_FIT_SKILLS = 40;
/** A longer "skill" is not a name (as the profile's own, `SKILL_MAX`). */
const MAX_FIT_SKILL_LENGTH = 60;

const names = z.array(z.string().max(MAX_FIT_SKILL_LENGTH)).max(MAX_FIT_SKILLS);
const level = z.enum(SENIORITY);

export const fitLinesSchema = z.strictObject({
  /**
   * The skills the posting names, each in one list, in the posting's order. The posting's list
   * can't tell a must-have from a nice-to-have, so say "skills it names", never "required".
   */
  skills: z
    .strictObject({
      /** In the person's profile, by the match score's names ("K8s" is "Kubernetes"). */
      have: names,
      /** Not in their profile yet, and not answered. Their résumé may still show one. */
      notInProfile: names,
      /** Not in their profile: they said they will learn it. Never a skill they have. */
      learning: names,
      /** Not in their profile: they said it is not for them. */
      notForMe: names,
      /**
       * "`have` of the `of` skills it names": `of` counts all four lists. Absent when the posting
       * names fewer than `MIN_WORD_LIST_SKILLS`: too few for a count to mean anything.
       */
      count: z.strictObject({ have: z.number().int(), of: z.number().int() }).optional(),
    })
    .optional(),
  /** The job's level next to the levels the person asked for: what they want, not what they are. */
  level: z
    .strictObject({
      job: level,
      askedFor: z.array(level).min(1).max(SENIORITY.length),
      /** Whether the job's level is one of those asked for. */
      isAskedFor: z.boolean(),
    })
    .optional(),
});
export type FitLines = z.infer<typeof fitLinesSchema>;

/** What the posting says. From outside: names of any number and length, a level of any text. */
export interface FitJobFacts {
  skills?: readonly unknown[] | undefined;
  level?: string | undefined;
}

/** What the person saved. */
export interface FitPersonFacts {
  /** The profile's confirmed skills. */
  skills?: readonly string[] | undefined;
  answers?: readonly SkillAnswer[] | undefined;
  /** The levels they asked for (`levelsAskedFor`); empty: any. */
  levelsAskedFor?: readonly string[] | undefined;
}

type Levels = { seniority?: readonly string[] | undefined };

/**
 * The levels a person asked for, for a job found for these roles of theirs: each role's own, else
 * their search's (as the crawl's filter reads them). Empty (any level) when one role takes any.
 */
export function levelsAskedFor(roles: readonly Levels[], search: Levels | undefined): string[] {
  const common = search?.seniority ?? [];
  if (roles.length === 0) return [...common];
  const each = roles.map((role) => (role.seniority?.length ? role.seniority : common));
  return each.some((levels) => levels.length === 0) ? [] : [...new Set(each.flat())];
}

/** The names a posting gives, each skill once, within the bounds above. */
function namedSkills(skills: readonly unknown[]): string[] {
  const byKey = new Map<string, string>();
  for (const skill of skills) {
    if (byKey.size >= MAX_FIT_SKILLS) break;
    const name = typeof skill === 'string' ? skill.trim() : '';
    if (name === '' || name.length > MAX_FIT_SKILL_LENGTH) continue;
    const key = skillKey(name);
    if (!byKey.has(key)) byKey.set(key, name);
  }
  return [...byKey.values()];
}

/** Without a skill in the profile there is nothing to compare with: no line, not "0 of 8". */
function skillsLine(job: FitJobFacts, person: FitPersonFacts): FitLines['skills'] {
  const held = person.skills ?? [];
  const named = namedSkills(job.skills ?? []);
  if (held.length === 0 || named.length === 0) return undefined;
  const has = holdsSkill(held);
  const answers = new Map((person.answers ?? []).map((a) => [skillKey(a.skill), a.answer]));
  const line = {
    have: [] as string[],
    notInProfile: [] as string[],
    learning: [] as string[],
    notForMe: [] as string[],
  };
  for (const name of named) {
    // Having it wins over an older answer (as `openAnswers`).
    const answer = has(name) ? 'have' : answers.get(skillKey(name));
    if (answer === 'have') line.have.push(name);
    else if (answer === 'learning') line.learning.push(name);
    else if (answer === 'not_for_me') line.notForMe.push(name);
    else line.notInProfile.push(name);
  }
  return named.length >= MIN_WORD_LIST_SKILLS
    ? { ...line, count: { have: line.have.length, of: named.length } }
    : line;
}

function levelLine(job: FitJobFacts, person: FitPersonFacts): FitLines['level'] {
  const on = SENIORITY.find((one) => one === job.level);
  const askedFor = SENIORITY.filter((one) => person.levelsAskedFor?.includes(one));
  if (!on || askedFor.length === 0) return undefined;
  return { job: on, askedFor, isAskedFor: askedFor.includes(on) };
}

/** The lines both sides can back; `undefined` when there is none. */
export function fitLines(job: FitJobFacts, person: FitPersonFacts): FitLines | undefined {
  const skills = skillsLine(job, person);
  const level = levelLine(job, person);
  if (!skills && !level) return undefined;
  return { ...(skills ? { skills } : {}), ...(level ? { level } : {}) };
}
