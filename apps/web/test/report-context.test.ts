import { afterEach, describe, expect, it } from 'vitest';
import {
  clearReportContext,
  recordError,
  recordRequestId,
  reportContext,
  reportGeneration,
} from '../src/lib/report-context.ts';

afterEach(() => clearReportContext());

describe('what a report attaches (#164)', () => {
  it('keeps the latest requestIds, newest first, and never a value that isn’t one', () => {
    for (const id of ['a=', 'b=', 'c=', 'd=', 'e=', 'f=']) recordRequestId(id);
    recordRequestId('not one; drop table');
    expect(reportContext().requestIds).toEqual(['f=', 'e=', 'd=', 'c=', 'b=']);
  });

  it('keeps a failed call ahead of the polling after it', () => {
    recordRequestId('failed=', true);
    for (const id of ['p1=', 'p2=', 'p3=', 'p4=', 'p5=', 'p6=']) recordRequestId(id);
    expect(reportContext().requestIds).toEqual(['failed=', 'p6=', 'p5=', 'p4=', 'p3=']);
  });

  it('keeps an error as its message and first frame, on one line, cut short', () => {
    const error = new TypeError('x is undefined');
    error.stack = 'TypeError: x is undefined\n    at load (app.js:1:2)\n    at run (app.js:3:4)';
    recordError(error);
    recordError('a thrown string');
    recordError(new Error('y'.repeat(500)));
    const { errors } = reportContext();
    expect(errors[0]).toBe('TypeError: x is undefined at load (app.js:1:2)');
    // As it reads: no 'Error: ' put in front of a value that wasn't one.
    expect(errors[1]).toBe('a thrown string');
    expect(errors[2]?.length).toBe(300);
  });

  it('keeps Firefox’s and Safari’s first frame too, and a value that can’t be a string', () => {
    const error = new TypeError('x is undefined');
    error.stack = 'load@https://app.example/a.js:1:2\nrun@https://app.example/a.js:3:4';
    recordError(error);
    recordError(Object.create(null));
    const { errors } = reportContext();
    expect(errors[0]).toBe('TypeError: x is undefined load@https://app.example/a.js:1:2');
    expect(errors[1]).toBe('[object Object]');
  });

  it('drops a call’s requestId when a sign-out came between its start and its answer', () => {
    const startedIn = reportGeneration();
    clearReportContext();
    recordRequestId('previous-person=', false, startedIn);
    expect(reportContext().requestIds).toEqual([]);
  });
});
