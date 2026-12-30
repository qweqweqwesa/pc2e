import test from "node:test";
import assert from "node:assert/strict";
import { noteMarkdown } from "../src/lib/note-markdown.ts";
const text = (value, marks) => ({
  type: "text",
  text: value,
  ...(marks ? { marks } : {}),
});
const p = (...content) => ({ type: "paragraph", content });
const doc = (...content) => ({ type: "doc", content });
const note = (patch = {}) => ({
  title: "제목",
  body: "stale projection",
  extra: "",
  tasks: [],
  ...patch,
});
test("Markdown exports live structured content, nested lists and tasks without projection duplication", () => {
  const nested = {
    type: "bulletList",
    content: [{ type: "listItem", content: [p(text("중첩"))] }],
  };
  const ordered = {
    type: "orderedList",
    attrs: { start: 9 },
    content: [{ type: "listItem", content: [p(text("첫째")), nested] }],
  };
  const tasks = {
    type: "taskList",
    content: [
      {
        type: "taskItem",
        attrs: { checked: true },
        content: [p(text("완료"))],
      },
    ],
  };
  const body = doc(
    {
      type: "heading",
      attrs: { level: 2, collapsed: true },
      content: [text("접힌 제목")],
    },
    ordered,
    tasks,
  );
  const original = structuredClone(body);
  const output = noteMarkdown(
    note({ extra: "추가\n내용", tasks: [{ text: "별도 작업", done: false }] }),
    body,
  );
  assert.ok(output.includes("## 접힌 제목"));
  assert.ok(output.includes("9. 첫째\n   \n   - 중첩"));
  assert.ok(output.includes("- [x] 완료"));
  assert.ok(output.includes("- [ ] 별도 작업"));
  assert.ok(output.includes("추가  \n내용"));
  assert.ok(!output.includes("stale projection"));
  assert.deepEqual(body, original);
});
test("Markdown escapes literal syntax and HTML; safe links, code and fences survive", () => {
  const output = noteMarkdown(
    note({ title: "[제목] <script>" }),
    doc(
      p(
        text("*문자* <img> "),
        text(" 굵게 ", [{ type: "bold" }]),
        text("링크", [
          { type: "link", attrs: { href: "https://example.com/a(b)?x=1&y=2" } },
        ]),
        text("위험", [
          { type: "link", attrs: { href: "javascript:alert(1)" } },
        ]),
        text("a`b", [{ type: "code" }]),
      ),
      {
        type: "codeBlock",
        attrs: { language: "js" },
        content: [text("const x = '```';")],
      },
    ),
  );
  assert.ok(output.includes("\\[제목\\] &lt;script&gt;"));
  assert.ok(output.includes("\\*문자\\* &lt;img&gt;"));
  assert.ok(output.includes(" **굵게** "));
  assert.ok(output.includes("[링크](<https://example.com/a(b)?x=1&y=2>)"));
  assert.ok(!output.includes("javascript:"));
  assert.ok(output.includes("``a`b``"));
  assert.ok(output.includes("````js\nconst x = '```';\n````"));
});
test("tables retain every data row; merged cells use escaped HTML spans", () => {
  const cell = (value, attrs = {}) => ({
    type: "tableCell",
    attrs,
    content: [p(text(value))],
  });
  const output = noteMarkdown(
    note(),
    doc({
      type: "table",
      content: [
        { type: "tableRow", content: [cell("a|b"), cell("첫 행")] },
        { type: "tableRow", content: [cell("둘째"), cell("끝")] },
      ],
    }),
  );
  assert.ok(
    output.includes("|  |  |\n| --- | --- |\n| a\\|b | 첫 행 |\n| 둘째 | 끝 |"),
  );
  const merged = noteMarkdown(
    note(),
    doc({
      type: "table",
      content: [
        { type: "tableRow", content: [cell("<script>", { colspan: 2 })] },
      ],
    }),
  );
  assert.ok(merged.includes('colspan="2"'));
  assert.ok(merged.includes("&lt;script&gt;"));
  assert.ok(!merged.includes("<script>"));
});
test("references and attachments remain readable without private machine paths; locked content is refused", () => {
  const output = noteMarkdown(
    note({
      attachments: [
        { name: "사진.png", fileName: "secret/path", owner: "private-uid" },
      ],
    }),
    doc(
      p({
        type: "noteReference",
        attrs: { label: "연결된 메모", noteId: "private-id" },
      }),
    ),
  );
  assert.ok(output.includes("연결된 메모"));
  assert.ok(output.includes("사진\\.png"));
  assert.ok(output.includes("이름만 포함"));
  for (const secret of ["secret/path", "private-uid", "private-id", "blob:"])
    assert.ok(!output.includes(secret));
  assert.throws(() => noteMarkdown(note({ locked: {} }), doc()), /잠금/);
});
