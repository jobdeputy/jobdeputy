import { TermIndex } from '@jobdeputy/shared';
import { z } from 'zod';
import { groundResults } from '../grounding.js';
import type { ModelSource } from '../models.js';
import { postingExcerpt } from '../posting-excerpt.js';
import { dataBlock } from '../prompt.js';
import { defineTask, runTask, type TaskResult } from '../task.js';

// T08d: scores how well each candidate job fits the user, 0 to 100, with short reasons. The
// caller sends short IDs (`j1`, `r1`) and maps them back, so the model never sees our keys,
// and checks every ID that comes back (decision 0010 rule 4).

/** Jobs per task call (decision in T08d: jobdeputy-archive, docs/tasks/t08d-llm-relevance.md). */
export const RELEVANCE_BATCH = 10;
/** Characters of a job's description sent to the model, its requirements first (#172). */
export const RELEVANCE_DESCRIPTION_CHARS = 1_500;
/** Characters of the default résumé's text sent to the model. */
export const RELEVANCE_RESUME_CHARS = 6_000;

export interface RelevanceRole {
  /** Short ID, for example `r1`. */
  id: string;
  title: string;
  altTitles: string[];
  seniority: string[];
  places: string[];
  exclude: string[];
  /** 1–100: how much the user wants this role. */
  priority: number;
}

export interface RelevanceProfile {
  roles: RelevanceRole[];
  /** Search settings, one line each (places, workplace, types, salary, level, excluded words). */
  search: string[];
  headline?: string | undefined;
  skills: string[];
  /** The start of the default résumé's text. */
  resume?: string | undefined;
}

export interface RelevanceJob {
  /** Short ID, for example `j1`. */
  id: string;
  title: string;
  company?: string | undefined;
  places: string[];
  workplace?: string | undefined;
  employmentType?: string | undefined;
  salary?: string | undefined;
  description?: string | undefined;
  /** The keyword filter's hints (T08c), for example `matches target role "Backend Engineer" (title_match)`. */
  hints: string[];
}

export interface RelevanceInput {
  profile: RelevanceProfile;
  jobs: RelevanceJob[];
}

export const relevanceOutput = z
  .object({
    results: z
      .array(
        z
          .object({
            id: z.string().min(1).max(16),
            score: z.number().int().min(0).max(100),
            // Models tend to leave a field out rather than send null: either means no role.
            bestRoleId: z.string().min(1).max(16).nullish(),
            reasons: z.array(z.string().min(1).max(160)).max(3),
          })
          .strict(),
      )
      .max(RELEVANCE_BATCH),
  })
  .strict();

export type RelevanceOutput = z.infer<typeof relevanceOutput>;

const line = (name: string, value: string | undefined) =>
  value === undefined || value === '' ? [] : [`${name}: ${value}`];

function profileText(profile: RelevanceProfile): string {
  const roles = profile.roles.map((r) =>
    [
      `${r.id}: ${r.title}`,
      ...line('  also called', r.altTitles.join('; ')),
      ...line('  level', r.seniority.join(', ')),
      ...line('  places', r.places.join('; ')),
      ...line('  not wanted', r.exclude.join(', ')),
      `  priority: ${r.priority}`,
    ].join('\n'),
  );
  return [
    ...line('headline', profile.headline),
    ...line('skills', profile.skills.join(', ')),
    roles.length > 0 ? `target roles:\n${roles.join('\n')}` : 'target roles: none given',
    ...(profile.search.length > 0 ? [`search settings:\n${profile.search.join('\n')}`] : []),
  ].join('\n');
}

function jobText(job: RelevanceJob): string {
  return [
    `id: ${job.id}`,
    `title: ${job.title}`,
    ...line('company', job.company),
    ...line('places', job.places.join('; ')),
    ...line('workplace', job.workplace),
    ...line('type', job.employmentType),
    ...line('salary', job.salary),
    ...line('keyword filter', job.hints.join('; ')),
    ...line(
      'description',
      job.description && postingExcerpt(job.description, RELEVANCE_DESCRIPTION_CHARS),
    ),
  ].join('\n');
}

