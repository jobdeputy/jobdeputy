import { describe, expect, it } from 'vitest';
import { isLink, matchesWords } from '../src/lib/app-search.ts';

describe('matchesWords (#1204)', () => {
  it.each([
    ['resume', ['Résumés'], true],
    ['KEY ai', ['Your own AI key'], true],
    ['eng', ['Staff Software Engineer', undefined], true],
    ['gineer', ['Staff Software Engineer'], false],
    ['engineer globex', ['Staff Software Engineer', 'Acme'], false],
    ['  ', ['Settings'], false],
    ['?!', ['Settings'], false],
  ])('%j in %j: %s', (typed, searched, found) => {
    expect(matchesWords(typed, ...searched)).toBe(found);
  });
});

describe('isLink (#1204)', () => {
  it.each([
    ['https://boards.greenhouse.io/acme', true],
    ['boards.greenhouse.io/acme', true],
    [' acme.com ', true],
    ['software engineer', false],
    ['$150k', false],
    ['node.js engineer', false],
  ])('%j: %s', (typed, link) => {
    expect(isLink(typed)).toBe(link);
  });
});
