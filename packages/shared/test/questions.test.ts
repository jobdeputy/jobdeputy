import { describe, expect, it } from 'vitest';
import {
  ANSWER_MAX,
  entryBytes,
  newAnswersInput,
  QUESTIONS_MAX_BYTES,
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
    // Other scripts keep their words.
    expect(questionKey('आप यहाँ क्यों काम करना चाहते हैं?')).not.toBe('');
    expect(questionKey('आप यहाँ क्यों काम करना चाहते हैं?')).toBe(
      questionKey('आप यहाँ क्यों काम करना चाहते हैं'),
    );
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

  it('measures entries in UTF-8 bytes, as DynamoDB does, and caps them well inside one item', () => {
    // Devanagari and CJK are 3 bytes a character: a character count would let them past 400 KB.
    expect(entryBytes({ question: 'क्या', answer: '日本' })).toBe(12 + 6 + 80);
    expect(entryBytes({ question: 'Why?', answer: 'Yes' })).toBe(4 + 3 + 80);
    expect(QUESTIONS_MAX_BYTES + 200 * 200).toBeLessThan(400_000);
    expect(newAnswersInput.safeParse({ answers: [] }).success).toBe(false);
  });
});
