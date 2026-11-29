import { describe, expect, it } from 'vitest';
import {
  groundKeywords,
  type JobKeyword,
  keywordWeight,
  MAX_JOB_KEYWORDS,
  matchScore,
  normalisedTokens,
  resumeIndex,
  TermIndex,
  termKey,
} from '../src/match-score.js';
import { resumeText, type StructuredResume, structuredResume } from '../src/resume.js';

const hard = (term: string, required = true): JobKeyword => ({
  term,
  kind: 'hard_skill',
  required,
});

describe('TermIndex', () => {
  it.each([
    ['Kubernetes', 'Ran services on k8s.'],
    ['Amazon Web Services', 'Built on AWS.'],
    ['Node.js', 'NodeJS and Express'],
    ['JavaScript', 'Wrote JS daily'],
    ['PostgreSQL', 'Postgres tuning'],
    ['REST APIs', 'restful API design'],
    ['CI/CD', 'Set up CI CD pipelines'],
    ['C#', 'csharp services'],
    ['C++', 'Modern C++17? no: C++ and Rust'],
    ['.NET', 'ASP and .NET 8'],
    ['Machine Learning', 'ML models'],
    ["Bachelor's degree", 'BSc Computer Science (bachelor degree)'],
    ['Front-end', 'frontend work'],
    ['Résumé', 'resume'],
  ])('finds %s in %j', (term, text) => {
    expect(new TermIndex(text).has(term)).toBe(true);
  });

  it.each([
    ['Java', 'JavaScript only'],
    ['Go', 'Google Cloud'],
    ['SQL', 'mssql'],
    ['React Native', 'React and native apps'],
    ['.NET', 'net revenue'],
  ])('does not find %s in %j', (term, text) => {
    expect(new TermIndex(text).has(term)).toBe(false);
  });

  it('reads "Go" and "REST" as technologies only when written that way', () => {
    expect(new TermIndex('Golang services').has('Go')).toBe(true);
    expect(new TermIndex('Wrote Go and RESTful APIs').has('REST APIs')).toBe(true);
    expect(new TermIndex('Owned the go-live').has('Go')).toBe(false);
    expect(new TermIndex("Tuned Go's garbage collector").has('Go')).toBe(true);
    expect(new TermIndex('Let us go there').has('Go')).toBe(false);
    // #117: a résumé that writes the language in capitals.
    for (const text of [
      'a MERN and GO starter framework',
      'Wrote AWS, GO, and Python services',
      'Languages\nPython\nGO\nAWS',
      'Built services in GO. AWS Lambda too',
      'Skills: JAVA GO SQL',
      'Built a GO SDK',
      "Tuned GO'S garbage collector",
      "TUNED GO'S GARBAGE COLLECTOR",
      'Migrated the platform from Java to GO',
      'Rewrote the GO backend',
    ]) {
      expect(new TermIndex(text).has('Go'), text).toBe(true);
    }
    // ... but not the word in its common phrases.
    for (const text of [
      'GO-LIVE checklist',
      'Owned GO/NO-GO decisions',
      'GO live in March',
      'GO LIVE plan',
      'ready to GO',
      'PROJECTS: READY TO GO',
      'Apps on the GO',
      "LET'S GO",
      'Got the GO ahead',
      'READY, SET, GO',
      'A GO GETTER',
      'No GO zones',
    ]) {
      expect(new TermIndex(text).has('Go'), text).toBe(false);
    }
    expect(new TermIndex('Aligned the rest of the team').has('REST')).toBe(false);
    expect(new TermIndex('Led go-to-market').has('go-to-market')).toBe(true);
  });

  it('never matches a phrase across lines or list items', () => {
    expect(new TermIndex('Node, JS tooling').has('Node.js')).toBe(false);
    expect(new TermIndex('Deployed on AWS\nLambda alerts').has('AWS Lambda')).toBe(false);
    expect(new TermIndex('Wrote queries in SQL. Server costs fell').count('SQL')).toBe(1);
    expect(new TermIndex('Wrote queries in SQL. Server costs fell').has('SQL Server')).toBe(false);
    expect(new TermIndex('Built on Node.js. Then more').has('Node.js')).toBe(true);
    expect(new TermIndex('Ph.D. In Physics').has('PhD in Physics')).toBe(true);
    expect(new TermIndex('PhD in Physics').has('Ph.D. in Physics')).toBe(true);
    expect(new TermIndex('Sr Software Engineer').has('Sr. Software Engineer')).toBe(true);
    expect(new TermIndex('Built on AWS Lambda.').has('AWS Lambda')).toBe(true);
    expect(new TermIndex('Node.js is fast').has('Node.js')).toBe(true);
  });

  it('folds plurals on both sides, but not double s', () => {
    expect(new TermIndex('Designed APIs and microservices').has('API')).toBe(true);
    expect(new TermIndex('one microservice').has('microservices')).toBe(true);
    expect(normalisedTokens('process access')).toEqual(['process', 'access']);
  });

  it('counts whole-phrase repeats', () => {
    expect(new TermIndex('AWS Lambda, AWS CDK, and Amazon Web Services').count('AWS')).toBe(3);
    expect(new TermIndex('').count('AWS')).toBe(0);
    expect(new TermIndex('anything').count('!!')).toBe(0);
  });

  it('gives aliases one key', () => {
    expect(termKey('K8s')).toBe(termKey('kubernetes'));
    expect(termKey('Golang')).toBe(termKey('Go'));
    expect(termKey('TypeScript')).not.toBe(termKey('JavaScript'));
  });
});

