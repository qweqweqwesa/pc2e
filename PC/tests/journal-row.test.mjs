import test from "node:test";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
const dir = await mkdtemp(join(tmpdir(), "archive-journal-row-"));
const output = join(dir, "row.cjs");
await build({
  entryPoints: [
    fileURLToPath(
      new URL("../src/modules/journal/JournalRow.tsx", import.meta.url),
    ),
  ],
  outfile: output,
  bundle: true,
  platform: "node",
  format: "cjs",
  jsx: "automatic",
  logLevel: "silent",
});
const require = createRequire(import.meta.url);
let JournalRow;
try {
  ({ JournalRow } = require(output));
} finally {
  await rm(dir, { recursive: true, force: true });
}
const entry = {
  id: "review-1",
  title: "긴 제목 <script>alert(1)</script> ".repeat(15),
  creator: "작가 & 제작자",
  kind: "영화",
  status: "active",
  rating: 4,
  favorite: true,
  tags: [],
  body: "",
};
const render = (value, duplicate = false, options = {}) =>
  renderToStaticMarkup(
    createElement(JournalRow, {
      entry: value,
      number: 3502,
      duplicate,
      onOpen() {},
      onFavorite() {},
      ...options,
    }),
  );
test("journal list exposes separate accessible open/favorite actions and keeps the original number", () => {
  const html = render(entry, true);
  assert.match(html, /<li class="journal-row"/);
  assert.equal((html.match(/<button/g) || []).length, 2);
  assert.match(html, /3502번/);
  assert.match(html, /영화 · 감상 중 · 4점/);
  assert.match(html, /aria-pressed="true"/);
  assert.match(html, /즐겨찾기/);
  assert.match(html, /중복 후보/);
  assert.match(html, /작가 &amp; 제작자/);
  assert.ok(!html.includes("<script>"));
  assert.ok(!html.includes("<img"));
  assert.ok(!html.includes("journal-card"));
  assert.ok(html.indexOf("</button>") < html.lastIndexOf("<button"));
});
test("journal list uses a decorative thumbnail and displays unrated status without changing source", () => {
  const value = {
    ...entry,
    artwork: "data:image/png;base64,AA==",
    rating: 0,
    favorite: false,
  };
  const before = structuredClone(value),
    html = render(value);
  assert.match(html, /alt=""/);
  assert.match(html, /loading="lazy"/);
  assert.match(html, /미평가/);
  assert.match(html, /aria-pressed="false"/);
  assert.ok(!html.includes("중복 후보"));
  assert.deepEqual(value, before);
});
test("selection rows retain their accessible metadata and omit a missing record number", () => {
  const html = render({ ...entry, title: "선택할 작품" }, false, { number: undefined, selecting: true, selected: true });
  assert.match(html, /aria-label="선택할 작품, 영화, 작가 &amp; 제작자, 감상 중, 4점, 선택"/);
  assert.match(html, /aria-pressed="true"/);
  assert.match(html, /journal-artwork-placeholder/);
  assert.equal((html.match(/<button/g) || []).length, 1);
  assert.doesNotMatch(html, /undefined번|journal-row-number/);
});
