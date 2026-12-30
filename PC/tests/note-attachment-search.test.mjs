import assert from "node:assert/strict";
import test from "node:test";
import { PDFDocument } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import {
  attachmentKey,
  searchNoteAttachments,
} from "../src/lib/note-attachment-search.ts";
import { blobSha256 } from "../src/lib/note-attachment.ts";

const owner = "account:alice";
const load = (data) => getDocument({ data, useSystemFonts: true });

async function pdfFixture() {
  const pdf = await PDFDocument.create();
  pdf.addPage().drawText("First page");
  const second = pdf.addPage();
  second.drawText("Café", { x: 10, y: 100 });
  second.drawText("Archive", { x: 10, y: 50 });
  const blob = new Blob([await pdf.save()]);
  const note = { id: "note", title: "Memo" };
  const file = {
    id: "file",
    fileName: "file.pdf",
    owner,
    name: "document.PDF",
    mime: "application/octet-stream",
    size: blob.size,
    sha256: await blobSha256(blob),
  };
  return { blob, row: { note, file } };
}

test("searches the text layer of a locally stored PDF and returns its first matching page", async () => {
  const { blob, row } = await pdfFixture();
  const found = await searchNoteAttachments(
    [row],
    "ＣＡＦＥ   archive",
    owner,
    new AbortController().signal,
    async () => blob,
    load,
  );
  assert.deepEqual([...found.hits], [[attachmentKey(row), 2]]);
  assert.equal(found.limited, false);
});

test("only reads eligible files and skips absent or mismatched local bytes", async () => {
  const { blob, row } = await pdfFixture();
  const reads = [];
  const rows = [
    { ...row, note: { ...row.note, deleted: true } },
    { ...row, note: { ...row.note, locked: {} } },
    { ...row, file: { ...row.file, owner: "account:bob" } },
    { ...row, file: { ...row.file, name: "image.png", mime: "image/png" } },
    { ...row, file: { ...row.file, size: 25_000_001 } },
    { ...row, file: { ...row.file, id: "absent" } },
    { ...row, file: { ...row.file, id: "modified", sha256: "0".repeat(64) } },
  ];
  const result = await searchNoteAttachments(
    rows,
    "archive",
    owner,
    new AbortController().signal,
    async (file) => {
      reads.push(file.id);
      return file.id === "modified" ? blob : null;
    },
    () => assert.fail("unverified bytes were passed to the PDF parser"),
  );
  assert.deepEqual(reads, ["absent", "modified"]);
  assert.equal(result.hits.size, 0);
  assert.equal(result.limited, true);
});

test("uncached attachments do not exhaust the local content search limit", async () => {
  const { blob, row } = await pdfFixture();
  const uncached = Array.from({ length: 40 }, (_, index) => ({
    ...row,
    file: { ...row.file, id: `uncached-${index}` },
  }));
  const found = await searchNoteAttachments(
    [...uncached, row],
    "archive",
    owner,
    new AbortController().signal,
    async (file) => (file.id === row.file.id ? blob : null),
    load,
  );
  assert.deepEqual([...found.hits], [[attachmentKey(row), 2]]);
  assert.equal(found.limited, false);
});

test("aborting an active search disposes its PDF loading task", async () => {
  const { blob, row } = await pdfFixture();
  const controller = new AbortController();
  let start;
  const started = new Promise((resolve) => {
    start = resolve;
  });
  let destroyed = 0;
  const pending = searchNoteAttachments(
    [row],
    "archive",
    owner,
    controller.signal,
    async () => blob,
    () => {
      let reject;
      const promise = new Promise((_, fail) => {
        reject = fail;
      });
      start();
      return {
        promise,
        async destroy() {
          destroyed++;
          reject(Error("closed"));
        },
      };
    },
  );
  await started;
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(destroyed, 1);
});

test("the search reports when it stops after 12 pages in a PDF", async () => {
  const pdf = await PDFDocument.create();
  for (let i = 0; i < 13; i++)
    pdf.addPage().drawText(i === 12 ? "archive" : "other");
  const blob = new Blob([await pdf.save()]);
  const { row } = await pdfFixture();
  const file = { ...row.file, size: blob.size, sha256: undefined };
  const found = await searchNoteAttachments(
    [{ ...row, file }],
    "archive",
    owner,
    new AbortController().signal,
    async () => blob,
    load,
  );
  assert.equal(found.hits.size, 0);
  assert.equal(found.limited, true);
});

test("OCR checks photos and scan-only PDF pages but leaves the PDF text layer in use", async () => {
  const { row, blob } = await pdfFixture();
  const pdf = await PDFDocument.create();
  pdf.addPage().drawText("Selectable text");
  pdf.addPage();
  const scan = new Blob([await pdf.save()]);
  const photo = {
    ...row,
    file: { ...row.file, id: "photo", name: "photo.jpg", mime: "image/jpeg" },
  };
  const scanned = {
    ...row,
    file: { ...row.file, id: "scanned", size: scan.size, sha256: undefined },
  };
  const pages = [];
  const found = await searchNoteAttachments(
    [photo, scanned],
    "기록 archive",
    owner,
    new AbortController().signal,
    async (file) => (file.id === "photo" ? blob : scan),
    load,
    {
      photo: async () => "기록 ARCHIVE",
      page: async (page) => {
        pages.push(page.pageNumber);
        return "기록 Archive";
      },
    },
  );
  assert.deepEqual(
    [...found.hits],
    [
      [attachmentKey(photo), null],
      [attachmentKey(scanned), 2],
    ],
  );
  assert.deepEqual(pages, [2]);
  assert.equal(found.limited, false);
});

test("the 24-image OCR limit does not prevent searchable PDF text from matching", async () => {
  const { row, blob } = await pdfFixture();
  const photos = Array.from({ length: 25 }, (_, index) => ({
    ...row,
    file: {
      ...row.file,
      id: String(index),
      name: "photo.png",
      mime: "image/png",
    },
  }));
  let photoCount = 0;
  const result = await searchNoteAttachments(
    [...photos, row],
    "archive",
    owner,
    new AbortController().signal,
    async () => blob,
    load,
    {
      photo: async () => {
        photoCount++;
        return "";
      },
      page: async () => assert.fail("text pages do not need OCR"),
    },
  );
  assert.equal(photoCount, 24);
  assert.deepEqual([...result.hits], [[attachmentKey(row), 2]]);
  assert.equal(result.limited, true);
});