export const relevanceTask = defineTask<RelevanceInput, RelevanceOutput>({
  name: 'relevance',
  // 3: the description is sent requirements first (#172).
  version: 3,
  system: `You score how well each job fits a job seeker, from 0 to 100.
- 80-100: the kind of role they want, at their level, somewhere and in a way they can work, and they have most of the skills it asks for.
- 50-79: a good fit with some gaps.
- 30-49: possible, but a weak fit.
- 0-29: not a fit: a different kind of role, the wrong level, a place or way of working they cannot do, or skills far from theirs.
Judge only from the profile, target roles, search settings, and résumé given, and from what the job says. Details a job does not give are not evidence against it.
A long job description is cut short, with the sections that say what it requires moved to its start. Weigh what a job requires most.
The keyword filter's notes are hints from a simple word match, not the answer.
For every job return its id, its score, bestRoleId (the id of the target role it fits best; leave it out when none fits), and up to 3 short reasons (at most 15 words each) about this job and this person.
The job seeker reads the reasons: name a target role by its title, never by its id, and never write an id such as r1 or j1. Give only reasons the profile or the job states; do not guess what job seekers usually want.
Return every job id exactly once.`,
  schema: relevanceOutput,
  limits: { maxTokens: 1_500, totalTokens: 40_000, timeoutMs: 60_000 },
  prompt: ({ profile, jobs }) => {
    if (jobs.length < 1 || jobs.length > RELEVANCE_BATCH) {
      throw new Error(`relevance: 1 to ${RELEVANCE_BATCH} jobs`);
    }
    return [
      dataBlock('profile', profileText(profile)),
      ...(profile.resume
        ? [dataBlock('resume', profile.resume.slice(0, RELEVANCE_RESUME_CHARS))]
        : []),
      dataBlock('jobs', jobs.map(jobText).join('\n\n')),
      // Our own IDs, outside the data: small models otherwise sometimes stop early.
      `Score all ${jobs.length} jobs: ${jobs.map((j) => j.id).join(', ')}. Return ${jobs.length} results, one per id, in this order.`,
    ].join('\n\n');
  },
});

/** At most this many candidates per crawl are scored (the admin setting's upper bound). */
export const RELEVANCE_MAX_JOBS = 50;
/** Task calls per run: one per batch, plus one follow-up for jobs the model left out. */
export const RELEVANCE_MAX_CALLS = Math.ceil(RELEVANCE_MAX_JOBS / RELEVANCE_BATCH) + 1;

export interface ScoredJob {
  id: string;
  score: number;
  bestRoleId?: string;
  reasons: string[];
}

/**
 * Finds the short IDs sent in a call (`j1`, `r1`) quoted as whole words, in any case. A reason
 * that quotes one is not for the user's eyes (#62); real text such as "R2 database" passes.
 */
export function idPattern(ids: readonly string[]): RegExp {
  if (ids.length === 0) return /(?!)/;
  const words = ids.map((id) => id.replace(/[^A-Za-z0-9]/g, '\\$&'));
  return new RegExp(`(?<![A-Za-z0-9])(?:${words.join('|')})(?![A-Za-z0-9])`, 'i');
}

/** Common words that start a sentence ("Your", "This"): not names there. */
const COMMON_STARTS: ReadonlySet<string> = new Set(
  (
    'a an the this that these those your you yours they their it its we our he she his her ' +
    'and but or so also both all most many some no not as at in on for with by from of to ' +
    'is are was has have had can could would should will may might strong good great solid ' +
    'clear relevant direct directly matches match fits fit aligns role job team experience ' +
    'background skills work based while though although however overall likely well'
  ).split(' '),
);

/** Title levels, which a reason may name ("fits the Staff level"). */
const LEVELS: ReadonlySet<string> = new Set(
  [
    'staff',
    'senior',
    'principal',
    'lead',
    'junior',
    'mid',
    'mid-level',
    'entry',
    'entry-level',
  ].concat(['intern', 'graduate', 'new-grad', 'early-career']),
);