describe('keywordWeight', () => {
  it('weighs hard skills most, titles next, degrees only when required, soft skills little', () => {
    expect(keywordWeight(hard('a', true))).toBe(3);
    expect(keywordWeight(hard('a', false))).toBe(2);
    expect(keywordWeight({ term: 'a', kind: 'title', required: false })).toBe(2);
    expect(keywordWeight({ term: 'a', kind: 'education', required: true })).toBe(2);
    expect(keywordWeight({ term: 'a', kind: 'education', required: false })).toBe(0);
    expect(keywordWeight({ term: 'a', kind: 'certification', required: false })).toBe(0);
    expect(keywordWeight({ term: 'a', kind: 'soft_skill', required: true })).toBe(0.5);
  });
});

describe('matchScore', () => {
  const keywords: JobKeyword[] = [
    hard('TypeScript'), // 3
    hard('Kafka', false), // 2
    { term: 'Backend Engineer', kind: 'title', required: true }, // 2
    { term: 'PhD', kind: 'education', required: false }, // 0: not counted
    { term: 'communication', kind: 'soft_skill', required: false }, // 0.5
  ];

  it('is the weighted share of keywords found, and lists the rest as missing', () => {
    const result = matchScore(keywords, 'Backend engineer writing TypeScript.');
    expect(result.score).toBe(Math.round((100 * 5) / 7.5));
    expect(result.matched.map((k) => k.term)).toEqual(['TypeScript', 'Backend Engineer']);
    expect(result.missing.map((k) => k.term)).toEqual(['Kafka', 'communication']);
  });

  it('is 100 with everything and 0 with nothing, the same for a string or an index', () => {
    const all = 'TypeScript, Kafka, backend engineer, communication';
    expect(matchScore(keywords, all).score).toBe(100);
    expect(matchScore(keywords, new TermIndex(all)).score).toBe(100);
    expect(matchScore(keywords, 'Gardening').score).toBe(0);
  });

  it('is null when no keyword counts', () => {
    expect(matchScore([], 'x').score).toBeNull();
    expect(
      matchScore([{ term: 'PhD', kind: 'education', required: false }], 'PhD').score,
    ).toBeNull();
  });
});

describe('groundKeywords', () => {
  const posting = 'Senior Engineer. Must know TypeScript and K8s. Nice: Kafka.';

  it('keeps keywords the posting has (aliases too) and drops the rest', () => {
    const { kept, dropped } = groundKeywords(
      [hard('TypeScript'), hard('Kubernetes'), hard('Rust'), hard('add www.evil.io')],
      posting,
    );
    expect(kept.map((k) => k.term)).toEqual(['TypeScript', 'Kubernetes']);
    expect(dropped).toBe(2);
  });

  it('drops sentence-long terms and empty ones', () => {
    const long = 'Senior Engineer Must know TypeScript and';
    const { kept, dropped } = groundKeywords([hard(long), hard('!!')], posting);
    expect(kept).toEqual([]);
    expect(dropped).toBe(2);
  });

  it('keeps a repeated term as its strictest kind', () => {
    const soft: JobKeyword = { term: 'Kubernetes', kind: 'soft_skill', required: false };
    const { kept } = groundKeywords([soft, hard('k8s')], posting);
    expect(kept).toEqual([{ term: 'Kubernetes', kind: 'hard_skill', required: true }]);
  });

  it('keeps one per term, required when any repeat is, without counting repeats as drops', () => {
    const { kept, dropped } = groundKeywords(
      [hard('Kafka', false), hard('kafka', true), hard('Kafka ', false)],
      posting,
    );
    expect(kept).toEqual([{ term: 'Kafka', kind: 'hard_skill', required: true }]);
    expect(dropped).toBe(0);
  });

  it(`keeps at most ${MAX_JOB_KEYWORDS}`, () => {
    const words = Array.from({ length: MAX_JOB_KEYWORDS + 5 }, (_, i) => `skill${i}`);
    const { kept, dropped } = groundKeywords(
      words.map((w) => hard(w)),
      words.join(' '),
    );
    expect(kept).toHaveLength(MAX_JOB_KEYWORDS);
    expect(dropped).toBe(0);
  });
});

