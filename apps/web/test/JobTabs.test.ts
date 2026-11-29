import { describe, expect, it } from 'vitest';
import { jobAt, jobPath, tabAt, withoutJob } from '../src/components/jobs/tabs.ts';

describe('a job’s own address (#121)', () => {
  it('opens a job in Matches at /matches/<jobId>, and reads it back', () => {
    const path = jobPath('/matches', 'abc 1/2');
    expect(path).toBe('/matches/abc%201%2F2');
    expect(jobAt(path)).toBe('abc 1/2');
    expect(jobAt(`${path}/`)).toBe('abc 1/2');
    expect(tabAt(path).path).toBe('/matches');
    expect(withoutJob(path)).toBe('/matches');
  });

  it('names no job at a tab’s own address, a tab that opens none, or a deeper path', () => {
    for (const path of ['/matches', '/search/x', '/applications', '/matches/a/b', '/profile/x']) {
      expect(jobAt(path)).toBeNull();
      expect(withoutJob(path)).toBe(path);
    }
    // #121 slice 7: Applications opens jobs too.
    expect(jobAt('/applications/x')).toBe('x');
    expect(withoutJob('/applications/x')).toBe('/applications');
    // A broken escape is no job (and no crash).
    expect(jobAt('/matches/%E0%A4%A')).toBeNull();
  });
});
