import test from "node:test";
import assert from "node:assert/strict";
import { createNote, filterNotes } from "../src/lib/model.ts";
import { noteFromFile, duplicateNoteDocument } from "../src/lib/note-transfer.ts";
import { journalCsv } from "../src/lib/journal.ts";
import { parsePlaylistFile, playlistJson } from "../src/lib/playlist-transfer.ts";
import { defaultSmart } from "../src/lib/smart-playlist.ts";
import { calendarReminders, utcCalendarDay } from "../src/lib/calendar.ts";

test("unfiled notes exclude named legacy folders and trash", () => {
  const unfiled = createNote();
  const legacy = { ...createNote(), folder: "개인" };
  const assigned = { ...createNote(), folder: "개인", folderId: "real-folder" };
  const notes = [legacy, assigned, unfiled, { ...unfiled, deleted: true }];
  assert.deepEqual(filterNotes(notes, "unfiled", ""), [unfiled]);
  assert.deepEqual(filterNotes(notes, "folder:개인", ""), [legacy]);
  assert.deepEqual(filterNotes(notes, "folder-id:real-folder", ""), [assigned]);
});

test("markdown import produces valid common nodes and preserves literal unsafe links", () => {
  const note = noteFromFile("안내.md", "# 제목\r\n- [x] **끝**\n[웹](https://example.com)\n[실행](javascript:alert)");
  assert.equal(note.title, "안내");
  assert.deepEqual(note.bodyDocument.content.map(n => n.type), ["heading", "taskList", "paragraph", "paragraph"]);
  assert.equal(note.bodyDocument.content[1].content[0].attrs.checked, true);
  assert.equal(note.bodyDocument.content[2].content[0].marks[0].attrs.href, "https://example.com/");
  assert.equal(note.bodyDocument.content[3].content[0].text, "[실행](javascript:alert)");
});

test("duplicate document gives headings and attached photos independent IDs", () => {
  const document = { type: "doc", content: [
    { type: "heading", attrs: { id: "heading", level: 1 } },
    { type: "paragraph", content: [{ type: "noteReference", attrs: { noteId: "original", headingId: "heading", label: "제목" } }] },
    { type: "photo", attrs: { attachmentId: "photo", label: "사진" } },
  ] };
  const copy = duplicateNoteDocument(document, new Map([["photo", "new-photo"]]), "original", "copy");
  assert.notEqual(copy.content[0].attrs.id, "heading");
  assert.deepEqual(copy.content[1].content[0].attrs, { noteId: "copy", headingId: copy.content[0].attrs.id, label: "제목" });
  assert.equal(copy.content[2].attrs.attachmentId, "new-photo");
  assert.equal(document.content[2].attrs.attachmentId, "photo");
});

test("playlist import round-trips order and reports ambiguous or remote paths", () => {
  const tracks = [
    { id: "a", name: "A", album: "1", externalFile: { relativePath: "album/a.mp3" } },
    { id: "b", name: "B", album: "1", externalFile: { relativePath: "other/a.mp3" } },
  ];
  const json = playlistJson({ name: "곡", trackIds: ["b", "a", "b"] }, tracks);
  assert.deepEqual(parsePlaylistFile("list.json", json, tracks), { name: "곡", trackIds: ["b", "a", "b"], missing: 0 });
  const smart = defaultSmart();
  assert.deepEqual(parsePlaylistFile("smart.json", playlistJson({ name: "스마트", smart, trackIds: [] }, []), []).smart, smart);
  assert.deepEqual(parsePlaylistFile("list.m3u8", "#EXTM3U\nC:/music/album/a.mp3\na.mp3\nhttps://example.com/a.mp3", tracks), {
    name: "list", trackIds: ["a"], missing: 2,
  });
});

test("journal CSV quotes review line breaks and neutralizes spreadsheet formulas", () => {
  const text = journalCsv([{ id: "a", title: "=1+1", kind: "영화", rating: 4, review: '한 줄\n"두 줄"' }]);
  assert.ok(text.startsWith("\uFEFF"));
  assert.ok(text.includes(`"'=1+1"`));
  assert.ok(text.includes('"한 줄\n""두 줄"""'));
});
test("journal CSV protects formula prefixes after Unicode whitespace", () => {
  const csv = journalCsv([{ id: "csv", title: "\u0085=1+1", kind: "영화", rating: 4 }]);
  assert.ok(csv.includes("\"'\u0085=1+1\""));
  assert.ok(csv.includes(',"미지정","4",'));
});


test("event reminders follow exceptions, skip cancelled occurrences and use local time", () => {
  const event = {
    id: "event", title: "반복", date: "2026-11-08", allDay: false, startTime: "09:00", endTime: "10:00",
    reminderMinutes: 10, repeat: { frequency: "daily", interval: 1 },
    exceptions: {
      "2026-11-09": { cancelled: true },
      "2026-11-10": { event: { title: "변경", date: "2026-11-10", allDay: false, startTime: "12:00", endTime: "13:00", reminderMinutes: 30 } },
    },
  };
  const reminders = calendarReminders([event], "2026-11-08", "2026-11-10");
  assert.deepEqual(reminders.map(({ title, at }) => [title, at]), [
    ["반복", new Date("2026-11-08T08:50:00").getTime()], ["변경", new Date("2026-11-10T11:30:00").getTime()],
  ]);
});

test("notes match explicit tags and compare smart-folder day in UTC", () => {
  const note={...createNote("제목"),tags:["Café", "감상기록"]};
  assert.deepEqual(filterNotes([note],"all","cafe 감상기록"),[note]);
  assert.deepEqual(filterNotes([{...note,locked:{}}],"all","감상기록"),[]);
  assert.equal(utcCalendarDay("2026-11-08T00:30:00+09:00"),"2026-11-07");
  assert.equal(utcCalendarDay("invalid"),undefined);
});
