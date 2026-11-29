// #170: the fit the person sees, from the AI's relevance score and, once a résumé has been
// tailored for the job, its ATS match. The AI reads a job's title and the start of its posting,
// so it can call a job a strong fit whose skills the résumé lacks ("Strong fit, 85" beside a
// 4% match). Once the match is known, it caps the fit, so the two never contradict each other.

/** The fit labels' lower bounds (#49): Strong 70+, Good 50–69, Stretch 30–49. */
export const FIT_STRONG = 70;
export const FIT_GOOD = 50;

/**
 * Caps by ATS match, the lowest first: below 10% a job is at most a stretch, below 30% at most
 * a good fit. Never below 30, the default score under which the crawl hides a job (the admin's
 * `relevanceMinScore`; the cap applies to jobs already shown, so a higher setting can show a
 * capped job under it).
 */
export const FIT_CAPS: readonly { below: number; max: number }[] = [
  { below: 10, max: FIT_GOOD - 1 },
  { below: 30, max: FIT_STRONG - 1 },
];

export interface FitScore {
  score: number;
  /** Set when the ATS match lowered the score: the AI's own score and the match. */
  cap?: { from: number; match: number };
}

/**
 * The fit score: the AI's, capped by the job's ATS match (the better of the tailored and the
 * base résumé's; none when neither has a keyword that counts).
 */
export function fitScore(
  relevance: number,
  match?: { score: number | null; base: number | null },
): FitScore {
  const scores = [match?.score, match?.base].filter((s): s is number => typeof s === 'number');
  if (scores.length === 0) return { score: relevance };
  const best = Math.max(...scores);
  const rule = FIT_CAPS.find((c) => best < c.below);
  if (!rule || relevance <= rule.max) return { score: relevance };
  return { score: rule.max, cap: { from: relevance, match: best } };
}
