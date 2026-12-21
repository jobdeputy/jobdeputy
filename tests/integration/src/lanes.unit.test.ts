import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  type AdminCreateUserCommand,
  AdminInitiateAuthCommand,
  AdminSetUserPasswordCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { fixedTestAccount, INTEGRATION_LANES } from '@jobdeputy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  checkGroups,
  ensureFixedAccount,
  fixedEmail,
  signInFixed,
  testLane,
} from './fixed-accounts.js';

// #622 (decision 0026, amended): the integration files run INTEGRATION_LANES at a time against
// one stack. Each wipes its fixed accounts before it starts, so two files running together must
// never hold the same accounts: every lane has its own four.
const root = join(import.meta.dirname, '..');
const config = readFileSync(join(root, 'vitest.config.ts'), 'utf8');
const outputs = { UserPoolId: 'pool-1', TestsClientId: 'client-1' };

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('the lane of a test file', () => {
  it('is lane 1 without JD_LANE (unit tests, the load test, the run’s own set-up)', () => {
    expect(testLane({})).toBe(1);
    expect(testLane({ JD_LANE: '' })).toBe(1);
  });

  it('is the lane its worker was given', () => {
    expect(testLane({ JD_LANE: '2' })).toBe(2);
    expect(testLane({ JD_LANE: ` ${INTEGRATION_LANES} ` })).toBe(INTEGRATION_LANES);
  });

  it('refuses a lane that does not exist, rather than share another file’s accounts', () => {
    for (const JD_LANE of ['0', String(INTEGRATION_LANES + 1), 'two', '1.5', '-1']) {
      expect(() => testLane({ JD_LANE }), JD_LANE).toThrow('JD_LANE must be a lane');
    }
  });

  it('comes from the number Vitest gives the workers that run at the same time', async () => {
    vi.stubEnv('VITEST_POOL_ID', '2');
    vi.stubEnv('JD_LANE', '');
    vi.resetModules();
    await import('./lane-setup.js');
    expect(process.env.JD_LANE).toBe('2');
    expect(testLane()).toBe(2);
  });

  it('fails a file whose worker has a number past the lanes', async () => {
    vi.stubEnv('VITEST_POOL_ID', String(INTEGRATION_LANES + 1));
    vi.resetModules();
    await import('./lane-setup.js');
    expect(() => fixedEmail('main')).toThrow('JD_LANE must be a lane');
  });
});

describe('a lane’s accounts', () => {
  it('are the slot’s own in lane 1, and others in every other lane and slot', () => {
    vi.stubEnv('JD_SLOT', '');
    vi.stubEnv('JD_LANE', '');
    expect(fixedEmail('main')).toBe('fixed-main@example.com');
    vi.stubEnv('JD_LANE', '3');
    expect(fixedEmail('main')).toBe('fixed-main-l3@example.com');
    vi.stubEnv('JD_SLOT', '2');
    expect(fixedEmail('spare')).toBe('fixed-spare-s2-l3@example.com');
    // Asked for by lane (the run's set-up, which has no lane of its own).
    expect(fixedEmail('spare', 2)).toBe('fixed-spare-s2-l2@example.com');
  });

  it('are the ones made, signed in and checked for that lane', async () => {
    vi.stubEnv('JD_SLOT', '');
    vi.stubEnv('JD_LANE', '');
    const email = fixedTestAccount('premium', 1, 2);
    const sent: unknown[] = [];
    const idToken = `h.${Buffer.from(JSON.stringify({ email, email_verified: true })).toString('base64url')}.s`;
    const accessToken = `h.${Buffer.from(JSON.stringify({ 'cognito:groups': [] })).toString('base64url')}.s`;
    const client = {
      send: async (command: unknown) => {
        sent.push(command);
        return command instanceof AdminInitiateAuthCommand
          ? { AuthenticationResult: { AccessToken: accessToken, IdToken: idToken } }
          : {};
      },
    } as never;
    await ensureFixedAccount(outputs, 'premium', client, 2);
    expect((sent[0] as AdminCreateUserCommand).input).toMatchObject({ Username: email });
    sent.length = 0;
    await signInFixed(outputs, 'premium', client, undefined, 2);
    const set = sent.find((command) => command instanceof AdminSetUserPasswordCommand);
    expect((set as AdminSetUserPasswordCommand).input.Username).toBe(email);
    expect(() => checkGroups('premium', accessToken, 2)).toThrow(email);
  });
});

describe('the suite’s set-up (vitest.config.ts, global-setup.ts)', () => {
  it('runs as many files at once as there are lanes, never more', () => {
    expect(config).toMatch(/fileParallelism: true/);
    expect(Number(config.match(/maxWorkers: (\d+)/)?.[1])).toBe(INTEGRATION_LANES);
  });

  it('gives a file its lane before its accounts are signed in', () => {
    expect(config).toContain("setupFiles: ['src/lane-setup.ts', 'src/fixed-setup.ts']");
  });

  it('makes sure of every lane’s accounts once, before any file', () => {
    const setup = readFileSync(join(root, 'src', 'global-setup.ts'), 'utf8');
    expect(setup).toContain('Array.from({ length: INTEGRATION_LANES }');
    expect(setup).toContain('ensureFixedAccount(outputs, role, undefined, lane)');
  });
});