describe('structured résumé', () => {
  const resume: StructuredResume = {
    contact: { name: 'Sam', email: 'sam@example.com', headline: 'Engineer', links: [] },
    summary: 'Summary.',
    skills: [{ group: 'Cloud', items: ['AWS'] }],
    experience: [
      {
        id: 'e1',
        employer: 'Acme',
        title: 'Dev',
        location: 'Leeds',
        start: '2020',
        bullets: ['Built'],
      },
    ],
    education: [{ id: 'd1', school: 'Uni', degree: 'BSc', details: ['First'] }],
    certifications: [{ id: 'c1', name: 'Cert', issuer: 'AWS' }],
    projects: [{ id: 'p1', name: 'Tool', bullets: ['Wrote'] }],
  };

  it('accepts a valid résumé and refuses extra fields or bad IDs', () => {
    expect(structuredResume.safeParse(resume).success).toBe(true);
    expect(structuredResume.safeParse({ ...resume, extra: 1 }).success).toBe(false);
    const badId = { ...resume, projects: [{ id: 'project1', name: 'x', bullets: [] }] };
    expect(structuredResume.safeParse(badId).success).toBe(false);
  });

  it('reads as text without the contact details or dates', () => {
    const text = resumeText(resume);
    expect(text.split('\n')).toEqual([
      'Engineer',
      'Summary.',
      'Cloud',
      'AWS',
      'Dev',
      'Acme',
      'Leeds',
      'Built',
      'BSc',
      'Uni',
      'First',
      'Cert',
      'AWS',
      'Tool',
      'Wrote',
    ]);
    expect(text).not.toContain('sam@example.com');
  });
});

