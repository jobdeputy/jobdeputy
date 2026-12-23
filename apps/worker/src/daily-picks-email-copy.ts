/**
 * #546: the daily picks email's words (the worker's own copy; the web app's are in
 * apps/web/src/copy/en.ts). Plain words, no tracking, one link a job.
 */
export const picksEmailCopy = {
  subject: (count: number) =>
    count === 1 ? 'Your JobDeputy pick for today' : `Your ${count} JobDeputy picks for today`,
  greeting: (name: string | undefined) => (name ? `Hi ${name},` : 'Hi,'),
  intro: (count: number) =>
    count === 1
      ? 'Here is today’s job pick for you, saved to Jobs for you:'
      : `Here are today’s ${count} job picks for you, saved to Jobs for you:`,
  at: 'at',
  allMatches: 'See all your jobs',
  why: 'You get this email because you asked for your daily picks by email in JobDeputy (Profile, Your search).',
  stop: 'Stop these emails',
  signOff: 'JobDeputy',
} as const;
