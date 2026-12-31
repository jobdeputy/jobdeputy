/** MOCK-UP ONLY: made-up questions and feedback, so the screens can be seen. No AI is called. */
export type QuestionKind = 'did' | 'would' | 'gap';

export interface SampleQuestion {
  kind: QuestionKind;
  question: string;
  answer: string;
  worked: string;
  stronger: string;
  job: string;
}

export const SAMPLE_QUESTIONS: readonly SampleQuestion[] = [
  {
    kind: 'did',
    question: 'Tell me about a time you made a slow or unreliable service better. What did you do?',
    answer:
      'At Acme Cloud our payments service kept timing out at busy times. I traced it to one slow database query, added a cache and moved the reports to a queue. After that the timeouts stopped.',
    worked: 'You named the problem, found its cause and said what you did about it, in that order.',
    stronger:
      'Say how big it was. Do you remember how often it timed out before, or how many people it affected? Use a number only if it’s real.',
    job: 'The posting asks for people who “own services end to end”. Say who decided on the fix, and who looked after it later.',
  },
  {
    kind: 'would',
    question: 'A release you approved starts failing for some customers. What do you do first?',
    answer: 'I would roll it back, then look at the logs to find out why it failed.',
    worked: 'Rolling back first puts customers ahead of finding the cause.',
    stronger: 'Add who you would tell and when, and how you would stop it from happening again.',
    job: 'The team shares on-call work, so say how you would hand over to the next person.',
  },
  {
    kind: 'gap',
    question:
      'This job uses Kubernetes, and your résumé doesn’t mention it. How would you get up to speed?',
    answer:
      'I have not run Kubernetes at work. I have used Docker for years, so I know the container side.',
    worked: 'You were honest about it, and pointed to something close that you do know.',
    stronger:
      'Finish with a plan: what you would learn first, and how you learned your last new tool.',
    job: 'The posting lists it as nice to have, not required. A short, calm answer is enough.',
  },
  {
    kind: 'did',
    question: 'Tell me about a disagreement with a teammate about a technical choice.',
    answer:
      'We disagreed about splitting a service. I wrote down both options and we chose together.',
    worked: 'Writing down both options shows you listened to theirs.',
    stronger: 'Say how it ended: which option you chose, and what you think of it now.',
    job: 'The posting mentions design reviews, so this example fits well.',
  },
  {
    kind: 'would',
    question: 'You join and find there are almost no tests. Where would you start?',
    answer: 'With the parts that break most often, then the parts that handle money.',
    worked: 'You chose by risk instead of trying to test everything.',
    stronger: 'Say how you would bring the team along, not only what you would test.',
    job: 'The posting asks for mentoring. Mention how you would help others write tests too.',
  },
  {
    kind: 'did',
    question: 'What piece of work are you most proud of, and what was your part in it?',
    answer: 'Moving our search to a new platform. I led the plan and wrote the first version.',
    worked: 'You were clear about your own part in a team effort.',
    stronger: 'Say why it mattered: what could people do after it that they couldn’t before?',
    job: 'Keep this one ready: it also answers “Why should we hire you?”',
  },
];

export const SAMPLE_SUMMARY = {
  well: [
    'You say what you did yourself, not only what the team did.',
    'You are honest about what you haven’t done yet.',
  ],
  work: [
    'Finish each story: say how it ended and what changed.',
    'Add real numbers where you remember them.',
    'Have a short plan ready for learning Kubernetes.',
  ],
} as const;
