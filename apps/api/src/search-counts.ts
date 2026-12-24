import {
  ADDED_WITHIN_DAYS,
  type CountedJobs,
  holdsSkill,
  MAX_COUNTED_SKILLS,
  type SearchCounts,
  SKILL_MAX,
  skillKey,
} from '@jobdeputy/shared';

const DAY_MS = 86_400_000;

/** What is counted of a job. */
export interface Countable {
  firstSeenAt: string;
  /** As the catalog names them. */
  skills: readonly unknown[];
  /** Whether Keep this job can bring it in. */
  isAddable: boolean;
}

interface Tally {
  total: number;
  addedThisWeek: number;
  namingSkills: number;
  /** By `skillKey`: the first name met, and how many jobs name it. */
  skills: Map<string, { skill: string; jobs: number }>;
}
const empty = (): Tally => ({
  total: 0,
  addedThisWeek: 0,
  namingSkills: 0,
  skills: new Map(),
});

const counted = ({ skills, ...numbers }: Tally): CountedJobs => ({
  ...numbers,
  topSkills: [...skills.values()]
    .sort((a, b) => b.jobs - a.jobs || (a.skill < b.skill ? -1 : 1))
    .slice(0, MAX_COUNTED_SKILLS),
});

/** #1025: counts the jobs a search finds as it passes them: nothing is read, nothing is kept. */
export function searchCounter(now: number) {
  const matching = empty();
  const addable = empty();
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  const since = today - (ADDED_WITHIN_DAYS - 1) * DAY_MS;
  // Thousands of jobs name the same few hundred skills: each name is read once.
  const keys = new Map<string, string>();
  const keyOf = (name: string): string => {
    const key = keys.get(name) ?? skillKey(name);
    keys.set(name, key);
    return key;
  };
  return {
    add(job: Countable): void {
      const named = new Map<string, string>();
      for (const skill of job.skills) {
        const name = typeof skill === 'string' ? skill.trim() : '';
        // A longer "skill" is not a name.
        if (name === '' || name.length > SKILL_MAX) continue;
        const key = keyOf(name);
        if (!named.has(key)) named.set(key, name);
      }
      // A time that can't be read (NaN) is not this week's.
      const isNew = Date.parse(job.firstSeenAt) >= since;
      for (const tally of job.isAddable ? [matching, addable] : [matching]) {
        tally.total += 1;
        if (isNew) tally.addedThisWeek += 1;
        if (named.size > 0) tally.namingSkills += 1;
        for (const [key, skill] of named) {
          const one = tally.skills.get(key);
          if (one) one.jobs += 1;
          else tally.skills.set(key, { skill, jobs: 1 });
        }
      }
    },
    /** Undefined when no country searched has published jobs: unknown, not zero. */
    counts(countries: readonly string[], partial: boolean): SearchCounts | undefined {
      if (countries.length === 0) return undefined;
      return {
        matching: counted(matching),
        addable: counted(addable),
        countries: [...countries],
        countedOn: new Date(today).toISOString().slice(0, 10),
        ...(partial ? { partial: true } : {}),
      };
    },
  };
}

/** The counts with which skills the person's profile has. */
export function withProfileSkills(counts: SearchCounts, held: readonly string[]): SearchCounts {
  const has = holdsSkill(held);
  const marked = (jobs: CountedJobs): CountedJobs => ({
    ...jobs,
    topSkills: jobs.topSkills.map((one) => ({ ...one, inProfile: has(one.skill) })),
  });
  return { ...counts, matching: marked(counts.matching), addable: marked(counts.addable) };
}
