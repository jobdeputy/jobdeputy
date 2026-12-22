import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it('keeps Zod from trying eval as a schema is made', async () => {
  // `Function('')`, as Zod calls it: counted, and still the real thing for everyone else.
  const tried = vi.fn();
  const real = globalThis.Function;
  vi.stubGlobal(
    'Function',
    new Proxy(real, {
      apply: (target, self, args) => {
        tried();
        return Reflect.apply(target, self, args);
      },
      construct: (target, args) => {
        tried();
        return Reflect.construct(target, args);
      },
    }),
  );
  vi.resetModules();
  await import('../src/no-eval.js');
  const { z } = await import('zod');
  expect(z.object({ a: z.string() }).parse({ a: 'b' })).toEqual({ a: 'b' });
  expect(tried).not.toHaveBeenCalled();
});
