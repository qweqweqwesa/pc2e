import test from "node:test";
import assert from "node:assert/strict";
import {
  browserURL,
  browserDestination,
  browserSuggestions,
  validReaderArticle,
  validBrowserRecord,
  historyToPrune,
  historyBefore,
} from "../src/lib/browser.ts";
import { encodeCloud, decodeCloud } from "../src/core/desktop-cloud.ts";
const bookmark = (id, patch = {}) => ({
  id,
  title: id,
  url: "https://example.com/" + id,
  ...patch,
});
test("smart address separates URLs and queries, defaults to HTTPS, supports IDNs and search engines", () => {
  assert.equal(
    browserDestination("example.com/a?q=한글"),
    "https://example.com/a?q=%ED%95%9C%EA%B8%80",
  );
  assert.equal(
    browserDestination("localhost:8080/a"),
    "https://localhost:8080/a",
  );
  assert.equal(
    browserDestination("http://example.com/a"),
    "http://example.com/a",
  );
  assert.equal(
    new URL(browserDestination("한국.kr")).hostname.startsWith("xn--"),
    true,
  );
  assert.equal(
    browserDestination("고양이 사진", "google"),
    "https://www.google.com/search?q=%EA%B3%A0%EC%96%91%EC%9D%B4%20%EC%82%AC%EC%A7%84",
  );
  assert.equal(
    browserDestination("a & b", "duckduckgo"),
    "https://duckduckgo.com/?q=a%20%26%20b",
  );
});
test("navigation blocks app resources, privileged schemes, credentials, control characters and oversized inputs", () => {
  for (const url of [
    "file:///etc/passwd",
    "javascript:alert(1)",
    "data:text/html,x",
    "http://asset.localhost/notes",
    "https://tauri.localhost/",
    "http://localhost:1420",
    "http://127.0.0.1:1420/",
    "https://user:secret@example.com/",
    "https://example.com/\npath",
  ])
    assert.throws(() => browserURL(url));
  for (const s of [
    "javascript:alert(1)",
    "file:///x",
    "data:text/html,x",
    "",
    "x".repeat(8193),
  ])
    assert.throws(() => browserDestination(s));
  assert.equal(
    browserURL("https://example.com/a#reader"),
    "https://example.com/a#reader",
  );
});
test("suggestions deduplicate destinations and exclude history in private mode or when history is disabled", () => {
  const records = [
    bookmark("a", { favorite: true }),
    bookmark("h", {
      recordType: "history",
      url: "https://history.example/",
      visitedAt: "2026-10-27T00:00:00Z",
      visits: 2,
    }),
    bookmark("dupe", { recordType: "history", url: "https://example.com/a" }),
    { id: "folder", title: "folder", recordType: "folder" },
  ];
  assert.equal(browserSuggestions(records, "", true).length, 2);
  assert.equal(browserSuggestions(records, "", false).length, 1);
  assert.equal(browserSuggestions(records, "history", false).length, 0);
  assert.equal(browserSuggestions(records, "history", true)[0].id, "h");
  assert.ok(
    browserSuggestions(
      Array.from({ length: 30 }, (_, i) => bookmark(String(i))),
      "",
    ).length <= 8,
  );
});
test("history retention is capped at 500 unique entries and 90 days without affecting bookmarks", () => {
  const now = Date.parse("2026-10-27T00:00:00Z");
  const records = Array.from({ length: 501 }, (_, i) =>
    bookmark("h" + i, {
      recordType: "history",
      visitedAt: new Date(now - i * 1000).toISOString(),
      visits: 1,
    }),
  );
  records.push(
    bookmark("old", {
      recordType: "history",
      visitedAt: "2025-01-01T00:00:00Z",
      visits: 1,
    }),
    bookmark("saved"),
  );
  assert.deepEqual(historyToPrune(records, now), ["h500", "old"]);
  assert.equal(historyBefore("day", now), now - 86400000);
  assert.equal(historyBefore("all", now), 0);
});
test("reader snapshot is bounded plain text and rejects malformed paragraphs", () => {
  assert.equal(
    validReaderArticle({
      title: "기사",
      byline: "작가",
      paragraphs: ["안전한 텍스트 <script>실행 안됨</script>"],
    }),
    true,
  );
  for (const a of [
    null,
    { title: "a", byline: "", paragraphs: [] },
    { title: "a", byline: "", paragraphs: [5] },
    { title: "a", byline: "", paragraphs: ["x".repeat(120001)] },
    { title: "a", byline: "", paragraphs: Array(801).fill("x") },
  ])
    assert.equal(validReaderArticle(a), false);
});
test("legacy bookmarks and new folders, reading snapshots, history and preferences roundtrip without a schema migration", () => {
  const records = [
    bookmark("legacy"),
    { id: "folder", title: "개발", recordType: "folder" },
    bookmark("reading", {
      recordType: "reading",
      read: false,
      article: { title: "기사", byline: "", paragraphs: ["본문"] },
    }),
    bookmark("history", {
      recordType: "history",
      visitedAt: "2026-10-27T00:00:00Z",
      visits: 1,
    }),
    {
      id: "browser-preferences-v1",
      recordType: "preferences",
      title: "브라우저 설정",
      searchEngine: "duckduckgo",
      historyEnabled: false,
    },
  ];
  for (const data of records) {
    assert.equal(validBrowserRecord(data), true);
    const c = encodeCloud({
      kind: "bookmark",
      id: data.id,
      data,
      version: "11111111-1111-4111-8111-111111111111",
      revision: 1,
      baseVersion: "",
      deleted: false,
    });
    assert.deepEqual(decodeCloud("bookmark_" + data.id, c).data, data);
  }
  for (const patch of [
    { recordType: "bad" },
    { url: "javascript:1" },
    { favorite: "true" },
    { visits: -1 },
    { visitedAt: "bad date" },
    { article: { title: "x" } },
  ])
    assert.equal(validBrowserRecord(bookmark("bad", patch)), false);
});

test("bookmark conflict snapshots compare content independent of JSON key order", async () => {
  const { sameBrowserRecord } = await import("../src/lib/browser.ts");
  assert.equal(
    sameBrowserRecord(
      {
        id: "a",
        title: "x",
        article: { byline: "", title: "t", paragraphs: ["p"] },
      },
      {
        article: { paragraphs: ["p"], title: "t", byline: "" },
        title: "x",
        id: "a",
        missing: undefined,
      },
    ),
    true,
  );
  assert.equal(
    sameBrowserRecord({ id: "a", title: "x" }, { id: "a", title: "changed" }),
    false,
  );
});
