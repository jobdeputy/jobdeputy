import { QueryClient } from '@tanstack/react-query';
import { expect, it } from 'vitest';
import { markReads } from '../src/lib/mark-reads.ts';

it('marks the page while any read is on its way (#650)', async () => {
  const queries = new QueryClient();
  const root = document.createElement('html');
  markReads(queries, root);
  const answers: (() => void)[] = [];
  const read = (key: string) =>
    queries.fetchQuery({
      queryKey: [key],
      queryFn: () => new Promise<string>((resolve) => answers.push(() => resolve(key))),
    });
  expect(root.hasAttribute('data-reading')).toBe(false);
  const both = [read('a'), read('b')];
  await expect.poll(() => answers.length).toBe(2);
  expect(root.hasAttribute('data-reading')).toBe(true);
  answers[0]?.();
  await both[0];
  expect(root.hasAttribute('data-reading')).toBe(true);
  answers[1]?.();
  await both[1];
  await expect.poll(() => root.hasAttribute('data-reading')).toBe(false);
});
