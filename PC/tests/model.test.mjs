import test from "node:test";
import assert from "node:assert/strict";
import {
  createNote,
  filterNotes,
  isNote,
  parseBackup,
} from "../src/lib/model.ts";

test("backup validation rejects invalid records before import", () => {
  const good = createNote("테스트");
  assert.deepEqual(parseBackup(JSON.stringify({ version: 1, notes: [good] })), [
    good,
  ]);
  for (const data of [
    { version: 2, notes: [good] },
    { version: 1, notes: [{ ...good, tasks: [{}] }] },
    { version: 1, notes: [{ ...good, cover: {} }] },
    { version: 1, notes: [{ ...good, updatedAt: "invalid" }] },
    { version: 1, notes: [good, good] },
  ]) {
    assert.throws(() => parseBackup(JSON.stringify(data)));
  }
});
test("filters keep trash isolated and search includes checklist text", () => {
  const normal = {
    ...createNote("도쿄 여행"),
    folder: "여행",
    favorite: true,
    tasks: [{ id: "task1", text: "항공권", done: false }],
  };
  const deleted = { ...createNote("삭제됨"), deleted: true };
  const other = { ...createNote("업무"), folder: "업무" };
  const notes = [normal, deleted, other];
  assert.equal(filterNotes(notes, "all", "항공권")[0].id, normal.id);
  assert.deepEqual(
    filterNotes(notes, "trash", "").map((n) => n.id),
    [deleted.id],
  );
  assert.deepEqual(
    filterNotes(notes, "favorites", "").map((n) => n.id),
    [normal.id],
  );
  assert.deepEqual(
    filterNotes(notes, "folder:업무", "").map((n) => n.id),
    [other.id],
  );
  assert.equal(filterNotes(notes, "all", "삭제됨").length, 0);
});
test("new notes use stable unique IDs and validate without prior data", () => {
  const a = createNote(),
    b = createNote();
  assert.notEqual(a.id, b.id);
  assert.ok(isNote(a));
  assert.equal(a.deleted, false);
});

test("note date sorting compares instants, keeps pins first and breaks ties by ID", () => {
  const note = createNote("날짜 정렬");
  const base = { ...note, id: "c", updatedAt: "2026-11-09T10:00:00Z" };
  const fraction = { ...note, id: "b", updatedAt: "2026-11-09T10:00:00.900Z" };
  const offset = { ...note, id: "a", updatedAt: "2026-11-09T19:00:00.900+09:00" };
  const pinned = { ...note, id: "p", updatedAt: "2026-11-09", pinned: true };
  const notes = [base, fraction, offset, pinned];
  assert.deepEqual(filterNotes(notes, "all", "").map(({ id }) => id), ["p", "a", "b", "c"]);
  const creationDates = notes.map((entry) => ({ ...entry, createdAt: entry.updatedAt }));
  const preferences = { sort: "createdAt", descending: false };
  assert.deepEqual(
    filterNotes(creationDates, "all", "", preferences).map(({ id }) => id),
    ["p", "c", "a", "b"],
  );
});

test("checklist and photo filters find note content while keeping trash isolated", () => {
  const task = { ...createNote(), body: "☐ 할 일" };
  const structuredTask = { ...createNote(), bodyDocument: {
    type: "doc", content: [{ type: "taskList", content: [] }],
  }};
  const attachedPhoto = { ...createNote(), attachments: [{ mime: "image/png" }] };
  const inlinePhoto = { ...createNote(), bodyDocument: {
    type: "doc", content: [{ type: "photo", attrs: { attachmentId: "image-id" } }],
  }};
  const notes = [task, structuredTask, attachedPhoto, inlinePhoto, createNote(),
    { ...task, id: "trashed", deleted: true }];
  assert.deepEqual(new Set(filterNotes(notes, "tasks", "").map((note) => note.id)),
    new Set([task.id, structuredTask.id]));
  assert.deepEqual(new Set(filterNotes(notes, "photos", "").map((note) => note.id)),
    new Set([attachedPhoto.id, inlinePhoto.id]));
});
