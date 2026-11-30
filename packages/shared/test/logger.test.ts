import { describe, expect, it, vi } from 'vitest';
import { createLogger, setRequestKeys } from '../src/logger.js';

describe('setRequestKeys (#164)', () => {
  it('puts the request’s keys on every logger made in the process, and replaces them per request', () => {
    const handler = createLogger('handler');
    const helper = createLogger('helper');
    const lines: string[] = [];
    const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      lines.push(String(chunk));
      return true;
    });
    try {
      setRequestKeys({ apiRequestId: 'first' });
      setRequestKeys({ apiRequestId: 'second' });
      handler.info('from the handler');
      helper.info('from a helper');
    } finally {
      write.mockRestore();
    }
    const logged = lines.map(
      (line) => JSON.parse(line) as { message: string; apiRequestId?: string },
    );
    expect(logged.map((l) => [l.message, l.apiRequestId])).toEqual([
      ['from the handler', 'second'],
      ['from a helper', 'second'],
    ]);
  });
});
