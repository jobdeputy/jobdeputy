/**
 * The stream, ended as soon as the signal aborts, whatever the provider does: Strands' Anthropic
 * model never passes the signal on, so a stalled reply would outlive the call's timeout (#550).
 */
export async function* untilAborted<T>(
  stream: AsyncIterable<T>,
  signal?: AbortSignal,
): AsyncIterable<T> {
  if (!signal) {
    yield* stream;
    return;
  }
  let stop = () => {};
  const aborted = new Promise<never>((_, reject) => {
    stop = () => reject(new Error('The model call was stopped'));
  });
  // Handled in the race; an abort after the stream ended must not be an unhandled rejection.
  aborted.catch(() => {});
  signal.addEventListener('abort', stop, { once: true });
  if (signal.aborted) stop();
  const iterator = stream[Symbol.asyncIterator]();
  let ended = false;
  try {
    while (true) {
      const next = await Promise.race([iterator.next(), aborted]);
      if (next.done) {
        ended = true;
        return;
      }
      yield next.value;
    }
  } finally {
    signal.removeEventListener('abort', stop);
    // Not awaited: a stalled stream may never answer.
    if (!ended) void Promise.resolve(iterator.return?.()).catch(() => {});
  }
}
