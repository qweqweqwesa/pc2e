import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import workerCode from "pdfjs-dist/legacy/build/pdf.worker.mjs?raw";
const bundled = import.meta.glob<string>(
  [
    "../../node_modules/pdfjs-dist/cmaps/*.bcmap",
    "../../node_modules/pdfjs-dist/standard_fonts/*.pfb",
    "../../node_modules/pdfjs-dist/standard_fonts/*.ttf",
    "../../node_modules/pdfjs-dist/wasm/openjpeg.wasm",
    "../../node_modules/pdfjs-dist/wasm/jbig2.wasm",
    "../../node_modules/pdfjs-dist/wasm/qcms_bg.wasm",
  ],
  { eager: true, query: "?inline", import: "default" },
);
const assets = new Map(
  Object.entries(bundled).map(([path, data]) => [path.split("/").pop()!, data]),
);
class OfflinePdfAssets {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const uri = assets.get(filename);
    if (!uri || !uri.startsWith("data:"))
      throw Error("PDF 글꼴/이미지 자료를 찾지 못했습니다.");
    return Uint8Array.from(atob(uri.slice(uri.indexOf(",") + 1)), (c) =>
      c.charCodeAt(0),
    );
  }
}
let workerUrl: string | undefined;
export function loadPdf(bytes: Uint8Array) {
  workerUrl ??= URL.createObjectURL(
    new Blob([workerCode], { type: "text/javascript" }),
  );
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  return pdfjs.getDocument({
    data: Uint8Array.from(bytes),
    BinaryDataFactory: OfflinePdfAssets,
    useWorkerFetch: false,
    useWasm: true,
    enableXfa: false,
    disableAutoFetch: true,
    useSystemFonts: true,
    maxImageSize: 64_000_000,
    canvasMaxAreaInBytes: 64 * 1024 * 1024,
    verbosity: pdfjs.VerbosityLevel.ERRORS,
  });
}
export { pdfjs };
