import type { JobKeyword, StructuredResume } from '@jobdeputy/shared';
import { ANSWER_DRAFT_QUESTIONS, ANSWER_POSTING_KEPT_CHARS } from '@jobdeputy/shared';
import { describe, expect, it } from 'vitest';
import type { LetterContext } from '../src/letter-checks.js';
import { stubSource } from '../src/stub-model.js';
import {
  ANSWER_DESCRIPTION_CHARS,
  ANSWER_DRAFTS_MAX_ITERATIONS,
  ANSWER_QUESTIONS_MAX,
  answerDraftsOutput,
  answerDraftsTask,
  checkAnswer,
  plainAnswer,
  writeAnswerDrafts,
} from '../src/tasks/answer-drafts.js';

const resume: StructuredResume = {
  contact: {
    name: 'Sam Example',
    email: 'sam@example.com',
    headline: 'Backend engineer',
    links: [],
  },
  summary: 'Backend engineer with 5 years of Node.js.',
  skills: [{ group: 'Languages', items: ['TypeScript', 'SQL'] }],
  experience: [
    {
      id: 'e1',
      employer: 'Example Logistics',
      title: 'Software Engineer',
      start: '2022',
      end: 'Present',
      bullets: ['Built APIs in Node.js serving 2 million requests a day.', 'Cut latency by 40%.'],
    },
  ],
  education: [{ id: 'd1', school: 'Example University', degree: 'BSc', details: [] }],
  certifications: [],
  projects: [],
};
const kw = (term: string, kind: JobKeyword['kind'], required = true): JobKeyword => ({
  term,
  kind,
  required,
});
const context: LetterContext = {
  company: 'Example Payments',
  resume,
  evidence: ['Docker'],
  job: {
    title: 'Senior Backend Engineer',
    description: 'Build payment APIs in Node.js and TypeScript with Kafka.',
    keywords: [
      kw('Senior Backend Engineer', 'title'),
      kw('Node.js', 'hard_skill'),
      kw('Kafka', 'hard_skill'),
    ],
  },
};
const questions = [
  { id: 'q_why', question: 'Why do you want to work at Example Payments?' },
  { id: 'q_apis', question: 'Tell us about APIs you have built.', maxChars: 400 },
];
const input = { ...context, questions, voice: [] };

const WHY =
  'I want to build payment APIs at Example Payments because the role is about Node.js and TypeScript, which I use every day.';
const APIS =
  'At Example Logistics I built APIs in Node.js serving 2 million requests a day and cut latency by 40%.';

/** The n-th task call gets the n-th reply; each call's prompt is kept. */
function perCall(
  replies: (
    | { tool: { answers: { id: string; answer: string | null }[] } }
    | { text: string; cutOff?: boolean }
  )[],
) {
  const prompts: string[] = [];
  const source = stubSource((_, messages) => {
    const n = source.maxTokensSeen.length - 1;
    prompts[n] ??= JSON.stringify(messages);
    return replies[n] ?? { text: 'out of replies' };
  });
  return { source, prompts };
}
const reply = (answers: { id: string; answer: string | null }[]) => ({ tool: { answers } });

describe('checkAnswer (#160)', () => {
  it('passes an honest answer, and finds what a letter may not claim', () => {
    expect(checkAnswer(context, questions[1] ?? questions[0]!, APIS)).toEqual([]);
    const kinds = (answer: string) =>
      checkAnswer(context, questions[0]!, answer).map((i) => i.kind);
    expect(kinds('I led a team of 12 engineers.')).toContain('number');
    expect(kinds('I have years of Kafka experience.')).toContain('unsupported-keyword');
    expect(kinds('I worked at Google on APIs.')).toContain('unknown-name');
    expect(kinds('See https://sam.example for more.')).toContain('link');
  });

  it('holds an answer to the form’s own limit', () => {
    expect(
      checkAnswer(context, { id: 'q', question: 'Why?', maxChars: 20 }, WHY).map((i) => i.kind),
    ).toEqual(['length']);
  });
});

