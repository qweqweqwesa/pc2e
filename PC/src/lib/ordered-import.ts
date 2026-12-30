/** Bounded look-ahead; preparation overlaps I/O while durable commits keep selection order. */
export async function orderedImport<T, R>(
  items: readonly T[],
  prepare: (item: T, index: number) => Promise<R>,
  commit: (value: R, index: number) => Promise<void>,
  cancelled: () => boolean,
) {
  type Result = { ok: true; value: R } | { ok: false; error: unknown };
  const queue: { index: number; result: Promise<Result> }[] = [];
  let next = 0,
    stopped = false;
  const fill = () => {
    while (
      !stopped &&
      !cancelled() &&
      queue.length < 2 &&
      next < items.length
    ) {
      const index = next++;
      const result = Promise.resolve()
        .then(() => prepare(items[index], index))
        .then<Result, Result>(
          (value) => ({ ok: true, value }),
          (error) => ({ ok: false, error }),
        );
      queue.push({ index, result });
    }
  };
  try {
    fill();
    while (queue.length) {
      const entry = queue.shift()!,
        result = await entry.result;
      if (cancelled()) break;
      if (!result.ok) throw result.error;
      await commit(result.value, entry.index);
      fill();
    }
  } finally {
    stopped = true;
    // Never leave speculative work or rejected promises alive beyond the import operation.
    await Promise.all(queue.map((entry) => entry.result));
  }
}
