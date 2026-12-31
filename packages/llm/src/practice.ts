import type { StructuredResume } from '@jobdeputy/shared';
import {
  PRACTICE_KINDS,
  PRACTICE_LISTS,
  PRACTICE_PARTS,
  PRACTICE_QUESTIONS,
  type PracticeOutput,
  type PracticeRequest,
  practiceQuestion,
} from '@jobdeputy/shared/practice';
import type { ChatRunRequest } from './chat.js';
import { postingExcerpt } from './posting-excerpt.js';
import { PRACTICE_ASK, type PracticeStep, practiceSystemPrompt } from './practice-prompt.js';
import { resumePromptText } from './tasks/tailor-resume.js';

// #1213 (decision 0038): one step of an interview practice, on the person's own key. It runs on
// `runChat` with no tools, so it is one model call within `CHAT_LIMITS`. Here: what the model is
// sent, and its text read into what the web app shows, as it is written.

/**
 * What the model reads of the posting and the résumé. With the longest practice (six answers of
 * 2,000 characters) in a script of 3 bytes a character, a step still fits `CHAT_LIMITS.totalTokens`.
 */
export const PRACTICE_POSTING_CHARS = 6_000;
export const PRACTICE_RESUME_CHARS = 10_000;
const PRACTICE_SKILLS_CHARS = 1_000;

/** The job and what the person applied with, read by the server. */
export interface PracticeJob {
  title: string;
  company: string;
  description: string;
  resume: StructuredResume;
  confirmedSkills: readonly string[];
}

/** What `runChat` is asked for a step. The résumé goes without the person's name and contacts. */
export function practiceRun(
  job: PracticeJob,
  request: PracticeRequest,
): Omit<ChatRunRequest, 'signal'> {
  const data = [
    {
      name: 'job',
      text: `title: ${job.title.slice(0, 200)}\ncompany: ${job.company.slice(0, 200)}\nposting:\n${postingExcerpt(job.description, PRACTICE_POSTING_CHARS)}`,
    },
    { name: 'resume', text: resumePromptText(job.resume).slice(0, PRACTICE_RESUME_CHARS) },
    {
      name: 'confirmed_skills',
      text: job.confirmedSkills.join('; ').slice(0, PRACTICE_SKILLS_CHARS) || 'none',
    },
  ];
  if (request.step === 'feedback') {
    data.push({ name: 'question', text: request.question.question });
    data.push({ name: 'answer', text: request.answer });
  }
  if (request.step === 'summary') {
    const answers = request.answers.map(
      ({ question, answer }, i) =>
        `question ${i + 1}: ${question.question}\nanswer ${i + 1}: ${answer ?? '(skipped)'}`,
    );
    data.push({ name: 'practice', text: answers.join('\n\n') });
  }
  return {
    system: practiceSystemPrompt(request.step),
    conversation: [],
    message: PRACTICE_ASK[request.step],
    data,
    tools: [],
  };
}

/** Reads the model's text as it comes. What doesn't fit the step's shape is left out. */
export interface PracticeReader {
  push(text: string): PracticeOutput[];
  /** The text has ended: what was still held back. */
  end(): PracticeOutput[];
}

export function practiceReader(step: PracticeStep): PracticeReader {
  switch (step) {
    case 'questions':
      return byLine(questionReader());
    case 'feedback':
      return new PartReader();
    case 'summary':
      return byLine(pointReader());
  }
}

/** The most points a list of the summary shows. */
const POINTS_MAX = 3;
const POINT_MAX_CHARS = 400;

/** Whole lines only: a question or a point is shown once it is all there. */
function byLine(read: (line: string) => PracticeOutput[]): PracticeReader {
  let rest = '';
  return {
    push(text) {
      const lines = (rest + text).split('\n');
      rest = lines.pop() ?? '';
      return lines.flatMap(read);
    },
    end() {
      const last = rest;
      rest = '';
      return read(last);
    },
  };
}

/** List marks and Markdown a model may put before what it was asked for. */
const LEAD = String.raw`^[\s>*#_\-•]*(?:\d{1,2}[.)]\s*)?[\s*_]*`;
const QUESTION = new RegExp(`${LEAD}(${PRACTICE_KINDS.join('|')})[\\s*_]*[:：][\\s*_]*(.+)$`, 'i');
const LIST = new RegExp(`${LEAD}\\[(${PRACTICE_LISTS.join('|')})\\][\\s*_:：]*(.*)$`, 'i');

const plain = (text: string) => text.replace(/\*\*|__/g, '').trim();

function questionReader() {
  let count = 0;
  return (line: string): PracticeOutput[] => {
    const [, kind, text] = QUESTION.exec(line) ?? [];
    if (!kind || !text || count === PRACTICE_QUESTIONS) return [];
    const question = practiceQuestion.safeParse({
      kind: kind.toLowerCase(),
      question: plain(text),
    });
    if (!question.success) return [];
    count += 1;
    return [{ type: 'question', question: question.data }];
  };
}

function pointReader() {
  let list: (typeof PRACTICE_LISTS)[number] | undefined;
  const counts = { well: 0, work: 0 };
  return (line: string): PracticeOutput[] => {
    const [, mark, after] = LIST.exec(line) ?? [];
    if (mark) list = mark.toLowerCase() as typeof list;
    const text = plain((mark ? (after ?? '') : line).replace(new RegExp(LEAD), ''));
    if (!list || text === '' || counts[list] === POINTS_MAX) return [];
    counts[list] += 1;
    return [{ type: 'point', list, text: text.slice(0, POINT_MAX_CHARS) }];
  };
}

const PART = new RegExp(`^[\\s*#_]*\\[(${PRACTICE_PARTS.join('|')})\\][\\s*_:：]*`, 'i');
/** The start of a line that may still become a mark, or a mark whose end may still come. */
const MAYBE_PART = /^[\s*#_]*(?:\[[a-z]{0,8}(?:\][\s*_:：]*)?)?$/i;

/** The feedback's parts, each piece as it is written; only a line that may be a mark waits. */
class PartReader implements PracticeReader {
  private part: (typeof PRACTICE_PARTS)[number] | undefined;
  /** The start of a line that may still become a mark. */
  private held = '';
  private atLineStart = true;
  /** Space not given out yet, so a part never starts or ends with any. */
  private gap = '';
  private wrote = false;

  push(text: string): PracticeOutput[] {
    return text.split(/(?<=\n)/).flatMap((piece) => this.take(piece));
  }

  /** What is still held is only the start of a mark, or a mark with nothing after it. */
  end(): PracticeOutput[] {
    this.held = '';
    return [];
  }

  /** A piece of one line. */
  private take(piece: string): PracticeOutput[] {
    const ends = piece.endsWith('\n');
    let text = piece;
    if (this.atLineStart) {
      text = this.held + piece;
      this.held = '';
      if (!ends && MAYBE_PART.test(text)) {
        this.held = text;
        return [];
      }
      const mark = PART.exec(text);
      if (mark) {
        this.part = mark[1]?.toLowerCase() as typeof this.part;
        this.wrote = false;
        this.gap = '';
        text = text.slice(mark[0].length);
      }
    }
    this.atLineStart = ends;
    if (!this.part) return [];
    const all = this.gap + text;
    const said = this.wrote ? all.trimEnd() : all.trim();
    this.gap = all.slice(all.trimEnd().length);
    if (said === '') return [];
    this.wrote = true;
    return [{ type: 'part', part: this.part, text: said }];
  }
}