describe('writeAnswerDrafts (#160)', () => {
  it('keeps checked answers after one call', async () => {
    const { source } = perCall([
      reply([
        { id: 'q1', answer: WHY },
        { id: 'q2', answer: APIS },
      ]),
    ]);
    const run = await writeAnswerDrafts(input, source);
    expect(source.model.calls).toBe(1);
    expect(run).toMatchObject({ status: 'ok', answers: { q_why: WHY, q_apis: APIS } });
  });

  it('repairs only the failing answer, naming its issues, and keeps the passing one', async () => {
    const { source, prompts } = perCall([
      reply([
        { id: 'q1', answer: WHY },
        { id: 'q2', answer: 'I built APIs for 12 banks.' },
      ]),
      reply([{ id: 'q2', answer: APIS }]),
    ]);
    const run = await writeAnswerDrafts(input, source);
    expect(source.model.calls).toBe(2);
    expect(run.answers).toEqual({ q_why: WHY, q_apis: APIS });
    // The repair asks for q_apis only, with its fix.
    expect(prompts[1]).toContain('the number 12 is not in the résumé');
    // The repair asks the failing question only (the model sees short IDs, never the form's).
    expect(prompts[1]).not.toContain('Why do you want to work');
    expect(prompts[1]).not.toContain('q_apis');
  });

  it('never returns an answer that still fails: null after the last try', async () => {
    const bad = reply([
      { id: 'q1', answer: 'I worked at Google.' },
      { id: 'q2', answer: APIS },
    ]);
    const { source } = perCall([
      bad,
      reply([{ id: 'q1', answer: 'I worked at Google.' }]),
      reply([{ id: 'q1', answer: 'Still Google.' }]),
    ]);
    const run = await writeAnswerDrafts(input, source);
    expect(source.model.calls).toBe(ANSWER_DRAFTS_MAX_ITERATIONS);
    expect(run).toMatchObject({ status: 'partial', answers: { q_why: null, q_apis: APIS } });
  });

  it('takes an honest null, and ignores answers to questions it didn’t ask', async () => {
    const { source } = perCall([
      reply([
        { id: 'q1', answer: WHY },
        { id: 'q2', answer: null },
        { id: 'q9', answer: 'Not asked.' },
      ]),
    ]);
    const run = await writeAnswerDrafts(input, source);
    expect(run.answers).toEqual({ q_why: WHY, q_apis: null });
    expect(run.status).toBe('ok');
    // An answer left out (as models write it) is the same honest null.
    expect(answerDraftsOutput.safeParse({ answers: [{ id: 'q' }] }).success).toBe(true);
  });

  it('sends the person’s own answers as their voice, and the job’s unproven keywords as never to claim', () => {
    const prompt = answerDraftsTask.prompt({
      ...input,
      voice: [{ question: 'Why us?', answer: 'Because I like the mission.' }],
    });
    expect(prompt).toContain('Because I like the mission.');
    expect(prompt).toMatch(/never claim: Kafka/);
  });

  it('answers the questions past the limit with null, and says the run is partial', async () => {
    const many = Array.from({ length: 10 }, (_, i) => ({
      id: `q${i}`,
      question: `Question ${i}?`,
    }));
    const { source } = perCall([
      reply(many.slice(0, 6).map((_, i) => ({ id: `q${i + 1}`, answer: null }))),
    ]);
    const run = await writeAnswerDrafts({ ...context, questions: many, voice: [] }, source);
    expect(run.status).toBe('partial');
    expect(run.answers.q8).toBeNull();
    expect(run.answers.q9).toBeNull();
  });

  it('keeps the first answer to a question given twice, and reads an empty one as null', async () => {
    const { source } = perCall([
      reply([
        { id: 'q1', answer: WHY },
        { id: 'q1', answer: null },
        { id: 'q2', answer: '' },
      ]),
    ]);
    const run = await writeAnswerDrafts(input, source);
    expect(run.answers).toEqual({ q_why: WHY, q_apis: null });
  });

  it('sends a too-long answer back for repair rather than refusing the reply', async () => {
    const long = `${APIS} ${'Steady delivery matters. '.repeat(30)}`;
    const { source } = perCall([
      reply([
        { id: 'q1', answer: WHY },
        { id: 'q2', answer: long },
      ]),
      reply([{ id: 'q2', answer: APIS }]),
    ]);
    const run = await writeAnswerDrafts(input, source);
    expect(source.model.calls).toBe(2);
    expect(run.answers.q_apis).toBe(APIS);
  });

  it('ignores a form limit that isn’t a positive whole number', () => {
    expect(checkAnswer(context, { id: 'q', question: 'Why?', maxChars: 0 }, WHY)).toEqual([]);
    expect(checkAnswer(context, { id: 'q', question: 'Why?', maxChars: Number.NaN }, WHY)).toEqual(
      [],
    );
  });

  it('accepts at most 12 answers (6 questions, room for repeats), each a string or null', () => {
    expect(answerDraftsOutput.safeParse({ answers: [{ id: 'a', answer: null }] }).success).toBe(
      true,
    );
    expect(
      answerDraftsOutput.safeParse({
        answers: Array.from({ length: 13 }, (_, i) => ({ id: `q${i}`, answer: 'A.' })),
      }).success,
    ).toBe(false);
  });

  it('answers forms whose field IDs are long, empty-looking, or words like "constructor"', async () => {
    const odd = [
      { id: 'constructor', question: 'Why do you want to work at Example Payments?' },
      { id: 'x'.repeat(300), question: 'Tell us about APIs you have built.' },
    ];
    const { source } = perCall([
      reply([
        { id: 'q1', answer: WHY },
        { id: 'q2', answer: APIS },
      ]),
    ]);
    const run = await writeAnswerDrafts({ ...context, questions: odd, voice: [] }, source);
    expect(run.status).toBe('ok');
    expect(Object.keys(run.answers)).toEqual(['constructor', 'x'.repeat(300)]);
    expect(run.answers.constructor).toBe(WHY);
  });

  it('cleans an answer to plain text, and sends a greeting back', async () => {
    const { source } = perCall([
      reply([
        {
          id: 'q1',
          answer: 'Dear Hiring Manager, I want to build **payment APIs** at Example Payments.',
        },
        { id: 'q2', answer: `- ${APIS}` },
      ]),
      reply([{ id: 'q1', answer: WHY }]),
    ]);
    const run = await writeAnswerDrafts(input, source);
    expect(run.answers.q_apis).toBe(APIS);
    expect(run.answers.q_why).toBe(WHY);
    expect(run.attempts[0]?.issues.q_why?.map((i) => i.kind)).toContain('greeting');
  });

  it('never takes a tool or number from the question as the person’s own (the employer wrote it)', () => {
    const q = { id: 'q', question: 'Do you have 5+ years of experience with Terraform?' };
    const kinds = checkAnswer(context, q, 'Yes, I have 5 years of experience with Terraform.').map(
      (i) => i.kind,
    );
    // Terraform: nowhere in the résumé, the confirmed skills or the job's keywords.
    expect(kinds).toContain('unknown-name');
    expect(
      checkAnswer(
        context,
        { id: 'q', question: 'Over 7 years of Go?' },
        'I have 7 years of Go.',
      ).map((i) => i.kind),
    ).toContain('number');
  });

  it('asks again for a "why" left unanswered, with the fix', async () => {
    const { source, prompts } = perCall([
      reply([
        { id: 'q1', answer: null },
        { id: 'q2', answer: APIS },
      ]),
      reply([{ id: 'q1', answer: WHY }]),
    ]);
    const run = await writeAnswerDrafts(input, source);
    expect(source.model.calls).toBe(2);
    expect(run.answers.q_why).toBe(WHY);
    expect(prompts[1]).toContain('answer this question');
  });

  it('stops after a reply cut off at the output limit (#550)', async () => {
    const { source } = perCall([{ text: 'a', cutOff: true }, reply([{ id: 'q1', answer: WHY }])]);
    const run = await writeAnswerDrafts(input, source);
    expect(run.attempts).toHaveLength(1);
  });

  it('asks each form field once, by a non-empty ID', async () => {
    const dupes = [
      { id: 'a', question: 'Why do you want to work at Example Payments?' },
      { id: 'a', question: 'Tell us about APIs you have built.' },
      { id: '', question: 'Anything else?' },
    ];
    const { source, prompts } = perCall([reply([{ id: 'q1', answer: WHY }])]);
    const run = await writeAnswerDrafts({ ...context, questions: dupes, voice: [] }, source);
    expect(run.answers).toEqual({ a: WHY });
    expect(prompts[0]).not.toContain('Anything else?');
    expect(run.status).toBe('partial');
  });

  it('reads a list or headings as sentences', () => {
    expect(plainAnswer('## Why\n- Built APIs\n- Cut latency\n\n1. Second paragraph')).toBe(
      'Why Built APIs Cut latency\n\nSecond paragraph',
    );
  });

  it('keeps a reply that repeats a question among 6', async () => {
    const eight = Array.from({ length: 8 }, (_, i) => ({
      id: `f${i}`,
      question: `Question ${i}?`,
    }));
    const answers = eight.map((_, i) => ({ id: `q${i + 1}`, answer: null as string | null }));
    const { source } = perCall([reply([...answers, { id: 'q1', answer: null }])]);
    const run = await writeAnswerDrafts({ ...context, questions: eight, voice: [] }, source);
    expect(run.attempts[0]?.result.status).toBe('ok');
  });
});

describe('the posting a drafting run keeps (#160)', () => {
  it('is as long as the task reads of a description', () => {
    expect(ANSWER_POSTING_KEPT_CHARS).toBe(ANSWER_DESCRIPTION_CHARS);
  });

  it('drafts as many questions as the shared limit says', () => {
    expect(ANSWER_DRAFT_QUESTIONS).toBe(ANSWER_QUESTIONS_MAX);
  });
});