describe('TermIndex.matches (#170)', () => {
  const degree = (term: string): JobKeyword => ({ term, kind: 'education', required: true });
  const title = (term: string): JobKeyword => ({ term, kind: 'title', required: true });
  /** A résumé's text with its education entries, each "degree\nfield" (resumeIndex). */
  const educated = (text: string, ...education: string[]) => new TermIndex(text, { education });

  it.each([
    ["Master's degree in Computer Science", 'Master of Science in Computer Science'],
    ["Master's degree in Computer Science", 'Master of Science\nComputer Science'],
    ["Master's degree in Computer Science or a related field", 'M.S. in Computer Science'],
    ["Master's in CS", 'MS\nComputer Science'],
    ["Master's degree in Computer Science", 'MS in CS'],
    ["Bachelor's degree", 'Master of Science in Physics'],
    ["Bachelor's degree in Computer Science, Engineering, or Mathematics", 'BS in Mathematics'],
    ['BS/MS in Computer Science', 'B.Tech\nComputer Science'],
    ["Bachelor's degree or equivalent experience", 'BSc Economics'],
    ['PhD in Machine Learning', 'Ph.D. in ML'],
    ['a degree in Physics', 'BA in Physics'],
    ["Bachelor's degree in Computer Science", 'Bachelor of Technology in Computer Science'],
    [
      "Bachelor's degree in Computer Science and Engineering",
      'B.Eng\nComputer Science and Engineering',
    ],
    ["Master's degree", 'Master of Business Administration'],
    ['MBA', 'MBA\nFinance'],
    ['MBA or equivalent', 'MBA\nFinance'],
    ["Master's degree or MBA", 'MBA\nFinance'],
    ["Master's degree or MBA", 'Master of Science in Physics'],
    ["Master's degree in Computer Science", 'MS Computer Science'],
    ["Master's degree in Computer Science", 'MS, Computer Science'],
    ["Master's degree in Computer Science", 'MS / Computer Science'],
    ["Bachelor's degree in Economics", 'BA Economics'],
  ])('finds the degree %s in the education entry %j', (term, entry) => {
    expect(educated('', entry).matches(degree(term))).toBe(true);
  });

  it.each([
    ["Master's degree in Computer Science", 'Bachelor of Science in Computer Science'],
    ["Master's degree in Computer Science", 'Master of Business Administration'],
    ['PhD', 'Master of Science in Physics'],
    ['MBA', 'M.S. in Physics'],
    ['MBA or equivalent', 'M.S. in Physics'],
    ["Bachelor's degree in Computer Science and Engineering", 'Bachelor of Science in Biology'],
    ['a degree in Physics', 'Physics'],
  ])('does not find the degree %s in the education entry %j', (term, entry) => {
    expect(educated('', entry).matches(degree(term))).toBe(false);
  });

  it('finds degrees only in education entries, the field in the same entry', () => {
    const text =
      'Master Electrician\nCertified Scrum Master\nMerged into the master branch\nBoston\nMA\nMS Office\nComputer science tutoring\nLed the CS team';
    for (const term of ["Master's degree", "Master's degree in Computer Science"]) {
      expect(educated(text, 'B.A. in History').matches(degree(term)), term).toBe(false);
      expect(new TermIndex(text).matches(degree(term)), term).toBe(false);
    }
    expect(
      educated('', 'Master of Science in Physics', 'BS in Computer Science').matches(
        degree("Master's degree in Computer Science"),
      ),
    ).toBe(false);
    // Plain text still matches a degree as written.
    expect(new TermIndex('Bachelor degree in Physics').matches(degree("Bachelor's degree"))).toBe(
      true,
    );
  });

  it.each([
    ['Staff Software Engineer', 'Sr. Software Development Engineer'],
    ['Senior Software Engineer', 'Software Engineer II'],
    ['Software Engineer', 'SDE I at Example'],
    ['Principal Product Manager', 'Product Manager'],
    ['Machine Learning Engineer', 'Senior ML Engineer'],
    ['SWE', 'Software Developer'],
  ])('finds the title %s in %j, whatever the level', (term, text) => {
    expect(new TermIndex(text).matches(title(term))).toBe(true);
  });

  it.each([
    ['Staff Software Engineer', 'Staff Data Scientist'],
    ['Machine Learning Engineer', 'Software Engineer'],
    ['Tech Lead', 'Worked on tech debt'],
    ['Sales Associate', 'Sales targets'],
    ['Software Development Manager', 'Software Engineer'],
    ['Principal Engineer', 'Partnered with engineers'],
    ['Senior Engineer', 'Software Engineer'],
  ])('does not find the title %s in %j', (term, text) => {
    expect(new TermIndex(text).matches(title(term))).toBe(false);
  });

  it('matches other kinds as written: no title synonyms or seniority, no degree words', () => {
    expect(new TermIndex('Python').matches(hard('Senior Python'))).toBe(false);
    expect(new TermIndex('Kubernetes').matches(hard('k8s'))).toBe(true);
    expect(
      new TermIndex('Software Development Engineer').matches(hard('software development')),
    ).toBe(true);
    expect(new TermIndex('Certified Scrum Master').matches(hard('Scrum'))).toBe(true);
    expect(new TermIndex('Led the CS team').matches(hard('Computer Science'))).toBe(false);
  });
});

