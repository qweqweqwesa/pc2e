import { readFileSync } from "node:fs";

export const files = new Map([
  [
    "worker.min.js",
    ["tesseract.js/dist/worker.min.js", "application/javascript"],
  ],
  [
    "tesseract-core-lstm.js",
    ["tesseract.js-core/tesseract-core-lstm.js", "application/javascript"],
  ],
  [
    "tesseract-core-lstm.wasm",
    ["tesseract.js-core/tesseract-core-lstm.wasm", "application/wasm"],
  ],
  [
    "eng.traineddata.gz",
    [
      "@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz",
      "application/gzip",
    ],
  ],
  [
    "kor.traineddata.gz",
    [
      "@tesseract.js-data/kor/4.0.0_best_int/kor.traineddata.gz",
      "application/gzip",
    ],
  ],
]);

export function read(source) {
  return readFileSync(new URL(`../node_modules/${source}`, import.meta.url));
}

export function noteOcrAssets() {
  return {
    name: "archive-note-ocr-assets",
    configureServer(server) {
      server.middlewares.use("/note-ocr", (request, response, next) => {
        const name = request.url?.split("?")[0]?.slice(1);
        const file = files.get(name);
        if (!file || request.method !== "GET") return next();
        response.setHeader("Content-Type", file[1]);
        response.end(read(file[0]));
      });
    },
    generateBundle() {
      // Tesseract resolves model and WebAssembly filenames relative to this directory.
      for (const [name, [source]] of files) {
        this.emitFile({
          type: "asset",
          fileName: `note-ocr/${name}`,
          source: read(source),
        });
      }
    },
  };
}
