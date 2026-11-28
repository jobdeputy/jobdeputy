import { describe, expect, it } from 'vitest';
import {
  ANSWER_MAX,
  MAX_QUESTIONS,
  newAnswersInput,
  QUESTION_MAX,
  questionKey,
} from '../src/questions.js';

describe('questionKey (#119)', () => {
  it('matches a question however it is asked: case, accents, punctuation, marks and filler words', () => {
    const key = questionKey('Why do you want to work here?');
    for (const asked of [
      'why do you want to work here',
      'WHY DO YOU WANT TO WORK HERE? *',
      'Why do you want to work here? (optional)',
      'Please, why do you want to work here?',
      '  Why   do you want to work  here…  ',
    ]) {
      expect(questionKey(asked), asked).toBe(key);
    }
    expect(questionKey('Café résumé?')).toBe(questionKey('cafe resume'));
  });

  it('keeps questions that ask different things apart', () => {
    expect(questionKey('Your notice period?')).not.toBe(
      questionKey('Your notice period in weeks?'),
    );
    expect(questionKey('Do you have a car?')).not.toBe(questionKey('Do you have a license?'));
  });

  it('leaves nothing to match on for marks alone', () => {
    expect(questionKey('(optional) *')).toBe('');
    expect(questionKey('Your?')).toBe('');
  });

  it('keeps the limits that hold 200 entries well inside one item', () => {
    expect(MAX_QUESTIONS * (QUESTION_MAX + ANSWER_MAX)).toBeLessThan(300_000);
    expect(
      newAnswersInput.safeParse({
        answers: [{ question: 'Q', answer: 'x'.repeat(ANSWER_MAX + 1) }],
      }).success,
    ).toBe(false);
    expect(newAnswersInput.safeParse({ answers: [] }).success).toBe(false);
  });
});
