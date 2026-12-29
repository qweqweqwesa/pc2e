/** Coalesce small WebView stream chunks; at most one 1 MiB write buffer is retained. */
export async function copyStream(
  stream: ReadableStream<Uint8Array>,
  write: (bytes: Uint8Array) => Promise<number>,
  cancelled: () => boolean = () => false,
) {
  const reader = stream.getReader(),
    buffer = new Uint8Array(1024 * 1024);
  let used = 0,
    complete = false;
  const check = () => {
    if (cancelled()) throw Error("음악 가져오기를 중단했습니다.");
  };
  const flush = async () => {
    let offset = 0;
    while (offset < used) {
      check();
      const written = await write(buffer.subarray(offset, used));
      if (
        !Number.isSafeInteger(written) ||
        written <= 0 ||
        written > used - offset
      )
        throw Error("음악 파일 복사가 중단되었습니다.");
      offset += written;
    }
    used = 0;
  };
  try {
    for (;;) {
      check();
      const chunk = await reader.read();
      if (chunk.done) break;
      let offset = 0;
      while (offset < chunk.value.length) {
        const count = Math.min(
          buffer.length - used,
          chunk.value.length - offset,
        );
        buffer.set(chunk.value.subarray(offset, offset + count), used);
        used += count;
        offset += count;
        if (used === buffer.length) await flush();
      }
    }
    check();
    if (used) await flush();
    complete = true;
  } finally {
    if (!complete) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
