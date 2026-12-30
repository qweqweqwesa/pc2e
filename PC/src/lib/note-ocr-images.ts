import type { PDFPageProxy } from "pdfjs-dist";

const MAX_EDGE = 1600;

function canvasAtSize(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

function png(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(Error("OCR 이미지 변환 실패"));
    }, "image/png");
  });
}

export async function imageForOcr(blob: Blob, signal: AbortSignal) {
  const image = await createImageBitmap(blob);
  try {
    signal.throwIfAborted();
    const scale = Math.min(1, MAX_EDGE / Math.max(image.width, image.height));
    const canvas = canvasAtSize(image.width * scale, image.height * scale);
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw Error("OCR 이미지 처리 불가");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await png(canvas);
  } finally {
    image.close();
  }
}

export async function pdfPageForOcr(page: PDFPageProxy, signal: AbortSignal) {
  const original = page.getViewport({ scale: 1 });
  const longest = Math.max(original.width, original.height);
  if (
    !Number.isFinite(longest) ||
    Math.min(original.width, original.height) <= 0
  )
    throw Error("PDF 페이지 크기 오류");
  const viewport = page.getViewport({ scale: MAX_EDGE / longest });
  const canvas = canvasAtSize(viewport.width, viewport.height);
  signal.throwIfAborted();
  const render = page.render({
    canvas,
    viewport,
    annotationMode: 0,
    background: "#fff",
  });
  const cancel = () => render.cancel();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    await render.promise;
    signal.throwIfAborted();
    return await png(canvas);
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}
