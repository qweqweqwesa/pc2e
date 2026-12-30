import { useEffect, useMemo, useRef, useState } from "react";
import { Modal } from "../../components/Controls";
import { noteFileOwner, readNoteFileBlob } from "../../core/note-files";
import { repository } from "../../core/repository";
import {
  attachmentKey,
  type AttachmentRow,
  isImageAttachment,
  isPdfAttachment,
  searchNoteAttachments,
} from "../../lib/note-attachment-search";
import type { PDFPageProxy } from "pdfjs-dist";
import type { startNoteOcr } from "../../lib/note-ocr-runtime";
import { normalizeSearchText } from "../../lib/search-normalization";
import { getNotes, useNotes } from "../../lib/store";

export function AttachmentBrowser({ onClose }: { onClose: () => void }) {
  const notes = useNotes();
  const [type, setType] = useState("all");
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [result, setResult] =
    useState<Awaited<ReturnType<typeof searchNoteAttachments>>>();
  const [error, setError] = useState(false);
  const [ocrError, setOcrError] = useState(false);
  const activeSearch = useRef<AbortController | undefined>(undefined);
  const [session] = useState(repository.session);
  const owner = noteFileOwner(session);
  const current = () => repository.session().epoch === session.epoch;
  const isCurrentAttachment = (row: AttachmentRow) => {
    if (!current()) return false;
    const note = getNotes().find(({ id }) => id === row.note.id);
    return (
      !!note &&
      !note.locked &&
      !note.deleted &&
      !!note.attachments?.some(
        (file) => attachmentKey({ note, file }) === attachmentKey(row),
      )
    );
  };
  const needle = normalizeSearchText(query);
  const supportsContent = ["all", "image/", "application/pdf"].includes(type);
  const candidates = useMemo(
    () =>
      notes
        .filter((note) => !note.deleted && !note.locked)
        .flatMap((note) =>
          (note.attachments ?? []).map((file) => ({ note, file })),
        )
        .filter(({ file }) =>
          type === "application/pdf"
            ? isPdfAttachment(file)
            : type === "image/"
              ? isImageAttachment(file)
              : type === "all" || file.mime.startsWith(type),
        ),
    [notes, type],
  );
  const rows = current()
    ? candidates.filter(
        (row) =>
          !needle ||
          normalizeSearchText(row.file.name).includes(needle) ||
          result?.hits.has(attachmentKey(row)),
      )
    : [];

  const clearSearch = () => {
    activeSearch.current?.abort();
    activeSearch.current = undefined;
    setSearching(false);
    setResult(undefined);
    setError(false);
    setOcrError(false);
  };

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) clearSearch();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      activeSearch.current?.abort();
    };
  }, []);

  async function submit() {
    if (!needle || !supportsContent || !current() || document.hidden) return;
    clearSearch();
    const run = new AbortController();
    activeSearch.current = run;
    setSearching(true);
    let recognizer: Awaited<ReturnType<typeof startNoteOcr>> | undefined;
    let ocrUnavailable = false;
    async function recognize(image: Blob) {
      if (!current()) run.abort();
      run.signal.throwIfAborted();
      if (ocrUnavailable) throw Error("OCR 사용 불가");
      try {
        if (!recognizer) {
          const { startNoteOcr } = await import("../../lib/note-ocr-runtime");
          recognizer = await startNoteOcr(run.signal);
        }
        return await recognizer.recognize(image);
      } catch (error) {
        ocrUnavailable = true;
        throw error;
      }
    }
    try {
      if (!current()) return;
      const found = await searchNoteAttachments(
        candidates,
        needle,
        owner,
        run.signal,
        (file, row) => {
          if (!current()) {
            run.abort();
            return Promise.resolve(null);
          }
          return isCurrentAttachment(row)
            ? readNoteFileBlob(file, owner)
            : Promise.resolve(null);
        },
        async (bytes) => (await import("../../lib/pdf-runtime")).loadPdf(bytes),
        {
          photo: async (blob: Blob) => {
            const { imageForOcr } = await import("../../lib/note-ocr-images");
            return recognize(await imageForOcr(blob, run.signal));
          },
          page: async (page: PDFPageProxy) => {
            const { pdfPageForOcr } = await import("../../lib/note-ocr-images");
            return recognize(await pdfPageForOcr(page, run.signal));
          },
        },
      );
      if (!run.signal.aborted && current()) {
        setResult(found);
        setOcrError(ocrUnavailable);
      }
    } catch {
      if (!run.signal.aborted && current()) setError(true);
    } finally {
      void recognizer?.close();
      if (!run.signal.aborted && current()) setSearching(false);
    }
  }

  return (
    <Modal title="모든 첨부 파일" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <input
          type="search"
          aria-label="첨부 파일 검색"
          value={query}
          onChange={(event) => {
            clearSearch();
            setQuery(event.target.value);
          }}
          placeholder={
            supportsContent ? "파일 이름 또는 첨부 내용 검색" : "파일 이름 검색"
          }
        />
        <select
          aria-label="첨부 유형"
          value={type}
          onChange={(event) => {
            clearSearch();
            setType(event.target.value);
          }}
        >
          <option value="all">모든 유형</option>
          <option value="image/">이미지</option>
          <option value="audio/">오디오</option>
          <option value="video/">비디오</option>
          <option value="application/pdf">PDF</option>
        </select>
        <button
          type="submit"
          disabled={!needle || !supportsContent || searching}
        >
          첨부 내용 검색
        </button>
      </form>
      {supportsContent && (
        <p className="settings-help">
          이 기기에 저장된 사진과 PDF 속 글자를 검색합니다.
        </p>
      )}
      <div role="status">
        {searching && <p>첨부 내용 검색 중…</p>}
        {error && <p>첨부 내용 검색을 시작할 수 없습니다.</p>}
        {ocrError && (
          <p>글자 인식 엔진을 사용할 수 없어 일부 첨부를 건너뛰었습니다.</p>
        )}
        {result?.limited && !ocrError && (
          <p>처리 한도나 파일 형식 때문에 일부 첨부를 건너뛰었습니다.</p>
        )}
        {!rows.length && !searching && (
          <p>{needle ? "검색 결과가 없습니다." : "첨부 파일이 없습니다."}</p>
        )}
      </div>
      <div className="attachment-results">
        {rows.map((row) => {
          const { note, file } = row;
          const key = attachmentKey(row);
          const page = result?.hits.get(key);
          return (
            <button
              key={key}
              onClick={() => {
                if (!isCurrentAttachment(row)) return;
                window.dispatchEvent(
                  new CustomEvent("archive:open-note", { detail: note.id }),
                );
                onClose();
              }}
            >
              <strong>{file.name}</strong>
              <span>
                {note.title}
                {page ? ` · ${page}페이지` : ""}
              </span>
            </button>
          );
        })}
      </div>
    </Modal>
  );
}