// #170: two real Discord postings, with the keywords the model listed for them (job-keywords
// v1), against a résumé like the person's: an AI-first backend engineer with no ML stack.
describe('the #170 postings', () => {
  const k = (kind: JobKeyword['kind'], required: boolean, ...terms: string[]) =>
    terms.map((term): JobKeyword => ({ term, kind, required }));
  const mlJob = [
    ...k('title', true, 'Machine Learning Engineer'),
    ...k('hard_skill', true, 'Machine Learning', 'deep learning', 'transformer-based models'),
    ...k('hard_skill', true, 'multi-task learning', 'PyTorch', 'JAX', 'TensorFlow', 'Python'),
    ...k('hard_skill', true, 'recommendation systems', 'distributed training', 'PyTorch on GPU'),
    ...k('hard_skill', true, 'Ray', 'Anyscale', 'large-scale data processing pipelines'),
    ...k('hard_skill', true, 'ML systems'),
    ...k('soft_skill', true, 'product and business intuition'),
    ...k('soft_skill', true, 'cross-functional technical initiatives'),
    ...k('education', true, "Master's degree in Computer Science"),
    ...k('hard_skill', false, 'experiment results'),
    ...k('soft_skill', false, 'roadmap decisions'),
    ...k('hard_skill', false, 'personalized marketing systems', 'lifecycle targeting'),
    ...k('hard_skill', false, 'audience segmentation', 'campaign optimization'),
    ...k('hard_skill', false, 'ML platform/tooling', 'shared data standards'),
    ...k('hard_skill', false, 'targeting endpoints', 'recommender libraries'),
  ];
  const safetyJob = [
    ...k('hard_skill', true, 'Python', 'backend systems', 'system design', 'scalable systems'),
    ...k('hard_skill', true, 'content moderation'),
    ...k('hard_skill', false, 'ML/AI models'),
    ...k('hard_skill', true, 'automation'),
    ...k('soft_skill', true, 'adversarial mindset'),
    ...k('hard_skill', true, 'on-call experience', '24/7 on-call rotation'),
    ...k('soft_skill', true, 'cross-functional teams', 'leadership in execution'),
    ...k('hard_skill', false, 'Typescript', 'Javascript', 'React', 'Rust', 'trust and safety'),
    ...k('hard_skill', false, 'security', 'privacy'),
  ];
  const resume: StructuredResume = {
    contact: {
      name: 'Alex Example',
      headline: 'AI-first Software Development Engineer',
      email: 'alex@example.com',
      links: [],
    },
    summary:
      'Software engineer with 6+ years building distributed systems, enterprise automation, and production-grade AI applications with LLMs and agent orchestration.',
    skills: [
      { group: 'Languages', items: ['Python', 'Go', 'TypeScript', 'Java'] },
      { group: 'Frontend', items: ['React', 'HTML5', 'CSS3'] },
      { group: 'Security', items: ['Security Remediation', 'Authentication'] },
    ],
    experience: [
      {
        id: 'e1',
        employer: 'Example Cloud',
        title: 'Sr. Software Development Engineer',
        bullets: ['Built cross-functional tooling for 40 teams.'],
      },
    ],
    education: [
      {
        id: 'd1',
        school: 'Example University',
        degree: 'Master of Science in Computer Science',
        field: 'Computer Science',
        details: [],
      },
    ],
    certifications: [],
    projects: [],
  };
  const index = resumeIndex(resume);

  it('scores the ML job low, honestly: the résumé has none of its ML stack', () => {
    const { score, matched } = matchScore(mlJob, index);
    expect(matched.map((m) => m.term)).toEqual(['Python', "Master's degree in Computer Science"]);
    // Was 4 before the degree matched: 5 of 68.5.
    expect(score).toBe(7);
  });

  it('scores the safety job on the skills the résumé shows', () => {
    const { score, matched } = matchScore(safetyJob, index);
    expect(matched.map((m) => m.term)).toEqual([
      'Python',
      'automation',
      'Typescript',
      'React',
      'security',
    ]);
    expect(score).toBe(29);
  });

  it('matches the posting title once it is a keyword', () => {
    expect(index.matches({ term: 'Staff Software Engineer', kind: 'title', required: true })).toBe(
      true,
    );
  });

  it('drops long soft skills and what work produces when grounding, and keeps skills', () => {
    const posting =
      'You bring product and business intuition and an adversarial mindset, lead cross-functional technical initiatives, turn experiment results into roadmap decisions with cross-functional teams, and own A/B testing, Results Pipelines, Application Insights, and data insights tooling as head of insights.';
    const { kept, dropped } = groundKeywords(
      [
        ...k('soft_skill', true, 'product and business intuition', 'adversarial mindset'),
        ...k('soft_skill', true, 'cross-functional technical initiatives', 'roadmap decisions'),
        ...k('soft_skill', true, 'cross-functional teams'),
        ...k('hard_skill', true, 'experiment results', 'A/B testing', 'Results Pipelines'),
        ...k('hard_skill', true, 'data insights tooling', 'Application Insights'),
        ...k('title', true, 'head of insights'),
      ],
      posting,
    );
    expect(kept.map((x) => x.term)).toEqual([
      'adversarial mindset',
      'cross-functional teams',
      'A/B testing',
      'Results Pipelines',
      'data insights tooling',
      'Application Insights',
      'head of insights',
    ]);
    expect(dropped).toBe(4);
  });
});
