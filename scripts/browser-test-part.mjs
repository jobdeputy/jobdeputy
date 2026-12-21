#!/usr/bin/env node
// #622: which browser tests one part of the Web workflow runs.
//
//   playwright test --list … | node scripts/browser-test-part.mjs <part> <parts> > part.txt
//   playwright test --test-list=part.txt …
//
// Every <parts>th test of Playwright's own list, starting at the <part>th. Not Playwright's
// --shard: that gives each part the same number of tests in a row, and the slow tests come in a
// row (the screenshot proof is 85% of the suite's time, in one file per device), so one part took
// 85 seconds and another 613 (measured 2026-12-21). Dealt out one by one, each part gets its share
// of the slow ones.
//
// It fails rather than give a part nothing to run: on a list it cannot read, a count that does
// not match Playwright's "Total:" line, or a part that would be empty.
//
//   playwright test --test-list=part.txt --list … | node scripts/browser-test-part.mjs check part.txt
//
// And it checks Playwright found every test of the part: --test-list reads a line back by
// splitting it at each "›", so a test with that sign in its own title matches nothing, and
// Playwright then runs the rest without a word. The check fails the part instead.

/** The tests in `playwright test --list`'s output, as its lines: `[project] › file:line:col › title`. */
export function parseList(text) {
  const tests = [];
  let total;
  for (const line of text.split('\n')) {
    const test = line.match(/^\s*(\[[^\]]+\] › \S+:\d+:\d+ › .+?)\s*$/)?.[1];
    if (test) tests.push(test);
    const counted = line.match(/^\s*Total: (\d+) tests? in \d+ files?\s*$/)?.[1];
    if (counted) total = Number(counted);
  }
  if (total === undefined) throw new Error('No "Total:" line: this is not a list of tests.');
  if (tests.length !== total) {
    throw new Error(`Read ${tests.length} tests, but Playwright listed ${total}.`);
  }
  return tests;
}

/** The tests of one part, `part` from 1 to `parts`: every `parts`th test, from the `part`th. */
export function partOf(tests, part, parts) {
  if (
    !Number.isInteger(parts) ||
    parts < 1 ||
    !Number.isInteger(part) ||
    part < 1 ||
    part > parts
  ) {
    throw new Error(`No part ${part} of ${parts}.`);
  }
  const mine = tests.filter((_, index) => index % parts === part - 1);
  if (mine.length === 0)
    throw new Error(`Part ${part} of ${parts} has no tests (${tests.length} in all).`);
  return mine;
}

/**
 * Throws unless Playwright, given the part's list, lists as many tests as the part has.
 *
 * @param listing `playwright test --test-list=<part> --list`'s output
 * @param part the part's file: one test a line
 */
export function checkPart(listing, part) {
  const given = part.split('\n').filter((line) => line.trim() !== '').length;
  const found = parseList(listing).length;
  if (found !== given) {
    throw new Error(
      `The part has ${given} tests, but Playwright found ${found} of them. A test whose title has "›" in it cannot be picked from a list: rename it.`,
    );
  }
  return found;
}

if (process.argv[1]?.endsWith('browser-test-part.mjs')) {
  const read = async () => {
    let text = '';
    process.stdin.setEncoding('utf8');
    for await (const chunk of process.stdin) text += chunk;
    return text;
  };
  if (process.argv[2] === 'check' && process.argv[3]) {
    try {
      const { readFileSync } = await import('node:fs');
      const found = checkPart(await read(), readFileSync(process.argv[3], 'utf8'));
      console.error(`Playwright found all ${found} tests of the part.`);
      process.exit(0);
    } catch (error) {
      console.error(error.message);
      process.exit(1);
    }
  }
  const [part, parts] = process.argv.slice(2);
  if (!/^[0-9]+$/.test(part ?? '') || !/^[0-9]+$/.test(parts ?? '')) {
    console.error(
      'Usage: playwright test --list | node scripts/browser-test-part.mjs <part> <parts>',
    );
    process.exit(2);
  }
  try {
    const mine = partOf(parseList(await read()), Number(part), Number(parts));
    console.log(mine.join('\n'));
    console.error(`Part ${part} of ${parts}: ${mine.length} tests.`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
