import type { PDFDocumentLoadingTask, PDFPageProxy } from "pdfjs-dist";
import type { Note } from "./model";
import { blobSha256, type NoteAttachment } from "./note-attachment.ts";
import { normalizeSearchText } from "./search-normalization.ts";

const MAX_FILES = 40;
const MAX_BYTES = 25_000_000;
const MAX_PAGES_PER_FILE = 12;
const MAX_TOTAL_PAGES = 80;
const MAX_OCR_IMAGES = 24;
const MAX_TEXT_LENGTH = 150_000;

export interface AttachmentRow {
  note: Note;
  file: NoteAttachment;
}

export function isPdfAttachment(file: NoteAttachment) {
  return (
    file.mime.toLowerCase() === "application/pdf" || /\.pdf$/i.test(file.name)
  );
}

export function isImageAttachment(file: NoteAttachment) {
  return (
    file.mime.toLowerCase().startsWith("image/") ||
    /\.(?:jpe?g|png|heic|heif|webp|tiff)$/i.test(file.name)
  );
}

export function attachmentKey({ note, file }: AttachmentRow) {
  return JSON.stringify([note.id, file.id, file.fileName, file.sha256]);
}

async function readPageText(page: PDFPageProxy, signal: AbortSignal) {
  const reader = page.streamTextContent().getReader();
  let text = "";
  let ended = false;
  try {
    while (text.length < MAX_TEXT_LENGTH) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) {
        ended = true;
        break;
      }
      for (const item of value.items) {
        if (!("str" in item) || !item.str) continue;
        text += item.str.slice(0, MAX_TEXT_LENGTH - text.length) + " ";
        if (text.length >= MAX_TEXT_LENGTH) break;
      }
    }
  } finally {
    if (!ended) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  return { text, limited: !ended };
}

export async function searchNoteAttachments(
  rows: readonly AttachmentRow[],
  query: string,
  owner: string,
  signal: AbortSignal,
  read: (file: NoteAttachment, row: AttachmentRow) => Promise<Blob | null>,
  load: (
    bytes: Uint8Array,
  ) => PDFDocumentLoadingTask | Promise<PDFDocumentLoadingTask>,
  ocr?: {
    photo: (blob: Blob) => Promise<string>;
    page: (page: PDFPageProxy) => Promise<string>;
  },
) {
  const needle = normalizeSearchText(query);
  const hits = new Map<string, number | null>();
  let limited = false;
  if (!needle) return { hits, limited };

  let filesRead = 0;
  let remainingPages = MAX_TOTAL_PAGES;
  let remainingOcr = MAX_OCR_IMAGES;
  const matches = (text: string) =>
    normalizeSearchText(text.slice(0, MAX_TEXT_LENGTH)).includes(needle);
  async function recognize(readText: () => Promise<string>) {
    if (!remainingOcr) {
      limited = true;
      return false;
    }
    remainingOcr--;
    try {
      const text = await readText();
      signal.throwIfAborted();
      return matches(text);
    } catch {
      signal.throwIfAborted();
      limited = true;
      return false;
    }
  }
  for (const row of rows) {
    signal.throwIfAborted();
    const { note, file } = row;
    const pdfFile = isPdfAttachment(file);
    if (
      note.deleted ||
      note.locked ||
      file.owner !== owner ||
      !(pdfFile || (ocr && isImageAttachment(file)))
    )
      continue;
    if (file.size > MAX_BYTES) {
      limited = true;
      continue;
    }
    if (filesRead >= MAX_FILES) {
      limited = true;
      break;
    }
    if (pdfFile ? !remainingPages : !remainingOcr) {
      limited = true;
      continue;
    }
    let loading: PDFDocumentLoadingTask | undefined;
    let closing: Promise<void> | undefined;
    const close = () => {
      if (loading) closing ??= loading.destroy().catch(() => {});
      return closing;
    };
    try {
      const blob = await read(file, row);
      signal.throwIfAborted();
      if (!blob || !blob.size || blob.size !== file.size) continue;
      filesRead++;
      if (file.sha256 && (await blobSha256(blob)) !== file.sha256) continue;
      signal.throwIfAborted();
      if (!pdfFile && ocr) {
        if (await recognize(() => ocr.photo(blob)))
          hits.set(attachmentKey(row), null);
        continue;
      }
      const bytes = new Uint8Array(await blob.arrayBuffer());
      signal.throwIfAborted();
      loading = await load(bytes);
      if (signal.aborted) {
        void loading.promise.catch(() => {});
        signal.throwIfAborted();
      }
      signal.addEventListener("abort", close, { once: true });
      const pdf = await loading.promise;
      const count = Math.min(pdf.numPages, MAX_PAGES_PER_FILE, remainingPages);
      let hit = false;
      for (let number = 1; number <= count; number++) {
        signal.throwIfAborted();
        remainingPages--;
        const page = await pdf.getPage(number);
        try {
          const result = await readPageText(page, signal);
          if (
            matches(result.text) ||
            (ocr &&
              !result.text.trim() &&
              (await recognize(() => ocr.page(page))))
          ) {
            hits.set(attachmentKey(row), number);
            hit = true;
            break;
          }
          limited ||= result.limited;
        } finally {
          page.cleanup();
        }
      }
      if (!hit && count < pdf.numPages) limited = true;
    } catch {
      signal.throwIfAborted();
      // Unavailable, damaged and password-protected PDFs can still match by name.
    } finally {
      signal.removeEventListener("abort", close);
      await close();
    }
  }
  signal.throwIfAborted();
  return { hits, limited };
}
