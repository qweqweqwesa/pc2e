import test from "node:test";
import assert from "node:assert/strict";
import {
  isRichDocument,
  plainDocument,
  richText,
  safeNoteLink,
  noteDocument,
} from "../src/lib/rich-document.ts";
import {
  createNote,
  isNote,
  parseBackup,
  filterNotes,
} from "../src/lib/model.ts";
const paragraph = (text) => ({
  type: "paragraph",
  content: text ? [{ type: "text", text }] : [],
});
test('shared table validation accepts covered empty rows and rejects gaps and overlaps',()=>{
 const valid={type:'doc',content:[{type:'table',content:[{type:'tableRow',content:[{type:'tableCell',attrs:{rowspan:2},content:[paragraph('병합')]}]},{type:'tableRow',content:[]}]}]};
 assert.equal(isRichDocument(valid),true);
 const gap=structuredClone(valid);gap.content[0].content[0].content[0].attrs.rowspan=1;assert.equal(isRichDocument(gap),false);
 const pastEnd=structuredClone(valid);pastEnd.content[0].content[0].content[0].attrs.rowspan=3;assert.equal(isRichDocument(pastEnd),false);
 const nested={type:'doc',content:[{type:'blockquote',content:[{type:'blockquote',content:[paragraph('인용')]}]}]};assert.equal(isRichDocument(nested),true);
});
test('common link policy rejects credentials, controls and app-local URLs on both platforms',()=>{
 for(const url of ['http://localhost:1420/notes','https://a.localhost/path','https://user:pass@example.com','https://example.com/\nsecret','https://example.com/'+'a'.repeat(8192)])assert.equal(safeNoteLink(url),null);
 assert.equal(safeNoteLink('https://example.com/note'),'https://example.com/note');
});
const table = {
  type: "table",
  content: [
    {
      type: "tableRow",
      content: [
        { type: "tableCell", content: [paragraph("서울")] },
        { type: "tableCell", content: [paragraph("여행")] },
      ],
    },
  ],
};
test("plain body is displayed without rewriting stored data", () => {
  const note = createNote();
  note.body = "본문\n\n다음 줄";
  assert.equal(richText(noteDocument(note)), note.body);
  assert.equal(note.bodyDocument, undefined);
  const mismatched = {
    ...note,
    bodyDocument: { type: "doc", content: [paragraph("old")] },
  };
  assert.equal(richText(noteDocument(mismatched)), note.body);
});
test("rich formatting and tables survive backup and remain searchable as plain body", () => {
  const note = createNote();
  note.bodyDocument = {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "굵게",
            marks: [
              { type: "bold" },
              { type: "link", attrs: { href: "https://apple.com" } },
            ],
          },
        ],
      },
      table,
    ],
  };
  note.body = richText(note.bodyDocument);
  assert.ok(isNote(note));
  assert.deepEqual(parseBackup(JSON.stringify({ version: 1, notes: [note] })), [
    note,
  ]);
  assert.equal(filterNotes([note], "all", "서울")[0].id, note.id);
  assert.equal(note.body, "굵게\n서울\t여행");
});
test("unsafe document nodes and links are rejected before backup or cloud acceptance", () => {
  for (const node of [
    { type: "script", text: "alert(1)" },
    {
      type: "text",
      text: "bad",
      marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }],
    },
    {
      type: "text",
      text: "bad",
      marks: [{ type: "link", attrs: { href: "data:text/html,bad" } }],
    },
    { type: "paragraph", attrs: { onclick: "bad" } },
    { type: "constructor" },
  ]) {
    const doc = { type: "doc", content: [node] };
    assert.equal(isRichDocument(doc), false);
    assert.throws(() =>
      parseBackup(
        JSON.stringify({
          version: 1,
          notes: [{ ...createNote(), bodyDocument: doc }],
        }),
      ),
    );
  }
  assert.equal(safeNoteLink("https://user:pass@example.com"), null);
  assert.equal(safeNoteLink("https://example.com/a"), "https://example.com/a");
});
test("oversized and excessively nested documents are rejected", () => {
  assert.equal(isRichDocument(plainDocument("x".repeat(350001))), false);
  let nested = paragraph("nested");
  for (let i = 0; i < 30; i++)
    nested = { type: "blockquote", content: [nested] };
  assert.equal(isRichDocument({ type: "doc", content: [nested] }), false);
  assert.equal(isRichDocument({ type: "doc", content: [] }), false);
});

test("inline checklist state participates in the saved document and search", () => {
  const doc = {
    type: "doc",
    content: [
      {
        type: "taskList",
        content: [
          {
            type: "taskItem",
            attrs: { checked: true },
            content: [paragraph("할 일 작성")],
          },
        ],
      },
    ],
  };
  assert.equal(isRichDocument(doc), true);
  const note = { ...createNote(), bodyDocument: doc, body: richText(doc) };
  assert.ok(isNote(note));
  assert.equal(filterNotes([note], "all", "할 일").length, 1);
  assert.deepEqual(
    parseBackup(JSON.stringify({ version: 1, notes: [note] }))[0].bodyDocument,
    doc,
  );
});

test("new rich notes roundtrip through the existing cloud envelope without rewriting old records", async () => {
  const { encodeCloud, decodeCloud } =
    await import("../src/core/desktop-cloud.ts");
  const data = {
    ...createNote(),
    bodyDocument: { type: "doc", content: [table] },
  };
  data.body = richText(data.bodyDocument);
  const record = {
    kind: "note",
    id: data.id,
    data,
    revision: 1,
    version: crypto.randomUUID(),
    baseVersion: "",
    deleted: false,
  };
  const restored = decodeCloud(`note_${data.id}`, encodeCloud(record));
  assert.deepEqual(restored.data.bodyDocument, data.bodyDocument);
});
