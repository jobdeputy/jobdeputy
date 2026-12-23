import type { SearchStatus } from '@jobdeputy/shared/profile';
import type { SuggestedJob, SuggestedSchool } from '@/lib/api/resume-suggestions.ts';
import type { Country } from '@/lib/home-country.ts';
import { SET_UP_ANSWERS_KEY } from '@/lib/set-up-answers.ts';

/**
 * What the set-up asks (#408, #852), and the answers kept in this tab (`sessionStorage`) until
 * they are saved, so a reload doesn't lose them.
 */

export const LEVELS = [
  'intern',
  'junior',
  'mid',
  'senior',
  'lead',
  'principal',
  'manager',
  'director',
] as const;
export type Level = (typeof LEVELS)[number];

/**
 * #408: whether they can work in the account's country, as the profile's work authorization takes
 * it (`authorized`, `needsSponsorship`).
 */
export const RIGHTS = ['citizen', 'resident', 'visa', 'sponsor'] as const;
export type Right = (typeof RIGHTS)[number];
export const RIGHT_AUTHORIZATION: Record<
  Right,
  { authorized: boolean; needsSponsorship: boolean }
> = {
  citizen: { authorized: true, needsSponsorship: false },
  resident: { authorized: true, needsSponsorship: false },
  visa: { authorized: true, needsSponsorship: true },
  sponsor: { authorized: false, needsSponsorship: true },
};

/** What the set-up's two screens ask. */
interface Asked {
  /** When the terms were agreed, on the first screen. */
  agreedAt?: string | undefined;
  roles?: string[] | undefined;
  levels: Level[];
  /** #547: the level is the person's ("Any level" too), so the résumé's never stands in. */
  levelPicked?: boolean | undefined;
  /** #547: `levels` came from the résumé: guessed again if another résumé is given. */
  levelGuessed?: boolean | undefined;
  country?: Country | undefined;
  right?: Right | undefined;
  firstName?: string | undefined;
  lastName?: string | undefined;
  /** Job tips by email (optional). */
  marketing?: boolean | undefined;
}

/**
 * #852: what the six-screen set-up asked too. Nobody is asked these here any more; someone who was
 * partway through it when it changed may have answered them in this tab, and they are still saved.
 */
interface AskedBefore {
  status?: SearchStatus | undefined;
  /** How soon they can start (days). */
  start?: string | undefined;
  headline?: string | undefined;
  yearsExperience?: number | undefined;
  skills?: string[] | undefined;
  city?: string | undefined;
  phone?: string | undefined;
  links?: { linkedin?: string; github?: string; portfolio?: string } | undefined;
  /** #479: the résumé whose experience and education were changed (only when they were). */
  historyOf?: string | undefined;
  experience?: SuggestedJob[] | undefined;
  education?: SuggestedSchool[] | undefined;
}

export type SetUpAnswers = Asked & AskedBefore;

export const NO_ANSWERS: SetUpAnswers = { levels: [] };

/** The answers `account` gave in this tab, if any: never another account's (#694). */
export function storedAnswers(account: string): SetUpAnswers | undefined {
  try {
    const stored = JSON.parse(sessionStorage.getItem(SET_UP_ANSWERS_KEY) ?? 'null') as {
      account?: string;
      answers?: Partial<SetUpAnswers>;
    } | null;
    return stored?.account === account ? { ...NO_ANSWERS, ...stored.answers } : undefined;
  } catch {
    return undefined;
  }
}

export function keepAnswers(account: string, answers: SetUpAnswers) {
  try {
    sessionStorage.setItem(SET_UP_ANSWERS_KEY, JSON.stringify({ account, answers }));
  } catch {
    // Storage blocked: the person signs up all the same; a reload asks again.
  }
}