/** A reason that says the person lacks something, or the job requires it, may name it. */
const NEGATION =
  /\b(?:no|not|lacks?|lacking|missing|without|limited|little|gap|needs?|unclear|isn['’]t|doesn['’]t|don['’]t|unrelated|requires?|required|different|mismatch|outside|beyond|instead)\b/i;

/**
 * #170: the names in a reason (PyTorch, JAX, ML) that the job has and the person's profile and
 * résumé do not, unless the reason says they are missing. The job's own title, company and
 * places are not skills. A reason that credits the person with one misleads them ("Python and ML
 * frameworks (e.g., PyTorch, JAX) are directly relevant" for a résumé with neither), so it is
 * dropped. A name is a capitalised word, or one with a capital inside ("iOS"); at a sentence's
 * start, not a common word ("Your", "This"). `own` is the job's company and places,
 * which are not skills; its title is not left out ("Machine Learning" in a title is a skill), but
 * level words are.
 */
export function unbackedNames(
  reason: string,
  job: TermIndex,
  person: TermIndex,
  own: TermIndex,
): string[] {
  if (NEGATION.test(reason)) return [];
  // Words with where they stand: a sentence starts at the reason's start and after . ! ? or :.
  const words: { word: string; starts: boolean }[] = [];
  let starts = true;
  for (const raw of reason.split(/[\s,;()/"“”]+/)) {
    // The trailing run is matched from its start only (the lookbehind): linear on a long run.
    const word = raw.replace(/^[^A-Za-z0-9]+|(?<![.!?:'’])[.!?:'’]+$/g, '');
    if (word) words.push({ word, starts });
    starts = /[.!?:]['’"”)]*$/.test(raw) || (starts && !word);
  }
  const named = ({ word, starts }: { word: string; starts: boolean }) =>
    /^.[^A-Z]*[A-Z]/.test(word) ||
    (/^[A-Z]/.test(word) && !(starts && COMMON_STARTS.has(word.toLowerCase())));
  // Runs of named words are tried as one name first ("Machine Learning" is the alias "ML").
  const out: string[] = [];
  for (let i = 0; i < words.length; ) {
    let end = i;
    while (end < words.length && named(words[end] as (typeof words)[number])) end += 1;
    if (end === i) {
      i += 1;
      continue;
    }
    const run = words.slice(i, end).map((w) => w.word);
    if (!person.has(run.join(' '))) {
      out.push(
        ...run.filter(
          (word) =>
            !LEVELS.has(word.toLowerCase()) && job.has(word) && !person.has(word) && !own.has(word),
        ),
      );
    }
    i = end;
  }
  return out;
}

/** One finished task call, handed to the caller to store before the next one starts. */
export interface RelevanceCall {
  result: TaskResult<RelevanceOutput>;
  /** The job IDs sent. */
  sent: string[];
  /** Grounded results: IDs that were sent, each once, with a known role or none. */
  scored: ScoredJob[];
  /** Results dropped (unknown or repeated IDs), unknown roles, reasons quoting an ID, and (#170) reasons crediting the person with a skill only the job names. */
  groundingRejections: number;
}

export interface RelevanceRunOptions {
  /** Stores the call (results and usage) before the next starts; may throw to stop the run. */
  onCall: (call: RelevanceCall) => Promise<void>;
  /** Asked before each call: false stops the run (for example, too little time left). */
  canStart?: () => boolean;
}

/**
 * Scores up to RELEVANCE_MAX_JOBS jobs in batches of RELEVANCE_BATCH, then sends the jobs
 * the model left out (or whose batch ended partial) once more in one follow-up call: small
 * models sometimes stop early, for example after a job with an injection attempt. So a run
 * makes at most RELEVANCE_MAX_CALLS task calls. Returns the IDs left unscored.
 */
export async function scoreRelevance(
  profile: RelevanceProfile,
  jobs: RelevanceJob[],
  source: ModelSource,
  options: RelevanceRunOptions,
): Promise<{ unscored: string[] }> {
  if (jobs.length > RELEVANCE_MAX_JOBS)
    throw new Error(`relevance: at most ${RELEVANCE_MAX_JOBS} jobs`);
  const roleIds = new Set(profile.roles.map((r) => r.id));
  const person = new TermIndex(`${profileText(profile)}\n${profile.resume ?? ''}`);
  const scored = new Set<string>();
  const call = async (batch: RelevanceJob[]) => {
    const sent = batch.map((j) => j.id);
    const ids = idPattern([...sent, ...roleIds]);
    const result = await runTask(relevanceTask, { profile, jobs: batch }, source);
    let groundingRejections = 0;
    const kept: ScoredJob[] = [];
    if (result.status === 'ok') {
      const grounded = groundResults(sent, result.output.results);
      groundingRejections = grounded.dropped;
      for (const r of grounded.kept) {
        const known = r.bestRoleId != null && roleIds.has(r.bestRoleId);
        if (r.bestRoleId != null && !known) groundingRejections += 1;
        const job = batch.find((j) => j.id === r.id) as RelevanceJob;
        const jobIndex = new TermIndex(
          job.description?.slice(0, RELEVANCE_DESCRIPTION_CHARS) ?? '',
        );
        const own = new TermIndex([job.company ?? '', ...job.places].join('\n'));
        const reasons = r.reasons.filter(
          (reason) =>
            !ids.test(reason) && unbackedNames(reason, jobIndex, person, own).length === 0,
        );
        groundingRejections += r.reasons.length - reasons.length;
        kept.push({
          id: r.id,
          score: r.score,
          ...(known ? { bestRoleId: r.bestRoleId as string } : {}),
          reasons,
        });
      }
    }
    await options.onCall({ result, sent, scored: kept, groundingRejections });
    for (const s of kept) scored.add(s.id);
  };
  for (let i = 0; i < jobs.length; i += RELEVANCE_BATCH) {
    if (options.canStart && !options.canStart()) break;
    await call(jobs.slice(i, i + RELEVANCE_BATCH));
  }
  const missing = jobs.filter((j) => !scored.has(j.id));
  if (missing.length > 0 && (!options.canStart || options.canStart())) {
    await call(missing.slice(0, RELEVANCE_BATCH));
  }
  return { unscored: jobs.filter((j) => !scored.has(j.id)).map((j) => j.id) };
}
