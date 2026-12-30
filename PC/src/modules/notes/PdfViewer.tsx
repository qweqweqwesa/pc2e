import { useEffect, useRef, useState } from "react";
import type {
  PDFDocumentProxy,
  PDFDocumentLoadingTask,
  PDFPageProxy,
  RenderTask,
  PageViewport,
} from "pdfjs-dist";
import { Modal } from "../../components/Controls";
import { loadPdf, pdfjs } from "../../lib/pdf-runtime";
import {
  annotatePdf,
  normalizedRectangle,
  MAX_PDF_MARKS,
  MAX_PDF_POINTS,
  type PdfMark,
  type PdfPoint,
} from "../../lib/pdf-markup";
import { blobSha256, type NoteAttachment } from "../../lib/note-attachment";
import {
  noteFileSource,
  readNoteFileBlob,
  openNoteFile,
} from "../../core/note-files";
import { repository } from "../../core/repository";
import { beginExternalWrite } from "../../core/data-store";
import { isDesktop } from "../../lib/desktop";
import "./pdf-viewer.css";
export default function PdfViewer({
  attachment,
  owner,
  onClose,
  onSave,
  notice,
}: {
  attachment: NoteAttachment;
  owner: string;
  onClose: () => void;
  onSave: (file: File) => Promise<void>;
  notice: (message: string) => void;
}) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null),
    [page, setPage] = useState(1),
    [zoom, setZoom] = useState(1),
    [rotation, setRotation] = useState(0);
  const [viewport, setViewport] = useState<PageViewport | null>(null),
    [rendering, setRendering] = useState(true),
    [error, setError] = useState(""),
    [readOnly, setReadOnly] = useState("");
  const [password, setPassword] = useState<{
    update: (value: string) => void;
    wrong: boolean;
  } | null>(null);
  const [tool, setTool] = useState<"read" | "ink" | "highlight">("read"),
    [color, setColor] = useState("#e5ad22"),
    [width, setWidth] = useState(3);
  const [marks, setMarks] = useState<PdfMark[]>([]),
    [redo, setRedo] = useState<PdfMark[]>([]),
    [draft, setDraft] = useState<PdfMark | null>(null);
  const [busy, setBusy] = useState(false),
    [discard, setDiscard] = useState(false),
    [textVersion, setTextVersion] = useState(0);
  const [query, setQuery] = useState(""),
    [searched, setSearched] = useState(""),
    [matches, setMatches] = useState<number[]>([]),
    [matchIndex, setMatchIndex] = useState(-1),
    [searching, setSearching] = useState(false),
    [scanned, setScanned] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null),
    text = useRef<HTMLDivElement>(null),
    scroll = useRef<HTMLDivElement>(null),
    findInput = useRef<HTMLInputElement>(null);
  const original = useRef<Uint8Array | null>(null),
    epoch = useRef(repository.session().epoch),
    alive = useRef(true),
    drawing = useRef<PdfMark | null>(null),
    origin = useRef<PdfPoint | null>(null),
    searchTicket = useRef(0);
  const lease = useRef<(() => void) | null>(null);
  const current = () =>
    alive.current && repository.session().epoch === epoch.current;
  useEffect(() => {
    alive.current = true;
    let cancelled = false;
    const valid = () => !cancelled && current();
    let loading: PDFDocumentLoadingTask | undefined;
    void (async () => {
      const source = await noteFileSource(attachment, owner);
      source.release();
      if (!valid()) return;
      const blob = await readNoteFileBlob(attachment, owner);
      if (
        !blob ||
        blob.size !== attachment.size ||
        (attachment.sha256 && (await blobSha256(blob)) !== attachment.sha256)
      )
        throw Error("PDF 파일의 크기 또는 내용이 일치하지 않습니다.");
      if (!valid()) return;
      original.current = new Uint8Array(await blob.arrayBuffer());
      if (!valid()) return;
      loading = loadPdf(original.current);
      loading.onPassword = (
        update: (value: string) => void,
        reason: number,
      ) => {
        if (valid())
          setPassword({
            update,
            wrong: reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD,
          });
      };
      const pdf = await loading.promise;
      if (!valid()) {
        await loading.destroy();
        return;
      }
      if (pdf.numPages > 10_000)
        throw Error("10,000페이지를 넘는 PDF는 기본 앱에서 열어 주세요.");
      const [permissions, fields] = await Promise.all([
        pdf.getPermissions(),
        pdf.getFieldObjects(),
      ]);
      if (!valid()) return;
      const fieldValues = fields ? [...fields.values()].flat() : [];
      const signed = fieldValues.some((field) =>
        /signature|^sig$/i.test(
          String(
            (field as { type?: string; fieldType?: string }).type ??
              (field as { fieldType?: string }).fieldType ??
              "",
          ),
        ),
      );
      if (permissions !== null)
        setReadOnly("암호로 보호된 PDF는 읽기 전용입니다.");
      else if (signed) setReadOnly("서명 필드가 있는 PDF는 읽기 전용입니다.");
      setPassword(null);
      setDoc(pdf);
    })().catch((cause) => {
      if (valid()) {
        setError(cause instanceof Error ? cause.message : String(cause));
        setRendering(false);
      }
    });
    return () => {
      cancelled = true;
      alive.current = false;
      searchTicket.current++;
      original.current = null;
      lease.current?.();
      lease.current = null;
      void loading?.destroy().catch(() => {});
    };
  }, [attachment.id, owner]);
  useEffect(() => {
    if (marks.length && !lease.current) lease.current = beginExternalWrite();
    else if (!marks.length) {
      lease.current?.();
      lease.current = null;
    }
    const warn = (event: BeforeUnloadEvent) => {
      if (marks.length) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [marks.length]);
  useEffect(() => {
    if (!doc) return;
    let active = true,
      pdfPageRef: PDFPageProxy | undefined,
      render: RenderTask | undefined,
      layer: pdfjs.TextLayer | undefined;
    setRendering(true);
    setViewport(null);
    setError("");
    drawing.current = null;
    setDraft(null);
    void (async () => {
      const pdfPage = await doc.getPage(page);
      pdfPageRef = pdfPage;
      if (!active) return;
      const view = pdfPage.getViewport({
        scale: zoom,
        rotation: (pdfPage.rotate + rotation) % 360,
      });
      if (
        !Number.isFinite(view.width) ||
        !Number.isFinite(view.height) ||
        view.width > 32768 ||
        view.height > 32768
      )
        throw Error(
          "페이지가 너무 큽니다. 확대율을 낮추거나 기본 앱에서 열어 주세요.",
        );
      const node = canvas.current!,
        container = text.current!;
      const pixelScale = Math.min(
        devicePixelRatio || 1,
        2,
        8192 / view.width,
        8192 / view.height,
        Math.sqrt(16_777_216 / (view.width * view.height)),
      );
      node.width = Math.max(1, Math.floor(view.width * pixelScale));
      node.height = Math.max(1, Math.floor(view.height * pixelScale));
      node.style.width = `${view.width}px`;
      node.style.height = `${view.height}px`;
      container.replaceChildren();
      container.style.setProperty(
        "--total-scale-factor",
        String(zoom * pdfPage.userUnit),
      );
      setViewport(view);
      render = pdfPage.render({
        canvas: node,
        canvasContext: node.getContext("2d")!,
        viewport: view,
        transform: [pixelScale, 0, 0, pixelScale, 0, 0],
        annotationMode: pdfjs.AnnotationMode.ENABLE,
        background: "rgb(255,255,255)",
      });
      await render.promise;
      if (!active) return;
      const content = await pdfPage.getTextContent();
      if (!active) return;
      layer = new pdfjs.TextLayer({
        textContentSource: content,
        container,
        viewport: view,
      });
      await layer.render();
      if (active) {
        setTextVersion((v) => v + 1);
        setRendering(false);
        scroll.current?.scrollTo({ top: 0, left: 0 });
      }
    })().catch((cause) => {
      if (
        active &&
        (cause as { name?: string }).name !== "RenderingCancelledException"
      ) {
        setError("PDF 페이지를 표시하지 못했습니다. " + String(cause));
        setRendering(false);
      }
    });
    return () => {
      active = false;
      render?.cancel();
      layer?.cancel();
      if (render)
        void render.promise
          .catch(() => {})
          .then(() => pdfPageRef?.cleanup())
          .catch(() => {});
      else pdfPageRef?.cleanup();
    };
  }, [doc, page, zoom, rotation]);
  useEffect(() => {
    const q = searched.toLowerCase();
    for (const span of text.current?.querySelectorAll<HTMLSpanElement>(
      "span:not(.markedContent)",
    ) ?? []) {
      const value = span.dataset.pdfText ?? span.textContent ?? "";
      span.dataset.pdfText = value;
      span.replaceChildren();
      if (!q) {
        span.textContent = value;
        continue;
      }
      const lower = value.toLowerCase();
      let from = 0,
        at: number;
      while ((at = lower.indexOf(q, from)) >= 0) {
        span.append(document.createTextNode(value.slice(from, at)));
        const mark = document.createElement("mark");
        mark.textContent = value.slice(at, at + q.length);
        span.append(mark);
        from = at + q.length;
      }
      span.append(document.createTextNode(value.slice(from)));
    }
  }, [textVersion, searched]);
  useEffect(() => {
    setMatchIndex(matches.indexOf(page));
  }, [matches, page]);
  const requestClose = () => {
    if (busy) return;
    if (marks.length) setDiscard(true);
    else onClose();
  };
  async function search() {
    if (!doc || !query.trim()) return;
    const ticket = ++searchTicket.current,
      q = query.trim().toLowerCase(),
      found: number[] = [];
    setSearching(true);
    setScanned(0);
    setMatches([]);
    setSearched(query.trim());
    try {
      for (let n = 1; n <= doc.numPages; n++) {
        const pdfPage = await doc.getPage(n),
          content = await pdfPage.getTextContent();
        if (ticket !== searchTicket.current || !current()) return;
        const line = content.items
          .map((item) => ("str" in item ? item.str : ""))
          .join(" ")
          .toLowerCase();
        if (line.includes(q)) found.push(n);
        if (n % 8 === 0) {
          setScanned(n);
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve()),
          );
        }
      }
      if (ticket !== searchTicket.current || !current()) return;
      setMatches(found);
      setMatchIndex(found.length ? 0 : -1);
      if (found.length) setPage(found[0]);
      else notice("일치하는 PDF 텍스트가 없습니다.");
    } catch (cause) {
      if (current() && ticket === searchTicket.current) notice(String(cause));
    } finally {
      if (ticket === searchTicket.current && current()) setSearching(false);
    }
  }
  function moveMatch(delta: number) {
    if (!matches.length) return;
    const next =
      matchIndex < 0
        ? delta > 0
          ? 0
          : matches.length - 1
        : (matchIndex + delta + matches.length) % matches.length;
    setMatchIndex(next);
    setPage(matches[next]);
  }
  function point(event: React.PointerEvent<SVGSVGElement>): PdfPoint {
    const rect = event.currentTarget.getBoundingClientRect();
    return [
      Math.max(
        0,
        Math.min(
          viewport!.width,
          ((event.clientX - rect.left) * viewport!.width) / rect.width,
        ),
      ),
      Math.max(
        0,
        Math.min(
          viewport!.height,
          ((event.clientY - rect.top) * viewport!.height) / rect.height,
        ),
      ),
    ];
  }
  function toPdf(p: PdfPoint): PdfPoint {
    return viewport!.convertToPdfPoint(p[0], p[1]) as PdfPoint;
  }
  const visible = [
    ...marks.filter((m) => m.page === page),
    ...(draft ? [draft] : []),
  ];
  async function save() {
    if (!original.current || busy || readOnly || !marks.length) return;
    setBusy(true);
    const done = beginExternalWrite();
    try {
      const bytes = await annotatePdf(original.current, marks);
      if (!current()) throw Error("계정이 변경되어 PDF 저장을 중지했습니다.");
      const name = attachment.name.replace(/\.pdf$/i, "") + "-주석.pdf";
      await onSave(new File([bytes], name, { type: "application/pdf" }));
      if (!current()) return;
      lease.current?.();
      lease.current = null;
      setMarks([]);
      notice("주석을 넣은 PDF를 새 첨부로 저장했습니다.");
      onClose();
    } catch (cause) {
      if (current()) notice("PDF를 저장하지 못했습니다. " + String(cause));
    } finally {
      done();
      if (current()) setBusy(false);
    }
  }
  return (
    <Modal title="PDF" className="pdf-modal" onClose={requestClose}>
      <div
        className="pdf-viewer"
        onKeyDown={(event) => {
          if (event.key === "Escape") event.stopPropagation();
          if (
            (event.ctrlKey || event.metaKey) &&
            event.key.toLowerCase() === "n"
          ) {
            event.preventDefault();
            event.stopPropagation();
            notice("PDF를 저장하거나 닫은 뒤 새 메모를 작성하세요.");
          }
          if (
            (event.ctrlKey || event.metaKey) &&
            event.key.toLowerCase() === "f"
          ) {
            event.preventDefault();
            event.stopPropagation();
            findInput.current?.focus();
          }
          if (
            (event.ctrlKey || event.metaKey) &&
            event.key.toLowerCase() === "z" &&
            !(event.target instanceof HTMLInputElement)
          ) {
            event.preventDefault();
            event.stopPropagation();
            if (event.shiftKey) {
              const mark = redo.at(-1);
              if (mark) {
                setMarks([...marks, mark]);
                setRedo(redo.slice(0, -1));
                setPage(mark.page);
              }
            } else {
              const mark = marks.at(-1);
              if (mark) {
                setMarks(marks.slice(0, -1));
                setRedo([...redo, mark]);
                setPage(mark.page);
              }
            }
          }
        }}
      >
        <p className="pdf-name" title={attachment.name}>
          {attachment.name}
        </p>
        <div className="pdf-toolbar" role="toolbar" aria-label="PDF 보기">
          <div className="pdf-navigation" role="group" aria-label="페이지 이동">
          <button
            disabled={!doc || page <= 1 || busy}
            onClick={() => setPage((n) => n - 1)}
          >
            이전 페이지
          </button>
          <label>
            페이지{" "}
            <input
              aria-label="PDF 페이지"
              type="number"
              min="1"
              max={doc?.numPages ?? 1}
              value={page}
              disabled={!doc || busy}
              onChange={(event) => {
                const n = Number(event.target.value);
                if (doc && Number.isInteger(n) && n >= 1 && n <= doc.numPages)
                  setPage(n);
              }}
            />
          </label>
          <span> / {doc?.numPages ?? "…"}</span>
          <button
            disabled={!doc || page >= doc.numPages || busy}
            onClick={() => setPage((n) => n + 1)}
          >
            다음 페이지
          </button>
          </div>
          <div className="pdf-view-actions" role="group" aria-label="PDF 보기 작업">
          <select
            aria-label="PDF 확대율"
            value={zoom}
            disabled={!doc || busy}
            onChange={(event) => setZoom(Number(event.target.value))}
          >
            {![0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4].includes(zoom) && (
              <option value={zoom}>{Math.round(zoom * 100)}%</option>
            )}
            {[0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4].map((v) => (
              <option key={v} value={v}>
                {v * 100}%
              </option>
            ))}
          </select>
          <button
            disabled={!viewport || busy}
            onClick={() => {
              const width = scroll.current!.clientWidth - 48;
              setZoom(
                Math.max(0.25, Math.min(4, (zoom * width) / viewport!.width)),
              );
            }}
          >
            폭에 맞춤
          </button>
          <button
            disabled={!doc || busy}
            onClick={() => setRotation((r) => (r + 90) % 360)}
          >
            보기 회전
          </button>
          <button
            disabled={busy}
            onClick={() =>
              void openNoteFile(attachment, owner).catch((cause) =>
                notice(String(cause)),
              )
            }
          >
            {isDesktop ? "기본 앱에서 열기" : "현재 파일 내려받기"}
          </button>
          </div>
        </div>
        <form
          className="pdf-find"
          onSubmit={(event) => {
            event.preventDefault();
            void search();
          }}
        >
          <input
            ref={findInput}
            aria-label="PDF 텍스트 검색"
            placeholder="PDF 텍스트 검색"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              searchTicket.current++;
              setSearching(false);
              setMatches([]);
              setMatchIndex(-1);
              setSearched("");
            }}
          />
          {searching ? (
            <button
              type="button"
              onClick={() => {
                searchTicket.current++;
                setSearching(false);
              }}
            >
              검색 중지
            </button>
          ) : (
            <button disabled={!doc || !query.trim() || busy}>검색</button>
          )}
          <button
            type="button"
            disabled={!matches.length}
            onClick={() => moveMatch(-1)}
          >
            이전 검색 페이지
          </button>
          <button
            type="button"
            disabled={!matches.length}
            onClick={() => moveMatch(1)}
          >
            다음 검색 페이지
          </button>
          <span role="status">
            {searching
              ? `${scanned} / ${doc?.numPages}페이지 검색 중`
              : matches.length
                ? matchIndex < 0
                  ? `일치 페이지 ${matches.length}개`
                  : `일치 페이지 ${matchIndex + 1} / ${matches.length}`
                : ""}
          </span>
        </form>
        <div className="pdf-markup-tools" role="toolbar" aria-label="PDF 주석">
          {(
            [
              ["read", "읽기"],
              ["ink", "펜"],
              ["highlight", "형광펜"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              aria-pressed={tool === value}
              disabled={!doc || busy || (!!readOnly && value !== "read")}
              onClick={() => setTool(value)}
            >
              {label}
            </button>
          ))}
          <input
            type="color"
            aria-label="PDF 표시 색상"
            value={color}
            disabled={busy || !!readOnly}
            onChange={(event) => setColor(event.target.value)}
          />
          <label>
            굵기{" "}
            <input
              aria-label="PDF 펜 굵기"
              type="range"
              min="1"
              max="12"
              value={width}
              disabled={busy || tool !== "ink" || !!readOnly}
              onChange={(event) => setWidth(Number(event.target.value))}
            />
          </label>
          <button
            disabled={!marks.length || busy}
            onClick={() => {
              const mark = marks.at(-1)!;
              setMarks(marks.slice(0, -1));
              setRedo([...redo, mark]);
              setPage(mark.page);
            }}
          >
            표시 실행 취소
          </button>
          <button
            disabled={!redo.length || busy}
            onClick={() => {
              const mark = redo.at(-1)!;
              setMarks([...marks, mark]);
              setRedo(redo.slice(0, -1));
              setPage(mark.page);
            }}
          >
            표시 다시 실행
          </button>
          <span>{marks.length ? `미저장 표시 ${marks.length}개` : ""}</span>
          <button
            className="primary"
            disabled={!marks.length || busy || !!readOnly}
            onClick={() => void save()}
          >
            {busy ? "PDF 저장 중…" : "주석 PDF를 새 첨부로 저장"}
          </button>
        </div>
        {readOnly && <p className="pdf-hint">{readOnly}</p>}
        {error && <p role="alert">{error}</p>}
        {password && (
          <form
            className="pdf-password"
            onSubmit={(event) => {
              event.preventDefault();
              const input = event.currentTarget.elements.namedItem(
                "password",
              ) as HTMLInputElement;
              const value = input.value;
              input.value = "";
              password.update(value);
            }}
          >
            <p>
              {password.wrong
                ? "암호가 맞지 않습니다."
                : "이 PDF를 열려면 암호를 입력하세요."}
            </p>
            <input
              aria-label="PDF 암호"
              name="password"
              type="password"
              autoComplete="off"
              autoFocus
              required
            />
            <button>PDF 열기</button>
          </form>
        )}
        <div ref={scroll} className="pdf-scroll" aria-busy={rendering}>
          {rendering && !password && !error && (
            <p role="status" className="pdf-loading">
              PDF를 표시하는 중…
            </p>
          )}
          <div
            className="pdf-stage"
            style={{
              width: viewport?.width ?? 1,
              height: viewport?.height ?? 1,
              visibility: viewport ? "visible" : "hidden",
            }}
          >
            <canvas ref={canvas} aria-label={`PDF ${page}페이지`} />
            <div ref={text} className="pdf-text-layer" />
            {viewport && (
              <svg
                className={`pdf-markup-overlay ${tool === "read" ? "reading" : ""}`}
                role="img"
                aria-label="PDF 표시 영역"
                viewBox={`0 0 ${viewport.width} ${viewport.height}`}
                onPointerDown={(event) => {
                  if (tool === "read" || busy || rendering || readOnly) return;
                  if (
                    marks.length >= MAX_PDF_MARKS ||
                    marks.reduce((n, m) => n + m.points.length, 0) +
                      (tool === "highlight" ? 4 : 1) >
                      MAX_PDF_POINTS
                  ) {
                    notice(
                      "PDF 표시 한도에 도달했습니다. 새 PDF로 저장한 뒤 계속하세요.",
                    );
                    return;
                  }
                  event.preventDefault();
                  event.currentTarget.setPointerCapture(event.pointerId);
                  const start = point(event);
                  origin.current = start;
                  const scale = Math.hypot(
                    viewport.transform[0],
                    viewport.transform[1],
                  );
                  drawing.current = {
                    id: crypto.randomUUID(),
                    page,
                    kind: tool,
                    color,
                    width: Math.max(0.1, Math.min(100, width / scale)),
                    points:
                      tool === "ink"
                        ? [toPdf(start)]
                        : normalizedRectangle(start, start).map(toPdf),
                  };
                  setDraft({ ...drawing.current });
                }}
                onPointerMove={(event) => {
                  if (!drawing.current || !origin.current) return;
                  const p = point(event),
                    mark = drawing.current;
                  if (mark.kind === "ink") {
                    if (
                      mark.points.length >= 4096 ||
                      marks.reduce((n, m) => n + m.points.length, 0) +
                        mark.points.length >=
                        MAX_PDF_POINTS
                    )
                      return;
                    mark.points.push(toPdf(p));
                  } else
                    mark.points = normalizedRectangle(origin.current, p).map(
                      toPdf,
                    );
                  setDraft({ ...mark, points: [...mark.points] });
                }}
                onPointerUp={() => {
                  const mark = drawing.current;
                  if (
                    mark &&
                    (mark.kind === "ink" ||
                      Math.hypot(
                        mark.points[3][0] - mark.points[0][0],
                        mark.points[3][1] - mark.points[0][1],
                      ) > 1)
                  ) {
                    setMarks([...marks, mark]);
                    setRedo([]);
                  }
                  drawing.current = null;
                  origin.current = null;
                  setDraft(null);
                }}
                onPointerCancel={() => {
                  drawing.current = null;
                  origin.current = null;
                  setDraft(null);
                }}
              >
                {visible.map((mark) => {
                  const points = mark.points.map(([x, y]) =>
                    viewport.convertToViewportPoint(x, y),
                  );
                  return mark.kind === "ink" && points.length === 1 ? (
                    <circle
                      key={mark.id}
                      cx={points[0][0]}
                      cy={points[0][1]}
                      r={
                        (mark.width *
                          Math.hypot(
                            viewport.transform[0],
                            viewport.transform[1],
                          )) /
                        2
                      }
                      fill={mark.color}
                    />
                  ) : mark.kind === "ink" ? (
                    <polyline
                      key={mark.id}
                      points={points.map((p) => p.join(",")).join(" ")}
                      fill="none"
                      stroke={mark.color}
                      strokeWidth={
                        mark.width *
                        Math.hypot(viewport.transform[0], viewport.transform[1])
                      }
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  ) : (
                    <polygon
                      key={mark.id}
                      points={[points[0], points[1], points[3], points[2]]
                        .map((p) => p.join(","))
                        .join(" ")}
                      fill={mark.color}
                      opacity="0.28"
                    />
                  );
                })}
              </svg>
            )}
          </div>
        </div>
        {discard && (
          <div
            className="pdf-discard"
            role="alertdialog"
            aria-label="PDF 표시 버리기"
          >
            <p>저장하지 않은 PDF 표시를 버릴까요?</p>
            <button
              autoFocus
              onClick={() => {
                setDiscard(false);
                requestAnimationFrame(() => findInput.current?.focus());
              }}
            >
              계속 편집
            </button>
            <button onClick={onClose}>표시 버리고 닫기</button>
          </div>
        )}
      </div>
    </Modal>
  );
}
