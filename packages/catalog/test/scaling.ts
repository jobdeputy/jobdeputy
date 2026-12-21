/**
 * Whether a function's time grows in step with its input, for text a stranger may have written to
 * be slow to read. Not a limit in milliseconds, which a loaded machine breaks: one input of eight
 * times the length against the short one read eight times. That is the same work when the time is
 * linear (1) and eight times the work when it is quadratic (8), however fast the machine is.
 */

const SHORT = 2_000;
/** The long input is 16,000 characters, half a description's limit: enough to tell, and quick. */
const TIMES = 8;
/** Between linear (1) and quadratic (8), with room on both sides for noise. */
const LIMIT = 3.5;
/** Below this a time is the clock's noise, and no text of a job's length could make it matter. */
const FLOOR_MS = 2;
const ATTEMPTS = 10;

/** The CPU time this thread has used, in ms: other programs on the machine add nothing to it. */
const cpuMs = () => {
  const { user, system } = process.threadCpuUsage();
  return (user + system) / 1000;
};

/**
 * How much more work `run` does on one long input than on the same length in short ones. Both
 * sides take the least of their runs, measured again (at most `ATTEMPTS` times) while the growth
 * looks worse than linear: what else goes on (compiling, collecting garbage) only adds time.
 */
export function growth(run: (length: number) => void): number {
  const time = (length: number, times: number) => {
    const started = cpuMs();
    for (let turn = 0; turn < times; turn += 1) run(length);
    return cpuMs() - started;
  };
  // Compiled first, so the short side is not slow for being first.
  time(SHORT, 2);
  let short = Number.POSITIVE_INFINITY;
  let long = Number.POSITIVE_INFINITY;
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    short = Math.min(short, time(SHORT, TIMES));
    long = Math.min(long, time(SHORT * TIMES, 1));
    if (long / Math.max(short, FLOOR_MS) < LIMIT) break;
  }
  return long / Math.max(short, FLOOR_MS);
}

export const LINEAR = LIMIT;

/** `unit` over and over, `length` characters of it. */
export const fill = (unit: string, length: number) =>
  unit.repeat(Math.ceil(length / unit.length)).slice(0, length);
