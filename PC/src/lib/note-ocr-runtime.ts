import { createWorker, OEM, PSM } from "tesseract.js";

function waitFor<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    void work
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  });
}

export async function startNoteOcr(signal: AbortSignal) {
  const startup = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
  const directory = new URL(
    `${import.meta.env.BASE_URL}note-ocr/`,
    document.baseURI,
  );
  startup.throwIfAborted();
  const worker = await waitFor(
    new Promise<Awaited<ReturnType<typeof createWorker>>>((resolve, reject) => {
      void createWorker("kor+eng", OEM.LSTM_ONLY, {
        workerPath: new URL("worker.min.js", directory).href,
        corePath: new URL("tesseract-core-lstm.js", directory).href,
        langPath: directory.href,
        workerBlobURL: false,
        cacheMethod: "none",
        errorHandler: reject,
      }).then((ready) => {
        if (startup.aborted) void ready.terminate();
        else resolve(ready);
      }, reject);
    }),
    startup,
  );
  try {
    await waitFor(
      worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO }),
      startup,
    );
  } catch (error) {
    void worker.terminate();
    throw error;
  }
  return {
    async recognize(image: Blob) {
      signal.throwIfAborted();
      const operation = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
      const result = await waitFor(worker.recognize(image), operation);
      return result.data.text;
    },
    async close() {
      await worker.terminate();
    },
  };
}
