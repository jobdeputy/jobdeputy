import { wordListSkills } from '@jobdeputy/catalog/skill-keywords';
import type {
  Job,
  PreferencesRepository,
  ProfileRepository,
  SkillAnswersRepository,
} from '@jobdeputy/db';
import {
  createLogger,
  type FitPersonFacts,
  levelsAskedFor,
  MAX_FIT_SKILLS,
  MAX_ROLES,
} from '@jobdeputy/shared';

const logger = createLogger('api-fit-lines');

/** #1023: what a job's fit lines need of the person, read when one job opens (never for a list). */
export interface FitReads {
  profiles: Pick<ProfileRepository, 'get'>;
  skillAnswers: Pick<SkillAnswersRepository, 'get'>;
  preferences: Pick<PreferencesRepository, 'getSearch' | 'getRole'>;
}

/** #1023: the skills a job's own text names, found in code; none without a text. */
export function ownSkills(job: Pick<Job, 'description'>): string[] {
  return job.description ? wordListSkills(job.description).slice(0, MAX_FIT_SKILLS) : [];
}

/** The roles the job was found for: the best one, else each its title matched. */
function foundFor(job: Pick<Job, 'relevance' | 'filter'>): string[] {
  const best = job.relevance?.bestRoleId;
  return best ? [best] : [...new Set(job.filter?.roleIds ?? [])].slice(0, MAX_ROLES);
}

/**
 * The person's side of a job's fit lines: only what the lines wanted need, all at once, one item
 * each. Any read that fails gives nothing (logged): the job is still shown, without its lines.
 */
export async function fitPerson(
  job: Pick<Job, 'userId' | 'relevance' | 'filter'>,
  want: { skills: boolean; level: boolean },
  reads: FitReads,
): Promise<FitPersonFacts> {
  const { userId } = job;
  try {
    const [profile, answers, search, roles] = await Promise.all([
      want.skills ? reads.profiles.get(userId) : undefined,
      want.skills ? reads.skillAnswers.get(userId) : undefined,
      want.level ? reads.preferences.getSearch(userId) : undefined,
      want.level
        ? Promise.all(foundFor(job).map((id) => reads.preferences.getRole(userId, id)))
        : [],
    ]);
    return {
      skills: profile?.skills,
      answers: answers?.entries,
      levelsAskedFor: want.level
        ? // A role removed or switched off since asks for nothing.
          levelsAskedFor(
            roles.flatMap((role) => (role?.active ? [role] : [])),
            search,
          )
        : [],
    };
  } catch (error) {
    logger.warn('Fit lines left out: the person’s side not read', { error: error as Error });
    return {};
  }
}
