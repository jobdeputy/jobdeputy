/** #947: a read this slow is most likely stuck: a second one starts beside it. */
export const SECOND_READ_MS = 1000;

/**
 * #947: one read of a setting now and then never answers, most often right after a cold start. The
 * first of up to two reads to answer counts. A read that fails before the second starts has
 * failed: a throttled SSM gets no extra calls. How long to wait in all is the caller's to say.
 */
export function withSecondRead<T>(read: () => Promise<T>): () => Promise<T> {
  return () =>
    new Promise((resolve, reject) => {
      let open = 1;
      const settle = (reading: Promise<T>) =>
        reading
          .then(resolve, (error) => {
            open -= 1;
            if (open === 0) reject(error);
          })
          .finally(() => clearTimeout(second));
      const second = setTimeout(() => {
        open += 1;
        settle(read());
      }, SECOND_READ_MS);
      settle(read());
    });
}
