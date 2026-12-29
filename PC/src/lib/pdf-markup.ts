import { PDFDocument, PDFHexString, PDFName, PDFSignature } from "pdf-lib";
export type PdfPoint = [number, number];
export interface PdfMark {
  id: string;
  page: number;
  kind: "ink" | "highlight";
  points: PdfPoint[];
  color: string;
  width: number;
}
export const MAX_PDF_MARKS = 500,
  MAX_PDF_POINTS = 100_000;
export function validPdfMark(value: unknown, pages: number): value is PdfMark {
  if (!value || typeof value !== "object") return false;
  const m = value as PdfMark;
  return (
    typeof m.id === "string" &&
    /^[a-f0-9-]{36}$/.test(m.id) &&
    Number.isInteger(m.page) &&
    m.page >= 1 &&
    m.page <= pages &&
    ["ink", "highlight"].includes(m.kind) &&
    /^#[a-f0-9]{6}$/i.test(m.color) &&
    Number.isFinite(m.width) &&
    m.width >= 0.1 &&
    m.width <= 100 &&
    Array.isArray(m.points) &&
    m.points.length > 0 &&
    m.points.length <= 4096 &&
    (m.kind !== "highlight" || m.points.length === 4) &&
    m.points.every(
      (p) =>
        Array.isArray(p) &&
        p.length === 2 &&
        p.every((n) => Number.isFinite(n) && Math.abs(n) <= 10_000_000),
    )
  );
}
export function normalizedRectangle(
  a: PdfPoint,
  b: PdfPoint,
): [PdfPoint, PdfPoint, PdfPoint, PdfPoint] {
  const left = Math.min(a[0], b[0]),
    right = Math.max(a[0], b[0]),
    top = Math.min(a[1], b[1]),
    bottom = Math.max(a[1], b[1]);
  return [
    [left, top],
    [right, top],
    [left, bottom],
    [right, bottom],
  ];
}
export async function annotatePdf(
  bytes: Uint8Array,
  marks: PdfMark[],
): Promise<Uint8Array<ArrayBuffer>> {
  if (
    marks.length === 0 ||
    marks.length > MAX_PDF_MARKS ||
    marks.reduce((n, m) => n + (m.points?.length ?? 0), 0) > MAX_PDF_POINTS
  )
    throw Error("PDF 표시는 1~500개, 전체 점은 100,000개 이하여야 합니다.");
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  if (
    doc
      .getForm()
      .getFields()
      .some((field) => field instanceof PDFSignature)
  )
    throw Error("서명 필드가 있는 PDF는 읽기 전용으로 열립니다.");
  const context = doc.context;
  for (const mark of marks) {
    if (!validPdfMark(mark, doc.getPageCount()))
      throw Error("PDF 표시 데이터가 올바르지 않습니다.");
    const rgb = [1, 3, 5].map(
      (offset) => parseInt(mark.color.slice(offset, offset + 2), 16) / 255,
    );
    const opacity = mark.kind === "highlight" ? 0.28 : 1,
      pad = mark.width / 2 + 1;
    const xs = mark.points.map((p) => p[0]),
      ys = mark.points.map((p) => p[1]);
    const x0 = Math.min(...xs) - pad,
      y0 = Math.min(...ys) - pad,
      x1 = Math.max(...xs) + pad,
      y1 = Math.max(...ys) + pad;
    const local = mark.points.map(([x, y]) => [x - x0, y - y0]);
    const num = (v: number) => Number(v.toFixed(4)).toString(),
      point = (p: number[]) => p.map(num).join(" ");
    const color = rgb.map(num).join(" ");
    const paint =
      mark.kind === "highlight"
        ? `${color} rg ${point(local[0])} m ${point(local[1])} l ${point(local[3])} l ${point(local[2])} l h f`
        : `${color} RG ${num(mark.width)} w 1 J 1 j ${point(local[0])} m ${
            local.length === 1
              ? `${num(local[0][0] + 0.01)} ${num(local[0][1])} l`
              : local
                  .slice(1)
                  .map((p) => `${point(p)} l`)
                  .join(" ")
          } S`;
    const gs = context.obj({
      Type: "ExtGState",
      CA: opacity,
      ca: opacity,
      BM: mark.kind === "highlight" ? "Multiply" : "Normal",
    });
    const appearance = context.flateStream(`q /GS0 gs ${paint} Q`, {
      Type: "XObject",
      Subtype: "Form",
      BBox: [0, 0, x1 - x0, y1 - y0],
      Resources: { ExtGState: { GS0: gs } },
    });
    const annotation = context.obj({
      Type: "Annot",
      Subtype: mark.kind === "highlight" ? "Highlight" : "Ink",
      Rect: [x0, y0, x1, y1],
      C: rgb,
      CA: opacity,
      F: 4,
      NM: PDFHexString.fromText(mark.id),
      T: PDFHexString.fromText("Archive"),
      Contents: PDFHexString.fromText(
        mark.kind === "highlight" ? "형광펜 표시" : "펜 표시",
      ),
      AP: { N: context.register(appearance) },
      BS: { Type: "Border", W: mark.width, S: "S" },
      ...(mark.kind === "highlight"
        ? { QuadPoints: mark.points.flat() }
        : { InkList: [mark.points.flat()] }),
    });
    doc.getPage(mark.page - 1).node.addAnnot(context.register(annotation));
  }
  return Uint8Array.from(await doc.save({ updateFieldAppearances: false }));
}
