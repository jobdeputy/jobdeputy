import { AGENT_SCOPES } from '@jobdeputy/shared/grants';
import { describe, expect, it } from 'vitest';
import { AGENT_LEVELS, levelOf, scopesAddedBy, scopesOfLevel } from '../src/lib/api/grants.ts';

/** #849: what each plain choice allows, written out: a change here is a change of what people allow. */
const LOOK = ['profile:read', 'jobs:read', 'documents:read', 'applications:read'];
const PREPARE = [
  'search:run',
  'ratings:write',
  'drafts:write',
  'skills:write',
  'preferences:write',
];
const RECORD = ['applications:write'];

describe('the three choices of what an assistant may do (#849)', () => {
  it('hold exactly these permissions', () => {
    expect(new Set(scopesOfLevel('look'))).toEqual(new Set(LOOK));
    expect(new Set(scopesOfLevel('prepare'))).toEqual(new Set([...LOOK, ...PREPARE]));
    expect(new Set(scopesOfLevel('record'))).toEqual(new Set([...LOOK, ...PREPARE, ...RECORD]));
  });

  it('place every permission there is, each once', () => {
    const placed = AGENT_LEVELS.flatMap(scopesAddedBy);
    expect([...placed].sort()).toEqual([...AGENT_SCOPES].sort());
  });

  it('only read in “Look only”, and leave recording to the last', () => {
    expect(scopesOfLevel('look').filter((scope) => !scope.endsWith(':read'))).toEqual([]);
    expect(scopesOfLevel('prepare')).not.toContain('applications:write');
  });

  it('are named only by an exact match, in any order', () => {
    for (const level of AGENT_LEVELS) {
      const scopes = scopesOfLevel(level);
      expect(levelOf([...scopes].reverse())).toBe(level);
      for (const scope of scopes) {
        // One fewer is that level no more (`record` without its one addition is `prepare`).
        expect(levelOf(scopes.filter((each) => each !== scope))).not.toBe(level);
      }
    }
    expect(levelOf([])).toBeUndefined();
    expect(levelOf(['profile:read', 'applications:write'])).toBeUndefined();
  });
});
